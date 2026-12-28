import { encryptFile, readLive, readMessage, type MessageContent, type QuotedMessage } from '../../../shared/e2ee';
import { LIMITS, previewOf, showsEveryPush, uploadMs, type BootstrapDTO, type ConversationDTO, type DocDTO, type FirstChatKeyInput, type MessageDTO, type ProjectDTO, type PromptDTO, type PublicKeysDTO, type SendMessageInput, type SyncResponse, type UserDTO, type WorkerToPageMessage } from '../../../shared/types';
import { showUnreadInTab, sound } from '../alerts';
import { announceAccountChange, api, ApiError, dropTabUser, newClientId, oweSignOut, sendAwayBeacon, setTabUser, signOutDone, signOutOwed, tabId, tabUserGone } from '../api';
import { attention } from '../attention';
import { holdReloadWhile, pageHolds, setReloadTarget } from '../build';
import { fileText, type Attachment } from '../files';
import {
  EncryptionUnavailableError,
  keyring,
  LeftKeyError,
  MEMBERS_CHANGED,
  OldKeyCopyError,
  type ChatConversation,
  type ChatDoc,
  type ChatMessage,
  type KeyLookup,
} from '../e2ee/keyring';
import { keystore, type StoredStart, type StoredUnsent } from '../e2ee/keystore';
import { refreshGithub, startGithub } from '../github';
import { fetchWhole } from '../fetch';
import { followRings } from '../rings';
import {
  disablePushHere,
  getPushState,
  oldIos,
  showLocalNotification,
  subscriptionHere,
  syncPushSubscription,
} from '../push';
import { keyedQueue } from '../queue';
import { agentChats, agentOf, rememberAppAgent, threadCard, threadsOf } from '../agents';
import { sessionUnread } from '../bots';
import { actions, chatTitle, docOf, localEditCount, loudUnread, otherMemberId, reloadPath, senderName, store, type State } from '../store';

export { newClientId };

const TAB_LOCK = 'webchat-tab:';
let releaseTabLock: (() => void) | null = null;
let running = false;
export let meId = 0;
let cursor = 0;
let stamp = '';
let pushActiveHere = false;
let pushEndpoint: string | null = null;
let editing: { docId: string; section: string } | null = null;
export const seen = new Set<number>();
const unsent = new Map<string, StoredUnsent>();
const sendInOrder = keyedQueue();
let alertFloor = 0;
export const handOver = (userId: number, at: number, handled: Iterable<number>) => JSON.stringify({ userId, cursor: at, seen: [...handled].filter((id) => id > at) });

export function handedOver(text: string | undefined, userId: number) {
  const left = text ? (JSON.parse(text) as { userId: number; cursor: number; seen: number[] }) : undefined;
  return left?.userId === userId ? left : undefined;
}

let kept = window.webchatDesktop?.kept;
let catchUpRounds = 0;
const MAX_CATCH_UP_ROUNDS = 10;
const pagedTo = new Map<number, number>();
const fetched = new Map<number, MessageDTO[]>();
const restLoading = new Map<number, Promise<void>>();
const LATE_COMMIT_MS = 10 * 60_000;
const MAX_REACTION_PAGES = 10;
let onSignedOut: () => void = () => undefined;
const cleanups: Array<() => void> = [];
let generation = 0;
let begin: (() => Promise<void>) | null = null;
let begun = Promise.resolve();
let unsavedStart: Omit<StoredStart, 'me'> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const SAVE_EVERY_MS = 2000;

function lookupFrom(users: UserDTO[]): KeyLookup {
  const byId = new Map(users.map((u) => [u.id, u.keys]));
  return (userId) => (userId === meId ? keyring.myKeys() : (byId.get(userId) ?? null));
}

export const currentLookup = () => lookupFrom(Object.values(store.get().users));

const openConversations = async (list: ConversationDTO[], keysOf: KeyLookup, projects: ProjectDTO[]): Promise<ChatConversation[]> =>
  Promise.all((await keyring.noteMembers(list, projects, keysOf)).map(async (c) => ({ ...c, lastMessage: c.lastMessage ? await keyring.open(c.lastMessage, c, keysOf) : null })));

const readers = (c?: ChatConversation) => c && JSON.stringify([c.keyId, c.needsNewKey, c.members.map((m) => m.userId)]);

/** A chat's new key or members can open messages that did not open before. */
export async function reopen(chats: ChatConversation[]) {
  if (!chats.length) return;
  const run = generation;
  const found = await keyring.reopen(Object.fromEntries(chats.map((c) => [c.id, c])), currentLookup());
  if (run === generation) for (const message of found) actions.addMessage(message, false);
}

export function openDocs(list: DocDTO[], conversations: ChatConversation[], keysOf: KeyLookup): Promise<ChatDoc[]> {
  const byId = new Map(conversations.map((c) => [c.id, c]));
  return Promise.all(
    list
      .filter((d) => byId.has(d.conversationId))
      .map(async (d) => {
        const chat = byId.get(d.conversationId)!;
        const title = d.title && (await keyring.openDoc({ ...d.title, docId: d.id, section: 'title' }, chat, keysOf));
        return { ...d, name: title ? title.text || 'Untitled doc' : 'Doc that could not be decrypted', board: chat.general ? title?.board : undefined, repo: title?.repo, context: (chat.general && title?.context) || undefined };
      }),
  );
}

export function setEditing(section: typeof editing) {
  editing = section;
}

function syncInterval(): number {
  // Safari gets no push while the user looks (D-047), so its tab checks in as often as one without push.
  if (attention.isAttentive()) return pushActiveHere && !showsEveryPush(pushEndpoint) ? 15_000 : 3_000;
  return pushActiveHere ? 60_000 : 10_000;
}

let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight = false;
let again = false;
let failures = 0;

function schedule(delay: number) {
  clearTimeout(timer);
  if (running) timer = setTimeout(() => void syncNow(), delay);
}

export async function syncNow(): Promise<void> {
  if (!running) return;
  if (inFlight) {
    again = true;
    return;
  }
  inFlight = true;
  clearTimeout(timer);
  try {
    if (begin) return await begin();
    const since = localEditCount();
    const result = await api.sync({ cursor, stamp, attentive: attention.isAttentive(), tabId, endpoint: pushEndpoint, editing });
    onAnswer();
    if (result.changed && !(await applyChanges(result, since))) {
      again = true;
      return;
    }
    sendOwedReads();
    stamp = result.stamp;
    cursor = Math.max(cursor, result.cursor);
    if (result.changed && result.more && catchUpRounds < MAX_CATCH_UP_ROUNDS) {
      catchUpRounds++;
      again = true;
    } else {
      catchUpRounds = 0;
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      void sessionExpired();
      return;
    }
    failures++;
    actions.setConnected(false);
  } finally {
    inFlight = false;
    if (again) {
      again = false;
      void syncNow();
    } else {
      schedule(failures ? Math.min(30_000, 1000 * 2 ** failures) : syncInterval());
    }
  }
}

