import {
  isCodePath,
  isRepoName,
  isSize,
  LIMITS,
  BOT_FACES,
  BOT_ID,
  BOT_TONES,
  DAILY,
  type BotCardDTO,
  type BotDTO,
  type BotNoteDTO,
  verdictOf,
  type AgentQuestion,
  type AskDTO,
  type BoardSyncDTO,
  type CardNoteDTO,
  type CardDraftDTO,
  type ConversationType,
  type EnvelopeDTO,
  FILE_ID,
  FILE_KEY,
  FILE_TYPE_LIST,
  type FileDTO,
  type HarnessState,
  plainName,
  isFileHash,
  type LiveDTO,
  type MessageDTO,
  type MessageKind,
  type PairingPick,
  type PermitDTO,
  type PublicKeysDTO,
  type PullCardDTO,
  type PullChecks,
  type PromptDTO,
  type ScheduleDTO,
  type ScheduledTaskDTO,
  type WorkspaceDTO,
  WORKSPACE_ID,
  type SessionEventDTO,
  type SessionAboutDTO,
  type PermissionMode,
  PERMISSION_MODES,
  type CardAskDTO,
  type TerminalSessionDTO,
  type PullReview,
  type RunDTO,
  type RunReport,
  type SealedBackupDTO,
  type SetupChoice,
  type SetupState,
  SKILL_NAME,
  SESSION_CODE,
  LIMIT_WINDOWS,
  type HarnessSpend,
  type ModelSpend,
  type PlanLimits,
  type TurnSpend,
  type UsageDTO,
} from './types.js';
import { readEntry, type ContextEntry } from './context.js';

export const KDF_ITERATIONS = 600_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;

const utf8 = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(encoder.encode(text));

export function toBase64Url(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export const randomBytes = (length: number) => globalThis.crypto.getRandomValues(new Uint8Array(length));

async function sha(algorithm: 'SHA-256' | 'SHA-512', data: Uint8Array<ArrayBuffer>) {
  return new Uint8Array(await subtle().digest(algorithm, data));
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}


export interface AccountSecrets {
  authKey: string;
  backupKey: CryptoKey;
}

export async function deriveAccountSecrets(
  password: string,
  username: string,
  kdfSalt: string,
  iterations = KDF_ITERATIONS,
): Promise<AccountSecrets> {
  const salt = await sha('SHA-256', utf8(`webchat/kdf/v1|${kdfSalt}|${username.trim().toLowerCase()}`));
  const passwordKey = await subtle().importKey('raw', utf8(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const stretched = await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, passwordKey, 256);
  const master = await subtle().importKey('raw', stretched, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const hkdf = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8(info) });
  const authKey = await subtle().deriveBits(hkdf('webchat/auth/v1'), master, 256);
  const backupKey = await subtle().deriveKey(hkdf('webchat/backup/v1'), master, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  return { authKey: toBase64Url(authKey), backupKey };
}


export interface IdentitySecrets {
  dh: string;
  sign: string;
  publicKeys: PublicKeysDTO;
}

export interface Identity {
  dhPrivate: CryptoKey;
  signPrivate: CryptoKey;
  publicKeys: PublicKeysDTO;
}

export async function createIdentity(): Promise<IdentitySecrets> {
  const dh = await subtle().generateKey(ECDH, true, ['deriveBits']);
  const sign = await subtle().generateKey(ECDSA, true, ['sign', 'verify']);
  return {
    dh: toBase64Url(await subtle().exportKey('pkcs8', dh.privateKey)),
    sign: toBase64Url(await subtle().exportKey('pkcs8', sign.privateKey)),
    publicKeys: {
      dh: toBase64Url(await subtle().exportKey('raw', dh.publicKey)),
      sign: toBase64Url(await subtle().exportKey('raw', sign.publicKey)),
    },
  };
}

const BACKUP_AAD = utf8('webchat/backup/v1');

export async function sealIdentity(secrets: IdentitySecrets, backupKey: CryptoKey): Promise<SealedBackupDTO> {
  const iv = randomBytes(12);
  const data = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: BACKUP_AAD },
    backupKey,
    utf8(JSON.stringify(secrets)),
  );
  return { iv: toBase64Url(iv), data: toBase64Url(data) };
}

export class WrongPasswordError extends Error {
  constructor() {
    super('Wrong password.');
    this.name = 'WrongPasswordError';
  }
}

export async function openIdentity(backup: SealedBackupDTO, backupKey: CryptoKey): Promise<IdentitySecrets> {
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(backup.iv), additionalData: BACKUP_AAD },
      backupKey,
      fromBase64Url(backup.data),
    );
  } catch {
    throw new WrongPasswordError();
  }
  return JSON.parse(decoder.decode(plain)) as IdentitySecrets;
}

export async function importIdentity(secrets: IdentitySecrets): Promise<Identity> {
  const dhPrivate = await subtle().importKey('pkcs8', fromBase64Url(secrets.dh), ECDH, false, ['deriveBits']);
  const signPrivate = await subtle().importKey('pkcs8', fromBase64Url(secrets.sign), ECDSA, false, ['sign']);

  const probe = utf8('webchat/identity-check');
  const signature = await subtle().sign(SIGN, signPrivate, probe);
  const signPublic = await subtle().importKey('raw', fromBase64Url(secrets.publicKeys.sign), ECDSA, false, ['verify']);
  const ephemeral = await subtle().generateKey(ECDH, false, ['deriveBits']);
  const ours = await subtle().deriveBits({ name: 'ECDH', public: ephemeral.publicKey }, dhPrivate, 256);
  const theirs = await subtle().deriveBits(
    { name: 'ECDH', public: await importDhPublic(secrets.publicKeys.dh) },
    ephemeral.privateKey,
    256,
  );
  if (!(await subtle().verify(SIGN, signPublic, signature, probe)) || toBase64Url(ours) !== toBase64Url(theirs)) {
    throw new Error('The stored public keys do not match the private keys.');
  }
  return { dhPrivate, signPrivate, publicKeys: secrets.publicKeys };
}

const importDhPublic = (key: string) => subtle().importKey('raw', fromBase64Url(key), ECDH, false, []);


export const newKeyId = () => toBase64Url(randomBytes(16));
export const newChatKeyBytes = () => randomBytes(32);

export async function chatKeyId(raw: Uint8Array<ArrayBuffer>, type: ConversationType, memberIds: number[]) {
  const hash = (part: string) => sha('SHA-256', concat(utf8(`webchat/chat-key-id/v1|${part}|raw:${raw.length}|`), raw));
  const people = type === 'direct' ? `low:${Math.min(...memberIds)}|high:${Math.max(...memberIds)}|` : '';
  const [mark, chat] = await Promise.all([hash('mark'), hash(`${people}type:${type}`)]);
  return toBase64Url(concat(mark.subarray(0, 6), chat.subarray(0, 10)));
}

export const sameMark = (keyId: string, other: string) => keyId.slice(0, 8) === other.slice(0, 8);

export const importChatKey = (raw: Uint8Array<ArrayBuffer>) =>
  subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

async function pairSecret(myDhPrivate: CryptoKey, theirDhPublic: string) {
  const shared = await subtle().deriveBits({ name: 'ECDH', public: await importDhPublic(theirDhPublic) }, myDhPrivate, 256);
  return subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
}

const pairInfo = (conversationId: number, from: number, to: number) => `webchat/chat-key/v2|conv:${conversationId}|from:${from}|to:${to}`;

const pairKey = (secret: CryptoKey, keyId: string, info: string) =>
  subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: fromBase64Url(keyId), info: utf8(info) },
    secret,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );

export interface WrappedKey {
  iv: string;
  data: string;
}

export async function wrapChatKey(
  raw: Uint8Array<ArrayBuffer>,
  me: { id: number; identity: Identity },
  member: { id: number; dh: string },
  keyId: string,
  conversationId: number,
): Promise<WrappedKey> {
  const key = await pairKey(await pairSecret(me.identity.dhPrivate, member.dh), keyId, pairInfo(conversationId, me.id, member.id));
  const iv = randomBytes(12);
  const data = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: utf8(keyId) }, key, raw);
  return { iv: toBase64Url(iv), data: toBase64Url(data) };
}

export async function openChatKeyBytes(
  wrapped: WrappedKey,
  me: { id: number; identity: Identity },
  wrapper: { id: number; dh: string },
  keyId: string,
  conversationId: number,
): Promise<{ raw: Uint8Array<ArrayBuffer>; namesChat: boolean }> {
  const secret = await pairSecret(me.identity.dhPrivate, wrapper.dh);
  const open = async (info: string) =>
    new Uint8Array(
      await subtle().decrypt(
        { name: 'AES-GCM', iv: fromBase64Url(wrapped.iv), additionalData: utf8(keyId) },
        await pairKey(secret, keyId, info),
        fromBase64Url(wrapped.data),
      ),
    );
  return open(pairInfo(conversationId, wrapper.id, me.id)).then(
    (raw) => ({ raw, namesChat: true }),
    async () => ({ raw: await open(`webchat/chat-key/v1|from:${wrapper.id}|to:${me.id}`), namesChat: false }),
  );
}

export async function unwrapChatKey(
  wrapped: WrappedKey,
  me: { id: number; identity: Identity },
  wrapper: { id: number; dh: string },
  keyId: string,
  conversationId: number,
): Promise<CryptoKey> {
  return importChatKey((await openChatKeyBytes(wrapped, me, wrapper, keyId, conversationId)).raw);
}

