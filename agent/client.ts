// A headless WebChat account for a coding agent (R-027, D-085), run by the daemon or the Claude
// Code plugin (R-030). It does what a browser tab does with no page: pairs with its owner, keeps its
// keys in a file, checks in with POST /api/sync, opens chat keys and messages, sends sealed
// messages, and edits doc sections under the section lock. The key checks come from
// shared/keyring.ts, as the page's do; the rest follows client/src/chat.ts. What is browser-only
// there (IndexedDB, push, alerts, the store) has no counterpart here. Tests also sign people up
// with it.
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
import { Keyring } from '../shared/keyring.ts';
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
import { REQUEST_TTL_MS } from './runs.ts';

/** What the daemon keeps on disk for one account. Only its owner can read the file. */
export interface AccountFile {
  server: string;
  username: string;
  userId: number;
  /** The login key, so the daemon signs in again when its session ends. An agent's is random. */
  authKey: string;
  /** The private keys in the clear: Node has no key store that keeps them unexportable. */
  secrets: IdentitySecrets;
  cookie: string;
  /** Fingerprints of other people's keys, first seen or as the owner checked them (D-018, D-110). */
  pins: Record<number, string>;
  /** By chat id, the key ids a key link showed replaced, which never seal again though the server drops the link (K-43). */
  replaced?: Record<number, string[]>;
  /** When the owner's page signed the last check of each person's keys that was pinned, by user id (D-110). */
  trusted?: Record<number, number>;
  /** The newest message id seen, so a restart picks up what arrived while the daemon was down. */
  cursor: number;
  /**
   * The person whose run requests this account carries out, by user id (D-089). Pairing pins their
   * keys from the code (R-030). Null for an account that runs no cards.
   */
  owner: number | null;
  /** The pairing that made the account, by its id, so a new code pairs again (R-030). */
  pairing?: string;
  /** The harnesses the owner approved linking with that pairing, by name; the plugin links them when it first serves the account. */
  picked?: string[];
  /** Client ids of the run requests seen, with their send times, while a copy could still run (K-47). */
  handled?: Record<string, number>;
  /**
   * The requests being run. The cursor is past them already, so a daemon that stopped mid-run
   * finds them only here when it starts again, and reports them failed (K-46).
   */
  running?: TakenRequest[];
}

/** A run request the daemon took, by its message. */
export interface TakenRequest {
  message: number;
  conversation: number;
  /** The card's id, such as K-12, for the report's text. */
  card: string;
  /** The request's client id, which the page files the run's steps under. None in a run kept from before K-3. */
  clientId?: string;
}

export interface Credentials {
  server: string;
  username: string;
  password: string;
  /** Fewer PBKDF2 rounds keep tests fast. An account signs in only with the rounds it signed up with. */
  kdfIterations?: number;
}

/** A message with its content opened, or "failed" when it could not be decrypted or verified. */
export interface OpenedMessage extends MessageDTO {
  content: MessageContent | null;
  security: 'encrypted' | 'plain' | 'github' | 'failed';
}

export interface DocSection {
  id: string;
  text: string;
  pos: number;
  /** Who saved this text last. */
  authorId: number;
}

/** How often the daemon checks in. It has no push, so this is its whole delay (D-004). */
export const SYNC_INTERVAL_MS = 15_000;
/** Once this long passes with no request, run or turn, an agent checks in every minute: a card then waits up to a minute to start. */
const IDLE_AFTER_MS = 60 * 60_000;

/** The wait before the next check-in, from how long the agent has had nothing to do. The page counts an agent online for twice the slow one (`AGENT_ONLINE_WINDOW_MS`). */
export const checkInEvery = (idleMs: number) => (idleMs >= IDLE_AFTER_MS ? 60_000 : SYNC_INTERVAL_MS);

/**
 * Splits a pasted pairing code. The page shows it after its own address, as `<address>#<code>`,
 * so nobody types the address (R-031). A bare code, from a page older than that, needs `server`.
 */
export function readPairing(pasted: string, server: string) {
  const at = pasted.lastIndexOf('#');
  if (at >= 0) return { server: pasted.slice(0, at).trim(), code: pasted.slice(at + 1) };
  if (!server) throw new Error('Paste the whole code that WebChat shows, with its address.');
  return { server, code: pasted };
}