function onAnswer() {
  const { activeId } = store.get();
  if (failures > 0 && activeId !== null) void loadChat(activeId);
  failures = 0;
  actions.setConnected(true);
}

const marksOf = async (users: UserDTO[]) => ({ keyWarnings: await keyring.checkKeys(users), verified: await keyring.verifiedOf(users) });

export async function checkKeys(): Promise<void> {
  const { users } = store.get();
  const judged = await keyring.checkOwners(Object.values(users));
  const marks = await marksOf(judged);
  if (store.get().users !== users) return checkKeys();
  actions.setKeyMarks(marks, judged);
}

async function applyChanges(result: Extract<SyncResponse, { changed: true }>, since: number): Promise<boolean> {
  const users = await keyring.checkOwners(result.users);
  const keysOf = lookupFrom(users);
  const marks = await marksOf(users);
  const conversations = await openConversations(result.conversations, keysOf, result.projects);
  const byId = new Map(conversations.map((c) => [c.id, c]));
  const messages = await Promise.all(
    result.messages.filter((m) => byId.has(m.conversationId)).map((m) => keyring.open(m, byId.get(m.conversationId)!, keysOf)),
  );
  const docs = await openDocs(result.docs, conversations, keysOf);
  if (!running) return false;

  const before = store.get();
  if (!actions.applySync(users, result.projects, conversations, messages, docs, since, marks)) return false;
  messages.forEach(keepArrived);
  settle(messages);
  unsavedStart = { users: result.users, projects: result.projects, conversations: result.conversations, docs: result.docs };
  saveTimer ??= setTimeout(saveStart, SAVE_EVERY_MS);
  for (const c of conversations) {
    const rows = result.messages.filter((m) => m.conversationId === c.id);
    if (rows.length > 0 && pagedTo.has(c.id) && !agentOf(before, c)) keystore.addHistory(meId, c.id, 1, rows).catch(() => undefined);
  }
  const fresh = messages.filter((m) => !seen.has(m.id));
  for (const m of fresh) seen.add(m.id);
  for (const message of fresh) if (shouldAlert(message, byId.get(message.conversationId)!)) onIncoming(message);
  const pullRuns = ['done', 'merged', 'closed', 'reverted'];
  if (fresh.some((m) => m.id > alertFloor && pullRuns.includes(m.run?.kind ?? ''))) void refreshGithub(true);

  const open = before.activeId === null ? undefined : before.conversations[before.activeId];
  if (open && !byId.has(open.id)) {
    actions.addToast({ conversationId: null, title: chatTitle(open, before), body: 'It was deleted, or you were removed.' });
  }
  const read = before.docOpen === null ? undefined : docOf(before, before.docOpen);
  if (read && !docs.some((d) => d.id === read.id)) actions.addToast({ conversationId: null, title: read.name, body: 'It was deleted, or you were removed.' });
  if (Object.keys(before.conversations).some((id) => !byId.has(Number(id)))) dropGoneHistory();

  for (const c of conversations) if (c.keyId && (c.needsNewKey || (keyring.hasOldKey(c) && agentOf(store.get(), c)))) replaceChatKey(c.id).catch(() => undefined);
  await reopen(conversations.filter((c) => readers(c) !== readers(before.conversations[c.id])));
  return true;
}

export function shouldAlert(message: ChatMessage, conversation: ChatConversation): boolean {
  if (message.senderId === meId || message.kind === 'reaction' || message.kind === 'events' || message.kind === 'sync' || message.security === 'plain') return false;
  if (message.board && message.board.kind !== 'proposal') return false;
  const readUpTo = conversation.members.find((m) => m.userId === meId)?.lastReadId ?? 0;
  return message.id > alertFloor && message.id > readUpTo;
}

async function alertMissedUrgent({ urgent, cursor: upTo }: BootstrapDTO, keysOf: KeyLookup, run: number) {
  const current = (ids: number[]) => ids.filter((id) => id > upTo || urgent.some((m) => m.id === id));
  const dismissed = new Set(await keystore.changeShared('dismissed', meId, current).catch(() => undefined));
  const { conversations } = store.get();
  const missed = await Promise.all(
    urgent
      .filter((m) => conversations[m.conversationId] && !dismissed.has(m.id))
      .map((m) => keyring.open(m, conversations[m.conversationId]!, keysOf)),
  );
  if (run !== generation) return;
  for (const message of missed) if (message.security === 'encrypted') onIncoming(message);
}

export function dismissUrgent(message: ChatMessage) {
  actions.clearUrgent(message.conversationId, message.id);
  keystore.changeShared('dismissed', meId, (ids) => [...ids, message.id]).catch(() => undefined);
}

async function applyStart(answer: Promise<BootstrapDTO>): Promise<BootstrapDTO | undefined> {
  const since = localEditCount();
  const data = await answer;
  if (data.me.id !== meId) throw new ApiError(401, 'Sign in first.');
  if (await applyChanges({ ...data, changed: true, messages: [], more: false }, since)) return data;
}

export async function reloadAll() {
  while (!(await applyStart(api.bootstrap())) && running);
}

function saveStart() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const { me } = store.get();
  if (me && unsavedStart) keystore.setStart({ me, ...unsavedStart }).catch(() => undefined);
  unsavedStart = null;
}

const RECENT_CHATS = 8;

export type StartResult = { status: 'ready' } | { status: 'locked'; me: UserDTO } | { status: 'stale' };

