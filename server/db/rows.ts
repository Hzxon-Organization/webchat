import { type ConversationType, type DocRevisionDTO, type EnvelopeDTO, type FirstChatKeyInput, type GithubEventDTO, type GithubEventKind, type MemberState, type MergeMethod, type MessageDTO, type MessageKind, type ProjectRepoDTO, type SealedBackupDTO, type UserDTO, type WrappedKeyInput } from '../../shared/types.js';

export const ONLINE_WINDOW_MS = 60_000;
export const AGENT_ONLINE_WINDOW_MS = 2 * 60_000;
export const ATTENTION_TTL_MS = 45_000;
export const SYNC_OVERLAP_MS = 15_000;
export const SYNC_PAGE_SIZE = 500;
export const SYNC_PAGE_BYTES = 2 * 1024 * 1024;
export const DOC_LOCK_MS = 2 * 60_000;
export const monthUploads = () => `uploads:${new Date().toISOString().slice(0, 7)}`;

export interface FileRow {
  id: string;
  conversation_id: number | null;
  uploader_id: number;
  size: number;
  created_at: number;
  sent: boolean;
  kept: boolean;
}

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  password_hash: string;
  created_at: number;
  last_active_at: number | null;
  attentive_until: number;
  attentive_tab: string | null;
  attentive_endpoint: string | null;
  auth_version: number;
  dh_public: string | null;
  sign_public: string | null;
  key_backup: string | null;
  agent_owner: number | null;
  protocol: number;
  deleted_at: number | null;
  repos?: Array<{ repo: string; last_seen: number; protocol: number }>;
}

export interface PairingRow {
  id: string;
  dh_public: string;
  sign_public: string;
  proof: string;
  login_hash: string;
  expires_at: number;
  agent_id: number | null;
  owner_proof: string | null;
  picks: string | null;
  replaces: string | null;
}

export interface ConversationRow {
  id: number;
  type: ConversationType;
  title: string | null;
  project_id: number | null;
  created_by: number | null;
  updated_at: number;
  unread: number;
  key_id: string | null;
  needs_new_key: boolean;
  muted: boolean;
  my_wrapped_by: number | null;
  my_iv: string | null;
  my_wrapped: string | null;
  members: MemberRow[];
}

export interface KeyLinkRow {
  conversation_id: number;
  key_id: string;
  previous_key_id: string;
  iv: string;
  wrapped: string;
}

export interface MemberRow {
  conversation_id: number;
  user_id: number;
  last_delivered_id: number;
  last_read_id: number;
}

export interface MessageRow {
  id: number;
  conversation_id: number;
  sender_id: number | null;
  kind: MessageKind;
  body: string;
  envelope: string | null;
  urgent: boolean;
  client_id: string | null;
  created_at: number;
}

export interface GithubAccountRow {
  user_id: number;
  github_id: number;
  login: string;
  name: string | null;
  token: string;
  notify: boolean;
  pulls: string | null;
  fetched_at: number | null;
  polled_at: number;
  error: string | null;
  revoked: boolean;
  created_at: number;
}

export interface DroppedGithub {
  user_id: number;
  /** Null when GitHub never said whose token it is. */
  github_id: number | null;
  token: string;
}

export interface GithubEventRow {
  id: number;
  kind: GithubEventKind;
  repo: string;
  number: number;
  title: string;
  url: string;
  actor: string | null;
  detail: string | null;
  created_at: number;
}

export interface LandRow {
  pull_id: string;
  repo: string;
  base: string;
  number: number;
  title: string;
  url: string;
  user_id: number;
  method: MergeMethod;
  joined_at: number;
  head: string | null;
  head_at: number;
  updated_at: number;
}

export interface DocRow {
  id: string;
  conversation_id: number;
  created_by: number;
  created_at: number;
  version: number;
  updated_by: number;
  updated_at: number;
}

export interface DocRevisionRow {
  id: number;
  doc_id: string;
  section: string;
  author_id: number;
  envelope: string;
  created_at: number;
  updated_at: number;
}

