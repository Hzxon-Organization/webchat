import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { arrayBuffer } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  createIdentity,
  decryptContent,
  decryptDoc,
  deriveAccountSecrets,
  encryptDoc,
  decryptFile,
  encryptFile,
  encryptMessage,
  importIdentity,
  keyFingerprint,
  pairingId,
  pairingProof,
  sealPicks,
  sealReplaces,
  randomBytes,
  sealIdentity,
  toBase64Url,
  type DocContent,
  type DocMeta,
  type Identity,
  type IdentitySecrets,
  type MessageContent,
} from '../shared/e2ee.ts';
import { cardSections } from '../shared/board.ts';
import { libraryOf, oldestDoc, unpack, type ContextEntry } from '../shared/context.ts';
import { Keyring, type Taken } from '../shared/keyring.ts';
import {
  fileTypeOf,
  PAIRING_TTL_MS,
  type FileDTO,
  type BootstrapDTO,
  type ConfigDTO,
  type ConversationDTO,
  type DocDTO,
  type DocRevisionDTO,
  type MessageDTO,
  type MessageKind,
  type PairingDTO,
  type PairingPick,
  type PairingInput,
  type ProjectDTO,
  type PublicKeysDTO,
  type SyncRequest,
  type SyncResponse,
  type UploadDTO,
  type UserDTO,
} from '../shared/types.ts';
import { Api, ApiError, send } from './api.ts';
import { writeState } from './pluginFiles.ts';
import { REQUEST_TTL_MS, type Owed } from './runs.ts';

export interface AccountFile {
  server: string;
  username: string;
  userId: number;
  authKey: string;
  secrets: IdentitySecrets;
  cookie: string;
  pins: Record<number, string>;
  replaced?: Record<number, string[]>;
  taken?: Record<number, Taken>;
  chats?: Record<number, string>;
  generals?: Record<number, number>;
  had?: Record<string, number[]>;
  trusted?: Record<number, number>;
  cursor: number;
  sinceList?: Record<number, number>;
  owner: number | null;
  pairing?: string;
  copied?: boolean;
  picked?: string[];
  handled?: Record<string, number>;
  running?: TakenRequest[];
}

export interface TakenRequest {
  message: number;
  conversation: number;
  card: string;
  clientId?: string;
  owed?: Owed;
}

export interface Credentials {
  server: string;
  username: string;
  password: string;
  kdfIterations?: number;
}

export interface OpenedMessage extends MessageDTO {
  content: MessageContent | null;
  security: 'encrypted' | 'plain' | 'github' | 'failed';
}

export interface DocSection {
  id: string;
  text: string;
  pos: number;
  authorId: number;
}

export const SYNC_INTERVAL_MS = 15_000;
const IDLE_AFTER_MS = 60 * 60_000;

export const checkInEvery = (idleMs: number) => (idleMs >= IDLE_AFTER_MS ? 60_000 : SYNC_INTERVAL_MS);

export function readPairing(pasted: string, server: string) {
  const at = pasted.lastIndexOf('#');
  if (at >= 0) return { server: pasted.slice(0, at).trim(), code: pasted.slice(at + 1) };
  if (!server) throw new Error('Paste the whole code that WebChat shows, with its address.');
  return { server, code: pasted };
}

const handedKey = (m: MessageDTO) => `${m.senderId}:${m.clientId}`;

export class AgentClient {
  readonly api: Api;
  readonly id: number;
  readonly identity: Identity;
  users = new Map<number, UserDTO>();
  projects: ProjectDTO[] = [];
  conversations = new Map<number, ConversationDTO>();
  docs: DocDTO[] = [];
  private stamp = '';
  private readonly tabId = crypto.randomUUID();
  private readonly keys: Keyring;
  private readonly seen = new Map<number, number>();
  private readonly handed = new Map<string, number>();
  private readonly floor: number;
  sent?: (message: MessageDTO) => void;
  repos: string[] | null = null;
  protocol = 0;
  private written: Promise<void> = Promise.resolve();