const linkData = (conversationId: number, keyId: string, previousKeyId: string) =>
  utf8(`webchat/key-link/v1|conv:${conversationId}|kid:${keyId}|prev:${previousKeyId}`);

export async function linkChatKey(
  newKey: CryptoKey,
  keyId: string,
  conversationId: number,
  previous: Uint8Array<ArrayBuffer>,
  previousKeyId: string,
): Promise<WrappedKey> {
  const iv = randomBytes(12);
  const data = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: linkData(conversationId, keyId, previousKeyId) },
    newKey,
    previous,
  );
  return { iv: toBase64Url(iv), data: toBase64Url(data) };
}

export async function openKeyLink(
  newKey: CryptoKey,
  keyId: string,
  conversationId: number,
  link: WrappedKey,
  previousKeyId: string,
): Promise<CryptoKey> {
  const raw = await subtle().decrypt(
    { name: 'AES-GCM', iv: fromBase64Url(link.iv), additionalData: linkData(conversationId, keyId, previousKeyId) },
    newKey,
    fromBase64Url(link.data),
  );
  return importChatKey(new Uint8Array(raw));
}


export interface MessageMeta {
  conversationId: number;
  senderId: number;
  urgent: boolean;
  clientId: string;
  kind?: MessageKind;
}

export interface QuotedMessage {
  id: number;
  senderId: number;
  text: string;
}

export interface MessageContent {
  text: string;
  replyTo?: QuotedMessage;
  reaction?: { messageId: number; emoji: string; senderId?: number; clientId?: string };
  pull?: PullCardDTO;
  run?: RunDTO;
  prompt?: PromptDTO;
  added?: { to: string; draft: string; card: string };
  dismissed?: { to: string; undo?: true };
  mark?: { to: string; title?: string; pinned?: boolean; until?: number };
  link?: { workspace: string; team: number; on: boolean };
  use?: { team: number; skill: string; on: boolean; approver?: number };
  forget?: { repo?: string; workspace?: string; sentAt: number };
  workspaces?: WorkspaceDTO[];
  project?: { workspace: string; name: string; also: string[]; sentAt: number };
  trust?: { user: number; fingerprint: string; sentAt: number };
  sleep?: { sentAt: number };
  pick?: { sentAt: number };
  setup?: { sentAt: number; choice?: SetupChoice };
  setupState?: SetupState;
  board?: BoardSyncDTO;
  ask?: AskDTO;
  card?: CardNoteDTO;
  permit?: PermitDTO;
  file?: FileDTO;
  sessions?: { repo: string; sentAt: number };
  sessionList?: { to: string; repo: string; harness: string; sessions: TerminalSessionDTO[]; failed?: true };
  files?: { repo?: string; workspace?: string; sentAt: number };
  fileList?: { to: string; files: string[]; commands: Record<string, string[]> };
  changes?: { to: string; file?: string; sentAt: number };
  changeList?: { to: string; branch: string; base: string; files: { path: string; added?: number; removed?: number }[]; more?: number };
  patch?: { to: string; text: string; cut?: true };
  schedule?: ScheduleDTO;
  scheduleState?: ScheduledTaskDTO[];
  bot?: BotNoteDTO;
}

const EMOJI_LENGTH = 32;

export const PAD_MIN_BYTES = 256;

const PAD_MARK = 0x80;

export function padContent(plain: Uint8Array): Uint8Array<ArrayBuffer> {
  let size = PAD_MIN_BYTES;
  while (size < plain.length + 1) size *= 2;
  const out = new Uint8Array(size);
  out.set(plain);
  out[plain.length] = PAD_MARK;
  return out;
}

export function unpadContent(plain: Uint8Array): Uint8Array {
  let end = plain.length;
  while (end > 0 && plain[end - 1] === 0) end--;
  if (end === 0 || plain[end - 1] !== PAD_MARK) return plain;
  return plain.subarray(0, end - 1);
}

const header = (meta: MessageMeta, keyId: string) => {
  if (!/^[\w-]*$/.test(meta.clientId)) throw new TamperedMessageError('client id is not base64url');
  return (
    `webchat/msg/v1|conv:${meta.conversationId}|kid:${keyId}|from:${meta.senderId}|urgent:${meta.urgent ? 1 : 0}|cid:${meta.clientId}` +
    (meta.kind && meta.kind !== 'message' ? `|kind:${meta.kind}` : '')
  );
};

async function seal(chatKey: CryptoKey, keyId: string, signPrivate: CryptoKey, head: string, content: object): Promise<EnvelopeDTO> {
  const iv = toBase64Url(randomBytes(12));
  const ct = toBase64Url(
    await subtle().encrypt(
      { name: 'AES-GCM', iv: fromBase64Url(iv), additionalData: utf8(head) },
      chatKey,
      padContent(utf8(JSON.stringify(content))),
    ),
  );
  const sig = toBase64Url(await subtle().sign(SIGN, signPrivate, utf8(`${head}|iv:${iv}|ct:${ct}`)));
  return { v: 1, kid: keyId, iv, ct, sig };
}

export function encryptMessage(
  chatKey: CryptoKey,
  keyId: string,
  signPrivate: CryptoKey,
  meta: MessageMeta,
  content: string | MessageContent,
): Promise<EnvelopeDTO> {
  return seal(chatKey, keyId, signPrivate, header(meta, keyId), typeof content === 'string' ? { text: content } : content);
}

export class TamperedMessageError extends Error {
  constructor(reason: string) {
    super(`Message rejected: ${reason}`);
    this.name = 'TamperedMessageError';
  }
}

const isId = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;

const REVIEWS = new Set<PullReview>(['approved', 'changes_requested', 'review_required']);
const CHECKS = new Set<PullChecks>(['success', 'failure', 'pending']);
const PERSON = /^[^\s/]{1,100}(\/[^\s/]{1,100})?$/;

function readPeople(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return;
  return raw.filter((p): p is string => typeof p === 'string' && PERSON.test(p)).slice(0, LIMITS.pullPeople);
}

export function readPull(raw: Partial<PullCardDTO> | undefined): PullCardDTO | undefined {
  if (!raw || typeof raw.repo !== 'string' || !isRepoName(raw.repo) || !isId(raw.number) || typeof raw.title !== 'string') return;
  const url = `https://github.com/${raw.repo}/pull/${raw.number}`;
  if (raw.url !== url) return;
  const card: PullCardDTO = {
    repo: raw.repo,
    number: raw.number,
    title: raw.title.slice(0, LIMITS.pullTitleLength),
    url,
    draft: raw.draft === true,
    review: REVIEWS.has(raw.review as PullReview) ? (raw.review as PullReview) : null,
    checks: CHECKS.has(raw.checks as PullChecks) ? (raw.checks as PullChecks) : null,
    conflicts: raw.conflicts === true,
  };
  const reviewers = readPeople(raw.reviewers);
  if (reviewers) card.reviewers = reviewers;
  const assignees = readPeople(raw.assignees);
  if (assignees) card.assignees = assignees;
  return card;
}

const CARD_ID = /^[DRKQ]-\d{1,6}$/;
const REPORT_KINDS: ReadonlyArray<RunReport['kind']> = ['claimed', 'done', 'failed', 'fixing', 'review', 'ended', 'nocopy', 'stale', 'decision', 'merged', 'closed', 'draft', 'progress', 'paused', 'planned', 'note', 'overlap', 'reverted'];
const short = (value: unknown, max: number) => (typeof value === 'string' && value.length <= max ? value : undefined);

function readPullRef(raw: unknown): { pull?: { repo: string; number: number } } {
  const pull = raw as { repo?: unknown; number?: unknown } | null | undefined;
  return typeof pull?.repo === 'string' && isRepoName(pull.repo) && isId(pull.number) ? { pull: { repo: pull.repo, number: pull.number } } : {};
}

export function readOptions(raw: unknown): { options?: string[] } {
  const options = Array.isArray(raw) ? [...new Set(raw.flatMap((o) => short(o, 200)?.trim() || []))].slice(0, 4) : [];
  return options.length > 1 ? { options } : {};
}

