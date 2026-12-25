import {
  createIdentity,
  decryptDoc,
  encryptDoc,
  encryptMessage,
  importChatKey,
  importIdentity,
  keyFingerprint,
  linkChatKey,
  newChatKeyBytes,
  newKeyId,
  openChatKeyBytes,
  wrapChatKey,
  type DocContent,
  type DocMeta,
  type IdentitySecrets,
  type MessageContent,
  type QuotedMessage,
} from '../../../shared/e2ee';
import { describeGithubCard, readGithubCard } from '../../../shared/github';
import { EncryptionUnavailableError, Keyring, MEMBERS_CHANGED, OldKeyCopyError, StrayKeyError, type ChatIdentity, type ChatKeyStore, type KeyedConversation, type KeyLookup, type TakenStore } from '../../../shared/keyring';
import type {
  ChatKeyInput,
  ConversationDTO,
  DocDTO,
  DocRevisionDTO,
  EnvelopeDTO,
  FileDTO,
  GithubCardDTO,
  MessageDTO,
  MessageKind,
  ProjectDTO,
  PromptDTO,
  PublicKeysDTO,
  PullCardDTO,
  RotatedKeyInput,
  RunDTO,
  UserDTO,
  WrappedKeyInput,
} from '../../../shared/types';
import { keystore } from './keystore';
import { unseal } from './unseal';

interface Opened {
  text: string;
  replyTo: QuotedMessage | null;
  reaction: MessageContent['reaction'] | null;
  pull: PullCardDTO | null;
  github: GithubCardDTO | null;
  run: RunDTO | null;
  prompt: PromptDTO | null;
  added: MessageContent['added'] | null;
  dismissed: MessageContent['dismissed'] | null;
  link: MessageContent['link'] | null;
  use: MessageContent['use'] | null;
  setupState: MessageContent['setupState'] | null;
  sessionList: MessageContent['sessionList'] | null;
  fileList: MessageContent['fileList'] | null;
  workspaces: MessageContent['workspaces'] | null;
  board: MessageContent['board'] | null;
  ask: MessageContent['ask'] | null;
  permit: MessageContent['permit'] | null;
  card: MessageContent['card'] | null;
  bot: MessageContent['bot'] | null;
  file: FileDTO | null;
  security: 'encrypted' | 'plain' | 'github' | 'failed';
}

export interface ChatMessage extends MessageDTO, Opened {}

export interface ChatConversation extends Omit<ConversationDTO, 'lastMessage'> {
  lastMessage: ChatMessage | null;
  refused?: boolean;
  keyByHand?: boolean;
}

export interface ChatDoc extends DocDTO {
  name: string;
  board?: DocContent['board'];
  repo?: string;
  context?: true;
}

export { EncryptionUnavailableError, MEMBERS_CHANGED, OldKeyCopyError, type KeyLookup };

const chatKeyStore: ChatKeyStore = {
  get: (conversationId, keyId) => keystore.getChatKey(conversationId, keyId).catch(() => undefined),
  set: (conversationId, keyId, key) => keystore.setChatKey(conversationId, keyId, key).catch(() => undefined),
};
const takenBy = (userId: number): TakenStore => ({
  get: (conversationId) => keystore.getTaken(userId, conversationId),
  set: (conversationId, taken) => keystore.setTaken(userId, conversationId, taken).catch(() => undefined),
  getChat: (conversationId) => keystore.getChat(userId, conversationId),
  setChat: (conversationId, chat) => keystore.setChat(userId, conversationId, chat).catch(() => undefined),
});
const saveReplaced = (replaced: Record<number, string[]>) => void keystore.setReplaced(replaced).catch(() => undefined);
let keys: Keyring | null = null;
const opened = new Map<number, { content: Opened; signed: string }>();
const held = new Map<number, MessageDTO>();
const openedDocs = new Map<number, { content: DocContent; signed: string }>();

type SignedMeta = Pick<MessageDTO, 'conversationId' | 'senderId' | 'urgent' | 'kind' | 'clientId'>;

const signedFields = (meta: SignedMeta, envelope: EnvelopeDTO) =>
  JSON.stringify([meta.conversationId, meta.senderId, meta.urgent, meta.kind, meta.clientId ?? '', envelope.kid, envelope.sig]);