  private constructor(
    private readonly file: AccountFile,
    private readonly filePath: string,
    identity: Identity,
  ) {
    this.api = new Api(file.server, file.cookie);
    this.id = file.userId;
    this.identity = identity;
    const saveReplaced = (conversationId: number, keyIds: string[]) => {
      (this.file.replaced ??= {})[conversationId] = keyIds;
      this.save().catch(() => undefined);
    };
    this.keys = new Keyring({ id: file.userId, identity, owner: file.owner }, file.replaced ?? {}, saveReplaced, {
      get: async (conversationId) => this.file.taken?.[conversationId],
      set: async (conversationId, taken) => {
        (this.file.taken ??= {})[conversationId] = taken;
        this.save().catch(() => undefined);
      },
      getChat: async (conversationId) => this.file.chats?.[conversationId],
      setChat: async (conversationId, chat) => {
        (this.file.chats ??= {})[conversationId] = chat;
        this.save().catch(() => undefined);
      },
      general: async (projectId, first) => {
        const generals = (this.file.generals ??= {});
        if (!(projectId in generals)) {
          generals[projectId] = first;
          this.save().catch(() => undefined);
        }
        return generals[projectId]!;
      },
      had: async (chatKey, userIds) => {
        const had = (this.file.had ??= {});
        const all = [...new Set([...(had[chatKey] ?? []), ...userIds])];
        if (all.length !== had[chatKey]?.length) {
          had[chatKey] = all;
          this.save().catch(() => undefined);
        }
        return all;
      },
    });
    this.keys.takesOldDirect = !file.chats;
    this.floor = file.cursor;
  }

  get owner() {
    return this.file.owner ?? null;
  }

  get picked() {
    return this.file.picked;
  }

  get pairing() {
    return this.file.pairing;
  }

  get copied() {
    return this.file.copied;
  }

  async markCopied() {
    this.file.copied = true;
    await this.save();
  }

  static async signUp(filePath: string, credentials: Credentials, displayName: string, inviteCode: string) {
    const api = new Api(credentials.server);
    const { authKey, backupKey } = await secretsFor(api, credentials);
    const secrets = await createIdentity();
    const user = await api.request<UserDTO>('POST', '/auth/register', {
      username: credentials.username,
      displayName,
      authKey,
      inviteCode,
      keys: { ...secrets.publicKeys, backup: await sealIdentity(secrets, backupKey) },
    });
    const file = { server: credentials.server, username: credentials.username, userId: user.id, authKey, secrets, cookie: api.cookie, owner: null, pins: {} };
    return AgentClient.create(filePath, file, 'wx');
  }

  static async pair(filePath: string, server: string, code: string, pollMs = 2000, picks?: PairingPick[], replaces?: number) {
    const old = await fs.readFile(filePath, 'utf8').then((text) => JSON.parse(text) as AccountFile).catch(() => null);
    if (old?.server === server) replaces ??= old.userId;
    const api = new Api(server);
    const secrets = await createIdentity();
    const keys = secrets.publicKeys;
    const authKey = toBase64Url(randomBytes(32));
    const id = await pairingId(code);
    const half: PairingInput = {
      id,
      keys,
      proof: await pairingProof(code, keys),
      authKey,
      ...(picks && { picks: await sealPicks(code, keys, picks) }),
      ...(replaces !== undefined && { replaces: await sealReplaces(code, keys, replaces) }),
    };
    await api.request('POST', '/pairings', half);
    const until = Date.now() + PAIRING_TTL_MS;
    let approved: PairingDTO['approved'] | undefined;
    while (!(approved = (await api.request<PairingDTO | undefined>('GET', `/pairings/${id}`))?.approved)) {
      if (Date.now() > until) throw new Error('Nobody approved the pairing within 10 minutes. Make a new code in WebChat.');
      await sleep(pollMs);
    }
    const { user, owner, proof } = approved;
    if (proof !== (await pairingProof(code, keys, owner))) {
      throw new Error('The approval does not match the pairing code, so the server may have swapped keys. Make a new code.');
    }
    if (user.keys?.dh !== keys.dh || user.keys.sign !== keys.sign) throw new Error('The server made the account with other keys.');
    await api.request('POST', '/auth/login', { username: user.username, authKey });
    const pins = { [owner.id]: await keyFingerprint(owner.keys) };
    return AgentClient.create(filePath, { server, username: user.username, userId: user.id, authKey, secrets, cookie: api.cookie, owner: owner.id, pins, pairing: id, copied: false, ...(picks && { picked: picks.map((p) => p.name) }) });
  }