/** A message's sender and signed client id, by which the desktop app's copy and the server's count once (R-077). */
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
  /** Chat keys and whose keys changed: what nothing from them opens until someone checks. */
  private readonly keys: Keyring;
  /**
   * Messages already returned, by id, with when they were sent: a check-in answer repeats the last
   * 15 seconds of the one before (D-021), so an id stays here until it is older than that.
   */
  private readonly seen = new Map<number, number>();
  /**
   * Messages the desktop app handed over (R-077), by sender and signed client id, so the server's
   * copy counts once. Not by the server's id, which the handing process chose and nothing signs.
   */
  private readonly handed = new Map<string, number>();
  /** Where this run started. Anything up to here was returned by an earlier run, or is history. */
  private readonly floor: number;
  /** Takes each message this account sent, as the server stored it, for the desktop app's page (R-077). */
  sent?: (message: MessageDTO) => void;
  /** Said in every check-in from the plugin: every repository its laptop has a folder for (R-036). */
  repos: string[] | null = null;
  /** Said in every check-in from the plugin: what its sessions can do (D-103). */
  protocol = 0;
  /** The file's last write, which the next one waits for. */
  private written: Promise<void> = Promise.resolve();

  private constructor(
    private readonly file: AccountFile,
    private readonly filePath: string,
    identity: Identity,
  ) {
    this.api = new Api(file.server, file.cookie);
    this.id = file.userId;
    this.identity = identity;
    this.keys = new Keyring({ id: file.userId, identity }, file.replaced ?? {}, (replaced) => {
      this.file.replaced = replaced;
      this.save().catch(() => undefined);
    });
    this.floor = file.cursor;
  }

  /** The person whose cards this account runs (D-089). Files from before it have none. */
  get owner() {
    return this.file.owner ?? null;
  }

  /** The harnesses the owner approved at pairing, or none for an account that pairing did not ask for any. */
  get picked() {
    return this.file.picked;
  }

  /** The pairing that made this account, by id. Accounts from before R-030 have none. */
  get pairing() {
    return this.file.pairing;
  }

  /** Makes a person's account, as a browser does, and writes its file. The file must not exist yet. */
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

  /**
   * Makes an agent's account by pairing with its owner (R-030, D-093). Files this half, with keys
   * made here, then waits for the owner to approve on their page. The approval holds the owner's
   * keys, proved with the code, so they are pinned before the first check-in. The code never leaves
   * this machine. Overwrites the file, so a new code pairs again. `picks` are the harnesses it asks
   * to link: sealed under the code for the owner's approval dialog, and kept in the file once approved.
   * `replaces` is the id of the account this machine had before, sealed the same way (D-093): by
   * default the file's, when it is on the same server, so the owner's page removes it (D-236).
   */
  static async pair(filePath: string, server: string, code: string, pollMs = 2000, picks?: PairingPick[], replaces?: number) {
    const old = await fs.readFile(filePath, 'utf8').then((text) => JSON.parse(text) as AccountFile).catch(() => null);
    if (old?.server === server) replaces ??= old.userId;
    const api = new Api(server);
    const secrets = await createIdentity();
    const keys = secrets.publicKeys;
    // Random: an agent has no password to derive it from.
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
    return AgentClient.create(filePath, { server, username: user.username, userId: user.id, authKey, secrets, cookie: api.cookie, owner: owner.id, pins, pairing: id, ...(picks && { picked: picks.map((p) => p.name) }) });
  }

  /**
   * A copy of the account for one repository's Claude Code session (D-094): the same keys and pins,
   * with its own session, cursor and runs, so sessions in several repositories never write one
   * file. Messages from before it are history.
   */
  async copyTo(filePath: string) {
    const { cursor } = await this.request<BootstrapDTO>('GET', '/bootstrap');
    const copy = new AgentClient({ ...this.file, cursor, running: undefined, handled: undefined }, filePath, this.identity);
    await copy.save();
    return copy;
  }

  /** Opens the account an earlier sign-up or sign-in wrote. */
  static async load(filePath: string) {
    const file = JSON.parse(await fs.readFile(filePath, 'utf8')) as AccountFile;
    // A file from before R-037 keeps one request, not a list.
    if (file.running && !Array.isArray(file.running)) file.running = [file.running];
    return new AgentClient(file, filePath, await importIdentity(file.secrets));
  }

  /**
   * Writes the account file: a sign-up must not overwrite one, a pairing replaces it. Messages from
   * before this moment are history, not news to act on.
   */
  private static async create(filePath: string, data: Omit<AccountFile, 'cursor'>, flag?: string) {
    const api = new Api(data.server, data.cookie);
    const { cursor } = await api.request<BootstrapDTO>('GET', '/bootstrap');
    const file: AccountFile = { ...data, cursor };
    const client = new AgentClient(file, filePath, await importIdentity(file.secrets));
    await client.save(flag);
    return client;
  }

  private save(flag?: string) {
    // One write at a time: a run saves while check-ins do, and two writes at once can leave the
    // tail of the longer one behind the shorter, which no longer parses.
    this.written = this.written
      .catch(() => undefined)
      .then(async () => {
        this.file.cookie = this.api.cookie;
        await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
        await fs.writeFile(this.filePath, JSON.stringify(this.file, null, 2) + '\n', { flag, mode: 0o600 });
      });
    return this.written;
  }

  /** The requests a daemon took and did not report on to the end, as the file keeps them. */
  get running() {
    return this.file.running ?? [];
  }

  /** Keeps the requests being run in the file. */
  async saveRunning(running: TakenRequest[]) {
    this.file.running = running;
    await this.save();
  }

  /**
   * Says whether a run request is new, by the client id its sender signed: a server can post a
   * signed request again under a new message id (K-47). Checked and noted before any wait, so two
   * copies in one check-in cannot both pass. Kept on disk while a copy could still run.
   */
  remember(clientId: string, sentAt: number) {
    if (!clientId) return true;
    const handled = (this.file.handled ??= {});
    if (handled[clientId] !== undefined) return false;
    // The sender signs the time. One further ahead than a request can be on time would keep its id
    // for ever, so it counts as that far: none of its copies runs now, and a server could hold back
    // the first one until it is on time anyway.
    handled[clientId] = Math.min(sentAt, Date.now() + REQUEST_TTL_MS);
    const cutoff = Date.now() - REQUEST_TTL_MS;
    for (const [id, at] of Object.entries(handled)) if (at < cutoff) delete handled[id];
    this.save().catch(() => undefined);
    return true;
  }

  /** A request that signs in again once when the session has ended, then keeps the new cookie. */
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

  /**
   * Checks in once, as a tab the user looks at, so the account shows as online. Catches up when
   * the answer says more is waiting. Returns the messages of other people that are new to this
   * client, opened, oldest first.
   */
  async sync(): Promise<OpenedMessage[]> {
    // The first check-in of a run sends no stamp, so it answers in full, from the saved cursor.
    const fresh: MessageDTO[] = [];
    let dirty = false;
    for (let rounds = 0; rounds < 10; rounds++) {
      const body: SyncRequest = { cursor: this.file.cursor, stamp: this.stamp, attentive: true, tabId: this.tabId, endpoint: null, repos: this.repos ?? undefined, protocol: this.protocol };
      const answer = await this.request<SyncResponse>('POST', '/sync', body);
      dirty ||= answer.cursor !== this.file.cursor;
      this.file.cursor = answer.cursor;
      this.stamp = answer.stamp;
      if (!answer.changed) break;
      this.users = new Map(answer.users.map((u) => [u.id, u]));
      this.projects = answer.projects;
      this.conversations = new Map(answer.conversations.map((c) => [c.id, c]));
      this.docs = answer.docs;
      dirty = (await this.keys.checkPins(answer.users, this.file.pins)) || dirty;
      fresh.push(...answer.messages);
      if (!answer.more) break;
    }
    if (dirty) await this.save();
    const mine = fresh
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

  /** Whether a message of someone else's, in a chat this account is in, was not returned yet, by either road. */
  private isNew(m: MessageDTO) {
    return m.id > this.floor && m.senderId !== this.id && !this.seen.has(m.id) && !this.handed.has(handedKey(m)) && this.conversations.has(m.conversationId);
  }

  /**
   * A message the desktop app handed over before the server's copy came (R-077), opened and checked
   * as `sync` opens one: only a signed one, in a chat this account is in, once. Undefined for any
   * other, or one already returned; the server's copy that follows is dropped as a copy.
   */
  async deliver(message: MessageDTO): Promise<OpenedMessage | undefined> {
    if (!this.isNew(message)) return;
    const key = handedKey(message);
    // Noted before the wait, so a check-in meanwhile drops its copy.
    const now = Date.now();
    for (const [k, at] of this.handed) if (at < now - REQUEST_TTL_MS) this.handed.delete(k);
    this.handed.set(key, now);
    const opened = await this.open(message);
    if (opened.security !== 'encrypted') return void this.handed.delete(key);
    if (await this.trust(opened)) await this.save();
    return opened;
  }

  /**
   * Pins the keys its owner checked on their page, so this account opens what that page opens and a
   * card's brief hashes the same on both (K-57, D-110). Only the owner's word in their direct chat,
   * only for the keys the server shows now, and only a check newer than the last one pinned. A check
   * of any age counts: Claude Code may have been closed when the owner made it. True when it pinned.
   */
  private async trust({ content, security, senderId, conversationId }: OpenedMessage) {
    const trust = content?.trust;
    const keys = trust && this.users.get(trust.user)?.keys;
    if (!keys || security !== 'encrypted' || senderId !== this.owner || this.conversations.get(conversationId)?.type !== 'direct') return false;
    const trusted = (this.file.trusted ??= {});
    if (trust.sentAt <= (trusted[trust.user] ?? 0) || trust.fingerprint !== (await keyFingerprint(keys))) return false;
    trusted[trust.user] = trust.sentAt;
    this.file.pins[trust.user] = trust.fingerprint;
    this.keys.changed.delete(trust.user);
    return true;
  }

  /**
   * Checks in, waiting `interval()` between rounds, for as long as the signal allows, and yields each
   * new message. A ring from the server's event stream ends the wait, so a request starts within a
   * second; with the stream down, the interval is all the wait there is (D-201).
   */
  async *watch(signal: AbortSignal, interval: () => number = () => SYNC_INTERVAL_MS): AsyncGenerator<OpenedMessage> {
    let failures = 0;
    let rung = new AbortController();
    void this.listen(signal, () => rung.abort());
    while (!signal.aborted) {
      try {
        yield* await this.sync();
        failures = 0;
      } catch (error) {
        // A rate limit passes, like an outage or an answer that broke off (D-056); other refusals do not.
        if (error instanceof ApiError && error.status >= 400 && error.status !== 429 && error.status < 500) throw error;
        failures++;
      }
      const every = interval();
      const delay = failures ? Math.min(60_000, every * 2 ** failures) : every;
      // A failed check-in waits its backoff in full, so a ring never turns it into a tight loop.
      const wake = failures ? signal : AbortSignal.any([signal, rung.signal]);
      await sleep(delay, undefined, { signal: wake }).catch(() => undefined);
      rung = new AbortController();
    }
  }

  /**
   * Holds `GET /api/events` open and calls `onRing` at each ring, and once at each connection, since
   * a ring sent while it was down was missed. Reconnects with a growing delay until the signal aborts.
   */
  private async listen(signal: AbortSignal, onRing: () => void) {
    for (let failures = 0; !signal.aborted; ) {
      const connection = new AbortController();
      let silent: ReturnType<typeof setTimeout> | undefined;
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
          // The server writes a comment every 25 seconds, so a stream silent for longer has dropped.
          clearTimeout(silent);
          silent = setTimeout(() => connection.abort(), 60_000);
          buffer += decoder.decode(chunk, { stream: true });
          for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
            if (buffer.slice(0, end).includes('event: ring')) onRing();
            buffer = buffer.slice(end + 2);
          }
        }
      } catch {
        // Down or refused: the interval covers it until the next try.
      }
      clearTimeout(silent);
      // A refused stream is never read, so this is what closes its connection.
      connection.abort();
      await sleep(Math.min(60_000, 1000 * 2 ** failures++), undefined, { signal }).catch(() => undefined);
    }
  }

  /** A person's public keys: one's own from the file, others from the server, unless they changed. */
  keysOf = (userId: number): PublicKeysDTO | null => {
    if (userId === this.id) return this.identity.publicKeys;
    return this.keys.unchecked(userId) ? null : (this.users.get(userId)?.keys ?? null);
  };

  /**
   * The chat's current key, for sealing. A key whose copy names no chat waits for a page to replace
   * it, since the agent never makes keys (D-085, K-65).
   */
  private async currentKey(conversationId: number) {
    const conversation = this.conversations.get(conversationId);
    if (!conversation?.keyId) throw new Error('Not a member of this chat, or it has no key.');
    const key = await this.keys.sealingKey(conversation, this.keysOf);
    if (!key) throw new Error('The chat has no key, or it was replaced.');
    return { keyId: conversation.keyId, key };
  }

  /** The key a message names: the current one, or an earlier one found through the key links. */
  private keyFor(conversation: ConversationDTO, keyId: string): Promise<CryptoKey> {
    return this.keys.keyFor(conversation, keyId, this.keysOf) ?? Promise.reject(new Error('No key for this message.'));
  }

  /** Decrypts a message and checks its sender's signature. Never throws: failures come back as "failed". */
  async open(message: MessageDTO): Promise<OpenedMessage> {
    if (message.kind === 'github') return { ...message, content: null, security: 'github' };
    if (!message.envelope) return { ...message, content: { text: message.body }, security: 'plain' };
    const conversation = this.conversations.get(message.conversationId);
    const signerKeys = message.senderId === null ? null : this.keysOf(message.senderId);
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

  /** Sends a sealed message. Throws an ApiError with code stale_key or needs_new_key when the chat's key moved on. */
  async send(conversationId: number, content: MessageContent, options: { urgent?: boolean; kind?: Exclude<MessageKind, 'github'>; fileId?: string } = {}): Promise<MessageDTO> {
    const { keyId, key } = await this.currentKey(conversationId);
    // Board traffic with the owner's page is quiet; only a proposal is news to them (K-69). So are
    // a run's progress, how a question ended and the answer to a setup request: notes for the pane (K-96).
    const quiet = content.board ? content.board.kind !== 'proposal' : content.run?.kind === 'progress' || content.permit?.kind === 'settled' || content.setupState !== undefined;
    const { urgent = false, kind = quiet ? 'sync' : 'message' } = options;
    const clientId = crypto.randomUUID();
    const meta = { conversationId, senderId: this.id, urgent, clientId, kind };
    const envelope = await encryptMessage(key, keyId, this.identity.signPrivate, meta, content);
    try {
      const message = await this.request<MessageDTO>('POST', `/conversations/${conversationId}/messages`, { envelope, urgent, clientId, kind, fileId: options.fileId });
      this.sent?.(message);
      return message;
    } catch (error) {
      // A server from before K-69 knows no sync kind; there the message goes as it used to.
      if (kind === 'sync' && error instanceof ApiError && error.message === 'Unknown message kind.') return this.send(conversationId, content, { urgent, kind: 'message' });
      throw error;
    }
  }

  /**
   * Encrypts a file with a key of its own and uploads the ciphertext, as the page does (R-005, D-123).
   * The address is the server's own route on a self-hosted server, so it resolves against it.
   */
  async uploadFile(conversationId: number, plain: Uint8Array<ArrayBuffer>) {
    const sealed = await encryptFile(plain);
    const { id, url } = await this.request<UploadDTO>('POST', `/conversations/${conversationId}/files`, { size: sealed.data.length });
    const res = await send(new URL(url, this.api.baseUrl), { method: 'PUT', body: sealed.data, signal: AbortSignal.timeout(5 * 60_000) }).catch(() => null);
    res?.resume();
    if (!res?.ok) throw new ApiError(res?.status ?? 0, 'The file did not upload.');
    return { id, key: sealed.key };
  }

  /**
   * Downloads and decrypts a file a message names, and checks that its first bytes match the type its
   * name claims, as the page does: a file that does not is refused (D-123, R-092).
   */
  async downloadFile(file: FileDTO) {
    const { url } = await this.request<{ url: string }>('GET', `/files/${file.id}`);
    const res = await send(new URL(url, this.api.baseUrl), { signal: AbortSignal.timeout(5 * 60_000) }).catch(() => null);
    if (!res?.ok) throw new ApiError(res?.status ?? 0, `${file.name} did not download.`);
    const plain = await decryptFile(file.key, new Uint8Array(await arrayBuffer(res)));
    if (fileTypeOf(file.name, plain) !== file.type) throw new Error(`${file.name} was refused: its contents do not match its name.`);
    return plain;
  }

  /** Decrypts a doc revision and checks its author's signature. Null when either fails. */
  async openDoc(doc: DocDTO, revision: DocRevisionDTO): Promise<DocContent | null> {
    const conversation = this.conversations.get(doc.conversationId);
    const authorKeys = this.keysOf(revision.authorId);
    if (!conversation || !authorKeys) return null;
    const meta: DocMeta = { conversationId: doc.conversationId, authorId: revision.authorId, docId: doc.id, section: revision.section };
    try {
      return await decryptDoc(await this.keyFor(conversation, revision.envelope.kid), authorKeys.sign, meta, revision.envelope);
    } catch {
      return null;
    }
  }

  /** The project's board docs, by column: the oldest of each, as the page picks them (D-082). */
  async boardDocs(projectId: number): Promise<Partial<Record<NonNullable<DocContent['board']>, DocDTO>>> {
    const found: Partial<Record<NonNullable<DocContent['board']>, DocDTO>> = {};
    const docs = this.docs.filter((d) => d.title && this.conversations.get(d.conversationId)?.projectId === projectId);
    const titles = await Promise.all(docs.map((d) => this.openDoc(d, d.title!)));
    docs.forEach((doc, i) => {
      const board = titles[i]?.board;
      if (!board) return;
      const have = found[board];
      // The same tie-break as boardDocs in client/src/board.ts.
      if (!have || doc.createdAt < have.createdAt || (doc.createdAt === have.createdAt && doc.id < have.id)) found[board] = doc;
    });
    return found;
  }

  /**
   * The team's context library (R-091): the oldest doc its title marks as one, as the page picks it,
   * read as each author's newest revisions, so a skill counts in the version its owner approved.
   */
  async library(projectId: number, ownerId: number) {
    const docs = this.docs.filter((d) => d.title && this.conversations.get(d.conversationId)?.projectId === projectId);
    const titles = await Promise.all(docs.map((d) => this.openDoc(d, d.title!)));
    const doc = oldestDoc(docs.filter((_, i) => titles[i]?.context));
    if (!doc) return [];
    const revisions = await this.request<DocRevisionDTO[]>('GET', `/docs/${doc.id}/words`);
    return libraryOf(await Promise.all(revisions.map(async (revision) => ({ revision, content: await this.openDoc(doc, revision) }))), ownerId);
  }

  /** An entry's files: its upload downloaded, decrypted and cut apart (R-091). */
  async entryFiles(entry: ContextEntry) {
    const { url } = await this.request<{ url: string }>('GET', `/files/${entry.bundle.id}`);
    const res = await send(new URL(url, this.api.baseUrl), { signal: AbortSignal.timeout(5 * 60_000) }).catch(() => null);
    if (!res?.ok) throw new ApiError(res?.status ?? 0, `${entry.name} did not download.`);
    return unpack(entry, await decryptFile(entry.bundle.key, new Uint8Array(await arrayBuffer(res))));
  }

  /** The doc's sections that open, in order. The title and removed sections are left out. */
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

  /** A board doc's sections with who opened each and every member's word, as the page's `loadCards` reads them. */
  async cardSections(doc: DocDTO) {
    const revisions = await this.request<DocRevisionDTO[]>('GET', `/docs/${doc.id}/words`);
    return cardSections(await Promise.all(revisions.map(async (revision) => ({ revision, content: await this.openDoc(doc, revision) }))));
  }

  /** A revision sealed for the doc's chat, as this account's own. */
  async sealDoc(doc: Pick<DocDTO, 'id' | 'conversationId'>, section: string, content: DocContent) {
    const { keyId, key } = await this.currentKey(doc.conversationId);
    const meta: DocMeta = { conversationId: doc.conversationId, authorId: this.id, docId: doc.id, section };
    return encryptDoc(key, keyId, this.identity.signPrivate, meta, content);
  }

  /**
   * Edits a section in one editing session: takes its lock, reads the section as it is now, saves
   * what `edit` makes of it, and lets the lock go (D-081). Reading under the lock keeps what others
   * saved before it.
   */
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
