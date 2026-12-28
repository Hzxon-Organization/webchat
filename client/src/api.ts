import type {
  AddGroupMembersInput,
  AddProjectMembersInput,
  ApprovePairingInput,
  BarkDTO,
  BootstrapDTO,
  ChatKeyInput,
  ConfigDTO,
  ConversationDTO,
  CreateChannelInput,
  CreateDocInput,
  CreateProjectInput,
  CreateProjectResponse,
  DocDTO,
  DocRevisionDTO,
  EnvelopeDTO,
  FirstChatKeyInput,
  BranchChoiceDTO,
  GithubDTO,
  MergeMethod,
  MergePullInput,
  OpenPullInput,
  PullDetailsDTO,
  PullFilesDTO,
  PullPageDTO,
  ReviewPullInput,
  LoginResponse,
  MessageDTO,
  PairingDTO,
  ProjectDTO,
  LinkRepoInput,
  ProjectReposDTO,
  RegisterInput,
  NewOwnerInput,
  RemoveGroupMemberInput,
  RemoveProjectMemberInput,
  RotatedKeyInput,
  SendMessageInput,
  SyncRequest,
  SyncResponse,
  UploadDTO,
  UserDTO,
} from '../../shared/types';
import type { WrappedKey } from '../../shared/e2ee';
import { noteBuild } from './build';

export class ApiError extends Error {
  status: number;
  code: string | undefined;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const NOBODY = 0;
let tabUserId: number | null = null;
export const setTabUser = (userId: number) => {
  tabUserId = userId;
};
export const dropTabUser = () => {
  if (tabUserId !== null) tabUserId = NOBODY;
};
export const tabUserGone = () => tabUserId === NOBODY;

const SIGN_OUT_KEY = 'webchat.sign-out';
export function signOutOwed(): number {
  try {
    return Number(localStorage.getItem(SIGN_OUT_KEY));
  } catch {
    return 0;
  }
}
export function oweSignOut() {
  if (tabUserId) localStorage.setItem(SIGN_OUT_KEY, String(tabUserId));
}
export const signOutDone = () => localStorage.removeItem(SIGN_OUT_KEY);

const accountChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('webchat-account');
export const announceAccountChange = () => accountChannel?.postMessage('changed');
function reloadForAccount() {
  dropTabUser();
  location.reload();
}
accountChannel?.addEventListener('message', reloadForAccount);

export const newClientId = () =>
  typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
export const tabId = newClientId();

const ANSWER_TIMEOUT_MS = 60_000;

export async function fetchWhole(url: string, init: RequestInit = {}) {
  // A timer and not AbortSignal.timeout, which iOS 15.4 lacks (D-052).
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), ANSWER_TIMEOUT_MS);
  };
  heard();
  const res = await fetch(url, { ...init, signal: abort.signal }).catch((error: unknown) => {
    clearTimeout(timer);
    throw error;
  });
  const read = async () => {
    heard();
    const parts: BlobPart[] = [];
    try {
      const reader = res.body?.getReader();
      for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
        heard();
        parts.push(part.value);
      }
    } finally {
      clearTimeout(timer);
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  };
  const bytes = read();
  bytes.catch(() => undefined);
  return { res, bytes };
}