export const toDocRevisionDTO = (row: DocRevisionRow): DocRevisionDTO => ({
  id: row.id,
  docId: row.doc_id,
  section: row.section,
  authorId: row.author_id,
  envelope: JSON.parse(row.envelope) as EnvelopeDTO,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const GITHUB_EVENTS_KEPT = 50;

export const GITHUB_SCHEDULED_AT = 'github_scheduled_at';

export interface ProjectRepoRow {
  repo_id: number;
  repo: string;
  added_by: number | null;
  added_at: number;
}

export interface GithubRepoGrant {
  repoId: number;
  repo: string;
  installationId: number;
}

export const GRANT_TTL_MS = 30 * 60_000;
export const DELIVERY_TTL_MS = 3 * 24 * 3600_000;
export const AGENT_REPO_TTL_MS = 30 * 24 * 3600_000;
export const CONVERSATION_ID_TTL_MS = 3600_000;
export const URGENT_WAIT_MS = 3 * 24 * 3600_000;

export const UNREAD_COUNT = `(SELECT COUNT(*)::int FROM webchat.messages x
   WHERE x.conversation_id = m.conversation_id AND x.id > m.last_read_id AND x.sender_id IS DISTINCT FROM m.user_id
     AND x.kind NOT IN ('reaction', 'sync', 'events'))`;

export const unreadUrgentFrom = (now: string) =>
  `webchat.messages msg JOIN webchat.members m ON m.conversation_id = msg.conversation_id
   JOIN webchat.users u ON u.id = m.user_id AND u.agent_owner IS NULL
   WHERE msg.urgent AND msg.created_at > ${now} - ${URGENT_WAIT_MS} AND msg.id > m.last_read_id
     AND msg.sender_id IS DISTINCT FROM m.user_id AND msg.kind = 'message' AND msg.envelope IS NOT NULL`;

export const URGENT_RING_SECONDS = 15;
export interface ProjectRow {
  id: number;
  name: string;
  created_by: number;
  created_at: number;
}

export type FirstKey = FirstChatKeyInput & { wrappedBy: number };

export interface SharedChannelKey {
  conversationId: number;
  keyId: string;
  wrappedKeys: WrappedKeyInput[];
}

export type ProjectChangeRefusal = 'stale' | 'name_taken' | 'already_member' | 'owner';

export type LeaveRefusal = 'stale' | 'owner' | 'last_member';

export interface PushSubscriptionRow {
  endpoint: string;
  user_id: number;
  p256dh: string;
  auth: string;
}

export interface BarkLinkRow {
  user_id: number;
  token: string;
  origin: string;
  cipher_key: string | null;
  created_at: number;
}

export interface BarkDeviceRow {
  device_key: string;
  user_id: number;
  device_token: string;
  created_at: number;
  seen_at: number;
}

export function toMessageDTO(row: MessageRow): MessageDTO {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    kind: row.kind,
    body: row.body,
    envelope: row.envelope ? (JSON.parse(row.envelope) as EnvelopeDTO) : null,
    urgent: row.urgent,
    createdAt: row.created_at,
    clientId: row.client_id,
  };
}

export function toMemberState(row: MemberRow): MemberState {
  return { userId: row.user_id, lastDeliveredId: row.last_delivered_id, lastReadId: row.last_read_id };
}

export function toUserDTO(row: UserRow, now = Date.now()): UserDTO {
  const span = row.agent_owner === null ? ONLINE_WINDOW_MS : AGENT_ONLINE_WINDOW_MS;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    online: row.last_active_at !== null && now - row.last_active_at < span,
    lastSeen: row.last_active_at,
    keys: row.dh_public && row.sign_public ? { dh: row.dh_public, sign: row.sign_public } : null,
    agentOwner: row.agent_owner,
    protocol: row.protocol,
    agentRepos: (row.repos ?? []).map((r) => ({ repo: r.repo, online: now - r.last_seen < AGENT_ONLINE_WINDOW_MS, lastSeen: r.last_seen, protocol: r.protocol })),
    deleted: row.deleted_at !== null,
  };
}

export function toGithubEventDTO(row: GithubEventRow): GithubEventDTO {
  return {
    id: row.id,
    kind: row.kind,
    repo: row.repo,
    number: row.number,
    title: row.title,
    url: row.url,
    actor: row.actor,
    ...(row.detail && { detail: row.detail }),
    createdAt: row.created_at,
  };
}

export const toProjectRepoDTO = (row: ProjectRepoRow): ProjectRepoDTO => ({
  repoId: row.repo_id,
  repo: row.repo,
  addedBy: row.added_by,
  addedAt: row.added_at,
});

export const keyBackupOf = (row: UserRow) =>
  row.key_backup ? (JSON.parse(row.key_backup) as SealedBackupDTO) : null;

export const isAttentive = (user: UserRow, now = Date.now()) => user.attentive_until > now;

export const one = async <T>(rows: Promise<T[]>) => (await rows)[0];

export const sameIds = (a: number[], b: number[]) => {
  const set = new Set(a);
  return set.size === a.length && new Set(b).size === b.length && a.length === b.length && b.every((id) => set.has(id));
};
