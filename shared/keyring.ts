import { chatKeyId, importChatKey, keyFingerprint, linkChatKey, openChatKeyBytes, openKeyLink, sameMark, type Identity, type WrappedKey } from './e2ee.js';
import type { ConversationDTO, ProjectDTO, PublicKeysDTO, UserDTO } from './types.js';

export type KeyLookup = (userId: number) => PublicKeysDTO | null;

export interface ChatKeyStore {
  get(conversationId: number, keyId: string): Promise<CryptoKey | undefined>;
  set(conversationId: number, keyId: string, key: CryptoKey): Promise<unknown>;
}

type LastKey = WrappedKey & { keyId: string };
export type Taken = LastKey | { makers: number[] };

export interface TakenStore {
  get(conversationId: number): Promise<Taken | undefined>;
  set(conversationId: number, taken: Taken, judged?: Taken): Promise<Taken | void>;
  getChat(conversationId: number): Promise<string | undefined>;
  setChat(conversationId: number, chat: string, judged?: string): Promise<string | void>;
  general(projectId: number, first: number): Promise<number>;
  had(chatKey: string, userIds: number[]): Promise<number[]>;
}

export type ChatIdentity = Pick<ConversationDTO, 'id' | 'type' | 'projectId'> & { members: Array<{ userId: number }> };

export type KeyedConversation = Pick<ConversationDTO, 'id' | 'type' | 'keyId' | 'myKey' | 'members' | 'keyLinks' | 'needsNewKey'> & { refused?: boolean };

export class EncryptionUnavailableError extends Error {}

export class OldKeyCopyError extends EncryptionUnavailableError {
  constructor(message = "This chat's key is from before keys named their chat. It needs a new one from the web page first.") {
    super(message);
  }
}

export class StrayKeyError extends OldKeyCopyError {}

export class LeftKeyError extends OldKeyCopyError {
  constructor(readonly left: number[]) {
    super("Someone who had this chat's key is no longer in it. It needs a new one from the web page first.");
  }
}

const ASKED = 0;

export const WRAPPER_CHANGED = "The security code of whoever shared this chat's key changed. Check it first.";
export const MEMBERS_CHANGED = "The server changed this chat's members.";
const NOT_FROM_A_MEMBER = 'The chat key was not created by a member of this chat.';

const identityOf = ({ type, projectId, members }: ChatIdentity) =>
  JSON.stringify([type, projectId, ...(type === 'direct' ? members.map((m) => m.userId).sort((a, b) => a - b) : [])]);

