import crypto from 'node:crypto';
import {
  chatKeyId,
  createIdentity,
  decryptDoc,
  deriveAccountSecrets,
  encryptDoc,
  encryptMessage,
  importIdentity,
  newChatKeyBytes,
  newKeyId,
  sealIdentity,
  wrapChatKey,
  type DocContent,
  type Identity,
  type MessageContent,
} from '../shared/e2ee.ts';
import { Keyring, type Taken } from '../shared/keyring.ts';
import type { BootstrapDTO, ConfigDTO, ConversationDTO, DocDTO, DocRevisionDTO, FirstChatKeyInput, MessageDTO, PublicKeysDTO, SyncResponse, UserDTO } from '../shared/types.ts';

// Some tests put a browser's cookies into fetch after this file loads.
const plainFetch = globalThis.fetch;

/** Another person of the server, who has no page open. */
export class Person {
  docs: DocDTO[] = [];
  readonly users = new Map<number, UserDTO>();
  readonly conversations = new Map<number, ConversationDTO>();
  readonly tabId = crypto.randomUUID();
  id = 0;
  cookie = '';
  identity!: Identity;
  private cursor = 0;
  private keys!: Keyring;
  private readonly pins: Record<number, string> = {};

  private constructor(readonly base: string) {}

  static async signUp(base: string, username: string, password = 'a good long password', inviteCode = 'friends-only', kdfIterations?: number) {
    const person = new Person(base);
    const { kdfSalt } = await person.request<ConfigDTO>('GET', '/config');
    const { authKey, backupKey } = await deriveAccountSecrets(password, username, kdfSalt, kdfIterations);
    const secrets = await createIdentity();
    const keys = { ...secrets.publicKeys, backup: await sealIdentity(secrets, backupKey) };
    person.id = (await person.request<UserDTO>('POST', '/auth/register', { username, displayName: username, authKey, inviteCode, keys })).id;
    person.identity = await importIdentity(secrets);
    person.cursor = (await person.request<BootstrapDTO>('GET', '/bootstrap')).cursor;
    const taken = new Map<number, Taken>();
    const chats = new Map<number, string>();
    const generals = new Map<number, number>();
    const had = new Map<string, number[]>();
    person.keys = new Keyring({ id: person.id, identity: person.identity }, {}, () => undefined, {
      get: async (chat) => taken.get(chat),
      set: async (chat, key) => void taken.set(chat, key),
      getChat: async (chat) => chats.get(chat),
      setChat: async (chat, mark) => void chats.set(chat, mark),
      general: async (project, first) => generals.get(project) ?? (generals.set(project, first), first),
      had: async (key, ids) => {
        const all = [...new Set([...(had.get(key) ?? []), ...ids])];
        had.set(key, all);
        return all;
      },
    });
    return person;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers = { cookie: this.cookie, ...(body !== undefined && { 'content-type': 'application/json' }) };
    const res = await plainFetch(`${this.base}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const [set] = res.headers.getSetCookie();
    if (set) this.cookie = set.split(';')[0]!;
    const text = await res.text();
    if (!res.ok) throw Object.assign(new Error(JSON.parse(text).error), { status: res.status, code: JSON.parse(text).code });
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async sync() {
    const fresh: MessageDTO[] = [];
    for (let more = true; more; ) {
      const answer = await this.request<SyncResponse>('POST', '/sync', { cursor: this.cursor, stamp: '', attentive: true, tabId: this.tabId, endpoint: null });
      if (!answer.changed) break;
      ({ cursor: this.cursor, docs: this.docs, more = false } = answer);
      const conversations = await this.keys.admit(answer.conversations, answer.projects);
      await this.keys.checkPins(answer.users, this.pins);
      this.users.clear();
      for (const user of answer.users) this.users.set(user.id, user);
      this.conversations.clear();
      for (const chat of conversations) this.conversations.set(chat.id, chat);
      await Promise.all(conversations.map((chat) => this.keys.take(chat, this.keysOf)));
      fresh.push(...answer.messages);
    }
    return fresh;
  }

  keysOf = (userId: number): PublicKeysDTO | null => (userId === this.id ? this.identity.publicKeys : (this.users.get(userId)?.keys ?? null));

  private async currentKey(chat: number) {
    const conversation = this.conversations.get(chat)!;
    return { keyId: conversation.keyId!, key: (await this.keys.sealingKey(conversation, this.keysOf))! };
  }

  async send(conversationId: number, content: MessageContent) {
    const { keyId, key } = await this.currentKey(conversationId);
    const meta = { conversationId, senderId: this.id, urgent: false, clientId: crypto.randomUUID(), kind: 'message' as const };
    const envelope = await encryptMessage(key, keyId, this.identity.signPrivate, meta, content);
    return this.request<MessageDTO>('POST', `/conversations/${conversationId}/messages`, { envelope, urgent: false, clientId: meta.clientId, kind: meta.kind });
  }

  async openDoc(doc: DocDTO, { authorId, section, envelope }: DocRevisionDTO): Promise<DocContent | null> {
    const conversation = this.conversations.get(doc.conversationId);
    const author = await this.keys.pinned(authorId, this.keysOf(authorId));
    const key = conversation && this.keys.keyFor(conversation, envelope.kid, this.keysOf);
    if (!key || !author) return null;
    return key.then((opened) => decryptDoc(opened, author.sign, { conversationId: doc.conversationId, authorId, docId: doc.id, section }, envelope)).catch(() => null);
  }

  async sealDoc(doc: Pick<DocDTO, 'id' | 'conversationId'>, section: string, content: DocContent) {
    const { keyId, key } = await this.currentKey(doc.conversationId);
    return encryptDoc(key, keyId, this.identity.signPrivate, { conversationId: doc.conversationId, authorId: this.id, docId: doc.id, section }, content);
  }

  async editSection(doc: DocDTO, section: string, edit: (now: DocContent | null) => DocContent) {
    const at = `/docs/${doc.id}/sections/${section}`;
    await this.request('POST', `${at}/lock`);
    try {
      const now = (await this.request<DocRevisionDTO[]>('GET', `/docs/${doc.id}`)).find((r) => r.section === section);
      await this.request('PUT', at, { envelope: await this.sealDoc(doc, section, edit(now ? await this.openDoc(doc, now) : null)) });
    } finally {
      await this.request('DELETE', `${at}/lock`);
    }
  }

  /** A first key for a new chat, and the id that the server keeps for that chat. */
  async newChatKey(memberIds: number[], type?: 'direct'): Promise<FirstChatKeyInput> {
    const raw = newChatKeyBytes();
    const keyId = type ? await chatKeyId(raw, type, memberIds) : newKeyId();
    const { id: conversationId } = await this.request<{ id: number }>('POST', '/conversations/ids');
    const wrap = async (userId: number) => ({ userId, ...(await wrapChatKey(raw, this, { id: userId, dh: this.keysOf(userId)!.dh }, keyId, conversationId)) });
    return { conversationId, keyId, wrappedKeys: await Promise.all(memberIds.map(wrap)) };
  }
}