  async copyTo(filePath: string) {
    // A rename replaces even a file that this process cannot open.
    await fs.open(filePath, 'r+').then((file) => file.close(), (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    const { cursor } = await this.request<BootstrapDTO>('GET', '/bootstrap');
    const copy = new AgentClient({ ...this.file, cursor, running: undefined, handled: undefined, copied: undefined }, filePath, this.identity);
    await copy.save();
    return copy;
  }

  static async load(filePath: string) {
    const file = JSON.parse(await fs.readFile(filePath, 'utf8')) as AccountFile;
    if (file.running && !Array.isArray(file.running)) file.running = [file.running];
    return new AgentClient(file, filePath, await importIdentity(file.secrets));
  }

  private static async create(filePath: string, data: Omit<AccountFile, 'cursor'>, flag?: string) {
    const api = new Api(data.server, data.cookie);
    const { cursor } = await api.request<BootstrapDTO>('GET', '/bootstrap');
    const file: AccountFile = { chats: {}, ...data, cursor };
    const client = new AgentClient(file, filePath, await importIdentity(file.secrets));
    await client.save(flag);
    return client;
  }

  private save(flag?: string) {
    this.written = this.written
      .catch(() => undefined)
      .then(async () => {
        this.file.cookie = this.api.cookie;
        await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
        const text = JSON.stringify(this.file, null, 2) + '\n';
        await (flag ? fs.writeFile(this.filePath, text, { flag, mode: 0o600 }) : writeState(this.filePath, text));
      });
    return this.written;
  }

  get running() {
    return this.file.running ?? [];
  }

  get sinceList() {
    return (this.file.sinceList ??= {});
  }

  async saveRunning(running: TakenRequest[]) {
    this.file.running = running;
    await this.save();
  }

  remember(clientId: string, sentAt: number) {
    if (!clientId) return true;
    const handled = (this.file.handled ??= {});
    if (handled[clientId] !== undefined) return false;
    handled[clientId] = Math.min(sentAt, Date.now() + REQUEST_TTL_MS);
    const cutoff = Date.now() - REQUEST_TTL_MS;
    for (const [id, at] of Object.entries(handled)) if (at < cutoff) delete handled[id];
    this.save().catch(() => undefined);
    return true;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    try {
      return await this.api.request<T>(method, path, body);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      await this.api.request('POST', '/auth/login', { username: this.file.username, authKey: this.file.authKey });
      await this.save();
      return this.api.request<T>(method, path, body);
    }
  }

  async sync(): Promise<OpenedMessage[]> {
    const fresh: MessageDTO[] = [];
    let dirty = false;
    for (let rounds = 0; rounds < 10; rounds++) {
      const body: SyncRequest = { cursor: this.file.cursor, stamp: this.stamp, attentive: true, tabId: this.tabId, endpoint: null, repos: this.repos ?? undefined, protocol: this.protocol };
      const answer = await this.request<SyncResponse>('POST', '/sync', body).catch((error: unknown) => {
        if (fresh.length === 0) throw error;
      });
      if (!answer) break;
      dirty ||= answer.cursor !== this.file.cursor;
      this.file.cursor = answer.cursor;
      this.stamp = answer.stamp;
      if (!answer.changed) break;
      for (const m of answer.messages) if (m.id > body.cursor && m.kind !== 'events' && m.conversationId in this.sinceList) this.sinceList[m.conversationId]!++;
      const conversations = await this.keys.admit(answer.conversations, answer.projects);
      dirty = (await this.keys.checkPins(answer.users, this.file.pins)).pinned || dirty;
      this.users = new Map(answer.users.map((u) => [u.id, u]));
      this.projects = answer.projects;
      this.conversations = new Map(conversations.map((c) => [c.id, c]));
      this.docs = answer.docs;
      await Promise.all([...this.conversations.values()].map((c) => this.keys.take(c, this.keysOf)));
      if (this.keys.takesOldDirect) {
        this.keys.takesOldDirect = false;
        this.file.chats ??= {};
        dirty = true;
      }
      fresh.push(...answer.messages);
      if (!answer.more) break;
    }
    if (dirty) await this.save();
    const mine = [...new Map(fresh.map((m) => [m.id, m])).values()]
      .filter((m) => this.isNew(m))
      .sort((a, b) => a.id - b.id);
    const newest = Math.max(0, ...fresh.map((m) => m.createdAt));
    for (const [id, sentAt] of this.seen) if (sentAt < newest - 60_000) this.seen.delete(id);
    for (const m of mine) this.seen.set(m.id, m.createdAt);
    const opened = await Promise.all(mine.map((m) => this.open(m)));
    let trusted = false;
    for (const m of opened) trusted = (await this.trust(m)) || trusted;
    if (trusted) await this.save();
    return opened;
  }

  private isNew(m: MessageDTO) {
    return m.id > this.floor && m.senderId !== this.id && !this.seen.has(m.id) && !this.handed.has(handedKey(m)) && this.conversations.has(m.conversationId);
  }

  async deliver(message: MessageDTO): Promise<OpenedMessage | undefined> {
    if (!this.isNew(message)) return;
    const key = handedKey(message);
    const now = Date.now();
    for (const [k, at] of this.handed) if (at < now - REQUEST_TTL_MS) this.handed.delete(k);
    this.handed.set(key, now);
    const opened = await this.open(message);
    if (opened.security !== 'encrypted') return void this.handed.delete(key);
    if (await this.trust(opened)) await this.save();
    return opened;
  }

  private async trust({ content, security, senderId, conversationId }: OpenedMessage) {
    const trust = content?.trust;
    const keys = trust && this.users.get(trust.user)?.keys;
    if (!keys || security !== 'encrypted' || senderId !== this.owner || this.conversations.get(conversationId)?.type !== 'direct') return false;
    const trusted = (this.file.trusted ??= {});
    if (trust.sentAt <= (trusted[trust.user] ?? 0) || trust.fingerprint !== (await keyFingerprint(keys))) return false;
    trusted[trust.user] = trust.sentAt;
    this.file.pins[trust.user] = trust.fingerprint;
    return true;
  }

  async *watch(signal: AbortSignal, interval: () => number = () => SYNC_INTERVAL_MS, checkedIn: () => void = () => undefined): AsyncGenerator<OpenedMessage> {
    let failures = 0;
    let rung = new AbortController();
    void this.listen(signal, () => rung.abort());
    while (!signal.aborted) {
      try {
        yield* await this.sync();
        failures = 0;
        checkedIn();
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status !== 429 && error.status < 500) throw error;
        failures++;
      }
      const every = interval();
      const delay = failures ? Math.min(60_000, every * 2 ** failures) : every;
      const wake = failures ? signal : AbortSignal.any([signal, rung.signal]);
      await sleep(delay, undefined, { signal: wake }).catch(() => undefined);
      rung = new AbortController();
    }
  }

  private async listen(signal: AbortSignal, onRing: () => void) {
    for (let failures = 0; !signal.aborted; ) {
      const connection = new AbortController();
      let silent: ReturnType<typeof setTimeout> | undefined;
      const heard = () => {
        clearTimeout(silent);
        silent = setTimeout(() => connection.abort(), 60_000);
      };
      heard();
      try {
        const res = await send(`${this.api.baseUrl}/api/events`, {
          headers: { cookie: this.api.cookie, accept: 'text/event-stream' },
          signal: AbortSignal.any([signal, connection.signal]),
        });
        if (!res.ok) throw new ApiError(res.status, 'No event stream.');
        failures = 0;
        onRing();
        const decoder = new TextDecoder();
        let buffer = '';
        for await (const chunk of res) {
          heard();
          buffer += decoder.decode(chunk, { stream: true });
          for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
            if (buffer.slice(0, end).includes('event: ring')) onRing();
            buffer = buffer.slice(end + 2);
          }
        }
      } catch {
      }
      clearTimeout(silent);
      connection.abort();
      await sleep(Math.min(60_000, 1000 * 2 ** failures++), undefined, { signal }).catch(() => undefined);
    }
  }

