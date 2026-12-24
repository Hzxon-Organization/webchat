import { keyFingerprint, openChatKeyBytes, openKeyLink, unwrapChatKey, type Identity } from './e2ee.js';
import type { ConversationDTO, ProjectDTO, PublicKeysDTO, UserDTO } from './types.js';

export type KeyLookup = (userId: number) => PublicKeysDTO | null;

export interface ChatKeyStore {
  get(conversationId: number, keyId: string): Promise<CryptoKey | undefined>;
  set(conversationId: number, keyId: string, key: CryptoKey): Promise<unknown>;
}

export type KeyedConversation = Pick<ConversationDTO, 'id' | 'keyId' | 'myKey' | 'members' | 'keyLinks'>;

export class EncryptionUnavailableError extends Error {}

export class OldKeyCopyError extends EncryptionUnavailableError {
  constructor() {
    super("This chat's key is from before keys named their chat. Sending from the web page gives it a new one.");
  }
}

export const WRAPPER_CHANGED = "The security code of whoever shared this chat's key changed. Check it first.";

export class Keyring {
  changed = new Set<number>();
  private readonly refused = new Set<number>();
  private readonly cache = new Map<string, Promise<CryptoKey>>();

  constructor(
    readonly self: { id: number; identity: Identity },
    private replaced: Record<number, string[]>,
    private readonly saveReplaced: (replaced: Record<number, string[]>) => void,
    private readonly store?: ChatKeyStore,
  ) {}

  async checkPins(users: UserDTO[], pins: Record<number, string>) {
    const changed = new Set<number>();
    let pinned = false;
    const fingerprints = await Promise.all(users.map((u) => (u.keys ? keyFingerprint(u.keys) : null)));
    users.forEach((user, i) => {
      const fingerprint = fingerprints[i];
      if (!fingerprint) return;
      if (!pins[user.id]) {
        pins[user.id] = fingerprint;
        pinned = true;
      } else if (pins[user.id] !== fingerprint) {
        changed.add(user.id);
      }
    });
    this.changed = changed;
    return pinned;
  }

  admit(conversations: ConversationDTO[], projects: ProjectDTO[]) {
    for (const { id, type, projectId, members, needsNewKey } of conversations) {
      const team = projects.find((p) => p.id === projectId)?.memberIds;
      const forged = type === 'direct' ? members.length !== 2 || needsNewKey : type === 'channel' && members.some((m) => !team?.includes(m.userId));
      if (forged) this.refused.add(id);
      else this.refused.delete(id);
    }
  }

  refuse(conversationId: number) {
    if (this.refused.has(conversationId)) {
      throw new EncryptionUnavailableError('The server changed who is in this chat in a way WebChat never does. This device will not use its key.');
    }
  }

  unchecked(userId: number) {
    return userId !== this.self.id && this.changed.has(userId);
  }

  chatKey(conversation: KeyedConversation, keysOf: KeyLookup): Promise<CryptoKey> | null {
    const { id, keyId, myKey } = conversation;
    if (!keyId || !myKey) return null;
    const seen = this.replaced[id] ?? [];
    const fresh = conversation.keyLinks.map((link) => link.previousKeyId).filter((k) => !seen.includes(k));
    if (fresh.length) {
      this.replaced = { ...this.replaced, [id]: [...seen, ...fresh] };
      this.saveReplaced(this.replaced);
    }
    if (this.replaced[id]?.includes(keyId)) return null;
    return this.cached(id, keyId, async () => {
      const wrapperKeys = keysOf(myKey.wrappedBy);
      if (!wrapperKeys || !conversation.members.some((m) => m.userId === myKey.wrappedBy)) {
        throw new Error('The chat key was not created by a member of this chat.');
      }
      if (this.unchecked(myKey.wrappedBy)) throw new EncryptionUnavailableError(WRAPPER_CHANGED);
      return unwrapChatKey(myKey, this.self, { id: myKey.wrappedBy, dh: wrapperKeys.dh }, keyId, id);
    });
  }

  async sealingKey(conversation: KeyedConversation, keysOf: KeyLookup): Promise<CryptoKey | null> {
    const key = await this.chatKey(conversation, keysOf);
    if (!key) return null;
    const { id, keyId, myKey } = conversation;
    if (this.unchecked(myKey!.wrappedBy)) throw new EncryptionUnavailableError(WRAPPER_CHANGED);
    const wrapperKeys = keysOf(myKey!.wrappedBy);
    if (!wrapperKeys || !(await openChatKeyBytes(myKey!, this.self, { id: myKey!.wrappedBy, dh: wrapperKeys.dh }, keyId!, id)).namesChat) {
      throw new OldKeyCopyError();
    }
    return key;
  }

  keyFor(conversation: KeyedConversation, keyId: string, keysOf: KeyLookup): Promise<CryptoKey> | null {
    if (keyId === conversation.keyId) return this.chatKey(conversation, keysOf);
    const chain: KeyedConversation['keyLinks'] = [];
    for (let id = keyId; id !== conversation.keyId; ) {
      const link = conversation.keyLinks.find((l) => l.previousKeyId === id);
      if (!link || chain.length === conversation.keyLinks.length) return null;
      chain.unshift(link);
      id = link.keyId;
    }
    return this.cached(conversation.id, keyId, async () => {
      let key = await this.chatKey(conversation, keysOf);
      if (!key) throw new Error('The chat key that replaced this one is not available.');
      for (const link of chain) key = await openKeyLink(key, link.keyId, conversation.id, link, link.previousKeyId);
      return key;
    });
  }

  async remember(conversationId: number, keyId: string, key: CryptoKey) {
    this.cache.set(`${conversationId}:${keyId}`, Promise.resolve(key));
    await this.store?.set(conversationId, keyId, key);
  }

  private async cached(conversationId: number, keyId: string, open: () => Promise<CryptoKey>) {
    this.refuse(conversationId);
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
