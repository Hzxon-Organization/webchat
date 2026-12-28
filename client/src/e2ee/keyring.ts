import {
  chatKeyId,
  createIdentity,
  decryptDoc,
  encryptDoc,
  encryptMessage,
  importChatKey,
  importIdentity,
  keyFingerprint,
  linkChatKey,
  newChatKeyBytes,
  openChatKeyBytes,
  toBase64Url,
  wrapChatKey,
  type DocContent,
  type DocMeta,
  type IdentitySecrets,
  type MessageContent,
  type QuotedMessage,
  type WrappedKey,
} from '../../../shared/e2ee';
import { describeGithubCard, readGithubCard } from '../../../shared/github';
import { EncryptionUnavailableError, Keyring, LeftKeyError, MEMBERS_CHANGED, OldKeyCopyError, StrayKeyError, WRAPPER_CHANGED, openOwnCopy, type ChatIdentity, type ChatKeyStore, type KeyedConversation, type KeyLookup, type TakenStore } from '../../../shared/keyring';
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
import { keystore, type SharedRecords } from './keystore';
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
  mark: MessageContent['mark'] | null;
  link: MessageContent['link'] | null;
  use: MessageContent['use'] | null;
  setupState: MessageContent['setupState'] | null;
  sessionList: MessageContent['sessionList'] | null;
  fileList: MessageContent['fileList'] | null;
  changeList: MessageContent['changeList'] | null;
  patch: MessageContent['patch'] | null;
  schedule: MessageContent['schedule'] | null;
  scheduleState: MessageContent['scheduleState'] | null;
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
  unproven?: number[];
  general?: boolean;
}

export interface ChatUser extends UserDTO {
  unconfirmed?: true;
}

export interface ChatDoc extends DocDTO {
  name: string;
  board?: DocContent['board'];
  repo?: string;
  context?: true;
}

export { EncryptionUnavailableError, LeftKeyError, MEMBERS_CHANGED, OldKeyCopyError, type KeyLookup };

const chatKeysOf = (userId: number): ChatKeyStore => ({
  get: (conversationId, keyId) => keystore.getChatKey(conversationId, keyId).catch(() => undefined),
  set: (conversationId, keyId, key) => keystore.setChatKey(userId, conversationId, keyId, key).catch(() => undefined),
});
const takenBy = (userId: number): TakenStore => ({
  get: (conversationId) => keystore.getTaken(userId, conversationId),
  set: (conversationId, taken, judged) => keystore.setTaken(userId, conversationId, taken, judged).catch(() => undefined),
  getChat: (conversationId) => keystore.getChat(userId, conversationId),
  setChat: (conversationId, chat, judged) => keystore.setChat(userId, conversationId, chat, judged).catch(() => undefined),
  general: async (projectId, first) => (await keystore.getGeneral(userId, projectId)) ?? (await keystore.setGeneral(userId, projectId, first).catch(() => undefined)) ?? first,
  had: async (chatKey, userIds) => noteHad(chatKey, userIds),
});
const saveReplacedBy = (userId: number) => (conversationId: number, keyIds: string[]) =>
  void keystore.changeShared('replaced', userId, (kept) => ({ ...kept, [conversationId]: [...new Set([...(kept[conversationId] ?? []), ...keyIds])] })).catch(() => undefined);
const ringOf = async (self: Keyring['self']) =>
  new Keyring(self, (await keystore.getShared('replaced')) ?? {}, saveReplacedBy(self.id), takenBy(self.id), chatKeysOf(self.id));
let keys: Keyring | null = null;
const opened = new Map<number, { content: Opened; signed: string }>();
const held = new Map<number, MessageDTO>();
const openedDocs = new Map<number, { content: DocContent; signed: string }>();
const docChats = new Map<string, number>();
const made = new WeakMap<CryptoKey, { after?: string; members: number[] }>();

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
  mark: content.mark ?? null,
  link: content.link ?? null,
  use: content.use ?? null,
  setupState: content.setupState ?? null,
  sessionList: content.sessionList ?? null,
  fileList: content.fileList ?? null,
  changeList: content.changeList ?? null,
  patch: content.patch ?? null,
  schedule: content.schedule ?? null,
  scheduleState: content.scheduleState ?? null,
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
let known: Partial<SharedRecords> = {};

