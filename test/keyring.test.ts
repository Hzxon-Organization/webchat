import assert from 'node:assert/strict';
import { before, beforeEach, describe, test } from 'node:test';
import {
  createIdentity,
  encryptMessage,
  importChatKey,
  importIdentity,
  linkChatKey,
  newChatKeyBytes,
  newKeyId,
  openKeyLink,
  wrapChatKey,
  type Identity,
  type IdentitySecrets,
} from '../shared/e2ee.ts';
import { OldKeyCopyError, StrayKeyError, Keyring as SharedKeyring, type Taken, type TakenStore } from '../shared/keyring.ts';
import type { ConversationDTO, MessageDTO, ProjectDTO, PublicKeysDTO, UserDTO } from '../shared/types.ts';
import { failing, rows } from './fakeDisk.ts';
import { oldKeyCopy } from './oldKeyCopy.ts';

const clientKeyring = '../client/src/e2ee/keyring.ts';

type KeyLookup = (userId: number) => PublicKeysDTO | null;
type Conversation = Pick<ConversationDTO, 'id' | 'keyId' | 'myKey' | 'members' | 'keyLinks'>;
interface Keyring {
  adopt: (userId: number, secrets: IdentitySecrets) => Promise<void>;
  checkKeys: (users: UserDTO[]) => Promise<Set<number>>;
  trust: (user: UserDTO) => Promise<void>;
  verify: (user: UserDTO) => Promise<void>;
  verifiedOf: (users: UserDTO[]) => Promise<Set<number>>;
  forget: () => Promise<void>;
  chatKey: (conversation: Conversation, keysOf: KeyLookup) => Promise<CryptoKey> | null;
  remember: (conversationId: number, keyId: string, key: CryptoKey) => Promise<void>;
  rotateChatKey: (conversation: Conversation & Pick<ConversationDTO, 'type'>, keysOf: KeyLookup, members: Array<{ id: number; name: string; keys: PublicKeysDTO }>) => Promise<{ input: { link: { previousKeyId: string } } }>;
  open: (message: MessageDTO, conversation: ConversationDTO, keysOf: KeyLookup) => Promise<Opened>;
  reopen: (conversations: Record<number, ConversationDTO>, keysOf: KeyLookup) => Promise<Opened[]>;
}
type Opened = MessageDTO & { text: string; security: string; reaction: { messageId: number; emoji: string } | null };

const ME = 1;
const OTHER = 2;
const CHAT = 10;

const user = (id: number, keys: PublicKeysDTO): UserDTO => ({
  id,
  username: `user${id}`,
  displayName: `User ${id}`,
  online: false,
  lastSeen: null,
  keys,
  agentOwner: null,
  protocol: 0,
  agentRepos: [],
  deleted: false,
});

const member = (userId: number) => ({ userId, lastDeliveredId: 0, lastReadId: 0 });