export async function startChat(signedOut: () => void, hasAccount?: () => void): Promise<StartResult> {
  const run = ++generation;
  teardown();
  onSignedOut = signedOut;
  if (signOutOwed()) {
    await endSession();
    void finishSignOut().catch(() => undefined);
    return { status: 'stale' };
  }
  const answer = api.bootstrap();
  answer.catch(() => undefined);
  const saved = await keystore.getStart().catch(() => undefined);
  const data = saved && (await keyring.load(saved.me.id)) ? saved : await answer;
  if (run !== generation) return { status: 'stale' };
  setTabUser(data.me.id);
  hasAccount?.();
  if (!(await keyring.load(data.me.id))) return { status: 'locked', me: data.me };

  meId = data.me.id;
  const users = await keyring.checkOwners(data.users);
  const keysOf = lookupFrom(users);
  const marks = await marksOf(users);
  const conversations = await openConversations(data.conversations, keysOf, data.projects);
  const docs = await openDocs(data.docs, conversations, keysOf);
  const docsSeen = (await keystore.getShared('docs-seen').catch(() => undefined)) ?? {};
  if (run !== generation) return { status: 'stale' };

  actions.bootstrap({ me: data.me, users, projects: data.projects, conversations, docs, docsSeen });
  actions.setKeyMarks(marks, users);
  const left = handedOver(kept, data.me.id);
  kept = undefined;
  cursor = left?.cursor ?? 0;
  for (const id of left?.seen ?? []) seen.add(id);
  let request: Promise<BootstrapDTO> | undefined = answer;
  begun = new Promise((resolve) => {
    begin = async () => {
      const asked = request ?? api.bootstrap();
      request = undefined;
      const first = await applyStart(asked);
      onAnswer();
      again ||= !first;
      if (!first || run !== generation) return;
      begin = null;
      cursor = alertFloor = left?.cursor ?? first.cursor;
      stamp = left ? '' : first.stamp;
      actions.setMe(first.me);
      saveStart();
      if (!left) void alertMissedUrgent(first, currentLookup(), run);
      resolve();
    };
  });
  running = true;

  const onAway = () => {
    sendAwayBeacon();
    if (left || !begin) window.webchatDesktop?.keep?.(handOver(meId, cursor, seen));
  };
  window.addEventListener('pagehide', onAway);
  window.addEventListener('online', syncNow);
  cleanups.push(
    () => window.removeEventListener('pagehide', onAway),
    () => window.removeEventListener('online', syncNow),
    store.subscribe(syncAlerts),
    followRings(() => void syncNow()),
    warnWhileSending(),
    holdReloadWhile(() => {
      const state = store.get();
      return state.urgent.length > 0 || Object.keys(state.pending).length > 0 || editing !== null;
    }),
    setReloadTarget(() => reloadPath(store.get())),
    attention.subscribe(() => {
      void syncNow();
      markViewed();
      if (!attention.isAttentive()) saveStart();
    }),
  );

  if ('serviceWorker' in navigator) {
    const onWorkerMessage = (event: MessageEvent<WorkerToPageMessage>) => {
      if (event.data?.type === 'open-conversation') void openConversation(event.data.conversationId);
      if (event.data?.type === 'push') void (event.data.payload.kind === 'github' ? refreshGithub() : syncNow());
      if (event.data?.type === 'subscription-changed') void syncPushSubscription().then(refreshPushState).then(() => syncNow());
    };
    navigator.serviceWorker.addEventListener('message', onWorkerMessage);
    cleanups.push(() => navigator.serviceWorker.removeEventListener('message', onWorkerMessage));
  }

  void syncNow();
  const opening = openLinked().catch(() => undefined);
  void begun.then(async () => {
    void syncPushSubscription()
      .then(refreshPushState)
      .then(() => syncNow());
    if (oldIos) void api.bark().then(actions.setBark, () => undefined);
    void api.config().then(({ files }) => actions.setFiles(files), () => undefined);
    cleanups.push(startGithub(() => pushActiveHere));

    await opening;
    await openLinked(true).catch(() => undefined);
    const chats = agentChats(store.get());
    if (run === generation) dropGoneHistory();
    await Promise.all(chats.map((chat) => loadFirst(chat.id).catch(() => undefined)));
    await restoreUnsent(run);
    await Promise.all(chats.map((chat) => loadRest(chat.id, run).catch(() => undefined)));
    const people = Object.values(store.get().conversations).filter((c) => !agentOf(store.get(), c));
    for (const { id } of people.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT_CHATS)) {
      if (run === generation) await loadFirst(id).catch(() => undefined);
    }
  });
  return { status: 'ready' };
}

async function openLinked(synced = false) {
  const query = new URLSearchParams(location.search);
  const requested = Number(query.get('chat'));
  let opening: Promise<void> | undefined;
  if (requested && (synced || store.get().conversations[requested])) {
    history.replaceState(null, '', '/');
    opening = openConversation(requested);
  }
  const doc = query.get('doc');
  if (doc && docOf(store.get(), doc)) {
    history.replaceState(null, '', '/');
    actions.setDocOpen(doc);
  }
  const board = Number(query.get('board'));
  if (board && store.get().projects[board]) {
    history.replaceState(null, '', '/');
    actions.setBoardOpen(board, query.get('card'));
  }
  const agents = query.get('agents');
  if (agents !== null) {
    history.replaceState(null, '', '/');
    actions.setAgentsOpen(true, agents || null);
  }
  await opening;
}

window.webchatDesktop?.onLeave?.(async () => {
  await syncNow();
  while (inFlight) await new Promise((resolve) => setTimeout(resolve, 50));
  if (running && failures === 0 && !pageHolds()) window.webchatDesktop?.mayGo?.();
});

function warnWhileSending(): () => void {
  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (tabUserGone()) return;
    event.preventDefault();
    // For older browsers, such as Chrome before 119.
    event.returnValue = true;
  };
  // Listening only while needed: some browsers keep a page that listens out of the back/forward cache.
  let listening = false;
  const unsubscribe = store.subscribe(() => {
    const sending = Object.values(store.get().pending).includes('sending');
    if (sending === listening) return;
    listening = sending;
    if (sending) window.addEventListener('beforeunload', onBeforeUnload);
    else window.removeEventListener('beforeunload', onBeforeUnload);
  });
  return () => {
    unsubscribe();
    window.removeEventListener('beforeunload', onBeforeUnload);
  };
}

async function openTabs(): Promise<Set<string>> {
  const held = (await navigator.locks?.query().catch(() => undefined))?.held ?? [];
  return new Set(held.flatMap((lock) => (lock.name?.startsWith(TAB_LOCK) ? [lock.name.slice(TAB_LOCK.length)] : [])));
}