async function learn<K extends keyof SharedRecords>(name: K): Promise<SharedRecords[K]> {
  const here = known;
  const kept = await keystore.getShared(name).catch((error: unknown) => {
    if (!here[name]) throw error;
  });
  return (here[name] = { ...here[name], ...kept } as SharedRecords[K]);
}

const holdersOf = ({ id, keyId }: Pick<KeyedConversation, 'id' | 'keyId'>) => `${id}:${keyId}`;

function noteHolders(chat: Pick<KeyedConversation, 'id' | 'keyId'>, ids: number[], holds = true) {
  const name = holdersOf(chat);
  const noted = known.holders?.[name];
  const fresh = ids.filter((id) => noted?.[id] !== false && noted?.[id] !== holds);
  if (!fresh.length) return;
  const add = (all: SharedRecords['holders']) => ({ ...all, [name]: { ...all[name], ...Object.fromEntries(fresh.map((id) => [id, holds && all[name]?.[id] !== false])) } });
  known.holders = add(known.holders ?? {});
  keystore.changeShared('holders', keys?.self.id, add).catch(() => undefined);
}

function noteHad(chatKey: string, ids: number[]) {
  const had = known.had?.[chatKey] ?? [];
  if (ids.every((id) => had.includes(id))) return had;
  const add = (all: SharedRecords['had']) => ({ ...all, [chatKey]: [...new Set([...(all[chatKey] ?? []), ...ids])] });
  known.had = add(known.had ?? {});
  keystore.changeShared('had', keys?.self.id, add).catch(() => undefined);
  return known.had[chatKey]!;
}

async function changeAgents(change: (ids?: number[]) => number[]): Promise<number[]> {
  const { id } = keys!.self;
  const all = await learn('taken:agents');
  const before = all[id];
  all[id] = change(before);
  return Object.assign(all, await keystore.changeShared('taken:agents', id, (kept) => ({ ...kept, [id]: change(kept[id] ?? before) })).catch(() => undefined))[id]!;
}

async function saveKeysOf(user: UserDTO, name: 'pins' | 'verified') {
  if (!user.keys) return;
  const me = keys?.self.id;
  const fingerprint = await keyFingerprint(user.keys);
  await keystore.changeShared(name, me, (kept) => ({ ...kept, [user.id]: fingerprint }));
}