const takesTeam = (kept: string, { type, projectId }: ChatIdentity) =>
  type === 'channel' && /^\["channel",null/.test(kept) && !JSON.parse(kept).includes(projectId);

const makerListed = ({ myKey, members }: KeyedConversation) => members.some((m) => m.userId === myKey?.wrappedBy);

function linksTo({ keyId, keyLinks }: KeyedConversation, earlier: string) {
  const chain: KeyedConversation['keyLinks'] = [];
  for (let id = earlier; id !== keyId; ) {
    const link = keyLinks.find((l) => l.previousKeyId === id);
    if (!link || chain.length === keyLinks.length) return null;
    chain.unshift(link);
    id = link.keyId;
  }
  return chain;
}

export async function openOwnCopy(self: { id: number; identity: Identity }, { id, type, keyId, myKey, members }: Pick<KeyedConversation, 'id' | 'type' | 'keyId' | 'myKey' | 'members'>, dh: string) {
  const { raw, namesChat } = await openChatKeyBytes(myKey!, self, { id: myKey!.wrappedBy, dh }, keyId!, id);
  const expected = await chatKeyId(raw, type, members.map((m) => m.userId));
  if (keyId !== expected && sameMark(keyId!, expected)) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
  return { raw, namesChat, oldDirect: type === 'direct' && keyId !== expected };
}

async function openLinks(key: CryptoKey, conversationId: number, chain: KeyedConversation['keyLinks']) {
  for (const link of chain) key = await openKeyLink(key, link.keyId, conversationId, link, link.previousKeyId);
  return key;
}

const markOf = async (key: CryptoKey, keyId: string, conversationId: number): Promise<LastKey> => ({
  keyId,
  ...(await linkChatKey(key, keyId, conversationId, new Uint8Array(32), keyId)),
});

async function leadsTo(last: LastKey, conversation: KeyedConversation, key: CryptoKey) {
  const chain = linksTo(conversation, last.keyId);
  if (!chain) return false;
  return openLinks(key, conversation.id, chain)
    .then((earlier) => openKeyLink(earlier, last.keyId, conversation.id, last, last.keyId))
    .then(() => true, () => false);
}

const fingerprints = new WeakMap<PublicKeysDTO, Promise<string>>();

function fingerprintOf(keys: PublicKeysDTO) {
  const known = fingerprints.get(keys) ?? keyFingerprint(keys);
  fingerprints.set(keys, known);
  return known;
}

export class Keyring {
  private pins: Record<number, string> = {};
  private readonly cache = new Map<string, Promise<CryptoKey>>();
  private readonly ready = new Set<string>();
  private readonly made = new Map<number, LastKey & { after?: string }>();
  private readonly chats = new Map<number, Promise<string>>();
  private readonly teams = new Set<number>();
  private readonly generals = new Map<number | null, number>();
  private readonly oldDirect = new Set<string>();
  takesOldDirect = false;

  constructor(
    readonly self: { id: number; identity: Identity; owner?: number | null },
    private replaced: Record<number, string[]>,
    private readonly saveReplaced: (conversationId: number, keyIds: string[]) => void,
    private readonly taken: TakenStore,
    private readonly store?: ChatKeyStore,
  ) {}

  async admit(conversations: Array<ConversationDTO & { refused?: boolean }>, projects: ProjectDTO[]) {
    for (const p of projects) this.teams.add(Number(p.id));
    for (const { id } of projects) {
      const channels = conversations.filter((c) => c.type === 'channel' && c.projectId === id && Number.isInteger(c.id)).map((c) => c.id);
      if (channels.length && !this.generals.has(id)) this.generals.set(id, await this.taken.general(id, Math.min(...channels)));
    }
    return Promise.all(
      conversations.map(async (c) => {
        const ids = c.members.map((m) => m.userId);
        const team = projects.find((p) => p.id === c.projectId)?.memberIds;
        const fits =
          ['direct', 'group', 'channel'].includes(c.type) &&
          [c.id, ...ids].every(Number.isInteger) &&
          (c.type === 'channel'
            ? Number.isInteger(c.projectId) && ids.every((id) => team?.includes(id))
            : !c.projectId && (c.type !== 'direct' || (ids.length === 2 && ids.includes(this.self.id) && !c.needsNewKey)));
        return { ...c, general: this.generals.get(c.projectId) === c.id, refused: c.refused || !fits || !(await this.isAsFirstSeen(c)) };
      }),
    );
  }

  private async isAsFirstSeen(chat: ChatIdentity) {
    const { id, type, projectId } = chat;
    const now = type === 'channel' && projectId === null ? JSON.stringify([type, null, ...this.teams]) : identityOf(chat);
    const first = (this.chats.get(id) ?? this.taken.getChat(id)).then(async (kept) => {
      if (kept && !takesTeam(kept, chat)) return kept;
      return (await this.taken.setChat(id, now, kept)) ?? now;
    });
    this.chats.set(id, first);
    first.catch(() => this.chats.delete(id));
    return (await first) === now;
  }

  async claim(chat: ChatIdentity) {
    if ((await this.taken.getChat(chat.id)) || (await this.taken.set(chat.id, { makers: [] }))) return false;
    return this.isAsFirstSeen(chat);
  }

  async checkPins(users: UserDTO[], pins: Record<number, string>) {
    this.pins = pins;
    const changed = new Set<number>();
    let pinned = false;
    const listed = await Promise.all(users.map((u) => (u.keys ? fingerprintOf(u.keys) : null)));
    users.forEach((user, i) => {
      const fingerprint = listed[i];
      if (!fingerprint) return;
      if (!pins[user.id]) {
        pins[user.id] = fingerprint;
        pinned = true;
      } else if (pins[user.id] !== fingerprint) {
        changed.add(user.id);
      }
    });
    return { changed, pinned };
  }

  async pinned(userId: number, keys: PublicKeysDTO | null) {
    const pin = userId === this.self.id ? await fingerprintOf(this.self.identity.publicKeys) : this.pins[userId];
    return keys && (await fingerprintOf(keys)) === pin ? keys : null;
  }

  private addReplaced(id: number, keyIds: string[]) {
    const seen = this.replaced[id] ?? [];
    const fresh = keyIds.filter((k) => !seen.includes(k));
    if (fresh.length) {
      this.replaced = { ...this.replaced, [id]: [...seen, ...fresh] };
      this.saveReplaced(id, this.replaced[id]!);
    }
  }

  private wasReplaced({ id, keyId, keyLinks }: KeyedConversation) {
    this.addReplaced(id, keyLinks.map((link) => link.previousKeyId));
    return !!this.replaced[id]?.includes(keyId!);
  }

  hasOldKey({ id, keyId }: KeyedConversation) {
    return this.oldDirect.has(`${id}:${keyId}`);
  }

  private async openCopy(conversation: KeyedConversation, keysOf: KeyLookup) {
    const { wrappedBy } = conversation.myKey!;
    const wrapperKeys = keysOf(wrappedBy);
    if (!wrapperKeys) throw new EncryptionUnavailableError(NOT_FROM_A_MEMBER);
    if (!(await this.pinned(wrappedBy, wrapperKeys))) throw new EncryptionUnavailableError(WRAPPER_CHANGED);
    const { raw, namesChat, oldDirect } = await openOwnCopy(this.self, conversation, wrapperKeys.dh);
    if (oldDirect) this.oldDirect.add(`${conversation.id}:${conversation.keyId}`);
    return { key: await importChatKey(raw), namesChat };
  }

  chatKey(conversation: KeyedConversation, keysOf: KeyLookup): Promise<CryptoKey> | null {
    if (!conversation.keyId || !conversation.myKey || this.wasReplaced(conversation)) return null;
    return this.cached(conversation, conversation.keyId, async () => {
      if (!makerListed(conversation)) throw new EncryptionUnavailableError(NOT_FROM_A_MEMBER);
      return (await this.openCopy(conversation, keysOf)).key;
    });
  }

  async sealingKey(conversation: KeyedConversation, keysOf: KeyLookup): Promise<CryptoKey | null> {
    if (!conversation.keyId || !conversation.myKey || this.wasReplaced(conversation)) return null;
    if (conversation.refused) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
    const { key, namesChat } = await this.openCopy(conversation, keysOf);
    const listed = makerListed(conversation);
    const follows = (listed || conversation.type !== 'direct') && (await this.follows(conversation, key, namesChat));
    if (conversation.type === 'direct' && !follows) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
    if (!follows) throw new StrayKeyError(MEMBERS_CHANGED);
    if (!namesChat) throw new OldKeyCopyError();
    await this.checkLeft(conversation);
    if (!listed) throw new OldKeyCopyError(MEMBERS_CHANGED);
    await this.cached(conversation, conversation.keyId, async () => key);
    return key;
  }

  private async checkLeft({ id, keyId, members, needsNewKey }: KeyedConversation) {
    const ids = members.map((m) => m.userId);
    const had = await this.taken.had(`${id}:${keyId}`, needsNewKey ? [...ids, ASKED] : ids);
    const left = had.filter((userId) => userId === ASKED || !ids.includes(userId));
    if (left.length) throw new LeftKeyError(left.filter((userId) => userId !== ASKED));
  }

  /** Whether `raw` is the last key this device took for the chat, or one that links join to it. A server knows neither. */
  async joinsLast(conversation: KeyedConversation, raw: Uint8Array<ArrayBuffer>) {
    const last = await this.taken.get(conversation.id);
    return !last || !('keyId' in last) || leadsTo(last, conversation, await importChatKey(raw));
  }

  async took(conversation: KeyedConversation, key: CryptoKey) {
    const last = await this.taken.get(conversation.id);
    return !!last && 'keyId' in last && last.keyId === conversation.keyId && leadsTo(last, conversation, key);
  }

  private async follows(conversation: KeyedConversation, key: CryptoKey, namesChat: boolean): Promise<boolean> {
    const { id, keyId, myKey } = conversation;
    const maker = myKey!.wrappedBy;
    const taken = await this.taken.get(id);
    const last = taken && 'keyId' in taken ? taken : undefined;
    const mine = this.made.get(id);
    const made = last?.keyId === mine?.after ? mine : undefined;
    const makers = taken && 'makers' in taken ? taken.makers : [];
    const known = (!taken && !made) || (namesChat && !!maker && (maker === this.self.owner || makers.includes(maker)));
    if (!known && !(last && (await leadsTo(last, conversation, key))) && !(made && (await leadsTo(made, conversation, key)))) return false;
    if (last?.keyId !== keyId) {
      if (this.hasOldKey(conversation) && !this.takesOldDirect) throw new OldKeyCopyError();
      if (await this.taken.set(id, await markOf(key, keyId!, id), taken)) return this.follows(conversation, key, namesChat);
      if (last) this.addReplaced(id, [last.keyId]);
    }
    this.made.delete(id);
    return true;
  }

  async take(conversation: KeyedConversation, keysOf: KeyLookup): Promise<unknown> {
    const { id, keyId, myKey, members, refused } = conversation;
    const copy = `${id}:${keyId}:${myKey?.wrappedBy}:${myKey?.data}`;
    if (refused) return;
    try {
      if (this.ready.has(copy) && makerListed(conversation)) {
        await this.checkLeft(conversation);
      } else if (keyId) {
        if (await this.sealingKey(conversation, keysOf)) this.ready.add(copy);
      } else if (!(await this.taken.get(id))) {
        await this.taken.set(id, { makers: members.map((m) => m.userId) });
      }
    } catch (error) {
      if (this.hasOldKey(conversation)) this.ready.add(copy);
      return error;
    }
  }

  keyFor(conversation: KeyedConversation, keyId: string, keysOf: KeyLookup): Promise<CryptoKey> | null {
    if (keyId === conversation.keyId) return this.chatKey(conversation, keysOf);
    const chain = linksTo(conversation, keyId);
    if (!chain) return null;
    return this.cached(conversation, keyId, async () => {
      const key = await this.chatKey(conversation, keysOf);
      if (!key) throw new Error('The chat key that replaced this one is not available.');
      return openLinks(key, conversation.id, chain);
    });
  }

  async remember(conversationId: number, keyId: string, key: CryptoKey, after?: string) {
    const mark = await markOf(key, keyId, conversationId);
    const taken = await this.taken.get(conversationId);
    if (!taken || 'makers' in taken) await this.taken.set(conversationId, mark, taken);
    this.made.set(conversationId, { ...mark, after });
    this.cache.set(`${conversationId}:${keyId}`, Promise.resolve(key));
    await this.store?.set(conversationId, keyId, key);
  }

  private async cached({ id: conversationId, refused }: KeyedConversation, keyId: string, open: () => Promise<CryptoKey>) {
    if (refused) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
    const name = `${conversationId}:${keyId}`;
    let pending = this.cache.get(name);
    if (!pending) {
      pending = (async () => {
        const stored = await this.store?.get(conversationId, keyId);
        if (stored) return stored;
        const key = await open();
        await this.store?.set(conversationId, keyId, key);
        return key;
      })();
      this.cache.set(name, pending);
      pending.catch(() => this.cache.delete(name));
    }
    return pending;
  }
}