async function restoreUnsent(run: number) {
  const sentHere = new Set(unsent.keys());
  const [entries, open] = await Promise.all([keystore.getUnsent().catch((): StoredUnsent[] => []), openTabs()]);
  const byChat = new Map<number, StoredUnsent[]>();
  for (const entry of entries) {
    if (entry.userId !== meId || (entry.tabId !== tabId && open.has(entry.tabId))) continue;
    if (!store.get().conversations[entry.conversationId]) {
      keystore.deleteUnsent(entry.clientId).catch(() => undefined);
      continue;
    }
    byChat.set(entry.conversationId, [...(byChat.get(entry.conversationId) ?? []), entry]);
  }
  for (const [conversationId, list] of byChat) {
    await loadFirst(conversationId).catch(() => actions.setHistory(conversationId, [], false));
    const conversation = store.get().conversations[conversationId];
    if (run !== generation || !conversation) return;
    const settled = new Set(store.get().messages[conversationId]?.flatMap((m) => (m.id > 0 && m.senderId === meId ? [m.clientId] : [])));
    const left = list.filter((entry) => !settled.has(entry.clientId) && !sentHere.has(entry.clientId));
    for (const entry of list) if (settled.has(entry.clientId)) keystore.deleteUnsent(entry.clientId).catch(() => undefined);
    for (const entry of left) {
      rememberUnsent({ ...entry, tabId });
      actions.addSending(unsentMessage(entry));
      actions.setPending(entry.clientId, 'failed');
    }
    if (left.length > 0) {
      const body = left.length === 1 ? 'A message you wrote was not sent.' : `${left.length} messages you wrote were not sent.`;
      actions.addToast({ conversationId, title: chatTitle(conversation), body });
    }
  }
}

export const tooLong = (text: string, limit: number = LIMITS.messageLength, to = 'send in one message') => (text.length > limit ? `This is ${(text.length - limit).toLocaleString('en')} characters too long to ${to}.` : undefined);

export async function keptDraft(name: number | string) {
  const draft = await keystore.getDraft(name).catch(() => undefined);
  return draft?.userId === meId ? draft : undefined;
}
export const loadDraft = async (name: number | string) => (await keptDraft(name))?.text ?? '';

export function saveDraft(name: number | string, text: string, base?: string) {
  const write = text.trim() ? keystore.setDraft(name, { userId: meId, text, ...(base !== undefined && { base }) }) : keystore.deleteDraft(name);
  write.catch(() => undefined);
}

export async function refreshPushState() {
  const state = await getPushState();
  pushActiveHere = state.subscribed;
  pushEndpoint = state.endpoint;
  actions.setPush(state);
  return state;
}

export function previewText(message: ChatMessage): string {
  if (message.security === 'failed') return 'Encrypted message. Open the chat to read it.';
  if (message.security === 'plain') return `Not encrypted: ${message.text}`;
  if (message.github) return message.text;
  return previewOf(message);
}

const viewedChats = (state: State) => {
  if (state.botsOpen) return agentChats(state).flatMap((c) => (sessionUnread(state, c) ? [] : [c.id]));
  return state.agentsOpen ? agentChats(state).map((c) => c.id) : state.activeId === null ? [] : [state.activeId];
};

const markViewed = () => {
  if (attention.isAttentive()) viewedChats(store.get()).forEach(markRead);
};

export function onIncoming(message: ChatMessage) {
  const state = store.get();
  if (attention.isAttentive() && viewedChats(state).includes(message.conversationId)) {
    markRead(message.conversationId);
    return;
  }
  if (message.run?.kind === 'progress' || message.permit?.kind === 'settled' || message.setupState || message.sessionList || message.fileList || message.changeList || message.patch || message.workspaces) return;
  if (message.security === 'failed') return;

  const conversation = state.conversations[message.conversationId];
  if (!conversation || (conversation.muted && !message.urgent)) return;
  const sender = senderName(state.users, message.senderId);
  const isGroup = conversation.type !== 'direct';
  const title = isGroup ? chatTitle(conversation) : sender;
  const body = isGroup ? `${sender}: ${previewText(message)}` : previewText(message);

  if (message.urgent) actions.addUrgent(message);
  else sound.message();

  if (attention.isAttentive()) {
    if (!message.urgent) actions.addToast({ conversationId: message.conversationId, title, body, preview: true });
  } else if (!pushActiveHere) {
    void showLocalNotification(
      message.urgent ? `URGENT from ${title}` : title,
      body,
      message.urgent ? `urgent-${message.id}` : `chat-${message.conversationId}`,
      message.urgent,
      { conversationId: message.conversationId },
    );
  }
}

let lastAlertState = '';

function syncAlerts() {
  const state = store.get();
  const unread = Object.values(state.conversations).reduce((sum, c) => sum + loudUnread(c), 0);
  const first = state.urgent[0];
  const urgentFrom = first ? senderName(state.users, first.senderId) : null;
  const key = `${unread}|${urgentFrom}`;
  if (key === lastAlertState) return;
  lastAlertState = key;
  showUnreadInTab(unread, urgentFrom);
  if (urgentFrom) sound.startRinging();
  else sound.stopRinging();
}

export function markRead(conversationId: number) {
  const state = store.get();
  const conversation = state.conversations[conversationId];
  const newest = conversation?.lastMessage;
  const meId = state.me?.id;
  const failed = state.historyComplete[conversationId] === false && !pagedTo.has(conversationId);
  if (!conversation || !newest || meId === undefined || !state.messages[conversationId] || failed) return;
  actions.clearUrgent(conversationId, newest.id);
  const mine = conversation.members.find((m) => m.userId === meId);
  if (conversation.unread === 0 && mine && mine.lastReadId >= newest.id) return;
  actions.setUnread(conversationId, 0);
  actions.applyReceipt({
    conversationId,
    userId: meId,
    lastDeliveredId: Math.max(mine?.lastDeliveredId ?? 0, newest.id),
    lastReadId: newest.id,
  });
  sendRead(conversationId, newest.id);
}

const owedReads = new Map<number, number>();

function sendRead(conversationId: number, upTo: number) {
  const run = generation;
  api.markRead(conversationId, upTo).catch((error: unknown) => {
    console.warn('Could not mark read', error);
    const refused = error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429;
    if (run === generation && !refused) owedReads.set(conversationId, Math.max(upTo, owedReads.get(conversationId) ?? 0));
  });
}

function sendOwedReads() {
  const owed = [...owedReads];
  owedReads.clear();
  for (const [id, upTo] of owed) {
    const newest = store.get().conversations[id]?.lastMessage;
    if (!newest) continue;
    if (newest.id <= upTo) actions.setUnread(id, 0);
    sendRead(id, upTo);
  }
}