export function readRun(raw: Record<string, unknown> | undefined): RunDTO | undefined {
  if (!raw) return;
  if (raw.kind === 'request') {
    const card = short(raw.card, 8);
    const title = short(raw.title, LIMITS.runNoteLength);
    const docId = short(raw.docId, 64);
    const section = short(raw.section, 64);
    if (!card || !CARD_ID.test(card) || title === undefined || !docId || !section || !isId(raw.runtime)) return;
    return {
      kind: 'request',
      card,
      title,
      docId,
      section,
      runtime: raw.runtime,
      ...(isId(raw.sentAt) && { sentAt: raw.sentAt }),
      ...(typeof raw.repo === 'string' && isRepoName(raw.repo) && { repo: raw.repo }),
      ...(short(raw.hash, 64) && { hash: raw.hash as string }),
      ...(short(raw.was, LIMITS.runNoteLength) !== undefined && { was: raw.was as string }),
      ...(short(raw.harness, LIMITS.harnessFieldLength) && { harness: raw.harness as string }),
      ...(raw.asks === true && { asks: true as const }),
      ...(raw.events === true && { events: true as const }),
      ...readControls(raw),
      ...readCode(raw.code),
    };
  }
  if (raw.kind === 'cancel') return isId(raw.request) ? { kind: 'cancel', request: raw.request } : undefined;
  if (raw.kind === 'fix') {
    if (!isId(raw.request) || !isId(raw.sentAt)) return;
    const note = short(raw.note, LIMITS.messageLength);
    return { kind: 'fix', request: raw.request, sentAt: raw.sentAt, ...(note && { note }), ...(isId(raw.review) && { review: raw.review }) };
  }
  if (raw.kind === 'clone') {
    return isId(raw.request) && isId(raw.sentAt) && typeof raw.repo === 'string' && isRepoName(raw.repo) ? { kind: 'clone', request: raw.request, repo: raw.repo, sentAt: raw.sentAt, ...((raw.pick === 'parent' || raw.pick === 'checkout') && { pick: raw.pick }) } : undefined;
  }
  const kind = REPORT_KINDS.find((k) => k === raw.kind);
  if (!kind || !isId(raw.request)) return;
  const run: RunReport = { kind, request: raw.request };
  const note = short(raw.note, LIMITS.runNoteLength);
  if (note) run.note = note;
  if (raw.more === true) run.more = true;
  const branch = short(raw.branch, LIMITS.branchLength);
  if (branch) run.branch = branch;
  const { pull } = readPullRef(raw.pull);
  if (pull) run.pull = pull;
  const card = readDraft(raw.card as Record<string, unknown> | undefined);
  if (card) run.card = card;
  const decisions = Array.isArray(raw.decisions) ? raw.decisions.filter((d): d is string => typeof d === 'string' && CARD_ID.test(d) && d.startsWith('D-')) : [];
  if (decisions.length) run.decisions = decisions.slice(0, LIMITS.relatedPerDraft);
  const waits = short(raw.waits, 8);
  if (waits && (CARD_ID.test(waits) || /^#\d{1,7}$/.test(waits))) run.waits = waits;
  if (isId(raw.by)) run.by = raw.by;
  const { options } = readOptions(raw.options);
  if (options) run.options = options;
  return run;
}

const SECTION_ID = /^[A-Za-z0-9_-]{11}$/;
const DOC_ID = /^[A-Za-z0-9_-]{22}$/;

const readCode = (raw: unknown) => (typeof raw === 'string' && SESSION_CODE.test(raw) ? { code: raw } : {});

function readSkills(raw: unknown): { skills?: string[] } {
  const skills = Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string' && SECTION_ID.test(s)).slice(0, LIMITS.setupSkills) : [];
  return skills.length ? { skills } : {};
}

function readQueue(raw: unknown): { queue?: string[] } {
  const queue = Array.isArray(raw) ? [...new Set(raw.flatMap((id) => short(id, 64) || []))].slice(0, LIMITS.queuedReplies) : [];
  return queue.length ? { queue } : {};
}

function readFork(raw: unknown): { fork?: { from: string; at: string } } {
  const fork = raw as { from?: unknown; at?: unknown } | null | undefined;
  const from = short(fork?.from, 64);
  const at = short(fork?.at, 64);
  return from && at ? { fork: { from, at } } : {};
}

export function readPrompt(raw: Record<string, unknown> | undefined): PromptDTO | undefined {
  if (raw?.kind === 'prompt') {
    const repo = typeof raw.repo === 'string' && isRepoName(raw.repo) ? raw.repo : undefined;
    if ((raw.repo !== undefined && !repo) || !isId(raw.sentAt)) return;
    const workspace = typeof raw.workspace === 'string' && WORKSPACE_ID.test(raw.workspace) ? raw.workspace : undefined;
    const harness = short(raw.harness, LIMITS.harnessFieldLength);
    return { kind: 'prompt', sentAt: raw.sentAt, ...(isId(raw.agent) && { agent: raw.agent }), ...(repo && { repo }), ...(workspace && { workspace }), ...(raw.worktree === true && (repo || workspace) && { worktree: true as const }), ...(isId(raw.project) && { project: raw.project }), ...(harness && { harness }), ...(raw.asks === true && { asks: true as const }), ...(raw.own === true && { own: true as const }), ...(raw.events === true && { events: true as const }), ...readCardAsk(raw.card), ...readControls(raw), ...readFiles(raw.files), ...readSkills(raw.skills), ...(isId(raw.approver) && { approver: raw.approver }), ...(typeof raw.resume === 'string' && SESSION_ID.test(raw.resume) && { resume: raw.resume }), ...readCode(raw.code), ...readFork(raw.fork) };
  }
  if (raw?.kind === 'due') {
    const schedule = short(raw.schedule, 64);
    return schedule && isId(raw.at) ? { kind: 'due', schedule, at: raw.at } : undefined;
  }
  const to = short(raw?.to, 64);
  if (!raw || !to) return;
  if (raw.kind === 'reply') {
    const handover = raw.handover as { harness?: unknown; summary?: unknown; own?: unknown } | undefined;
    const harness = short(handover?.harness, LIMITS.harnessFieldLength);
    const summary = short(handover?.summary, LIMITS.messageLength);
    const own = typeof handover?.own === 'boolean' ? handover.own : undefined;
    return isId(raw.sentAt) ? { kind: raw.kind, to, sentAt: raw.sentAt, ...readCardAsk(raw.card), ...readControls(raw), ...readFiles(raw.files), ...(harness && { handover: { harness, ...(summary !== undefined && { summary }), ...(own !== undefined && { own }) } }), ...(isId(raw.startAt) && { startAt: raw.startAt }) } : undefined;
  }
  if (raw.kind === 'summary') {
    const harness = short(raw.harness, LIMITS.harnessFieldLength);
    return harness ? { kind: 'summary', to, harness, ...(typeof raw.own === 'boolean' && { own: raw.own }) } : undefined;
  }
  if (raw.kind === 'cancel') return isId(raw.sentAt) ? { kind: raw.kind, to, sentAt: raw.sentAt } : undefined;
  if (raw.kind === 'failed') return { kind: 'failed', to, ...readQueue(raw.queue) };
  if (raw.kind === 'nocopy' || raw.kind === 'note') return { kind: raw.kind, to };
  if (raw.kind === 'events') {
    const about = readAbout(raw.about);
    const took = short(raw.took, 64);
    return { kind: 'events', to, events: readEvents(raw.events), ...(about && { about }), ...(took && { took }) };
  }
  if (raw.kind === 'clone') return typeof raw.repo === 'string' && isRepoName(raw.repo) && isId(raw.sentAt) ? { kind: 'clone', to, repo: raw.repo, sentAt: raw.sentAt, ...((raw.pick === 'parent' || raw.pick === 'checkout') && { pick: raw.pick }) } : undefined;
  if (raw.kind === 'steer') {
    const message = short(raw.message, 64);
    return message && isId(raw.sentAt) ? { kind: 'steer', to, message, sentAt: raw.sentAt } : undefined;
  }
  if (raw.kind === 'publish') {
    const title = short(raw.title, 120);
    return isId(raw.sentAt) && title?.trim() ? { kind: 'publish', to, sentAt: raw.sentAt, title } : undefined;
  }
  if (raw.kind !== 'answer') return;
  const card = readDraft(raw.card as Record<string, unknown> | undefined);
  const queue = readQueue(raw.queue);
  const pull = readPullRef(raw.pull);
  return card ? { kind: 'answer', to, card, ...pull, ...queue } : { kind: 'answer', to, ...readOptions(raw.options), ...pull, ...queue };
}

export const MODEL_NAME = /^[\w.:[\]-]{1,64}$/;

export const EFFORT_NAME = /^[a-z]{1,16}$/;

export function readEfforts(raw: unknown): Record<string, string[]> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const entries = Object.entries(raw as Record<string, unknown>)
    .slice(0, 21)
    .flatMap(([model, list]) => ((model === '' || MODEL_NAME.test(model)) && Array.isArray(list) ? [[model, list.filter((e): e is string => typeof e === 'string' && EFFORT_NAME.test(e)).slice(0, 10)] as const] : []));
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readTerminalSessions(raw: unknown, max = 10): TerminalSessionDTO[] {
  return (Array.isArray(raw) ? (raw as Array<Record<string, unknown> | null>) : []).slice(0, max).flatMap((s) =>
    typeof s?.id === 'string' && SESSION_ID.test(s.id) && typeof s.title === 'string' && isId(s.at) ? [{ id: s.id, title: s.title.slice(0, LIMITS.eventTitleLength), at: s.at }] : [],
  );
}

function readControls(raw: Record<string, unknown>): { model?: string; effort?: string; mode?: PermissionMode } {
  const model = typeof raw.model === 'string' && MODEL_NAME.test(raw.model) ? raw.model : undefined;
  const effort = typeof raw.effort === 'string' && EFFORT_NAME.test(raw.effort) ? raw.effort : undefined;
  const mode = PERMISSION_MODES.find((m) => m === raw.mode);
  return { ...(model && { model }), ...(effort && { effort }), ...(mode && { mode }) };
}

function readCardAsk(raw: unknown): { card?: CardAskDTO } {
  const card = raw as { kind?: unknown; title?: unknown; body?: unknown } | null | undefined;
  const title = short(card?.title, LIMITS.docTitleLength);
  const body = short(card?.body, LIMITS.docSectionLength);
  return (card?.kind === 'R' || card?.kind === 'K' || card?.kind === 'D') && title !== undefined && body !== undefined ? { card: { kind: card.kind, title, body } } : {};
}

const EVENT_KINDS: ReadonlyArray<SessionEventDTO['kind']> = ['thinking', 'read', 'search', 'command', 'edit', 'tool', 'text', 'plan', 'task'];

const readCommands = (raw: unknown) => (Array.isArray(raw) ? raw.filter((n): n is string => typeof n === 'string' && /^[\w:.-]{1,64}$/.test(n)).slice(0, 200) : undefined);

const isPath = (path: unknown): path is string => typeof path === 'string' && path.length > 0 && path.length <= LIMITS.pathLength && !/[\0\n]/.test(path);

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

const jsonBytes = (value: unknown) => utf8(JSON.stringify(value)).length;

function readFileList(raw: { to?: unknown; files?: unknown; commands?: unknown } | undefined): MessageContent['fileList'] {
  const to = short(raw?.to, 64);
  if (!to || !Array.isArray(raw!.files)) return;
  const files = raw!.files.filter(isPath);
  const named = raw!.commands && typeof raw!.commands === 'object' ? Object.entries(raw!.commands as Record<string, unknown>).slice(0, 10) : [];
  const commands = Object.fromEntries(named.flatMap(([h, c]) => (short(h, LIMITS.harnessFieldLength) ? [[h, readCommands(c) ?? []]] : [])));
  return { to, files, commands };
}

function readChanges(raw: Record<string, unknown> | undefined): MessageContent['changes'] {
  const to = short(raw?.to, 64);
  const sentAt = raw?.sentAt;
  if (!to || !isId(sentAt)) return;
  const file = raw!.file;
  if (file === undefined) return { to, sentAt };
  if (isPath(file)) return { to, file, sentAt };
}

export function readChangeList(raw: Record<string, unknown> | undefined): MessageContent['changeList'] {
  const to = short(raw?.to, 64);
  const branch = short(raw?.branch, LIMITS.branchLength);
  const base = short(raw?.base, LIMITS.branchLength);
  if (!to || branch === undefined || base === undefined || !Array.isArray(raw!.files)) return;
  const files = raw!.files.flatMap((file) => {
    const { path, added, removed } = (file ?? {}) as Record<string, unknown>;
    if (!isPath(path) || (added !== undefined && !isCount(added)) || (removed !== undefined && !isCount(removed))) return [];
    return [{ path, ...(added !== undefined && { added }), ...(removed !== undefined && { removed }) }];
  });
  const list = { to, branch, base, files, ...(isCount(raw!.more) && { more: raw!.more }) };
  if (jsonBytes(list) <= LIMITS.fileListBytes) return list;
}

export function readPatch(raw: Record<string, unknown> | undefined): MessageContent['patch'] {
  const to = short(raw?.to, 64);
  const text = raw?.text;
  if (to && typeof text === 'string' && jsonBytes(text) <= LIMITS.patchBytes) return { to, text, ...(raw!.cut === true && { cut: true }) };
}

const readWindows = (fits: (n: number) => boolean) => (raw: unknown): PlanLimits['limits'] | undefined => {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const kept = Object.fromEntries(LIMIT_WINDOWS.flatMap((k) => (Number.isInteger(r[k]) && fits(r[k] as number) ? [[k, r[k]]] : [])));
  return Object.keys(kept).length ? kept : undefined;
};
const readUsed = readWindows((n) => n >= 0 && n <= 100);
const readEnds = readWindows((n) => n > 0 && n < 1e11);

export function readPlanLimits(raw: unknown): PlanLimits | undefined {
  const { limits: used, ends: resets } = (raw ?? {}) as Record<string, unknown>;
  const [limits, ends] = [readUsed(used), readEnds(resets)];
  return limits && { limits, ...(ends && { ends }) };
}

const isCost = (value: unknown): value is number => Number.isFinite(value) && (value as number) >= 0;

function readModelSpend(raw: unknown): ModelSpend[] {
  const { model, tokens, usd } = (raw ?? {}) as Record<string, unknown>;
  if (typeof model !== 'string' || (model && !MODEL_NAME.test(model))) return [];
  const { input, output, cacheRead, cacheWrite } = (tokens ?? {}) as Record<string, unknown>;
  const counted = isCount(input) && isCount(output) && isCount(cacheRead) && isCount(cacheWrite);
  return [{ model, ...(counted && { tokens: { input, output, cacheRead, cacheWrite } }), ...(isCost(usd) && { usd }) }];
}

export function readTurnSpend(raw: unknown): TurnSpend | undefined {
  const { ms, models } = (raw ?? {}) as Record<string, unknown>;
  return isCount(ms) && Array.isArray(models) ? { ms, models: models.slice(0, LIMITS.usageModels).flatMap(readModelSpend) } : undefined;
}

function readHarnessSpend(raw: unknown): HarnessSpend[] {
  const { harness, turns } = (raw ?? {}) as Record<string, unknown>;
  const [name, spend] = [short(harness, LIMITS.harnessFieldLength), readTurnSpend(raw)];
  return name && isCount(turns) && spend ? [{ harness: name, turns, ...spend }] : [];
}

export function readUsage(raw: unknown): UsageDTO | undefined {
  const { plans, spent } = (raw ?? {}) as { plans?: unknown; spent?: Record<string, unknown> | null };
  if (!Array.isArray(plans) || !spent || typeof spent !== 'object') return;
  const span = (list: unknown) => (Array.isArray(list) ? list.slice(0, LIMITS.harnesses).flatMap(readHarnessSpend) : []);
  return {
    plans: (plans as Array<Record<string, unknown> | null>).slice(0, LIMITS.harnesses).flatMap((p) => {
      const [harness, plan] = [short(p?.harness, LIMITS.harnessFieldLength), readPlanLimits(p)];
      return harness && plan && isId(p!.at) ? [{ harness, at: p!.at, ...plan }] : [];
    }),
    spent: { today: span(spent.today), week: span(spent.week), month: span(spent.month) },
  };
}

export function readAbout(raw: unknown): SessionAboutDTO | undefined {
  const a = raw as Record<string, unknown> | null | undefined;
  if (!a || typeof a !== 'object') return;
  const count = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1e7 ? (v as number) : undefined);
  const text = (v: unknown) => short(v, LIMITS.harnessFieldLength);
  const mcp = Array.isArray(a.mcp) ? a.mcp.filter((n): n is string => !!text(n)).slice(0, 50) : undefined;
  const commands = readCommands(a.commands);
  const limits = readUsed(a.limits);
  const ends = readEnds(a.ends);
  const tasks = Array.isArray(a.tasks) ? a.tasks.filter((t): t is string => short(t, LIMITS.eventTitleLength) !== undefined).slice(0, 20) : undefined;
  const about: SessionAboutDTO = { model: text(a.model), mode: text(a.mode), branch: text(a.branch), own: typeof a.own === 'boolean' ? a.own : undefined, plugins: count(a.plugins), skills: count(a.skills), hooks: count(a.hooks), mcp, context: count(a.context), window: count(a.window), limits, ends, commands, tasks, watch: short(a.watch, LIMITS.eventTitleLength), doing: short(a.doing, LIMITS.eventTitleLength) };
  return Object.fromEntries(Object.entries(about).filter(([, v]) => v !== undefined)) as SessionAboutDTO;
}

export function readMessage(raw: unknown): MessageDTO | undefined {
  const m = raw as Record<string, unknown> | null;
  const e = m?.envelope as Record<string, unknown> | null | undefined;
  if (!m || !e || e.v !== 1 || ![e.kid, e.iv, e.ct, e.sig].every((s) => typeof s === 'string')) return;
  if (!isId(m.id) || !isId(m.conversationId) || !isId(m.senderId) || !isId(m.createdAt) || typeof m.urgent !== 'boolean') return;
  if (!(['message', 'reaction', 'sync', 'events'] as unknown[]).includes(m.kind) || typeof m.clientId !== 'string' || !m.clientId) return;
  const envelope = { v: 1 as const, kid: e.kid as string, iv: e.iv as string, ct: e.ct as string, sig: e.sig as string };
  return { id: m.id, conversationId: m.conversationId, senderId: m.senderId, kind: m.kind as MessageKind, body: '', envelope, urgent: m.urgent, createdAt: m.createdAt, clientId: m.clientId };
}

export function readLive(raw: unknown): LiveDTO | undefined {
  const l = raw as Record<string, unknown> | null;
  if (!l || !isId(l.chat) || typeof l.to !== 'string' || !l.to || l.to.length > 100) return;
  const events = readEvents(l.events);
  const text = typeof l.text === 'string' ? l.text.slice(-LIMITS.messageLength) : undefined;
  const doing = short(l.doing, LIMITS.eventTitleLength);
  return { chat: l.chat, to: l.to, ...(events.length > 0 && { events }), ...(text !== undefined && { text, ...(l.thinking === true && { thinking: true as const }) }), ...(doing !== undefined && { doing }) };
}

export function readEvents(raw: unknown): SessionEventDTO[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<Record<string, unknown> | null>).slice(0, LIMITS.eventsPerMessage).flatMap((e) => {
    const kind = EVENT_KINDS.find((k) => k === e?.kind);
    const title = typeof e?.title === 'string' ? e.title.slice(0, LIMITS.eventTitleLength) : undefined;
    if (!kind || title === undefined || !isId(e!.at)) return [];
    const label = typeof e!.label === 'string' && e!.label ? e!.label.slice(0, LIMITS.eventTitleLength) : undefined;
    const detail = typeof e!.detail === 'string' && e!.detail ? e!.detail.slice(-LIMITS.eventDetailLength) : undefined;
    return [{ kind, title, at: e!.at, ...(label && { label }), ...(detail && { detail }) }];
  });
}