describe('The keyring in client/src/e2ee/keyring.ts, after a key change nobody checked (D-018)', () => {
  let keyring: Keyring;
  let EncryptionUnavailableError: new (...args: never[]) => Error;
  let mine: IdentitySecrets;
  let real: Identity;
  let swapped: Identity;

  before(async () => {
    const mod = await import(clientKeyring);
    keyring = mod.keyring;
    EncryptionUnavailableError = mod.EncryptionUnavailableError;
    mine = await createIdentity();
    real = await importIdentity(await createIdentity());
    swapped = await importIdentity(await createIdentity());
  });

  let keysOf: KeyLookup;
  beforeEach(async () => {
    rows.clear();
    await keyring.adopt(ME, mine);
    assert.deepEqual(await keyring.checkKeys([user(OTHER, real.publicKeys)]), new Set());
    assert.deepEqual(await keyring.checkKeys([user(OTHER, swapped.publicKeys)]), new Set([OTHER]));
    keysOf = (id) => (id === ME ? mine.publicKeys : swapped.publicKeys);
  });

  async function keyedBySwappedKeys(): Promise<ConversationDTO> {
    const keyId = newKeyId();
    const wrapped = await wrapChatKey(newChatKeyBytes(), { id: OTHER, identity: swapped }, { id: ME, dh: mine.publicKeys.dh }, keyId, CHAT);
    return {
      id: CHAT,
      keyId,
      myKey: { wrappedBy: OTHER, ...wrapped },
      members: [member(ME), member(OTHER)],
      keyLinks: [],
    } as unknown as ConversationDTO;
  }

  async function signedBy(identity: Identity): Promise<{ message: MessageDTO; reaction: MessageDTO; conversation: ConversationDTO }> {
    const keyId = newKeyId();
    const raw = newChatKeyBytes();
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    await keyring.remember(CHAT, keyId, key);
    const meta = { conversationId: CHAT, senderId: OTHER, urgent: false, clientId: 'c1', kind: 'message' as const };
    const envelope = await encryptMessage(key, keyId, identity.signPrivate, meta, 'hello');
    const message = { id: 5, body: '', envelope, createdAt: 0, ...meta } as MessageDTO;
    const reactionMeta = { ...meta, clientId: 'c2', kind: 'reaction' as const };
    const content = { text: '', reaction: { messageId: 5, emoji: '👍' } };
    const reactionEnvelope = await encryptMessage(key, keyId, identity.signPrivate, reactionMeta, content);
    const reaction = { id: 6, body: '', envelope: reactionEnvelope, createdAt: 0, ...reactionMeta } as MessageDTO;
    const myKey = { wrappedBy: ME, iv: '', data: '' };
    const conversation = { id: CHAT, keyId, myKey, members: [member(ME), member(OTHER)], keyLinks: [] } as unknown as ConversationDTO;
    return { message, reaction, conversation };
  }

  test('refuses to open a chat key that the changed keys wrapped, so nothing is sent under it', async () => {
    const conversation = await keyedBySwappedKeys();
    await assert.rejects(keyring.chatKey(conversation, keysOf)!, EncryptionUnavailableError);
  });

  test('makes the next key when the person whose keys changed goes, and not while they stay', async () => {
    const conversation = { ...(await keyedBySwappedKeys()), type: 'group' as const };
    const me = { id: ME, name: 'Me', keys: mine.publicKeys };
    await assert.rejects(keyring.rotateChatKey(conversation, keysOf, [me, { id: OTHER, name: 'Other', keys: swapped.publicKeys }]), /security code/);
    assert.equal((await keyring.rotateChatKey(conversation, keysOf, [me])).input.link.previousKeyId, conversation.keyId, 'their owner need not trust them first');
  });

  test('the next key links no key that the server made in the name of the person who goes (K-519)', async () => {
    const [last, next] = [newKeyId(), newKeyId()];
    const [lastRaw, nextRaw] = [newChatKeyBytes(), newChatKeyBytes()];
    await keyring.remember(CHAT, last, await importChatKey(lastRaw));
    const from = async (keyId: string, raw: Uint8Array<ArrayBuffer>, keyLinks: object[] = []) => ({
      ...(await keyedBySwappedKeys()),
      type: 'group' as const,
      keyId,
      myKey: { wrappedBy: OTHER, ...(await wrapChatKey(raw, { id: OTHER, identity: swapped }, { id: ME, dh: mine.publicKeys.dh }, keyId, CHAT)) },
      keyLinks,
    }) as unknown as ConversationDTO;
    const rotate = async (chat: ConversationDTO) => (await keyring.rotateChatKey(chat, keysOf, [{ id: ME, name: 'Me', keys: mine.publicKeys }])).input.link.previousKeyId;
    const link = async (raw: Uint8Array<ArrayBuffer>) => ({ keyId: next, previousKeyId: last, ...(await linkChatKey(await importChatKey(nextRaw), next, CHAT, raw, last)) });
    for (const made of [await from(next, nextRaw), await from(last, nextRaw), await from(next, nextRaw, [await link(newChatKeyBytes())])]) await assert.rejects(rotate(made), /security code/);
    assert.equal(await rotate(await from(next, nextRaw, [await link(lastRaw)])), next, 'they made it with their new keys');
    assert.equal(await rotate(await from(last, lastRaw)), last);
    rows.clear();
    await keyring.adopt(ME, mine);
    assert.equal(await rotate(await from(next, nextRaw)), next, 'a device that knows no key of the chat');
  });

  test('refuses a chat key that somebody outside the chat made (D-015)', async () => {
    await keyring.trust(user(OTHER, swapped.publicKeys));
    const conversation = { ...(await keyedBySwappedKeys()), members: [member(ME)] };
    await assert.rejects(keyring.chatKey(conversation, keysOf)!, /not created by a member/);
  });

  test('shows a message signed with the changed keys as failed, not as encrypted', async () => {
    const { message, conversation } = await signedBy(swapped);
    const opened = await keyring.open(message, conversation, keysOf);
    assert.equal(opened.security, 'failed');
    assert.equal(opened.text, '');
  });

  test('leaves the changed keys out of the service worker directory', async () => {
    const directory = rows.get('directory') as Record<number, PublicKeysDTO>;
    assert.equal(directory[OTHER], undefined);
    assert.deepEqual(directory[ME], mine.publicKeys);
  });

  test('once the user checks the security code, the new keys work again', async () => {
    await keyring.trust(user(OTHER, swapped.publicKeys));
    assert.deepEqual(await keyring.checkKeys([user(OTHER, swapped.publicKeys)]), new Set());
    assert.ok(await keyring.chatKey(await keyedBySwappedKeys(), keysOf));
    const { message, conversation } = await signedBy(swapped);
    const opened = await keyring.open(message, conversation, keysOf);
    assert.equal(opened.security, 'encrypted');
    assert.equal(opened.text, 'hello');
  });

  test('keeps a person verified only while their keys are the ones the user compared', async () => {
    assert.deepEqual(await keyring.verifiedOf([user(OTHER, real.publicKeys)]), new Set());
    await keyring.verify(user(OTHER, real.publicKeys));
    assert.deepEqual(await keyring.verifiedOf([user(OTHER, real.publicKeys)]), new Set([OTHER]));
    assert.deepEqual(await keyring.verifiedOf([user(OTHER, swapped.publicKeys)]), new Set());
  });

  test('forgets whom the user verified when the account leaves the device', async () => {
    await keyring.verify(user(OTHER, real.publicKeys));
    await keyring.forget();
    await keyring.adopt(ME, mine);
    assert.deepEqual(await keyring.verifiedOf([user(OTHER, real.publicKeys)]), new Set());
  });

  test('never takes a failed read of the pins for no pins, so the changed keys still warn', async () => {
    await keyring.adopt(ME, mine);
    failing.add('pins');
    await assert.rejects(keyring.checkKeys([user(OTHER, swapped.publicKeys)]));
    assert.deepEqual(await keyring.checkKeys([user(OTHER, swapped.publicKeys)]), new Set([OTHER]));
  });

  test('goes on with the pins it read before when a later read of them fails', async () => {
    failing.add('pins');
    assert.deepEqual(await keyring.checkKeys([user(OTHER, swapped.publicKeys)]), new Set([OTHER]));
  });

  test('never replaces the pins with one after a failed read, when the user trusts new keys', async () => {
    await keyring.adopt(ME, mine);
    failing.add('pins');
    await assert.rejects(keyring.trust(user(OTHER + 1, real.publicKeys)));
    assert.deepEqual(await keyring.checkKeys([user(OTHER, swapped.publicKeys)]), new Set([OTHER]));
  });

  const [FRIEND, NEXT] = [3, 4];
  const friend = () => user(FRIEND, structuredClone(real.publicKeys));
  const pinned = () => Object.keys(rows.get('pins') as object).map(Number);
  for (const [name, act] of [
    ['a check of who has which keys', () => keyring.checkKeys([friend()])],
    ["the user's check of a code", () => keyring.trust(friend())],
  ] as const) {
    test(`keeps every pin when the session ends during ${name} (K-267)`, async () => {
      const late = act();
      await keyring.forget();
      await late;
      await keyring.adopt(ME, mine);
      assert.deepEqual(await keyring.checkKeys([user(OTHER, swapped.publicKeys)]), new Set([OTHER]));
    });

    test(`changes no pin once the next account signed in, when the session ended during ${name} (K-267)`, async (t) => {
      const theirs = await createIdentity();
      const digest = crypto.subtle.digest.bind(crypto.subtle);
      let go!: () => void;
      const held = new Promise<void>((resolve) => (go = resolve));
      t.mock.method(crypto.subtle, 'digest', (...args: Parameters<typeof digest>) => held.then(() => digest(...args)), { times: 1 });
      const late = act();
      await keyring.forget();
      await keyring.adopt(NEXT, theirs);
      await keyring.checkKeys([user(ME, mine.publicKeys)]);
      go();
      await late;
      assert.deepEqual(pinned(), [ME, OTHER]);
    });
  }

  test('saves a code the user checked also once the session ended, with every other pin (K-267)', async () => {
    await keyring.forget();
    await keyring.trust(friend());
    await keyring.adopt(ME, mine);
    assert.deepEqual(await keyring.checkKeys([OTHER, FRIEND].map((id) => user(id, swapped.publicKeys))), new Set([OTHER, FRIEND]));
  });

  test('keeps what each of two tabs pinned and what the user checked in either, also when the session ends in one (K-267)', async () => {
    const tab: Keyring & { load: (userId: number) => Promise<boolean> } = (await import(`${clientKeyring}?tab`)).keyring;
    await tab.load(ME);
    await tab.checkKeys([user(OTHER, real.publicKeys)]);
    await keyring.checkKeys([friend()]);
    await keyring.trust(user(OTHER, swapped.publicKeys));
    await tab.checkKeys([user(NEXT, real.publicKeys)]);
    assert.deepEqual(pinned(), [OTHER, FRIEND, NEXT]);
    await keyring.forget();
    await tab.checkKeys([user(NEXT + 1, real.publicKeys)]);
    await tab.trust(user(NEXT, swapped.publicKeys));
    await keyring.adopt(ME, mine);
    assert.deepEqual(await keyring.checkKeys([OTHER, FRIEND, NEXT, NEXT + 1].map((id) => user(id, swapped.publicKeys))), new Set([FRIEND, NEXT + 1]));
  });

  test('never takes a failed read of the verified marks for none as the page loads', async () => {
    await keyring.verify(user(OTHER, real.publicKeys));
    const reloaded: Keyring = (await import(`${clientKeyring}?verified`)).keyring;
    failing.add('verified');
    await assert.rejects(reloaded.verifiedOf([user(OTHER, real.publicKeys)]));
    assert.deepEqual(await reloaded.verifiedOf([user(OTHER, real.publicKeys)]), new Set([OTHER]));
  });

  test('opens nothing it held back while the code is still unchecked', async () => {
    const { message, reaction, conversation } = await signedBy(swapped);
    assert.equal((await keyring.open(message, conversation, keysOf)).security, 'failed');
    assert.equal((await keyring.open(reaction, conversation, keysOf)).security, 'failed');
    assert.deepEqual(await keyring.reopen({ [CHAT]: conversation }, keysOf), []);
  });

  test('opens the messages and reactions it held back once the user checks the code (K-26)', async () => {
    const { message, reaction, conversation } = await signedBy(swapped);
    await keyring.open(message, conversation, keysOf);
    await keyring.open(reaction, conversation, keysOf);
    await keyring.trust(user(OTHER, swapped.publicKeys));
    await keyring.checkKeys([user(OTHER, swapped.publicKeys)]);
    const reopened = await keyring.reopen({ [CHAT]: conversation }, keysOf);
    assert.deepEqual(
      reopened.map((m) => [m.id, m.security, m.text, m.reaction?.emoji]).sort(),
      [
        [5, 'encrypted', 'hello', undefined],
        [6, 'encrypted', '', '👍'],
      ],
    );
    assert.deepEqual(await keyring.reopen({ [CHAT]: conversation }, keysOf), []);
  });
});