export async function openConversation(conversationId: number) {
  if (!store.get().conversations[conversationId]) await reloadAll().catch(() => undefined);
  const conversation = store.get().conversations[conversationId];
  if (!conversation) {
    actions.addToast({ conversationId: null, title: 'Chat not available', body: 'It was deleted, or you were removed.' });
    return;
  }
  actions.setTab(conversation.type === 'channel' ? 'projects' : 'chats');
  const agent = agentOf(store.get(), conversation);
  const note = agent && conversation.lastMessage?.bot;
  if (note) return actions.openBots('bot' in note && typeof note.bot === 'string' ? note.bot : 'day');
  if (!agent) actions.setActive(conversationId);
  else actions.setAgentsOpen(true);
  await loadChat(conversationId);
  const now = store.get();
  const list = now.messages[conversationId] ?? [];
  if (!agent || !now.agentsOpen || now.agentThread !== null) return;
  const thread = list.at(-1)?.ask ? undefined : threadsOf(list, meId, agent.id, now.pending)[0];
  const card = thread && threadCard(thread, now.docs, now.conversations);
  if (card) actions.setBoardOpen(card.projectId, card.section);
  else actions.setAgentsOpen(true, thread?.root ?? null);
}

export async function loadChat(conversationId: number) {
  const conversation = store.get().conversations[conversationId];
  if (conversation) {
    try {
      await loadFirst(conversationId);
    } catch {
      const shown = store.get().messages[conversationId]?.length;
      actions.setHistory(conversationId, [], false);
      if (!shown) actions.addToast({ conversationId: null, title: chatTitle(conversation), body: 'Could not load the messages. Try again.' });
    }
  }
  markViewed();
}

const firstPages = new Map<number, Promise<void>>();

export async function loadFirst(conversationId: number) {
  if (!firstPages.has(conversationId)) {
    const { messages, historyComplete } = store.get();
    if (messages[conversationId] && (pagedTo.has(conversationId) || historyComplete[conversationId])) return;
    const saved = showSaved(conversationId);
    firstPages.set(conversationId, loadOlder(conversationId).finally(() => saved).finally(() => firstPages.delete(conversationId)));
  }
  await firstPages.get(conversationId);
}

async function showSaved(conversationId: number) {
  const conversation = store.get().conversations[conversationId];
  if (!conversation || agentOf(store.get(), conversation) || store.get().messages[conversationId]) return;
  const rows = (await keystore.getHistory(meId, conversationId).catch((): MessageDTO[] => [])).slice(-LIMITS.pageSize);
  const page = await openAll(rows, conversation);
  if (!store.get().conversations[conversationId] || store.get().messages[conversationId] || !page.some(isShown)) return;
  actions.setHistory(conversationId, page, false);
}

const isShown = (m: ChatMessage) => m.kind !== 'reaction' && m.kind !== 'sync';

async function openAll(rows: MessageDTO[], conversation: ChatConversation): Promise<ChatMessage[]> {
  const open = () => {
    const keysOf = currentLookup();
    const current = store.get().conversations[conversation.id] ?? conversation;
    return Promise.all(rows.map((m) => keyring.open(m, current, keysOf)));
  };
  const newKey = replacing.get(conversation.id);
  const page = await open();
  if (!newKey || page.every((m) => m.security !== 'failed')) return page;
  await newKey.catch(() => undefined);
  return open();
}

const arrivedMeanwhile = new Map<number, ChatMessage[]>();

const keepArrived = (message: ChatMessage) => void arrivedMeanwhile.get(message.conversationId)?.push(message);

export async function loadOlder(conversationId: number, long = false) {
  const conversation = store.get().conversations[conversationId];
  if (!conversation || store.get().historyComplete[conversationId]) return;
  if (!store.get().messages[conversationId]) {
    pagedTo.delete(conversationId);
    fetched.delete(conversationId);
    arrivedMeanwhile.set(conversationId, []);
  } else arrivedMeanwhile.delete(conversationId);
  for (let pages = 0; pages < MAX_REACTION_PAGES; pages++) {
    const before = pagedTo.get(conversationId);
    let raw: MessageDTO[] = await api.messages(conversationId, before, { long });
    await begun;
    const newest = store.get().conversations[conversationId]?.lastMessage?.id ?? 0;
    if (before === undefined && newest > (raw.at(-1)?.id ?? 0)) raw = await api.messages(conversationId, before, { long });
    if (raw.length > 0) pagedTo.set(conversationId, raw[0]!.id);
    if (agentOf(store.get(), conversation)) {
      const newer = fetched.get(conversationId) ?? [];
      fetched.set(conversationId, [...raw.filter((m) => m.id < (newer[0]?.id ?? Infinity)), ...newer]);
    } else if (before === undefined && !store.get().users[otherMemberId(conversation, meId)!]?.unconfirmed) keystore.addHistory(meId, conversationId, 0, raw).catch(() => undefined);
    const page = await openAll(raw, conversation);
    const complete = raw.length < (long ? LIMITS.longPageSize : LIMITS.pageSize);
    actions.setHistory(conversationId, page, complete, before === undefined ? raw.at(-1)?.id : 0);
    const arrived = arrivedMeanwhile.get(conversationId)?.filter((m) => !raw.some((r) => r.id === m.id));
    arrivedMeanwhile.delete(conversationId);
    if (arrived?.length) actions.addMessages(conversationId, arrived);
    settle(page);
    if (complete || page.some(isShown)) return;
  }
}

export async function loadBack(conversationId: number, to: number) {
  await loadFirst(conversationId);
  const more = ({ conversations, historyComplete, messages }: State) => conversations[conversationId] && !historyComplete[conversationId] && (messages[conversationId]?.[0]?.id ?? 0) > to;
  while (more(store.get())) await loadOlder(conversationId, true);
}

const dropGoneHistory = () => void keystore.keepHistory(meId, Object.keys(store.get().conversations).map(Number)).catch(() => undefined);

const idsOf = (rows: MessageDTO[]) => JSON.stringify(rows.map((m) => [m.id, m.clientId]));

export function loadRest(id: number, run = generation): Promise<void> {
  const active = restLoading.get(id);
  if (active) return active;
  const task = pageRest(id, run).finally(() => {
    if (restLoading.get(id) === task) restLoading.delete(id);
  });
  restLoading.set(id, task);
  return task;
}

async function pageRest(id: number, run: number) {
  const listed = () => run === generation && !!store.get().conversations[id];
  const more = () => listed() && !store.get().historyComplete[id];
  if (!more() && !fetched.has(id)) return;
  const userId = meId;
  const saved = await keystore.getHistory(userId, id).catch((): MessageDTO[] => []);
  const newestSaved = saved.at(-1)?.id ?? 0;
  const save = (after: number, rows: MessageDTO[]) => keystore.addHistory(userId, id, after, rows).catch(() => undefined);

  while (more() && (fetched.get(id)?.[0]?.id ?? Infinity) > newestSaved) await loadOlder(id, true);
  let after = 0;
  if (more()) {
    const rows = fetched.get(id)!;
    const oldest = rows[0]!.id;
    if (idsOf(rows.filter((m) => m.id <= newestSaved)) === idsOf(saved.filter((m) => m.id >= oldest))) {
      const older = await openAll(saved.filter((m) => m.id < oldest), store.get().conversations[id]!);
      if (listed()) {
        actions.setHistory(id, older, true);
        settle(older);
      }
      after = newestSaved;
    } else {
      await save(0, []);
      while (more()) await loadOlder(id, true);
    }
  }
  if (!listed()) return;
  const rows = fetched.get(id) ?? [];
  fetched.delete(id);
  const settledBy = (rows.at(-1)?.createdAt ?? 0) - LATE_COMMIT_MS;
  await save(after, rows.slice(0, rows.findIndex((m) => m.createdAt > settledBy)));
}