function readDraft(raw: Record<string, unknown> | undefined): CardDraftDTO | undefined {
  const title = short(raw?.title, LIMITS.docTitleLength);
  const body = short(raw?.body, LIMITS.docSectionLength);
  if (!raw || (raw.kind !== 'D' && raw.kind !== 'R' && raw.kind !== 'K' && raw.kind !== 'Q') || !title || /[\r\n]/.test(title) || body === undefined) return;
  const checked = short(raw.checked, LIMITS.checkedLength);
  const status = short(raw.status, LIMITS.checkedLength);
  const after = short(raw.after, LIMITS.docTitleLength);
  const related = (Array.isArray(raw.related) ? (raw.related as Array<Record<string, unknown> | null>) : []).flatMap((r) => {
    const why = short(r?.why, LIMITS.relatedWhyLength);
    const kind = r?.kind === 'duplicate' || r?.kind === 'conflict' ? (r.kind as 'duplicate' | 'conflict') : undefined;
    return typeof r?.id === 'string' && (CARD_ID.test(r.id) || /^#\d{1,7}$/.test(r.id) || isCodePath(r.id)) && kind && why !== undefined ? [{ id: r.id, kind, why }] : [];
  });
  const verdict = verdictOf(raw.verdict, related.length);
  const draft: CardDraftDTO = {
    kind: raw.kind,
    title,
    body,
    ...(checked && !/[\r\n]/.test(checked) && { checked }),
    ...(verdict && { verdict }),
    ...(related.length && { related: related.slice(0, LIMITS.relatedPerDraft) }),
    ...(status && !/[\r\n]/.test(status) && { status }),
    ...(after && !/[\r\n]/.test(after) && { after }),
  };
  const replaces = raw.replaces as Record<string, unknown> | undefined;
  if (!replaces) return draft;
  const card = typeof replaces.card === 'string' && CARD_ID.test(replaces.card) ? replaces.card : undefined;
  const [doc, section, seen] = [short(replaces.doc, 64), short(replaces.section, 64), short(replaces.seen, 64)];
  return card && doc && DOC_ID.test(doc) && section && SECTION_ID.test(section) && seen ? { ...draft, replaces: { card, doc, section, seen } } : undefined;
}

function readHiddenModels(raw: unknown): Record<string, string[]> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const entries = Object.entries(raw as Record<string, unknown>)
    .slice(0, LIMITS.harnesses)
    .flatMap(([name, list]) => (short(name, LIMITS.harnessFieldLength) && Array.isArray(list) ? [[name, list.filter((m): m is string => typeof m === 'string' && MODEL_NAME.test(m)).slice(0, 20)] as const] : []))
    .filter(([, list]) => list.length);
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function readChoice(raw: unknown): SetupChoice | undefined {
  const choice = raw as { claudeMd?: unknown; skills?: unknown; noAttribution?: unknown; linked?: unknown; off?: unknown; noPlan?: unknown; own?: unknown; noTalk?: unknown; groupOwn?: unknown; hiddenModels?: unknown } | null | undefined;
  if (typeof choice?.claudeMd !== 'boolean' || typeof choice.noAttribution !== 'boolean' || !Array.isArray(choice.skills)) return;
  const skills = choice.skills.filter((s): s is string => typeof s === 'string' && SKILL_NAME.test(s)).slice(0, LIMITS.setupSkills);
  const names = (list: unknown) => (Array.isArray(list) ? list.filter((n): n is string => !!short(n, LIMITS.harnessFieldLength)).slice(0, LIMITS.harnesses) : undefined);
  const [linked, off, own] = [names(choice.linked), names(choice.off), names(choice.own)];
  const hiddenModels = readHiddenModels(choice.hiddenModels);
  return { claudeMd: choice.claudeMd, skills, noAttribution: choice.noAttribution, ...(linked && { linked }), ...(off && { off }), ...(typeof choice.noPlan === 'boolean' && { noPlan: choice.noPlan }), ...(own && { own }), ...(choice.noTalk === true && { noTalk: true }), ...(choice.groupOwn === true && { groupOwn: true }), ...(hiddenModels && { hiddenModels }) };
}

function readHarnesses(raw: unknown): HarnessState[] | undefined {
  if (!Array.isArray(raw)) return;
  const field = (value: unknown) => short(value, LIMITS.harnessFieldLength);
  return (raw as Array<Record<string, unknown> | null>).slice(0, LIMITS.harnesses).flatMap((h) => {
    const name = field(h?.name);
    if (!h || !name) return [];
    const knobs = Array.isArray(h.knobs) ? h.knobs.filter((k): k is string => typeof k === 'string' && /^\w{1,32}$/.test(k)) : [];
    const models = Array.isArray(h.models) ? h.models.filter((m): m is string => typeof m === 'string' && MODEL_NAME.test(m)).slice(0, 20) : undefined;
    const efforts = readEfforts(h.efforts);
    const signedIn = typeof h.signedIn === 'boolean' ? h.signedIn : undefined;
    const linked = typeof h.linked === 'boolean' ? h.linked : undefined;
    return [{ name, path: field(h.path), linked, attention: field(h.attention), answers: field(h.answers), version: field(h.version), signedIn, refusal: field(h.refusal), instructions: field(h.instructions), skills: field(h.skills), knobs, ...(models?.length && { models }), ...(efforts && { efforts }) }];
  });
}

function readSetupState(raw: Record<string, unknown> | undefined): SetupState | undefined {
  const choice = readChoice(raw?.choice);
  const to = short(raw?.to, 64);
  if (!raw || !choice || !to || typeof raw.claudeMd !== 'boolean' || !Array.isArray(raw.skills)) return;
  const skills = (raw.skills as Array<{ name?: unknown; description?: unknown } | null>).flatMap((s) =>
    typeof s?.name === 'string' && SKILL_NAME.test(s.name) ? [{ name: s.name, description: short(s.description, LIMITS.skillDescriptionLength) ?? '' }] : [],
  );
  const applied = readChoice(raw.applied);
  const at = (raw.applied as { at?: unknown } | undefined)?.at;
  const harnesses = readHarnesses(raw.harnesses);
  const usage = readUsage(raw.usage);
  return { to, claudeMd: raw.claudeMd, skills: skills.slice(0, LIMITS.setupSkills), choice, ...(applied && isId(at) && { applied: { ...applied, at } }), ...(harnesses && { harnesses }), ...(usage && { usage }) };
}

function readBoardSync(raw: Record<string, unknown> | undefined): BoardSyncDTO | undefined {
  const repo = typeof raw?.repo === 'string' && isRepoName(raw.repo) ? raw.repo : undefined;
  const to = short(raw?.to, 64);
  if (raw?.kind === 'link') return isId(raw.project) && repo && isId(raw.sentAt) ? { kind: 'link', project: raw.project, repo, sentAt: raw.sentAt } : undefined;
  if (raw?.kind === 'failed') return to ? { kind: 'failed', to } : undefined;
  if (raw?.kind === 'entries') {
    const entries = Array.isArray(raw.entries) ? raw.entries.filter((e): e is string => typeof e === 'string' && e.length <= LIMITS.docSectionLength) : [];
    return to && isId(raw.part) && isId(raw.parts) && raw.part <= raw.parts ? { kind: 'entries', to, part: raw.part, parts: raw.parts, entries } : undefined;
  }
  if (raw?.kind === 'proposal') {
    const card = readDraft(raw.card as Record<string, unknown> | undefined);
    return isId(raw.project) && repo && card ? { kind: 'proposal', project: raw.project, repo, card } : undefined;
  }
  if (raw?.kind === 'claims' && isId(raw.project) && repo && Array.isArray(raw.claims)) {
    const claims = (raw.claims as Array<{ card?: unknown; pull?: unknown } | null>).flatMap((c) =>
      typeof c?.card === 'string' && CARD_ID.test(c.card) && isId(c.pull) ? [{ card: c.card, pull: c.pull }] : [],
    );
    return { kind: 'claims', project: raw.project, repo, claims: claims.slice(0, 100) };
  }
}

function readWorkspaces(raw: unknown[]): WorkspaceDTO[] {
  return raw.slice(0, 100).flatMap((w) => {
    const { id, folder, repo, name, also } = (w ?? {}) as Record<string, unknown>;
    const path = short(folder, LIMITS.harnessFieldLength);
    if (typeof id !== 'string' || !WORKSPACE_ID.test(id) || !path) return [];
    const named = short(name, LIMITS.projectNameLength);
    const others = spaceIds(also);
    return [{ id, folder: path, ...(typeof repo === 'string' && isRepoName(repo) && { repo }), ...(named && { name: named }), ...(others?.length && { also: others }) }];
  });
}

function spaceIds(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > 20 || !raw.every((id) => typeof id === 'string' && WORKSPACE_ID.test(id))) return;
  return [...new Set(raw as string[])];
}