describe('The key checks in shared/keyring.ts, which the page and the agent share (K-40)', () => {
  const noChats = { getChat: async () => undefined, setChat: async () => undefined, general: async (_team: number, first: number) => first, had: async (_chatKey: string, ids: number[]) => ids };
  const ringOf = async (self: SharedKeyring['self'], taken: TakenStore) => {
    const made = new SharedKeyring(self, {}, () => {}, taken);
    await made.checkPins([user(OTHER, other.publicKeys)], {});
    return made;
  };
  let ring: SharedKeyring;
  let other: Identity;
  let keysOf: KeyLookup;
  const older = newKeyId();
  const newer = newKeyId();
  const olderRaw = newChatKeyBytes();
  let chat: ConversationDTO;
  let link: ConversationDTO['keyLinks'][number];

  before(async () => {
    const mine = await importIdentity(await createIdentity());
    other = await importIdentity(await createIdentity());
    ring = await ringOf({ id: ME, identity: mine }, { ...noChats, get: async () => undefined, set: async () => undefined });
    keysOf = (id) => (id === ME ? mine.publicKeys : other.publicKeys);
    const newerRaw = newChatKeyBytes();
    const wrapped = await wrapChatKey(newerRaw, { id: OTHER, identity: other }, { id: ME, dh: mine.publicKeys.dh }, newer, CHAT);
    link = { keyId: newer, previousKeyId: older, ...(await linkChatKey(await importChatKey(newerRaw), newer, CHAT, olderRaw, older)) };
    chat = { id: CHAT, keyId: newer, myKey: { wrappedBy: OTHER, ...wrapped }, members: [member(ME), member(OTHER)], keyLinks: [link] } as unknown as ConversationDTO;
  });

  test('opens an earlier key through the link in the key that replaced it', async () => {
    const key = (await ring.keyFor(chat, older, keysOf))!;
    const iv = new Uint8Array(12);
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await importChatKey(olderRaw), new Uint8Array([7]));
    assert.deepEqual(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, sealed)), new Uint8Array([7]));
  });

  test("keeps a team's first channel when the device saves nothing", async () => {
    const team = { id: 10, memberIds: [ME, OTHER] } as ProjectDTO;
    const first = async (...ids: number[]) => (await ring.admit(ids.map((id) => ({ ...chat, id, type: 'channel', projectId: 10 })), [team])).filter((c) => c.general).map((c) => c.id);
    assert.deepEqual([await first(21, 20), await first(22), await first(19, 20, 21)], [[20], [], [20]]);
  });

  test('never hands out a replaced key as current, even when the server names it so', () => {
    assert.equal(ring.chatKey({ ...chat, keyId: older }, keysOf), null);
  });

  test('refuses a chain of links the server looped, instead of waiting on it forever', () => {
    const looped = { ...chat, id: CHAT + 1, keyId: newKeyId(), keyLinks: [link, { ...link, keyId: older, previousKeyId: newer }] };
    assert.equal(ring.keyFor(looped, older, keysOf), null);
  });

  test('seals with a key whose copy names its chat', async () => {
    assert.ok(await ring.sealingKey(chat, keysOf));
  });

  test('never seals with a key whose copy names no chat, which the server could take from another chat (K-65)', async () => {
    const keyId = newKeyId();
    const raw = newChatKeyBytes();
    const myKey = { wrappedBy: OTHER, ...(await oldKeyCopy(raw, { id: OTHER, identity: other }, { id: ME, dh: ring.self.identity.publicKeys.dh }, keyId)) };
    const old = { ...chat, id: CHAT + 2, keyId, myKey, keyLinks: [] };
    await assert.rejects(ring.sealingKey(old, keysOf), OldKeyCopyError);
    assert.ok(await ring.keyFor(old, keyId, keysOf), 'it still opens what was sealed with it');
  });

  test('seals with the key it checked, not with another one it opened under the same id (K-229)', async () => {
    const taken = new Map<number, Taken>();
    const { self } = ring;
    const fresh = await ringOf(self, { ...noChats, get: async (id) => taken.get(id), set: async (id, last) => void taken.set(id, last) });
    const copyOf = async (raw: Uint8Array<ArrayBuffer>, keyId: string) => ({ wrappedBy: OTHER, ...(await wrapChatKey(raw, { id: OTHER, identity: other }, { id: ME, dh: self.identity.publicKeys.dh }, keyId, CHAT)) });
    assert.ok(await fresh.sealingKey({ ...chat, type: 'group', keyId: older, myKey: await copyOf(olderRaw, older), keyLinks: [] }, keysOf));
    const swapped = { ...chat, type: 'group' as const, myKey: await copyOf(newChatKeyBytes(), newer) };
    assert.ok(await fresh.chatKey(swapped, keysOf));
    await assert.rejects(fresh.sealingKey(swapped, keysOf), StrayKeyError);
    const key = (await fresh.sealingKey({ ...chat, type: 'group' }, keysOf))!;
    assert.ok(await openKeyLink(key, newer, CHAT, link, older));
  });

  test('still seals with the last key right after this device made the next one, until the chat lists it (K-229)', async () => {
    const taken = new Map<number, Taken>();
    const fresh = await ringOf(ring.self, { ...noChats, get: async (id) => taken.get(id), set: async (id, last) => void taken.set(id, last) });
    const listed = { ...chat, type: 'group' as const, keyLinks: [] };
    assert.ok(await fresh.sealingKey(listed, keysOf));
    await fresh.remember(CHAT, newKeyId(), await importChatKey(newChatKeyBytes()));
    assert.ok(await fresh.sealingKey(listed, keysOf));
  });
});