const openedFrom = (content: MessageContent): Opened => ({
  text: content.text,
  replyTo: content.replyTo ?? null,
  reaction: content.reaction ?? null,
  pull: content.pull ?? null,
  github: null,
  run: content.run ?? null,
  prompt: content.prompt ?? null,
  added: content.added ?? null,
  dismissed: content.dismissed ?? null,
  link: content.link ?? null,
  use: content.use ?? null,
  setupState: content.setupState ?? null,
  sessionList: content.sessionList ?? null,
  fileList: content.fileList ?? null,
  workspaces: content.workspaces ?? null,
  board: content.board ?? null,
  ask: content.ask ?? null,
  permit: content.permit ?? null,
  card: content.card ?? null,
  bot: content.bot ?? null,
  file: content.file ?? null,
  security: 'encrypted',
});

async function checkRecipients(members: Array<{ id: number; name: string; keys: PublicKeysDTO | null }>) {
  const missing = members.filter((m) => !m.keys).map((m) => m.name);
  if (missing.length) {
    throw new EncryptionUnavailableError(`${missing.join(', ')} must sign in again to turn on encryption.`);
  }
  const pinned = await Promise.all(members.map((m) => keys!.pinned(m.id, m.keys)));
  const suspicious = members.filter((m, i) => !Number.isInteger(m.id) || !pinned[i]).map((m) => m.name);
  if (suspicious.length) {
    throw new EncryptionUnavailableError(`Check ${suspicious.join(', ')}'s security code first.`);
  }
}
let pins: Record<number, string> | null = null;
let verified: Record<number, string> | null = null;
let lastMembers: Record<number, number[]> | null = null;