async function request<T>(method: string, path: string, body?: unknown, userId = tabUserId): Promise<T> {
  const asker = tabUserId;
  let answer: Awaited<ReturnType<typeof fetchWhole>>;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (userId !== null) headers['x-webchat-user'] = String(userId);
  try {
    answer = await fetchWhole(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      // A browser answers a tab it restores or goes back to from its cache, however old the answer is.
      // Unlike 'no-store', 'reload' also drops what the cache holds for this address.
      cache: 'reload',
      keepalive: path === '/auth/logout',
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection.');
  }
  const { res } = answer;
  noteBuild(res);
  let data: { error?: string; code?: string } | undefined;
  try {
    if (res.status !== 204) data = JSON.parse(new TextDecoder().decode(await answer.bytes));
  } catch {
    if (res.ok) throw new ApiError(res.status, 'The server answer broke off. Try again.');
    data = {};
  }
  if (asker !== NOBODY && tabUserGone()) throw new ApiError(0, 'You signed out.');
  if (data?.code === 'account_changed' && userId === tabUserId && !tabUserGone()) reloadForAccount();
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status}).`, data?.code);
  return data as T;
}

export const loadChatCode = () =>
  import('./chat').catch(() => {
    throw new ApiError(0, 'WebChat did not load. Check your connection, then reload the page.');
  });

const sectionPath = (docId: string, section: string) => `/docs/${encodeURIComponent(docId)}/sections/${encodeURIComponent(section)}`;

const bootstrap = () => request<BootstrapDTO | undefined>('GET', '/bootstrap?page');
let early: ReturnType<typeof bootstrap> | undefined;

export const api = {
  config: () => request<ConfigDTO>('GET', '/config'),
  register: (input: RegisterInput) => request<UserDTO>('POST', '/auth/register', input),
  login: (username: string, authKey: string) => request<LoginResponse>('POST', '/auth/login', { username, authKey }),
  logout: (userId: number, endpoint?: string) => request<void>('POST', '/auth/logout', { endpoint }, userId),
  deleteAccount: () => request<void>('DELETE', '/auth/account'),
  keysBackup: (authKey: string) => request<LoginResponse>('POST', '/auth/backup', { authKey }),
  bootstrapEarly: () => {
    if (signOutOwed()) return;
    early = bootstrap();
    early.catch(() => undefined);
  },
  signedOut: async () => {
    const none = await early?.then((data) => !data, (err) => err instanceof ApiError && err.status === 401);
    if (none) early = undefined;
    return none;
  },
  bootstrap: async () => {
    const first = early;
    early = undefined;
    const data = await (first ?? bootstrap());
    if (!data) throw new ApiError(401, 'Sign in first.');
    return data;
  },
  reserveConversationId: () => request<{ id: number }>('POST', '/conversations/ids'),
  openDirect: (userId: number, key: FirstChatKeyInput) =>
    request<ConversationDTO>('POST', '/conversations/direct', { userId, key }),
  createGroup: (title: string, memberIds: number[], key: FirstChatKeyInput) =>
    request<ConversationDTO>('POST', '/conversations/group', { title, memberIds, key }),
  addGroupMembers: (conversationId: number, input: AddGroupMembersInput) =>
    request<ConversationDTO>('POST', `/conversations/${conversationId}/members`, input),
  removeGroupMember: (conversationId: number, userId: number, input: RemoveGroupMemberInput) =>
    request<ConversationDTO>('DELETE', `/conversations/${conversationId}/members/${userId}`, input),
  leaveGroup: (conversationId: number) => request<void>('POST', `/conversations/${conversationId}/leave`),
  setMuted: (conversationId: number, muted: boolean) => request<void>('PUT', `/conversations/${conversationId}/mute`, { muted }),
  handOverGroup: (conversationId: number, input: NewOwnerInput) =>
    request<ConversationDTO>('PUT', `/conversations/${conversationId}/owner`, input),
  deleteGroup: (conversationId: number) => request<void>('DELETE', `/conversations/${conversationId}`),
  createProject: (input: CreateProjectInput) => request<CreateProjectResponse>('POST', '/projects', input),
  createChannel: (projectId: number, input: CreateChannelInput) =>
    request<ConversationDTO>('POST', `/projects/${projectId}/channels`, input),
  deleteChannel: (projectId: number, conversationId: number) =>
    request<void>('DELETE', `/projects/${projectId}/channels/${conversationId}`),
  addProjectMembers: (projectId: number, input: AddProjectMembersInput) =>
    request<ProjectDTO>('POST', `/projects/${projectId}/members`, input),
  removeProjectMember: (projectId: number, userId: number, input: RemoveProjectMemberInput) =>
    request<ProjectDTO>('DELETE', `/projects/${projectId}/members/${userId}`, input),
  leaveProject: (projectId: number) => request<void>('POST', `/projects/${projectId}/leave`),
  handOverProject: (projectId: number, input: NewOwnerInput) => request<ProjectDTO>('PUT', `/projects/${projectId}/owner`, input),
  deleteProject: (projectId: number) => request<void>('DELETE', `/projects/${projectId}`),
  projectRepos: (projectId: number) => request<ProjectReposDTO>('GET', `/projects/${projectId}/repos`),
  linkRepo: (projectId: number, input: LinkRepoInput) => request<ProjectReposDTO>('POST', `/projects/${projectId}/repos`, input),
  unlinkRepo: (projectId: number, repoId: number) => request<ProjectReposDTO>('DELETE', `/projects/${projectId}/repos/${repoId}`),
  setChatKey: (conversationId: number, key: ChatKeyInput) =>
    request<ConversationDTO>('POST', `/conversations/${conversationId}/key`, key),
  copyOfOther: (conversationId: number, keyId: string) =>
    request<WrappedKey>('GET', `/conversations/${conversationId}/key/${encodeURIComponent(keyId)}`),
  replaceChatKey: (conversationId: number, key: RotatedKeyInput) =>
    request<ConversationDTO>('PUT', `/conversations/${conversationId}/key`, key),
  sync: (input: SyncRequest) => request<SyncResponse>('POST', '/sync', input),
  createDoc: (input: CreateDocInput) => request<DocDTO>('POST', '/docs', input),
  deleteDoc: (docId: string) => request<void>('DELETE', `/docs/${encodeURIComponent(docId)}`),
  docSections: async (docId: string) => (await request<DocRevisionDTO[]>('GET', `/docs/${encodeURIComponent(docId)}`)).map((r) => ({ ...r, docId })),
  docWords: async (docId: string) => (await request<DocRevisionDTO[]>('GET', `/docs/${encodeURIComponent(docId)}/words`)).map((r) => ({ ...r, docId })),
  sectionHistory: async (docId: string, section: string) =>
    (await request<DocRevisionDTO[]>('GET', sectionPath(docId, section))).map((r) => ({ ...r, docId, section })),
  lockSection: (docId: string, section: string, take = false) => request<void>('POST', `${sectionPath(docId, section)}/lock`, { tabId, ...(take && { take }) }),
  unlockSection: (docId: string, section: string) => request<void>('DELETE', `${sectionPath(docId, section)}/lock`, { tabId }),
  saveSection: (docId: string, section: string, envelope: EnvelopeDTO) =>
    request<DocRevisionDTO>('PUT', sectionPath(docId, section), { envelope, tabId }),
  messages: (conversationId: number, before?: number, { events = false, long = false } = {}) =>
    request<MessageDTO[]>('GET', `/conversations/${conversationId}/messages?${new URLSearchParams({ ...(before && { before: String(before) }), ...(events && { events: '1' }), ...(long && { long: '1' }) })}`),
  sendMessage: (conversationId: number, input: SendMessageInput) =>
    request<MessageDTO>('POST', `/conversations/${conversationId}/messages`, input),
  uploadAddress: (conversationId: number, size: number, keep?: true) => request<UploadDTO>('POST', `/conversations/${conversationId}/files`, { size, ...(keep && { keep }) }),
  deleteFile: (fileId: string) => request<void>('DELETE', `/files/${encodeURIComponent(fileId)}`),
  fileAddress: (fileId: string) => request<{ url: string }>('GET', `/files/${encodeURIComponent(fileId)}`),
  markRead: (conversationId: number, messageId: number) =>
    request<void>('POST', `/conversations/${conversationId}/read`, { messageId }),
  subscribePush: (subscription: PushSubscriptionJSON) => request<void>('POST', '/push/subscribe', subscription),
  unsubscribePush: (endpoint: string) => request<void>('POST', '/push/unsubscribe', { endpoint }),
  testPush: () => request<{ sent: number; failed: number }>('POST', '/push/test'),
  bark: () => request<BarkDTO>('GET', '/bark'),
  linkBark: () => request<BarkDTO>('POST', '/bark/link'),
  unlinkBark: () => request<BarkDTO>('DELETE', '/bark/link'),
  setBarkEncryption: (enabled: boolean) => request<BarkDTO>('PUT', '/bark/encryption', { enabled }),
  github: (refresh = false) => request<GithubDTO>('GET', `/github${refresh ? '?refresh=1' : ''}`),
  setGithubNotify: (notify: boolean) => request<GithubDTO>('PATCH', '/github', { notify }),
  disconnectGithub: () => request<GithubDTO>('DELETE', '/github'),
  githubBranches: () => request<BranchChoiceDTO[]>('GET', '/github/branches'),
  openPull: (input: OpenPullInput) => request<{ url: string }>('POST', '/github/pulls', input),
  finishedPulls: (repo: string, after: string) => request<PullPageDTO>('GET', `/github/pulls/${repo}?after=${encodeURIComponent(after)}`),
  githubPull: (repo: string, number: number) => request<PullDetailsDTO>('GET', `/github/pulls/${repo}/${number}`),
  githubPullFiles: (repo: string, number: number, page: number) => request<PullFilesDTO>('GET', `/github/pulls/${repo}/${number}/files?page=${page}`),
  reviewPull: (repo: string, number: number, input: ReviewPullInput) => request<void>('POST', `/github/pulls/${repo}/${number}/review`, input),
  mergePull: (id: string, input: MergePullInput) => request<void>('POST', '/github/merge', { id, ...input }),
  landPull: (repo: string, number: number, method: MergeMethod, head: string) => request<void>('POST', `/github/pulls/${repo}/${number}/land`, { method, head }),
  leaveLine: (repo: string, number: number) => request<void>('DELETE', `/github/pulls/${repo}/${number}/land`),
  pairing: (id: string) => request<PairingDTO | undefined>('GET', `/pairings/${encodeURIComponent(id)}`),
  approvePairing: (id: string, input: ApprovePairingInput) => request<UserDTO>('POST', `/pairings/${encodeURIComponent(id)}/approve`, input),
  removeAgent: (id: number) => request<void>('DELETE', `/agents/${id}`),
};

export function sendAwayBeacon() {
  navigator.sendBeacon('/api/away', new Blob([JSON.stringify({ tabId })], { type: 'application/json' }));
}