describe('The keyring in client/src/e2ee/keyring.ts, when the server drops a key link (K-43)', () => {
  let keyring: Keyring & { load: (userId: number) => Promise<boolean> };
  const OLD = newKeyId();
  const NEW = newKeyId();

  before(async () => {
    keyring = (await import(clientKeyring)).keyring;
    rows.clear();
    await keyring.adopt(ME, await createIdentity());
    const key = await crypto.subtle.importKey('raw', newChatKeyBytes(), 'AES-GCM', false, ['encrypt', 'decrypt']);
    await keyring.remember(CHAT, OLD, key);
    await keyring.remember(CHAT, NEW, key);
  });

  const chat = (keyId: string, keyLinks: unknown[]) =>
    ({ id: CHAT, keyId, myKey: { wrappedBy: ME, iv: '', data: '' }, members: [member(ME)], keyLinks }) as unknown as Conversation;
  const keysOf: KeyLookup = () => null;

  test('never seals again with a key it saw replaced, though the server names it current with no link', async () => {
    assert.ok(await keyring.chatKey(chat(NEW, [{ keyId: NEW, previousKeyId: OLD, iv: '', data: '' }]), keysOf));
    assert.equal(keyring.chatKey(chat(OLD, []), keysOf), null);
  });

  test('remembers the replaced key after the page loads again', async () => {
    assert.equal(await keyring.load(ME), true);
    assert.equal(keyring.chatKey(chat(OLD, []), keysOf), null);
  });

  test('never takes a failed read of the replaced keys for none as the page loads', async () => {
    const reloaded: typeof keyring = (await import(`${clientKeyring}?replaced`)).keyring;
    failing.add('replaced');
    await assert.rejects(reloaded.load(ME));
    assert.equal(await reloaded.load(ME), true);
    assert.equal(reloaded.chatKey(chat(OLD, []), keysOf), null);
  });

  test('remembers the replaced key after the user signs out and in again', async () => {
    await keyring.forget();
    await keyring.adopt(ME, await createIdentity());
    assert.equal(keyring.chatKey(chat(OLD, []), keysOf), null);
  });
});