function readProject(raw: { workspace?: unknown; name?: unknown; also?: unknown; sentAt?: unknown } | undefined) {
  const name = short(raw?.name, LIMITS.projectNameLength)?.trim();
  const also = spaceIds(raw?.also);
  if (!raw || typeof raw.workspace !== 'string' || !WORKSPACE_ID.test(raw.workspace) || !name || !also || also.includes(raw.workspace) || !isId(raw.sentAt)) return;
  return { workspace: raw.workspace, name, also, sentAt: raw.sentAt };
}

function readAsk(raw: Record<string, unknown> | undefined): AskDTO | undefined {
  const kind = raw?.kind;
  if (!raw || (kind !== 'link' && kind !== 'connect')) return;
  const to = short(raw.to, 64);
  const harness = short(raw.harness, LIMITS.harnessFieldLength);
  const [repo, folder] = [short(raw.repo, 100), short(raw.folder, LIMITS.harnessFieldLength)];
  const place = folder && (!repo || isRepoName(repo)) ? { folder, ...(repo && { repo }) } : undefined;
  if (raw.step === 'request') {
    if (kind === 'link') return harness ? { kind, step: 'request', harness } : undefined;
    return place && { kind, step: 'request', ...place };
  }
  if (raw.step === 'approve' || raw.step === 'decline') {
    if (!to || !isId(raw.sentAt)) return;
    if (raw.step === 'decline' || kind === 'link') return { kind, step: raw.step, to, sentAt: raw.sentAt } as AskDTO;
    return place && { kind, step: 'approve', to, sentAt: raw.sentAt, ...place };
  }
  if (raw.step !== 'done' && raw.step !== 'failed') return;
  const note = short(raw.note, LIMITS.runNoteLength);
  return to ? { kind, step: raw.step, to, ...(note && { note }) } : undefined;
}

