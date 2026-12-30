import {
  isFileHash,
  isRepoName,
  isSize,
  LIMITS,
  plainName,
  FILE_ID,
  FILE_KEY,
  FILE_TYPE_LIST,
  type CardNoteDTO,
  type ConversationType,
  type EnvelopeDTO,
  type FileDTO,
  type MessageKind,
  type PublicKeysDTO,
  type PullCardDTO,
  type PullChecks,
  type PullReview,
  type SealedBackupDTO,
} from './types.js';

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
  card?: CardNoteDTO;
  file?: FileDTO;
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
const short = (value: unknown, max: number) => (typeof value === 'string' && value.length <= max ? value : undefined);

const NOTE_KINDS: ReadonlyArray<CardNoteDTO['kind']> = ['ready', 'review', 'assign'];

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

function readContent(value: unknown): MessageContent {
  const raw = value as {
    text?: unknown;
    replyTo?: Partial<QuotedMessage>;
    reaction?: { messageId?: unknown; emoji?: unknown; senderId?: unknown; clientId?: unknown };
    pull?: Partial<PullCardDTO>;
    card?: Record<string, unknown>;
    file?: Record<string, unknown>;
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
  const note = readCardNote(raw.card);
  if (note) content.card = note;
  const file = readFile(raw.file);
  if (file) content.file = file;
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
  return content;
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