const stepsPagedTo = new Map<number, number>();
const stepsLoading = new Map<number, Promise<void>>();

export async function loadSteps(conversationId: number, since: number): Promise<void> {
  const running = stepsLoading.get(conversationId);
  if (running) return running.then(() => loadSteps(conversationId, since));
  const load = pageSteps(conversationId, since).finally(() => stepsLoading.delete(conversationId));
  stepsLoading.set(conversationId, load);
  return load;
}

async function pageSteps(conversationId: number, since: number) {
  const conversation = store.get().conversations[conversationId];
  while (conversation && (stepsPagedTo.get(conversationId) ?? Infinity) > since) {
    const raw: MessageDTO[] = await api.messages(conversationId, stepsPagedTo.get(conversationId), { events: true });
    actions.addMessages(conversationId, await openAll(raw, conversation));
    stepsPagedTo.set(conversationId, raw.length < LIMITS.pageSize ? 0 : raw[0]!.id);
  }
}

export async function adoptConversation(dto: ConversationDTO, created?: { id: number; keyId: string; key: CryptoKey }) {
  if (created && dto.id === created.id && dto.keyId === created.keyId) await keyring.remember(dto.id, created.keyId, created.key);
  const [conversation] = await openConversations([dto], currentLookup(), Object.values(store.get().projects));
  actions.upsertConversation(conversation!);
  await reopen([conversation!]);
  return dto.id;
}

export function keyRecipient(id: number) {
  const user = store.get().users[id];
  return id === meId
    ? { id, name: 'You', keys: keyring.myKeys() }
    : { id, name: user?.displayName ?? 'Someone', keys: user?.keys ?? null };
}

export async function firstChatKey(members: Array<{ id: number; name: string; keys: PublicKeysDTO | null }>, chat: Pick<ConversationDTO, 'type' | 'projectId'>) {
  const { id } = await api.reserveConversationId();
  const refused = !Number.isInteger(id) || !(await keyring.claim({ id, ...chat, members: members.map((m) => ({ userId: m.id })) }));
  const { input, key } = await keyring.createChatKey({ id, type: chat.type, refused }, members);
  await keyring.remember(id, input.keyId, key);
  return { ...input, conversationId: id };
}

export function asMade(chat: ConversationDTO, { conversationId }: FirstChatKeyInput) {
  if (chat.id !== conversationId) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
  return chat;
}

export async function startDirectChat(userId: number): Promise<number> {
  const state = store.get();
  const existing = Object.values(state.conversations).find(
    (c) => c.type === 'direct' && c.members.some((m) => m.userId === userId),
  );
  if (existing) return existing.id;
  const other = state.users[userId];
  if (!other) throw new Error('Person not found.');
  const members = [
    { id: meId, name: 'You', keys: keyring.myKeys() },
    { id: other.id, name: other.displayName, keys: other.keys },
  ];
  const input = await firstChatKey(members, { type: 'direct', projectId: null });
  const opened = await api.openDirect(userId, input);
  if (opened.type !== 'direct' || !opened.members.some((m) => m.userId === userId)) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
  return adoptConversation(opened);
}

export async function startGroupChat(title: string, memberIds: number[]): Promise<number> {
  const state = store.get();
  const members = [
    { id: meId, name: 'You', keys: keyring.myKeys() },
    ...memberIds.map((id) => ({ id, name: state.users[id]?.displayName ?? 'Someone', keys: state.users[id]?.keys ?? null })),
  ];
  const key = await firstChatKey(members, { type: 'group', projectId: null });
  return adoptConversation(asMade(await api.createGroup(title, memberIds, key), key));
}

const replacing = new Map<number, Promise<void>>();

function replaceChatKey(conversationId: number, byHand = false): Promise<void> {
  let pending = replacing.get(conversationId);
  if (!pending) {
    pending = (async () => {
      const conversation = store.get().conversations[conversationId];
      if (!conversation) return;
      const { type, keyId, needsNewKey, keyByHand, refused } = conversation;
      if (!byHand && type !== 'direct' && !refused && (keyByHand || !needsNewKey)) {
        throw new EncryptionUnavailableError(`${chatTitle(conversation)} needs a new key first. Open it and check who gets the key.`);
      }
      const members = conversation.members.map((m) => keyRecipient(m.userId));
      try {
        if (keyId) {
          const { input, key } = await keyring.rotateChatKey(conversation, currentLookup(), members, () => api.copyOfOther(conversationId, keyId));
          await adoptConversation(await api.replaceChatKey(conversationId, input), { id: conversationId, keyId: input.keyId, key });
        } else {
          const { input, key } = await keyring.createChatKey(conversation, members);
          await adoptConversation(await api.setChatKey(conversationId, input), { id: conversationId, keyId: input.keyId, key });
        }
      } catch (error) {
        if (!(error instanceof ApiError && ['stale_key', 'has_key', 'stale_group'].includes(error.code ?? ''))) throw error;
        await reloadAll();
      }
    })().finally(() => replacing.delete(conversationId));
    replacing.set(conversationId, pending);
  }
  return pending;
}

export const makeNewKey = (conversationId: number) => replaceChatKey(conversationId, true);

export async function ensureChatKey(conversationId: number, retried = false): Promise<{ key: CryptoKey; keyId: string }> {
  const conversation = store.get().conversations[conversationId];
  if (!conversation) throw new Error('Chat not found.');
  if (conversation.keyId && !conversation.needsNewKey) {
    try {
      const key = await keyring.sealingKey(conversation, currentLookup());
      if (!key) throw new EncryptionUnavailableError('This chat has no key for you. Reload the page.');
      if (!keyring.hasOldKey(conversation)) return { key, keyId: conversation.keyId };
    } catch (error) {
      if (retried || !(error instanceof OldKeyCopyError)) throw error;
      if (error instanceof LeftKeyError) {
        await reloadAll();
        if (!store.get().conversations[conversationId]?.needsNewKey) return ensureChatKey(conversationId, true);
      }
    }
  }
  if (retried) throw new EncryptionUnavailableError("This chat's new key is not ready yet. Try again.");
  try {
    await replaceChatKey(conversationId);
  } catch (error) {
    if (error instanceof EncryptionUnavailableError || store.get().conversations[conversationId]?.keyId === conversation.keyId) throw error;
  }
  return ensureChatKey(conversationId, true);
}