  keysOf = (userId: number): PublicKeysDTO | null => {
    if (userId === this.id) return this.identity.publicKeys;
    return this.users.get(userId)?.keys ?? null;
  };

  private async currentKey(conversationId: number) {
    const conversation = this.conversations.get(conversationId);
    if (!conversation?.keyId) throw new Error('Not a member of this chat, or it has no key.');
    const key = await this.keys.sealingKey(conversation, this.keysOf);
    if (!key) throw new Error('The chat has no key, or it was replaced.');
    return { keyId: conversation.keyId, key };
  }

  private keyFor(conversation: ConversationDTO, keyId: string): Promise<CryptoKey> {
    return this.keys.keyFor(conversation, keyId, this.keysOf) ?? Promise.reject(new Error('No key for this message.'));
  }

  async open(message: MessageDTO): Promise<OpenedMessage> {
    if (message.kind === 'github') return { ...message, content: null, security: 'github' };
    if (!message.envelope) return { ...message, content: { text: message.body }, security: 'plain' };
    const conversation = this.conversations.get(message.conversationId);
    const signerKeys = message.senderId === null ? null : await this.keys.pinned(message.senderId, this.keysOf(message.senderId));
    if (!conversation || !signerKeys) return { ...message, content: null, security: 'failed' };
    try {
      const key = await this.keyFor(conversation, message.envelope.kid);
      const { conversationId, senderId, urgent, clientId, kind } = message;
      const meta = { conversationId, senderId: senderId!, urgent, clientId: clientId ?? '', kind };
      return { ...message, content: await decryptContent(key, signerKeys.sign, meta, message.envelope), security: 'encrypted' };
    } catch {
      return { ...message, content: null, security: 'failed' };
    }
  }