const PERMIT_WHAT: ReadonlyArray<Extract<PermitDTO, { kind: 'question' }>['what']> = ['run', 'edit', 'read', 'fetch', 'other'];
const PERMIT_OUTCOMES: ReadonlyArray<Extract<PermitDTO, { kind: 'settled' }>['outcome']> = ['allowed', 'allowedForRun', 'denied', 'expired', 'stopped', 'stale'];
const PERMIT_DECISIONS: ReadonlyArray<Extract<PermitDTO, { kind: 'answer' }>['decision']> = ['once', 'run', 'deny'];

export function readQuestions(raw: unknown): AgentQuestion[] | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > 4) return;
  const text = (value: unknown) => short(value, LIMITS.messageLength);
  const questions = (raw as Array<Record<string, unknown> | null>).flatMap((q) => {
    const [header, question] = [text(q?.header), text(q?.question)];
    const given = Array.isArray(q?.options) ? (q.options as Array<Record<string, unknown> | null>) : [];
    const options = given.flatMap((o) => {
      const [label, description] = [text(o?.label), text(o?.description)];
      return label && description !== undefined ? [{ label, description }] : [];
    });
    if (header === undefined || !question || options.length !== given.length || options.length < 2 || options.length > 4) return [];
    return [{ header, question, options, ...(q!.multi === true && { multi: true as const }) }];
  });
  return questions.length === raw.length ? questions : undefined;
}

function readAnswers(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > 4) return;
  return raw.every((a): a is string => !!short(a, LIMITS.messageLength)) ? raw : undefined;
}

function readPermit(raw: Record<string, unknown> | undefined): PermitDTO | undefined {
  if (!raw) return;
  if (raw.kind === 'question') {
    const [request, to] = [isId(raw.request) ? raw.request : undefined, short(raw.to, 64)];
    const what = PERMIT_WHAT.find((w) => w === raw.what);
    const detail = short(raw.detail, LIMITS.messageLength);
    if (!what || detail === undefined || !isId(raw.expires) || (request === undefined) === (to === undefined)) return;
    const questions = readQuestions(raw.questions);
    return { kind: 'question', ...(request !== undefined && { request }), ...(to && { to }), what, detail, ...(questions && { questions }), expires: raw.expires };
  }
  const to = short(raw.to, 64);
  if (!to) return;
  if (raw.kind === 'settled') {
    const outcome = PERMIT_OUTCOMES.find((o) => o === raw.outcome);
    return outcome && { kind: 'settled', to, outcome };
  }
  const decision = PERMIT_DECISIONS.find((d) => d === raw.decision);
  const seen = short(raw.seen, 64);
  const answers = readAnswers(raw.answers);
  return raw.kind === 'answer' && decision && seen && isId(raw.sentAt) ? { kind: 'answer', to, decision, ...(answers && { answers }), seen, sentAt: raw.sentAt } : undefined;
}

export const permitHash = (question: Extract<PermitDTO, { kind: 'question' }>) => textHash(`${question.what}\n${question.detail}`);

const NOTE_KINDS: ReadonlyArray<CardNoteDTO['kind']> = ['ready', 'review', 'waiting'];

function readCardNote(raw: Record<string, unknown> | undefined): CardNoteDTO | undefined {
  const [card, docId, section] = [short(raw?.card, 8), short(raw?.docId, 64), short(raw?.section, 64)];
  const kind = NOTE_KINDS.find((k) => k === raw?.kind);
  return kind && card && CARD_ID.test(card) && docId && section ? { kind, card, docId, section } : undefined;
}

const PREVIEW = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function readFile(raw: Record<string, unknown> | undefined): FileDTO | undefined {
  const [id, key, name, type] = [raw?.id, raw?.key, plainName(short(raw?.name, LIMITS.fileNameLength) ?? ''), raw?.type];
  if (typeof id !== 'string' || !FILE_ID.test(id) || typeof key !== 'string' || !FILE_KEY.test(key) || !name) return;
  if (typeof type !== 'string' || !FILE_TYPE_LIST.includes(type) || !isSize(raw?.size) || raw.size > LIMITS.fileBytes) return;
  if (!isFileHash(raw.hash)) return;
  const file: FileDTO = { id, key, name, type, size: raw.size, ...(raw.hash && { hash: raw.hash }) };
  if (isSize(raw.width) && isSize(raw.height)) Object.assign(file, { width: raw.width, height: raw.height });
  const preview = short(raw.preview, LIMITS.previewLength);
  if (preview && PREVIEW.test(preview)) file.preview = preview;
  return file;
}

function readFiles(raw: unknown): { files?: FileDTO[] } {
  const files = Array.isArray(raw) ? raw.slice(0, LIMITS.promptFiles).flatMap((f) => readFile(f as Record<string, unknown>) ?? []) : [];
  return files.length ? { files } : {};
}

const isBotId = (value: unknown): value is string => typeof value === 'string' && BOT_ID.test(value);

function readBotCard(raw: unknown): BotCardDTO | undefined {
  const { id, name, face, job } = (raw ?? {}) as Record<string, unknown>;
  const [named, does] = [short(name, LIMITS.botNameLength)?.trim(), short(job, LIMITS.botJobLength)];
  if (!isBotId(id) || !named || does === undefined || !Number.isInteger(face) || (face as number) < 0 || (face as number) >= BOT_FACES) return;
  return { id, name: named, face: face as number, job: does };
}

function readBot(raw: unknown): BotDTO | undefined {
  const card = readBotCard(raw);
  const record = (raw ?? {}) as Record<string, unknown>;
  const { tone, persona, daily } = record;
  const [voice, words] = [BOT_TONES.find((t) => t === tone), short(persona, LIMITS.botPersonaLength)];
  if (!card || !voice || words === undefined) return;
  const harness = short(record.harness, LIMITS.harnessFieldLength);
  const { model, effort } = readControls(record);
  const on = (['bots', 'asleep', 'web'] as const).filter((flag) => record[flag] === true);
  return {
    ...card,
    tone: voice,
    persona: words,
    ...(typeof daily === 'string' && DAILY.test(daily) && { daily }),
    ...(harness && { harness }),
    ...(model && { model }),
    ...(effort && { effort }),
    ...(isId(record.board) && { board: record.board }),
    ...(typeof record.folder === 'string' && (isRepoName(record.folder) || WORKSPACE_ID.test(record.folder)) && { folder: record.folder }),
    ...Object.fromEntries(on.map((flag) => [flag, true as const])),
  };
}

export function readBotNote(raw: Record<string, unknown> | undefined): BotNoteDTO | undefined {
  if (!raw) return;
  const { kind, sentAt } = raw;
  const [name, title] = [short(raw.name, LIMITS.botNameLength), short(raw.title, LIMITS.botTitleLength)];
  const [bot, talk] = [isBotId(raw.bot) ? raw.bot : undefined, isBotId(raw.talk) ? raw.talk : undefined];
  const from = isId(raw.from) ? { from: raw.from } : {};
  const over = raw.over === true ? { over: true as const } : {};
  if (isId(sentAt)) {
    if (kind === 'save') {
      const saved = readBot(raw.bot);
      return saved && { kind, bot: saved, sentAt };
    }
    if ((kind === 'remove' || kind === 'say') && bot) return { kind, bot, sentAt };
    if ((kind === 'step' || kind === 'end') && talk) return { kind, talk, sentAt };
    return;
  }
  if (kind === 'saved') {
    const saved = readBot(raw.bot);
    return saved && { kind, bot: saved, ...(Array.isArray(raw.all) && { all: raw.all.filter(isBotId) }) };
  }
  if (kind === 'removed' && bot) return { kind, bot };
  if ((kind === 'said' || kind === 'ask') && bot && name) {
    const to = short(raw.to, 64);
    return { kind: 'said', bot, name, ...from, ...(to && { to }), ...(raw.failed === true && { failed: true }) };
  }
  if (kind === 'did' && bot) return { kind, bot, ...from };
  if (kind === 'line' && talk && title) {
    const [a, b] = Array.isArray(raw.pair) ? raw.pair.slice(0, 2).map(readBotCard) : [];
    return a && b && { kind, talk, title, pair: [a, b], ...(isBotId(raw.by) && { by: raw.by }), ...from, ...over };
  }
  if (kind === 'post' && bot && name) return { kind, bot, name };
}