export const keyring = {
  myKeys: (): PublicKeysDTO => keys!.self.identity.publicKeys,

  async load(userId: number): Promise<boolean> {
    const stored = await keystore.getIdentity().catch(() => undefined);
    if (!stored || stored.userId !== userId) return false;
    if (keys?.self.id !== userId) {
      const replaced = (await keystore.getReplaced()) ?? {};
      keys = new Keyring({ id: userId, identity: stored.identity }, replaced, saveReplaced, takenBy(userId), chatKeyStore);
    }
    return true;
  },

  async adopt(userId: number, secrets: IdentitySecrets) {
    const identity = await importIdentity(secrets);
    await keystore.clearKeys();
    await keystore.setIdentity({ userId, identity });
    keys = new Keyring({ id: userId, identity }, (await keystore.getReplaced()) ?? {}, saveReplaced, takenBy(userId), chatKeyStore);
    pins = null;
    verified = null;
    lastMembers = null;
  },

  createSecrets: () => createIdentity(),

  async forget() {
    keys = null;
    pins = null;
    verified = null;
    lastMembers = null;
    opened.clear();
    held.clear();
    openedDocs.clear();
    await keystore.clearKeys().catch(() => undefined);
  },

  async checkKeys(users: UserDTO[]): Promise<Set<number>> {
    const ring = keys!;
    pins ??= (await keystore.getPins()) ?? {};
    const known = pins;
    const { changed, pinned } = await ring.checkPins(users, known);
    const directory: Record<number, PublicKeysDTO> = { [ring.self.id]: ring.self.identity.publicKeys };
    for (const user of users) if (await ring.pinned(user.id, user.keys)) directory[user.id] = user.keys!;
    await Promise.all([keystore.setDirectory(directory), pinned && keystore.changePins(ring.self.id, (kept) => ({ ...known, ...kept }))]).catch(() => undefined);
    return changed;
  },

  async trust(user: UserDTO) {
    if (!user.keys) return;
    const me = keys!.self.id;
    pins ??= (await keystore.getPins()) ?? {};
    const pin = (pins[user.id] = await keyFingerprint(user.keys));
    await keystore.changePins(me, (kept) => ({ ...kept, [user.id]: pin }));
  },

  async verify(user: UserDTO) {
    if (!user.keys) return;
    verified ??= (await keystore.getVerified()) ?? {};
    verified[user.id] = await keyFingerprint(user.keys);
    await keystore.setVerified(verified);
  },

  async verifiedOf(users: UserDTO[]): Promise<Set<number>> {
    verified ??= (await keystore.getVerified()) ?? {};
    const marks = verified;
    const ids = new Set<number>();
    for (const user of users) if (user.keys && marks[user.id] && marks[user.id] === (await keyFingerprint(user.keys))) ids.add(user.id);
    return ids;
  },

  async noteMembers(conversations: ConversationDTO[], projects: ProjectDTO[], keysOf: KeyLookup) {
    const ring = keys!;
    lastMembers ??= (await keystore.getGroupMembers()) ?? {};
    const known = lastMembers;
    const list = await ring.admit(conversations.map((c) => ({ ...c, refused: c.type === 'direct' && c.id in known })), projects);
    const problems = await Promise.all(list.map((c) => ring.take(c, keysOf)));
    const noted = list.map((c, i) => {
      if (c.type === 'direct' || c.refused) return c;
      const listed = c.members.map((m) => m.userId);
      const left = known[c.id]?.some((id) => !listed.includes(id));
      known[c.id] = c.needsNewKey ? (known[c.id] ?? []) : listed;
      const problem = problems[i];
      return { ...c, keyByHand: !c.keyId || problem instanceof StrayKeyError || (c.needsNewKey ? !left : problem instanceof OldKeyCopyError) };
    });
    keystore.setGroupMembers(known).catch(() => undefined);
    return noted;
  },

  chatKey: (conversation: KeyedConversation, keysOf: KeyLookup) => keys?.chatKey(conversation, keysOf) ?? null,

  sealingKey: (conversation: KeyedConversation, keysOf: KeyLookup) => keys?.sealingKey(conversation, keysOf) ?? null,

  keyFor: (conversation: KeyedConversation, keyId: string, keysOf: KeyLookup) => keys?.keyFor(conversation, keyId, keysOf) ?? null,

  async createChatKey({ id: conversationId, refused }: Pick<KeyedConversation, 'id' | 'refused'>, members: Array<{ id: number; name: string; keys: PublicKeysDTO | null }>) {
    if (refused) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
    await checkRecipients(members);
    const raw = newChatKeyBytes();
    const keyId = newKeyId();
    const wrappedKeys = await Promise.all(
      members.map(async (m) => ({ userId: m.id, ...(await wrapChatKey(raw, keys!.self, { id: m.id, dh: m.keys!.dh }, keyId, conversationId)) })),
    );
    const input: ChatKeyInput = { keyId, wrappedKeys };
    return { input, key: await importChatKey(raw) };
  },

  async shareChatKey(
    conversation: KeyedConversation,
    keysOf: KeyLookup,
    recipients: Array<{ id: number; name: string; keys: PublicKeysDTO | null }>,
  ): Promise<WrappedKeyInput[]> {
    if (conversation.refused) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
    await checkRecipients(recipients);
    const { id, keyId, myKey } = conversation;
    if (!(await keys!.sealingKey(conversation, keysOf))) {
      throw new EncryptionUnavailableError('This device cannot open one of the channel keys. Reload the page.');
    }
    const { raw } = await openChatKeyBytes(myKey!, keys!.self, { id: myKey!.wrappedBy, dh: keysOf(myKey!.wrappedBy)!.dh }, keyId!, id);
    return Promise.all(recipients.map(async (r) => ({ userId: r.id, ...(await wrapChatKey(raw, keys!.self, { id: r.id, dh: r.keys!.dh }, keyId!, id)) })));
  },

  async rotateChatKey(
    conversation: Pick<KeyedConversation, 'id' | 'keyId' | 'myKey' | 'refused'>,
    keysOf: KeyLookup,
    members: Array<{ id: number; name: string; keys: PublicKeysDTO | null }>,
  ): Promise<{ input: RotatedKeyInput; key: CryptoKey }> {
    const { id, keyId, myKey } = conversation;
    const wrapperKeys = myKey ? keysOf(myKey.wrappedBy) : null;
    if (!keyId || !myKey || !wrapperKeys) throw new EncryptionUnavailableError('This device cannot open the chat key. Reload the page.');
    const { raw: previous } = await openChatKeyBytes(myKey, keys!.self, { id: myKey.wrappedBy, dh: wrapperKeys.dh }, keyId, id);
    const { input, key } = await keyring.createChatKey(conversation, members);
    const link = await linkChatKey(key, input.keyId, id, previous, keyId);
    return { input: { ...input, link: { previousKeyId: keyId, ...link } }, key };
  },

  remember: (conversationId: number, keyId: string, key: CryptoKey) => keys!.remember(conversationId, keyId, key),

  isAsFirstSeen: (chat: ChatIdentity) => keys!.isAsFirstSeen(chat),

  knows: async (conversationId: number) => !!((await keystore.getTaken(keys!.self.id, conversationId)) ?? (await keystore.getChat(keys!.self.id, conversationId))),

  async seal(
    chatKey: CryptoKey,
    keyId: string,
    meta: { conversationId: number; urgent: boolean; clientId: string; kind: MessageKind },
    content: MessageContent,
  ) {
    return encryptMessage(chatKey, keyId, keys!.self.identity.signPrivate, { ...meta, senderId: keys!.self.id }, content);
  },

  sealDoc(chatKey: CryptoKey, keyId: string, meta: Omit<DocMeta, 'authorId'>, content: DocContent) {
    return encryptDoc(chatKey, keyId, keys!.self.identity.signPrivate, { ...meta, authorId: keys!.self.id }, content);
  },

  async openDoc(revision: DocRevisionDTO, conversation: ChatConversation, keysOf: KeyLookup): Promise<DocContent | null> {
    const meta: DocMeta = { conversationId: conversation.id, authorId: revision.authorId, docId: revision.docId, section: revision.section };
    const signed = JSON.stringify([meta, revision.envelope.kid, revision.envelope.sig]);
    const known = openedDocs.get(revision.id);
    if (known?.signed === signed) return known.content;
    try {
      const { key, signKey } = await signedWith(conversation, revision.envelope.kid, revision.authorId, keysOf);
      const content = await decryptDoc(key, signKey, meta, revision.envelope);
      openedDocs.set(revision.id, { content, signed });
      return content;
    } catch {
      return null;
    }
  },

  rememberContent(messageId: number, meta: SignedMeta, envelope: EnvelopeDTO, content: MessageContent) {
    opened.set(messageId, { content: openedFrom(content), signed: signedFields(meta, envelope) });
  },

  async open(message: MessageDTO, conversation: ChatConversation | ConversationDTO, keysOf: KeyLookup): Promise<ChatMessage> {
    const none = { urgent: false, replyTo: null, reaction: null, pull: null, github: null, run: null, prompt: null, added: null, dismissed: null, link: null, use: null, setupState: null, sessionList: null, fileList: null, workspaces: null, board: null, ask: null, permit: null, card: null, bot: null, file: null };
    if (message.kind === 'github') {
      const card = readGithubCard(message.body);
      return card
        ? { ...message, ...none, senderId: null, text: describeGithubCard(card), pull: card.pull, github: card, security: 'github' }
        : { ...message, ...none, senderId: null, text: '', security: 'failed' };
    }
    if (!message.envelope) return { ...message, ...none, text: message.body, security: 'plain' };
    const signed = signedFields(message, message.envelope);
    const known = opened.get(message.id);
    if (known?.signed === signed) return { ...message, ...known.content };
    try {
      const result = openedFrom(await decrypt(message, message.envelope, conversation, keysOf));
      if ((message.kind === 'reaction') !== (result.reaction !== null)) throw new Error('Reaction without its emoji.');
      if (message.id > 0) opened.set(message.id, { content: result, signed });
      held.delete(message.id);
      return { ...message, ...result };
    } catch {
      if (message.id > 0) held.set(message.id, message);
      return { ...message, ...none, text: '', security: 'failed' };
    }
  },

  async reopen(conversations: Record<number, ChatConversation>, keysOf: KeyLookup): Promise<ChatMessage[]> {
    const listed = [...held.values()].filter((m) => conversations[m.conversationId]);
    const tried = await Promise.all(listed.map((m) => keyring.open(m, conversations[m.conversationId]!, keysOf)));
    return tried.filter((m) => m.security !== 'failed');
  },
};

async function signedWith(conversation: ChatConversation | ConversationDTO, keyId: string, signerId: number, keysOf: KeyLookup) {
  const key = await keyring.keyFor(conversation, keyId, keysOf);
  const signerKeys = await keys!.pinned(signerId, keysOf(signerId));
  if (!key || !signerKeys) throw new Error('Missing keys.');
  return { key, signKey: signerKeys.sign };
}

async function decrypt(message: MessageDTO, envelope: EnvelopeDTO, conversation: ChatConversation | ConversationDTO, keysOf: KeyLookup) {
  const { conversationId, senderId, urgent, clientId, kind } = message;
  if (senderId === null) throw new Error('Missing keys.');
  const { key, signKey } = await signedWith(conversation, envelope.kid, senderId, keysOf);
  return unseal(key, signKey, { conversationId, senderId, urgent, clientId: clientId ?? '', kind }, envelope);
}