  async send(conversationId: number, content: MessageContent, options: { urgent?: boolean; kind?: Exclude<MessageKind, 'github'>; fileId?: string; clientId?: string } = {}): Promise<MessageDTO> {
    const { keyId, key } = await this.currentKey(conversationId);
    const quiet = content.board ? content.board.kind !== 'proposal' : content.run?.kind === 'progress' || content.permit?.kind === 'settled' || content.setupState !== undefined;
    const { urgent = false, kind = quiet ? 'sync' : 'message', clientId = crypto.randomUUID() } = options;
    const meta = { conversationId, senderId: this.id, urgent, clientId, kind };
    const envelope = await encryptMessage(key, keyId, this.identity.signPrivate, meta, content);
    try {
      const { id, createdAt } = await this.request<MessageDTO>('POST', `/conversations/${conversationId}/messages`, { envelope, urgent, clientId, kind, fileId: options.fileId });
      const message = { ...meta, id, createdAt, body: '', envelope };
      this.sent?.(message);
      return message;
    } catch (error) {
      if (kind === 'sync' && error instanceof ApiError && error.message === 'Unknown message kind.') return this.send(conversationId, content, { ...options, kind: 'message' });
      if (error instanceof ApiError && error.code === 'stale_key') {
        const { conversations, projects } = await this.request<BootstrapDTO>('GET', '/bootstrap');
        const [listed] = await this.keys.admit(conversations.filter((c) => c.id === conversationId), projects);
        if (listed && listed.keyId !== keyId) {
          this.conversations.set(conversationId, listed);
          return this.send(conversationId, content, options);
        }
      }
      throw error;
    }
  }

  async uploadFile(conversationId: number, plain: Uint8Array<ArrayBuffer>) {
    const sealed = await encryptFile(plain);
    const { id, url } = await this.request<UploadDTO>('POST', `/conversations/${conversationId}/files`, { size: sealed.data.length });
    const res = await send(new URL(url, this.api.baseUrl), { method: 'PUT', body: sealed.data, signal: AbortSignal.timeout(5 * 60_000) }).catch(() => null);
    res?.resume();
    if (!res?.ok) throw new ApiError(res?.status ?? 0, 'The file did not upload.');
    return { id, key: sealed.key, hash: sealed.hash };
  }

  async downloadFile(file: FileDTO) {
    const { url } = await this.request<{ url: string }>('GET', `/files/${file.id}`);
    const res = await send(new URL(url, this.api.baseUrl), { signal: AbortSignal.timeout(5 * 60_000) }).catch(() => null);
    if (!res?.ok) throw new ApiError(res?.status ?? 0, `${file.name} did not download.`);
    const plain = await decryptFile(file, new Uint8Array(await arrayBuffer(res)));
    if (fileTypeOf(file.name, plain) !== file.type) throw new Error(`${file.name} was refused: its contents do not match its name.`);
    return plain;
  }

  async openDoc(doc: DocDTO, revision: DocRevisionDTO): Promise<DocContent | null> {
    const conversation = this.conversations.get(doc.conversationId);
    const authorKeys = await this.keys.pinned(revision.authorId, this.keysOf(revision.authorId));
    if (!conversation || !authorKeys) return null;
    const meta: DocMeta = { conversationId: doc.conversationId, authorId: revision.authorId, docId: doc.id, section: revision.section };
    try {
      return await decryptDoc(await this.keyFor(conversation, revision.envelope.kid), authorKeys.sign, meta, revision.envelope);
    } catch {
      return null;
    }
  }