export async function withChatKey<T>(conversationId: number, work: (key: CryptoKey, keyId: string) => Promise<T>, retried = false): Promise<T> {
  const { key, keyId } = await ensureChatKey(conversationId);
  try {
    return await work(key, keyId);
  } catch (error) {
    if (retried || !(error instanceof ApiError && (error.code === 'stale_key' || error.code === 'needs_new_key'))) throw error;
    await reloadAll();
    return withChatKey(conversationId, work, true);
  }
}

const sealAndSend = (
  conversationId: number,
  meta: { urgent: boolean; clientId: string; kind: NonNullable<SendMessageInput['kind']> },
  content: MessageContent,
) =>
  withChatKey(conversationId, async (key, keyId) => {
    const envelope = await keyring.seal(key, keyId, { conversationId, ...meta }, content);
    const message = await api.sendMessage(conversationId, { envelope, ...meta, fileId: content.file?.id, fileIds: content.prompt && 'files' in content.prompt ? content.prompt.files?.map((f) => f.id) : undefined });
    keyring.rememberContent(message.id, { conversationId, senderId: meId, ...meta }, envelope, content);
    const state = store.get();
    if (state.conversations[conversationId]?.members.some((m) => state.users[m.userId]?.agentOwner === meId)) window.webchatDesktop?.deliver?.(message).catch(() => undefined);
    return { id: message.id, createdAt: message.createdAt, envelope };
  });

export const quoteOf = (message: ChatMessage): QuotedMessage => ({
  id: message.id,
  senderId: message.senderId ?? 0,
  text: message.text.slice(0, LIMITS.quoteLength),
});

export function sendMessage(conversationId: number, body: string, urgent: boolean, replyTo: QuotedMessage | null = null, prompt?: PromptDTO) {
  const text = body.trim();
  if (!text) return Promise.resolve();
  return sendContent(conversationId, { text, ...(replyTo && { replyTo }), ...(prompt && { prompt }) }, urgent);
}

async function fromAgent(method: string, params: unknown) {
  if (method === 'self') return rememberAppAgent(Number((params as { id?: unknown } | null)?.id));
  if (!running || method === 'closed') return actions.live(null);
  if (method === 'live') {
    const live = readLive(params);
    if (live && store.get().conversations[live.chat]) actions.live(live);
    return;
  }
  const raw = method === 'message' ? readMessage((params as { message?: unknown } | null)?.message) : undefined;
  const conversation = raw && store.get().conversations[raw.conversationId];
  if (!conversation) return;
  const message = await keyring.open(raw, conversation, currentLookup());
  if (!running) return;
  keepArrived(message);
  if (message.kind === 'message') actions.addMessage(message, false);
  else if (store.get().messages[message.conversationId]) actions.addMessages(message.conversationId, [message]);
  const { prompt } = message;
  if (prompt?.kind === 'answer' || prompt?.kind === 'failed') actions.live({ chat: message.conversationId, to: prompt.to }, true);
  if (seen.has(message.id)) return;
  seen.add(message.id);
  if (shouldAlert(message, conversation)) onIncoming(message);
}
window.webchatDesktop?.onAgent?.((method, params) => void fromAgent(method, params));

function unsentMessage(entry: StoredUnsent): ChatMessage {
  return {
    id: -entry.createdAt,
    conversationId: entry.conversationId,
    senderId: entry.userId,
    kind: 'message',
    body: '',
    envelope: null,
    urgent: entry.urgent,
    createdAt: entry.createdAt,
    clientId: entry.clientId,
    text: entry.content.text,
    replyTo: entry.content.replyTo ?? null,
    reaction: null,
    pull: entry.content.pull ?? null,
    github: null,
    run: entry.content.run ?? null,
    prompt: entry.content.prompt ?? null,
    added: entry.content.added ?? null,
    dismissed: entry.content.dismissed ?? null,
    mark: entry.content.mark ?? null,
    link: entry.content.link ?? null,
    use: entry.content.use ?? null,
    setupState: null,
    sessionList: null,
    fileList: null,
    changeList: null,
    patch: null,
    schedule: entry.content.schedule ?? null,
    scheduleState: null,
    workspaces: null,
    board: entry.content.board ?? null,
    ask: entry.content.ask ?? null,
    permit: entry.content.permit ?? null,
    card: entry.content.card ?? null,
    bot: entry.content.bot ?? null,
    file: entry.content.file ?? null,
    security: 'encrypted',
  };
}

function rememberUnsent(entry: StoredUnsent) {
  unsent.set(entry.clientId, entry);
  holdTabLock();
  keystore.setUnsent(entry).catch(() => undefined);
}

function forgetUnsent(clientId: string) {
  if (!unsent.delete(clientId)) return;
  actions.setPending(clientId, null);
  keystore.deleteUnsent(clientId).catch(() => undefined);
  if (unsent.size === 0) dropTabLock();
}

function settle(stored: ChatMessage[]) {
  for (const { senderId, clientId } of stored) if (senderId === meId && clientId) forgetUnsent(clientId);
}

// Held only while needed: some browsers keep a page that holds a lock out of the back/forward cache.
function holdTabLock() {
  if (releaseTabLock || !navigator.locks) return;
  const held = new Promise<void>((resolve) => {
    releaseTabLock = resolve;
  });
  navigator.locks.request(`${TAB_LOCK}${tabId}`, () => held).catch(() => undefined);
}

function dropTabLock() {
  releaseTabLock?.();
  releaseTabLock = null;
}

function noteOf({ dismissed, mark, link, use }: MessageContent) {
  if (dismissed) return `dismissed ${dismissed.to}`;
  if (mark) return `mark ${Object.keys(mark).sort().join()} ${mark.to}`;
  if (link) return `link ${link.workspace} ${link.team}`;
  return use && `use ${use.team} ${use.skill}`;
}

/** Sent later, an old choice would undo the newer one. */
function dropReplaced(entry: StoredUnsent) {
  const note = noteOf(entry.content);
  const { pending } = store.get();
  if (!note) return;
  for (const old of unsent.values()) if (old.conversationId === entry.conversationId && old.clientId !== entry.clientId && pending[old.clientId] === 'failed' && noteOf(old.content) === note) discardMessage(old);
}