export const keyring = {
  myKeys: (): PublicKeysDTO => keys!.self.identity.publicKeys,

  async load(userId: number): Promise<boolean> {
    const stored = await keystore.getIdentity().catch(() => undefined);
    if (!stored || stored.userId !== userId) return false;
    if (keys?.self.id !== userId) keys = await ringOf({ id: userId, identity: stored.identity });
    return true;
  },

  async adopt(userId: number, secrets: IdentitySecrets) {
    const identity = await importIdentity(secrets);
    await keystore.clearKeys(false);
    await keystore.setIdentity({ userId, identity });
    keys = await ringOf({ id: userId, identity });
    known = {};
  },

  createSecrets: () => createIdentity(),

  async forget(signedOut: boolean) {
    keys = null;
    known = {};
    opened.clear();
    held.clear();
    openedDocs.clear();
    docChats.clear();
    await keystore.clearKeys(signedOut).catch(() => undefined);
  },

  async checkKeys(users: UserDTO[]): Promise<Set<number>> {
    const ring = keys!;
    const pins = await learn('pins');
    let { changed, pinned } = await ring.checkPins(users, pins);
    if (pinned) {
      Object.assign(pins, await keystore.changeShared('pins', ring.self.id, (kept) => ({ ...pins, ...kept })).catch(() => undefined));
      ({ changed } = await ring.checkPins(users, pins));
    }
    const directory: Record<number, PublicKeysDTO> = { [ring.self.id]: ring.self.identity.publicKeys };
    for (const user of users) if (await ring.pinned(user.id, user.keys)) directory[user.id] = user.keys!;
    await keystore.setDirectory(ring.self.id, directory).catch(() => undefined);
    return changed;
  },

  async checkOwners(users: ChatUser[]): Promise<ChatUser[]> {
    const { id } = keys!.self;
    const claimed = new Set(users.filter((u) => u.agentOwner === id || u.unconfirmed).map((u) => u.id));
    const listed = new Map(users.map((u) => [u.id, claimed.has(u.id) && !u.deleted]));
    const stillMine = (ids = [...listed.keys()].filter((agent) => listed.get(agent))) => ids.filter((agent) => listed.get(agent) !== false);
    const kept = (await learn('taken:agents'))[id];
    const agents = kept?.every((agent) => listed.get(agent) !== false) ? kept : await changeAgents(stillMine);
    return users.map(({ unconfirmed: _, ...u }) => (!claimed.has(u.id) ? u : agents.includes(u.id) ? { ...u, agentOwner: id } : { ...u, agentOwner: null, unconfirmed: true }));
  },

  keepAgent: (id: number) => changeAgents((ids = []) => [...ids, id]),

  dropAgent: (id: number) => changeAgents((ids = []) => ids.filter((agent) => agent !== id)),

  async isNew(user: UserDTO) {
    const pin = (await learn('pins'))[user.id];
    return user.id !== keys!.self.id && (!pin || pin === (await keyFingerprint(user.keys!)));
  },

  trust: (user: UserDTO) => saveKeysOf(user, 'pins'),

  verify: (user: UserDTO) => saveKeysOf(user, 'verified'),

  async verifiedOf(users: UserDTO[]): Promise<Set<number>> {
    const marks = await learn('verified');
    const ids = new Set<number>();
    for (const user of users) if (user.keys && marks[user.id] && marks[user.id] === (await keyFingerprint(user.keys))) ids.add(user.id);
    return ids;
  },

  async noteMembers(conversations: ConversationDTO[], projects: ProjectDTO[], keysOf: KeyLookup) {
    const ring = keys!;
    const [groups] = await Promise.all([learn('group-members'), learn('holders'), learn('had')]);
    const news: typeof groups = {};
    const list = await ring.admit(conversations.map((c) => ({ ...c, refused: c.type === 'direct' && c.id in groups })), projects);
    const problems = await Promise.all(list.map((c) => ring.take(c, keysOf)));
    const noted = list.map((c, i) => {
      if (c.type === 'direct' || c.refused) return c;
      const listed = c.members.map((m) => m.userId);
      const problem = problems[i];
      const ended = problem instanceof LeftKeyError;
      if (ended && listed.includes(c.myKey!.wrappedBy)) noteHolders(c, [c.myKey!.wrappedBy]);
      const needsNewKey = c.needsNewKey || ended;
      const left = [...(ended ? problem.left : []), ...(groups[c.id]?.filter((id) => !listed.includes(id)) ?? [])];
      if (needsNewKey) noteHolders(c, left, false);
      const holders = known.holders?.[holdersOf(c)];
      const unproven = needsNewKey ? listed.filter((id) => id !== ring.self.id && !holders?.[id]) : [];
      const now = needsNewKey ? (groups[c.id] ?? []) : listed;
      if (String(now) !== String(groups[c.id])) groups[c.id] = news[c.id] = now;
      return { ...c, needsNewKey, unproven, keyByHand: !c.keyId || problem instanceof StrayKeyError || (needsNewKey ? !now.length || !left.length || unproven.length > 0 : problem instanceof OldKeyCopyError) };
    });
    if (Object.keys(news).length) keystore.changeShared('group-members', ring.self.id, (kept) => ({ ...kept, ...news })).catch(() => undefined);
    return noted;
  },

  chatKey: (conversation: KeyedConversation, keysOf: KeyLookup) => keys?.chatKey(conversation, keysOf) ?? null,

  async sealingKey(conversation: KeyedConversation, keysOf: KeyLookup) {
    await learn('had');
    const key = await keys?.sealingKey(conversation, keysOf);
    const replaced = (await keystore.getShared('replaced'))?.[conversation.id];
    return key && !replaced?.includes(conversation.keyId!) ? key : null;
  },

  keyFor: (conversation: KeyedConversation, keyId: string, keysOf: KeyLookup) => keys?.keyFor(conversation, keyId, keysOf) ?? null,

  hasOldKey: (conversation: KeyedConversation) => !!keys?.hasOldKey(conversation),

  async createChatKey(
    { id: conversationId, type, keyId: current, keyByHand, refused }: Pick<ChatConversation, 'id' | 'type'> & Partial<ChatConversation>,
    members: Array<{ id: number; name: string; keys: PublicKeysDTO | null }>,
  ) {
    if (refused) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
    const last = keyByHand || !current ? await keystore.getTaken(keys!.self.id, conversationId) : undefined;
    await checkRecipients(members);
    const raw = newChatKeyBytes();
    const keyId = await chatKeyId(raw, type, members.map((m) => m.id));
    noteHad(holdersOf({ id: conversationId, keyId }), members.map((m) => m.id));
    const wrappedKeys = await Promise.all(
      members.map(async (m) => ({ userId: m.id, ...(await wrapChatKey(raw, keys!.self, { id: m.id, dh: m.keys!.dh }, keyId, conversationId)) })),
    );
    const input: ChatKeyInput = { keyId, wrappedKeys };
    const key = await importChatKey(raw);
    made.set(key, { after: last && 'keyId' in last ? last.keyId : undefined, members: type === 'direct' ? [] : members.map((m) => m.id) });
    return { input, key };
  },

  async shareChatKey(
    conversation: KeyedConversation,
    keysOf: KeyLookup,
    recipients: Array<{ id: number; name: string; keys: PublicKeysDTO | null }>,
  ): Promise<WrappedKeyInput[]> {
    if (conversation.refused) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
    await checkRecipients(recipients);
    const { id, keyId, myKey } = conversation;
    if (!(await keyring.sealingKey(conversation, keysOf))) {
      throw new EncryptionUnavailableError('This device cannot open one of the channel keys. Reload the page.');
    }
    const { raw } = await openOwnCopy(keys!.self, conversation, keysOf(myKey!.wrappedBy)!.dh);
    const copies = await Promise.all(recipients.map(async (r) => ({ userId: r.id, ...(await wrapChatKey(raw, keys!.self, { id: r.id, dh: r.keys!.dh }, keyId!, id)) })));
    noteHolders(conversation, recipients.map((r) => r.id));
    return copies;
  },

  async rotateChatKey(
    conversation: Pick<ChatConversation, 'id' | 'type' | 'keyId' | 'myKey' | 'members' | 'keyByHand' | 'refused' | 'keyLinks' | 'needsNewKey'>,
    keysOf: KeyLookup,
    members: Array<{ id: number; name: string; keys: PublicKeysDTO | null }>,
    copyOfOther?: () => Promise<WrappedKey>,
  ): Promise<{ input: RotatedKeyInput; key: CryptoKey }> {
    const { id, keyId, myKey } = conversation;
    const wrapperKeys = myKey ? keysOf(myKey.wrappedBy) : null;
    if (!keyId || !myKey || !wrapperKeys) throw new EncryptionUnavailableError('This device cannot open the chat key. Reload the page.');
    const self = keys!.self;
    const { raw: previous, oldDirect } = await openOwnCopy(self, conversation, wrapperKeys.dh);
    if (!(await keys!.pinned(myKey.wrappedBy, wrapperKeys)) && !(await keys!.joinsLast(conversation, previous))) throw new EncryptionUnavailableError(WRAPPER_CHANGED);
    const { input, key } = await keyring.createChatKey(conversation, members);
    const other = members.find((m) => m.id !== self.id)!;
    if (oldDirect && myKey.wrappedBy !== other.id) {
      const theirs = await copyOfOther!();
      const held = await openChatKeyBytes(theirs, { id: other.id, identity: self.identity }, { id: self.id, dh: other.keys!.dh }, keyId, id).catch(() => null);
      if (!held || toBase64Url(held.raw) !== toBase64Url(previous)) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
    }
    const link = await linkChatKey(key, input.keyId, id, previous, keyId);
    return { input: { ...input, link: { previousKeyId: keyId, ...link } }, key };
  },

  remember(conversationId: number, keyId: string, key: CryptoKey) {
    noteHolders({ id: conversationId, keyId }, made.get(key)?.members ?? []);
    return keys!.remember(conversationId, keyId, key, made.get(key)?.after);
  },

  claim: (chat: ChatIdentity) => keys!.claim(chat),

  async seal(
    chatKey: CryptoKey,
    keyId: string,
    meta: { conversationId: number; urgent: boolean; clientId: string; kind: MessageKind },
    content: MessageContent,
  ) {
    return encryptMessage(chatKey, keyId, keys!.self.identity.signPrivate, { ...meta, senderId: keys!.self.id }, content);
  },

  async chatOfDoc(docId: string, signedFor?: number) {
    const { id } = keys!.self;
    const first =
      docChats.get(docId) ??
      (await keystore.getDocChat(id, docId)) ??
      (signedFor && ((await keystore.setDocChat(id, docId, signedFor).catch(() => undefined)) ?? signedFor));
    if (first) docChats.set(docId, first);
    return first;
  },

  async sealDoc(chatKey: CryptoKey, keyId: string, meta: Omit<DocMeta, 'authorId'>, content: DocContent) {
    if ((await keyring.chatOfDoc(meta.docId)) !== meta.conversationId) throw new EncryptionUnavailableError(MEMBERS_CHANGED);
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
      if ((await keyring.chatOfDoc(meta.docId, meta.conversationId)) !== meta.conversationId) return null;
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
    const none = { urgent: false, replyTo: null, reaction: null, pull: null, github: null, run: null, prompt: null, added: null, dismissed: null, mark: null, link: null, use: null, setupState: null, sessionList: null, fileList: null, changeList: null, patch: null, schedule: null, scheduleState: null, workspaces: null, board: null, ask: null, permit: null, card: null, bot: null, file: null };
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
      return { ...message, ...result };
    } catch {
      if (message.id > 0) held.set(message.id, message);
      return { ...message, ...none, text: '', security: 'failed' };
    }
  },

  async reopen(conversations: Record<number, ChatConversation>, keysOf: KeyLookup): Promise<ChatMessage[]> {
    const listed = [...held.values()].filter((m) => conversations[m.conversationId]);
    const tried = await Promise.all(listed.map((m) => keyring.open(m, conversations[m.conversationId]!, keysOf)));
    const now = tried.filter((m) => m.security !== 'failed');
    for (const m of now) held.delete(m.id);
    return now;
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
  const content = await unseal(key, signKey, { conversationId, senderId, urgent, clientId: clientId ?? '', kind }, envelope);
  const name = holdersOf(conversation);
  const news = known.holders?.[name]?.[senderId] === undefined || !known.had?.[name]?.includes(senderId);
  if (news && conversation.type !== 'direct' && envelope.kid === conversation.keyId && (await keys?.took(conversation, key).catch(() => false))) {
    noteHolders(conversation, [senderId]);
    noteHad(name, [senderId]);
  }
  return content;
}