  private docsOf(projectId: number) {
    return this.docs.filter((d) => d.title && d.conversationId === this.file.generals?.[projectId] && this.conversations.get(d.conversationId)?.projectId === projectId);
  }

  async boardDocs(projectId: number): Promise<Partial<Record<NonNullable<DocContent['board']>, DocDTO>>> {
    const found: Partial<Record<NonNullable<DocContent['board']>, DocDTO>> = {};
    const docs = this.docsOf(projectId);
    const titles = await Promise.all(docs.map((d) => this.openDoc(d, d.title!)));
    docs.forEach((doc, i) => {
      const board = titles[i]?.board;
      if (!board) return;
      const have = found[board];
      if (!have || doc.createdAt < have.createdAt || (doc.createdAt === have.createdAt && doc.id < have.id)) found[board] = doc;
    });
    return found;
  }

  async library(projectId: number, ownerId: number) {
    const docs = this.docsOf(projectId);
    const titles = await Promise.all(docs.map((d) => this.openDoc(d, d.title!)));
    const doc = oldestDoc(docs.filter((_, i) => titles[i]?.context));
    if (!doc) return [];
    const revisions = await this.request<DocRevisionDTO[]>('GET', `/docs/${doc.id}/words`);
    return libraryOf(await Promise.all(revisions.map(async (revision) => ({ revision, content: await this.openDoc(doc, revision) }))), ownerId);
  }

  async entryFiles(entry: ContextEntry) {
    if (!entry.bundle.hash) throw new Error(`${entry.name} has no hash.`);
    const { url } = await this.request<{ url: string }>('GET', `/files/${entry.bundle.id}`);
    const res = await send(new URL(url, this.api.baseUrl), { signal: AbortSignal.timeout(5 * 60_000) }).catch(() => null);
    if (!res?.ok) throw new ApiError(res?.status ?? 0, `${entry.name} did not download.`);
    return unpack(entry, await decryptFile(entry.bundle, new Uint8Array(await arrayBuffer(res))));
  }

  async sections(doc: DocDTO): Promise<DocSection[]> {
    const revisions = (await this.request<DocRevisionDTO[]>('GET', `/docs/${doc.id}`)).filter((r) => r.section !== 'title');
    const contents = await Promise.all(revisions.map((r) => this.openDoc(doc, r)));
    const sections: DocSection[] = [];
    revisions.forEach((revision, i) => {
      const content = contents[i];
      if (content && !content.removed) sections.push({ id: revision.section, text: content.text, pos: content.pos ?? revision.createdAt, authorId: revision.authorId });
    });
    return sections.sort((a, b) => a.pos - b.pos);
  }

  async cardSections(doc: DocDTO) {
    const revisions = await this.request<DocRevisionDTO[]>('GET', `/docs/${doc.id}/words`);
    return cardSections(await Promise.all(revisions.map(async (revision) => ({ revision, content: await this.openDoc(doc, revision) }))));
  }

  async sealDoc(doc: Pick<DocDTO, 'id' | 'conversationId'>, section: string, content: DocContent) {
    const { keyId, key } = await this.currentKey(doc.conversationId);
    const meta: DocMeta = { conversationId: doc.conversationId, authorId: this.id, docId: doc.id, section };
    return encryptDoc(key, keyId, this.identity.signPrivate, meta, content);
  }

  async editSection(doc: DocDTO, section: string, edit: (current: DocSection | undefined) => DocContent) {
    await this.request('POST', `/docs/${doc.id}/sections/${section}/lock`);
    try {
      const current = (await this.sections(doc)).find((s) => s.id === section);
      await this.request('PUT', `/docs/${doc.id}/sections/${section}`, { envelope: await this.sealDoc(doc, section, edit(current)) });
    } finally {
      await this.request('DELETE', `/docs/${doc.id}/sections/${section}/lock`).catch(() => undefined);
    }
  }
}

async function secretsFor(api: Api, { username, password, kdfIterations }: Credentials) {
  const { kdfSalt } = await api.request<ConfigDTO>('GET', '/config');
  return deriveAccountSecrets(password, username, kdfSalt, kdfIterations);
}