export async function sendContent(conversationId: number, content: MessageContent, urgent: boolean, clientId = newClientId(), blob?: Blob) {
  const me = store.get().me;
  if (!me) return;
  const entry: StoredUnsent = { userId: me.id, tabId, conversationId, clientId, urgent, createdAt: Date.now(), content, ...(blob && { blob }) };
  const sending = unsentMessage(entry);
  actions.addSending(sending);
  rememberUnsent(entry);
  dropReplaced(entry);
  const send = () => sealAndSend(conversationId, { urgent, clientId, kind: 'message' }, content);
  try {
    const message = await sendInOrder(conversationId, async () => {
      if (!blob) return send();
      if (!content.file!.hash) await uploadFile(entry, blob);
      try {
        return await send();
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'file_gone')) throw error;
        await uploadFile(entry, blob);
        return send();
      }
    });
    seen.add(message.id);
    actions.addMessage({ ...sending, ...message }, false);
    forgetUnsent(clientId);
    schedule(2500);
  } catch (error) {
    if (!unsent.has(clientId)) return;
    actions.setPending(clientId, 'failed');
    if (error instanceof EncryptionUnavailableError || (error instanceof ApiError && error.status >= 400)) {
      actions.addToast({ conversationId, title: 'Message not sent', body: error.message });
    }
  }
}

async function uploadFile(entry: StoredUnsent, blob: Blob) {
  const sealed = await uploadSealed(entry.conversationId, new Uint8Array(await blob.arrayBuffer()));
  entry.content.file = { ...entry.content.file!, ...sealed };
  if (unsent.has(entry.clientId)) keystore.setUnsent(entry).catch(() => undefined);
}

export async function uploadSealed(conversationId: number, plain: Uint8Array<ArrayBuffer>, keep?: true) {
  const sealed = await encryptFile(plain);
  const { id, url } = await api.uploadAddress(conversationId, sealed.data.length, keep);
  const res = await fetchWhole(url, { method: 'PUT', body: sealed.data }, uploadMs(sealed.data.length)).then((answer) => answer.res, () => null);
  if (!res?.ok) throw new ApiError(res?.status ?? 0, 'The file did not upload. Check your connection and try again.');
  return { id, key: sealed.key, hash: sealed.hash };
}

export const uploadAll = (conversationId: number, attachments: Attachment[]) =>
  Promise.all(attachments.map(async ({ blob, file }) => ({ ...file, ...(await uploadSealed(conversationId, new Uint8Array(await blob.arrayBuffer()))) })));

export function sendFile(conversationId: number, { blob, file }: Attachment, urgent: boolean, replyTo: QuotedMessage | null) {
  return sendContent(conversationId, { text: fileText(file), file, ...(replyTo && { replyTo }) }, urgent, newClientId(), blob);
}

export function discardMessage(message: Pick<ChatMessage, 'conversationId' | 'clientId'>) {
  actions.dropSending(message.conversationId, message.clientId!);
  forgetUnsent(message.clientId!);
}

export function retryMessage(message: ChatMessage) {
  const { content, blob } = unsent.get(message.clientId!)!;
  const now = Date.now();
  const fresh = Object.entries(content).map(([field, value]) => [field, typeof value === 'object' && 'sentAt' in value ? { ...value, sentAt: now } : value]);
  void sendContent(message.conversationId, Object.fromEntries(fresh) as MessageContent, message.urgent, message.clientId!, blob);
}

const reacting = new Map<string, number>();

export async function react(message: ChatMessage, emoji: string) {
  const state = store.get();
  const me = state.me;
  if (!me || message.id <= 0) return;
  const { conversationId } = message;
  const shown = state.reactions[conversationId]?.[message.id]?.[me.id]?.emoji;
  const mark = { emoji: shown === emoji ? '' : emoji, senderId: message.senderId ?? 0, ...(message.clientId && { clientId: message.clientId }) };
  const key = `${conversationId}:${message.id}`;
  reacting.set(key, (reacting.get(key) ?? 0) + 1);
  actions.sendingReaction(conversationId, message.id, me.id, mark);
  try {
    const content = { text: '', reaction: { messageId: message.id, ...mark } };
    const event = await sealAndSend(conversationId, { urgent: false, clientId: newClientId(), kind: 'reaction' }, content);
    seen.add(event.id);
    actions.sentReaction(conversationId, message.id, me.id, { eventId: event.id, ...mark });
  } catch (error) {
    actions.addToast({ conversationId, title: 'Reaction not sent', body: (error as Error).message });
  }
  const left = reacting.get(key)! - 1;
  if (left) return void reacting.set(key, left);
  reacting.delete(key);
  actions.settleReaction(conversationId, message.id, me.id);
}

function teardown() {
  running = false;
  clearTimeout(timer);
  begin = null;
  unsavedStart = null;
  for (const cleanup of cleanups.splice(0)) cleanup();
  seen.clear();
  unsent.clear();
  owedReads.clear();
  dropTabLock();
  pagedTo.clear();
  fetched.clear();
  arrivedMeanwhile.clear();
  restLoading.clear();
  firstPages.clear();
  stepsPagedTo.clear();
  cursor = 0;
  alertFloor = 0;
  catchUpRounds = 0;
  stamp = '';
  editing = null;
  sound.stopRinging();
  showUnreadInTab(0, null);
  lastAlertState = '';
  actions.reset();
}

async function endSession(signedOut = true) {
  dropTabUser();
  teardown();
  await keyring.forget(signedOut);
  onSignedOut();
}

export async function sessionExpired() {
  void disablePushHere();
  await endSession(false);
}

export async function deleteAccount() {
  await api.deleteAccount();
  await endSession();
  announceAccountChange();
}

const SIGN_OUT_RETRY_MS = 10_000;
let signOutRetry: ReturnType<typeof setTimeout> | undefined;

export async function finishSignOut() {
  await navigator.locks.request('webchat-sign-out', async () => {
    const userId = signOutOwed();
    if (!userId) return;
    clearTimeout(signOutRetry);
    const subscription = await subscriptionHere().catch(() => null);
    try {
      await api.logout(userId, subscription?.endpoint);
    } catch (error) {
      const { status } = error as ApiError;
      if (status !== 409) await subscription?.unsubscribe().catch(() => undefined);
      if (status !== 401 && status !== 409) {
        signOutRetry = setTimeout(() => finishSignOut().catch(() => undefined), SIGN_OUT_RETRY_MS);
        throw error;
      }
    }
    signOutDone();
  });
}

export async function signOut() {
  sendAwayBeacon();
  oweSignOut();
  await endSession();
  announceAccountChange();
  await finishSignOut().catch(() => undefined);
}