function readMark(raw: Record<string, unknown> | undefined): MessageContent['mark'] {
  const to = short(raw?.to, 64);
  const title = short(raw?.title, LIMITS.docTitleLength);
  const until = raw?.until as number;
  const fields = {
    ...(title !== undefined && { title }),
    ...(typeof raw?.pinned === 'boolean' && { pinned: raw.pinned }),
    ...(Number.isSafeInteger(until) && until >= 0 && { until }),
  };
  if (to && Object.keys(fields).length) return { to, ...fields };
}

function readSchedule(raw: Record<string, unknown> | undefined): MessageContent['schedule'] {
  const id = short(raw?.id, 64);
  const sentAt = raw?.sentAt;
  if (!id || !isId(sentAt)) return;
  if (raw!.remove === true) return { id, sentAt, remove: true };
  const { at, days, repo, project } = raw!;
  const text = short(raw!.text, LIMITS.messageLength);
  if (typeof at !== 'string' || !DAILY.test(at) || !text || typeof repo !== 'string' || !isRepoName(repo)) return;
  if (!Array.isArray(days) || !days.length || new Set(days).size !== days.length || !days.every((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6)) return;
  const harness = short(raw!.harness, LIMITS.harnessFieldLength);
  return { id, sentAt, at, days, text, repo, ...(isId(project) && { project }), ...(harness && { harness }), ...readControls(raw!), ...(raw!.asks === true && { asks: true }), ...(raw!.events === true && { events: true }), ...(raw!.paused === true && { paused: true }) };
}

function readScheduleState(raw: unknown): ScheduledTaskDTO[] | undefined {
  if (!Array.isArray(raw)) return;
  return (raw as Array<Record<string, unknown> | null>).slice(0, LIMITS.schedules).flatMap((task) => {
    const id = short(task?.id, 64);
    return id ? [{ id, ...(isId(task!.sentAt) && { sentAt: task!.sentAt }), ...(isId(task!.next) && { next: task!.next }), ...(isId(task!.skipped) && { skipped: task!.skipped }) }] : [];
  });
}

function readContent(value: unknown): MessageContent {
  const raw = value as {
    text?: unknown;
    replyTo?: Partial<QuotedMessage>;
    reaction?: { messageId?: unknown; emoji?: unknown; senderId?: unknown; clientId?: unknown };
    pull?: Partial<PullCardDTO>;
    run?: Record<string, unknown>;
    prompt?: Record<string, unknown>;
    added?: Record<string, unknown>;
    dismissed?: Record<string, unknown>;
    mark?: Record<string, unknown>;
    link?: { workspace?: unknown; team?: unknown; on?: unknown };
    use?: { team?: unknown; skill?: unknown; on?: unknown; approver?: unknown };
    forget?: { repo?: unknown; workspace?: unknown; sentAt?: unknown };
    workspaces?: unknown;
    project?: { workspace?: unknown; name?: unknown; also?: unknown; sentAt?: unknown };
    trust?: { user?: unknown; fingerprint?: unknown; sentAt?: unknown };
    sleep?: { sentAt?: unknown };
    pick?: { sentAt?: unknown };
    setup?: { sentAt?: unknown; choice?: unknown };
    setupState?: Record<string, unknown>;
    board?: Record<string, unknown>;
    ask?: Record<string, unknown>;
    card?: Record<string, unknown>;
    permit?: Record<string, unknown>;
    file?: Record<string, unknown>;
    sessions?: { repo?: unknown; sentAt?: unknown };
    sessionList?: Record<string, unknown>;
    files?: { repo?: unknown; workspace?: unknown; sentAt?: unknown };
    fileList?: { to?: unknown; files?: unknown; commands?: unknown };
    changes?: Record<string, unknown>;
    changeList?: Record<string, unknown>;
    patch?: Record<string, unknown>;
    schedule?: Record<string, unknown>;
    scheduleState?: unknown;
    bot?: Record<string, unknown>;
  } | null;
  if (typeof raw?.text !== 'string') throw new TamperedMessageError('malformed content');
  const content: MessageContent = { text: raw.text };
  const quote = raw.replyTo;
  if (quote && isId(quote.id) && (isId(quote.senderId) || quote.senderId === 0) && typeof quote.text === 'string') {
    content.replyTo = { id: quote.id, senderId: quote.senderId, text: quote.text.slice(0, LIMITS.quoteLength) };
  }
  const reaction = raw.reaction;
  if (reaction && isId(reaction.messageId) && typeof reaction.emoji === 'string' && reaction.emoji.length <= EMOJI_LENGTH) {
    content.reaction = { messageId: reaction.messageId, emoji: reaction.emoji };
    if (isId(reaction.senderId) || reaction.senderId === 0) content.reaction.senderId = reaction.senderId;
    if (typeof reaction.clientId === 'string') content.reaction.clientId = reaction.clientId;
  }
  const pull = readPull(raw.pull);
  if (pull) content.pull = pull;
  const run = readRun(raw.run);
  if (run) content.run = run;
  const prompt = readPrompt(raw.prompt);
  if (prompt) content.prompt = prompt;
  const [to, draft, card] = [short(raw.added?.to, 64), short(raw.added?.draft, 64), short(raw.added?.card, 16)];
  if (to && draft && card) content.added = { to, draft, card };
  const dismissed = short(raw.dismissed?.to, 64);
  if (dismissed) content.dismissed = { to: dismissed, ...(raw.dismissed?.undo === true && { undo: true }) };
  const mark = readMark(raw.mark);
  if (mark) content.mark = mark;
  const link = raw.link;
  if (typeof link?.workspace === 'string' && WORKSPACE_ID.test(link.workspace) && isId(link.team) && typeof link.on === 'boolean') content.link = { workspace: link.workspace, team: link.team, on: link.on };
  const use = raw.use;
  if (isId(use?.team) && typeof use.skill === 'string' && SECTION_ID.test(use.skill) && typeof use.on === 'boolean') content.use = { team: use.team, skill: use.skill, on: use.on, ...(isId(use.approver) && { approver: use.approver }) };
  if (typeof raw.forget?.repo === 'string' && isRepoName(raw.forget.repo) && isId(raw.forget.sentAt)) content.forget = { repo: raw.forget.repo, sentAt: raw.forget.sentAt };
  else if (typeof raw.forget?.workspace === 'string' && WORKSPACE_ID.test(raw.forget.workspace) && isId(raw.forget.sentAt)) content.forget = { workspace: raw.forget.workspace, sentAt: raw.forget.sentAt };
  if (Array.isArray(raw.workspaces)) content.workspaces = readWorkspaces(raw.workspaces);
  const project = readProject(raw.project);
  if (project) content.project = project;
  const fingerprint = short(raw.trust?.fingerprint, 64);
  if (isId(raw.trust?.user) && fingerprint && isId(raw.trust.sentAt)) content.trust = { user: raw.trust.user, fingerprint, sentAt: raw.trust.sentAt };
  if (isId(raw.sleep?.sentAt)) content.sleep = { sentAt: raw.sleep.sentAt };
  if (isId(raw.pick?.sentAt)) content.pick = { sentAt: raw.pick.sentAt };
  if (isId(raw.setup?.sentAt)) {
    const choice = readChoice(raw.setup.choice);
    content.setup = { sentAt: raw.setup.sentAt, ...(choice && { choice }) };
  }
  const state = readSetupState(raw.setupState);
  if (state) content.setupState = state;
  const board = readBoardSync(raw.board);
  if (board) content.board = board;
  const ask = readAsk(raw.ask);
  if (ask) content.ask = ask;
  const note = readCardNote(raw.card);
  if (note) content.card = note;
  const permit = readPermit(raw.permit);
  if (permit) content.permit = permit;
  const file = readFile(raw.file);
  if (file) content.file = file;
  if (typeof raw.sessions?.repo === 'string' && isRepoName(raw.sessions.repo) && isId(raw.sessions.sentAt)) content.sessions = { repo: raw.sessions.repo, sentAt: raw.sessions.sentAt };
  const list = raw.sessionList;
  const [listTo, listHarness] = [short(list?.to, 64), short(list?.harness, LIMITS.harnessFieldLength)];
  if (listTo && listHarness && typeof list!.repo === 'string' && isRepoName(list!.repo)) content.sessionList = { to: listTo, repo: list!.repo, harness: listHarness, sessions: readTerminalSessions(list!.sessions), ...(list!.failed === true && { failed: true as const }) };
  const files = raw.files;
  if (files && isId(files.sentAt)) {
    if (typeof files.repo === 'string' && isRepoName(files.repo)) content.files = { repo: files.repo, sentAt: files.sentAt };
    else if (typeof files.workspace === 'string' && WORKSPACE_ID.test(files.workspace)) content.files = { workspace: files.workspace, sentAt: files.sentAt };
  }
  const fileList = readFileList(raw.fileList);
  if (fileList) content.fileList = fileList;
  const changes = readChanges(raw.changes);
  if (changes) content.changes = changes;
  const changeList = readChangeList(raw.changeList);
  if (changeList) content.changeList = changeList;
  const patch = readPatch(raw.patch);
  if (patch) content.patch = patch;
  const schedule = readSchedule(raw.schedule);
  if (schedule) content.schedule = schedule;
  const scheduleState = readScheduleState(raw.scheduleState);
  if (scheduleState) content.scheduleState = scheduleState;
  const bot = readBotNote(raw.bot);
  if (bot) content.bot = bot;
  return content;
}

export async function decryptMessage(
  chatKey: CryptoKey,
  senderSignPublic: string,
  meta: MessageMeta,
  envelope: EnvelopeDTO,
): Promise<string> {
  return (await decryptContent(chatKey, senderSignPublic, meta, envelope)).text;
}

export async function decryptContent(
  chatKey: CryptoKey,
  senderSignPublic: string,
  meta: MessageMeta,
  envelope: EnvelopeDTO,
): Promise<MessageContent> {
  return readContent(await unseal(chatKey, senderSignPublic, header(meta, envelope.kid), envelope));
}

export async function isSigned(senderSignPublic: string, meta: MessageMeta, envelope: EnvelopeDTO): Promise<boolean> {
  try {
    await checkSignature(senderSignPublic, header(meta, envelope.kid), envelope);
    return true;
  } catch {
    return false;
  }
}

async function checkSignature(signPublic: string, head: string, envelope: EnvelopeDTO): Promise<void> {
  if (envelope.v !== 1) throw new TamperedMessageError('unknown version');
  const verifyKey = await subtle().importKey('raw', fromBase64Url(signPublic), ECDSA, false, ['verify']);
  const signed = utf8(`${head}|iv:${envelope.iv}|ct:${envelope.ct}`);
  if (!(await subtle().verify(SIGN, verifyKey, fromBase64Url(envelope.sig), signed))) {
    throw new TamperedMessageError('bad signature');
  }
}

async function unseal(chatKey: CryptoKey, signPublic: string, head: string, envelope: EnvelopeDTO): Promise<unknown> {
  await checkSignature(signPublic, head, envelope);
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(envelope.iv), additionalData: utf8(head) },
      chatKey,
      fromBase64Url(envelope.ct),
    );
  } catch {
    throw new TamperedMessageError('decryption failed');
  }
  return JSON.parse(decoder.decode(unpadContent(new Uint8Array(plain))));
}


export const FILE_OVERHEAD = 28;

export const UNHASHED_FILES_UNTIL = Date.UTC(2027, 0, 31);

export async function encryptFile(plain: Uint8Array<ArrayBuffer>): Promise<{ key: string; hash: string; data: Uint8Array<ArrayBuffer> }> {
  const raw = randomBytes(32);
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const iv = randomBytes(12);
  const data = await subtle().encrypt({ name: 'AES-GCM', iv }, key, plain);
  return { key: toBase64Url(raw), hash: toBase64Url(await sha('SHA-256', plain)), data: concat(iv, new Uint8Array(data)) };
}

export async function decryptFile({ key, hash }: { key: string; hash?: string }, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const cryptoKey = await subtle().importKey('raw', fromBase64Url(key), 'AES-GCM', false, ['decrypt']);
  try {
    const plain = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, cryptoKey, data.subarray(12)));
    if (hash === undefined ? Date.now() < UNHASHED_FILES_UNTIL : hash === toBase64Url(await sha('SHA-256', plain))) return plain;
  } catch {
  }
  throw new TamperedMessageError('file decryption failed');
}


export interface DocMeta {
  conversationId: number;
  authorId: number;
  docId: string;
  section: string;
}

export interface DocContent {
  text: string;
  pos?: number;
  removed?: boolean;
  board?: 'decisions' | 'roadmap';
  repo?: string;
  opened?: true;
  context?: true;
  entry?: ContextEntry;
}

const docHeader = (meta: DocMeta, keyId: string) =>
  `webchat/doc/v1|conv:${meta.conversationId}|kid:${keyId}|from:${meta.authorId}|doc:${meta.docId}|sec:${meta.section}`;

export const encryptDoc = (chatKey: CryptoKey, keyId: string, signPrivate: CryptoKey, meta: DocMeta, content: DocContent) =>
  seal(chatKey, keyId, signPrivate, docHeader(meta, keyId), content);

export async function decryptDoc(chatKey: CryptoKey, authorSignPublic: string, meta: DocMeta, envelope: EnvelopeDTO): Promise<DocContent> {
  const raw = (await unseal(chatKey, authorSignPublic, docHeader(meta, envelope.kid), envelope)) as Partial<DocContent> | null;
  if (typeof raw?.text !== 'string') throw new TamperedMessageError('malformed content');
  const content: DocContent = { text: raw.text };
  if (typeof raw.pos === 'number' && Number.isFinite(raw.pos)) content.pos = raw.pos;
  if (raw.removed === true) content.removed = true;
  if (raw.board === 'decisions' || raw.board === 'roadmap') content.board = raw.board;
  if (typeof raw.repo === 'string' && isRepoName(raw.repo)) content.repo = raw.repo;
  if (raw.opened === true) content.opened = true;
  if (raw.context === true) content.context = true;
  const entry = readEntry(raw.entry);
  if (entry) content.entry = entry;
  return content;
}


export async function textHash(text: string): Promise<string> {
  return toBase64Url(await sha('SHA-256', utf8(text)));
}

export async function keyFingerprint(keys: PublicKeysDTO): Promise<string> {
  const digest = await sha('SHA-256', concat(fromBase64Url(keys.dh), fromBase64Url(keys.sign)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function safetyCode(a: { id: number; keys: PublicKeysDTO }, b: { id: number; keys: PublicKeysDTO }) {
  const [first, second] = [a, b].sort((x, y) => x.id - y.id);
  const digest = await sha(
    'SHA-512',
    concat(
      utf8('webchat/safety/v1'),
      fromBase64Url(first!.keys.dh),
      fromBase64Url(first!.keys.sign),
      fromBase64Url(second!.keys.dh),
      fromBase64Url(second!.keys.sign),
    ),
  );
  const groups: string[] = [];
  for (let i = 0; i < 12; i++) {
    let value = 0;
    for (let j = 0; j < 5; j++) value = value * 256 + digest[i * 5 + j]!;
    groups.push(String(value % 100_000).padStart(5, '0'));
  }
  return groups;
}


export function newPairingCode(): string {
  const hex = Array.from(randomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
  return hex.match(/.{4}/g)!.join('-');
}

function pairingSecret(code: string): Uint8Array<ArrayBuffer> {
  const hex = code.toLowerCase().replace(/[\s-]/g, '');
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('A pairing code is 32 digits and letters a to f.');
  return new Uint8Array(hex.match(/../g)!.map((pair) => parseInt(pair, 16)));
}

export async function pairingId(code: string): Promise<string> {
  return toBase64Url(await sha('SHA-256', concat(utf8('webchat/pair/id/v1'), pairingSecret(code))));
}

export async function pairingProof(code: string, agent: PublicKeysDTO, owner?: { id: number; keys: PublicKeysDTO }): Promise<string> {
  const key = await subtle().importKey('raw', pairingSecret(code), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signer = owner
    ? [utf8(`webchat/pair/owner/v1:${owner.id}`), fromBase64Url(owner.keys.dh), fromBase64Url(owner.keys.sign)]
    : [utf8('webchat/pair/agent/v1')];
  return toBase64Url(await subtle().sign('HMAC', key, concat(...signer, fromBase64Url(agent.dh), fromBase64Url(agent.sign))));
}


const PICKS_INFO = 'webchat/pair/picks/v1';
const REPLACES_INFO = 'webchat/pair/replaces/v1';

const pairingKey = async (code: string, info: string) =>
  subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: utf8(info) },
    await subtle().importKey('raw', pairingSecret(code), 'HKDF', false, ['deriveKey']),
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );

const pairingAad = (info: string, agent: PublicKeysDTO) => concat(utf8(info), fromBase64Url(agent.dh), fromBase64Url(agent.sign));

async function sealForPairing(info: string, code: string, agent: PublicKeysDTO, value: unknown): Promise<string> {
  const iv = randomBytes(12);
  const data = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: pairingAad(info, agent) }, await pairingKey(code, info), padContent(utf8(JSON.stringify(value))));
  return toBase64Url(concat(iv, new Uint8Array(data)));
}

async function openForPairing(info: string, code: string, agent: PublicKeysDTO, sealed: string): Promise<unknown> {
  const bytes = fromBase64Url(sealed);
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: pairingAad(info, agent) }, await pairingKey(code, info), bytes.subarray(12));
  return JSON.parse(decoder.decode(unpadContent(new Uint8Array(plain))));
}

export const sealPicks = (code: string, agent: PublicKeysDTO, picks: PairingPick[]) => sealForPairing(PICKS_INFO, code, agent, picks);

export async function openPicks(code: string, agent: PublicKeysDTO, sealed: string): Promise<PairingPick[]> {
  try {
    const list = (await openForPairing(PICKS_INFO, code, agent, sealed)) as Array<Record<string, unknown> | null>;
    return list.slice(0, LIMITS.harnesses).flatMap((p) => {
      const name = short(p?.name, LIMITS.harnessFieldLength);
      const version = short(p?.version, 64);
      return name ? [{ name, ...(version && { version }), ...(typeof p?.signedIn === 'boolean' && { signedIn: p.signedIn }) }] : [];
    });
  } catch {
    return [];
  }
}

export const sealReplaces = (code: string, agent: PublicKeysDTO, userId: number) => sealForPairing(REPLACES_INFO, code, agent, userId);

export async function openReplaces(code: string, agent: PublicKeysDTO, sealed: string): Promise<number | undefined> {
  try {
    const id = await openForPairing(REPLACES_INFO, code, agent, sealed);
    return Number.isSafeInteger(id) && (id as number) > 0 ? (id as number) : undefined;
  } catch {
    return undefined;
  }
}
