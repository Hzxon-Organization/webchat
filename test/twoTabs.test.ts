import './fakeBrowser.ts';
import { rows } from './fakeDisk.ts';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { BroadcastChannel } from 'node:worker_threads';
import { createIdentity, encryptMessage, importChatKey, importIdentity, linkChatKey, newChatKeyBytes, newKeyId, openChatKeyBytes, wrapChatKey, type Identity } from '../shared/e2ee.ts';
import type { ConversationDTO, MessageDTO, PublicKeysDTO, UserDTO, WrappedKeyInput } from '../shared/types.ts';
import { holdNextSeal } from './holdNextSeal.ts';

let reloads = 0;
const noop = () => undefined;
Object.assign((globalThis as unknown as { document: object }).document, { getElementById: () => null });
Object.assign(navigator, { sendBeacon: () => true });
Object.assign(globalThis, { location: { search: '', pathname: '/', reload: () => reloads++ }, BroadcastChannel });

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const { search } = new URL(context.parentURL ?? 'file:///');
    return search.startsWith('?tab=') && found.url.includes('/client/src/') ? { ...found, url: found.url + search } : found;
  },
});

const [ME, BO, CARA, DAN, CHAT] = [1, 2, 3, 4, 10];
const mine = await createIdentity();
const [me, bo, cara, dan, changed] = await Promise.all([mine, ...(await Promise.all([1, 2, 3, 4].map(createIdentity)))].map(importIdentity)) as [Identity, Identity, Identity, Identity, Identity];

const person = (id: number, { publicKeys }: Identity): UserDTO => ({ id, username: `user${id}`, displayName: `Person ${id}`, keys: publicKeys, agentOwner: null, deleted: false, online: false, lastSeen: null, protocol: 0, agentRepos: [] });
const known = [person(ME, me), person(BO, bo)];
const everyone = [...known, person(CARA, cara), person(DAN, dan)];
const carasNew = everyone.map((u) => (u.id === CARA ? person(CARA, changed) : u));
const keysOf = (id: number) => everyone.find((u) => u.id === id)?.keys ?? null;

interface World {
  users: UserDTO[];
  conversations: ConversationDTO[];
  urgent?: MessageDTO[];
  cursor?: number;
}
const worlds = new Map<string, World>();
const heard = new Set<string>();
let answers = Promise.resolve();
let wrapped: number[][] = [];
let reserved = 99;
const inTab = new AsyncLocalStorage<string>();

globalThis.fetch = async (input, init) => {
  const { pathname } = new URL(String(input), 'http://localhost');
  const tab = inTab.getStore()!;
  const world = { projects: [], docs: [], cursor: 0, ...worlds.get(tab)! };
  const stamp = JSON.stringify(world);
  if (pathname === '/api/bootstrap') return Response.json({ me: world.users[0], stamp, urgent: [], ...world });
  if (pathname === '/api/sync') {
    await answers;
    const upToDate = JSON.parse(String(init?.body)).stamp === stamp;
    if (upToDate) heard.add(tab);
    return Response.json(upToDate ? { changed: false, stamp, cursor: 0 } : { ...world, changed: true, stamp, messages: [], more: false });
  }
  if (pathname === '/api/auth/logout') return new Response(null, { status: 204 });
  if (pathname === '/api/conversations/ids') return Response.json({ id: reserved++ });
  if (init?.method === 'GET') return Response.json(pathname.endsWith('/messages') ? [] : pathname === '/api/github' ? { account: null, events: [] } : {});
  const { wrappedKeys, key } = JSON.parse(String(init?.body ?? '{}')) as { wrappedKeys?: WrappedKeyInput[]; key?: { wrappedKeys: WrappedKeyInput[] } };
  const copies = wrappedKeys ?? key?.wrappedKeys;
  if (copies) wrapped.push(copies.map((k) => k.userId));
  return Response.json({ error: 'The test stops here.' }, { status: 503 });
};

const tick = () => new Promise((resolve) => setImmediate(resolve));
const until = async (done: () => unknown) => {
  for (const end = Date.now() + 2000; !done(); await tick()) assert.ok(Date.now() < end, 'It never came.');
};
const ids = (marks: object) => Object.keys(marks).map(Number);
let tabs: Array<{ close: () => Promise<unknown> }> = [];
let opened = 0;

async function openTab() {
  const name = String(++opened);
  const [{ dismissUrgent, sessionExpired, signOut, startChat, startGroupChat, syncNow }, { createProject }, { verifyKeys }, { store }, { keyring }, { markSeen }, { keystore }] = await Promise.all(
    ['chat/core', 'chat/members', 'chat/agent', 'store', 'e2ee/keyring', 'docs', 'e2ee/keystore'].map((file) => import(`../client/src/${file}.ts?tab=${name}`)),
  );
  const here = <T>(work: () => Promise<T>) => inTab.run(name, work);
  const tab = {
    keyring,
    state: () => store.get(),
    marks: () => ({ warned: ids(store.get().keyWarnings), verified: ids(store.get().verified) }),
    async hears(users: UserDTO[], conversations: ConversationDTO[] = []) {
      worlds.set(name, { users, conversations });
      heard.delete(name);
      while (!heard.has(name)) {
        await here(syncNow);
        await tick();
      }
    },
    start: () => here(() => startChat(noop)),
    makeGroup: (memberIds: number[]) => here(() => startGroupChat('Group', memberIds)),
    makeTeam: (memberIds: number[]) => here(() => createProject('Team', memberIds)),
    check: (id: number) => here(() => verifyKeys(store.get().users[id])),
    read: (id: string, version: number) => markSeen({ id, version }),
    seen: () => store.get().docsSeen,
    dismiss: dismissUrgent as (message: Pick<MessageDTO, 'id' | 'conversationId'>) => void,
    urgent: () => store.get().urgent.map((m: MessageDTO) => m.id),
    saved: async () => ({ seen: await keystore.getShared('docs-seen'), dismissed: await keystore.getShared('dismissed') }),
    signOut: () => here(signOut),
    close: () => here(sessionExpired),
  };
  tabs.push(tab);
  return tab;
}
async function startTab(world: World) {
  const tab = await openTab();
  worlds.set(String(opened), world);
  assert.deepEqual(await tab.start(), { status: 'ready' });
  return tab;
}
async function showTab(users = known, conversations: ConversationDTO[] = []) {
  const tab = await startTab({ users, conversations });
  await tab.hears(users, conversations);
  return tab;
}
async function keyringTab(...lists: ConversationDTO[]) {
  const { keyring } = await openTab();
  assert.equal(await keyring.load(ME), true);
  await keyring.checkKeys(everyone);
  for (const list of lists) await keyring.noteMembers([list], [], keysOf);
  return keyring;
}

interface Key {
  keyId: string;
  raw: Uint8Array<ArrayBuffer>;
  maker: { id: number; identity: Identity };
}
const keyFrom = (id: number, identity: Identity): Key => ({ keyId: newKeyId(), raw: newChatKeyBytes(), maker: { id, identity } });
async function group(keys: Key[], members: number[], fields: Partial<ConversationDTO> = {}): Promise<ConversationDTO> {
  const { keyId, raw, maker } = keys.at(-1)!;
  const { id = CHAT } = fields;
  const linkTo = async (previous: Key, next: Key) => ({ keyId: next.keyId, previousKeyId: previous.keyId, ...(await linkChatKey(await importChatKey(next.raw), next.keyId, id, previous.raw, previous.keyId)) });
  return {
    id,
    type: 'group',
    title: 'Group',
    projectId: null,
    members: members.map((userId) => ({ userId, lastDeliveredId: 0, lastReadId: 0 })),
    lastMessage: null,
    unread: 0,
    updatedAt: 0,
    keyId,
    myKey: { wrappedBy: maker.id, ...(await wrapChatKey(raw, maker, { id: ME, dh: me.publicKeys.dh }, keyId, id)) },
    keyLinks: await Promise.all(keys.slice(1).map((next, i) => linkTo(keys[i]!, next))),
    muted: false,
    needsNewKey: false,
    ...fields,
  } as unknown as ConversationDTO;
}
async function wrote(id: number, by: Identity, { keyId, raw }: Key): Promise<MessageDTO> {
  const meta = { conversationId: CHAT, senderId: id, urgent: false, clientId: `c${id}` };
  return { ...meta, id: 100 + id, kind: 'message', body: '', createdAt: 0, envelope: await encryptMessage(await importChatKey(raw), keyId, by.signPrivate, meta, 'hello') };
}
const seals = (keyring: { sealingKey: (chat: ConversationDTO, lookup: typeof keysOf) => Promise<CryptoKey | null> }, chat: ConversationDTO) =>
  keyring.sealingKey(chat, keysOf).then((key) => !!key, () => false);

beforeEach(async () => {
  rows.clear();
  worlds.clear();
  [wrapped, reloads, answers] = [[], 0, Promise.resolve()];
  await (await openTab()).keyring.adopt(ME, mine);
});
afterEach(async () => {
  for (const tab of tabs) await tab.close();
  tabs = [];
});

describe('What one tab learns about keys, the other tabs of the account hold too (K-287)', () => {
  test('a tab open before another tab saw a person compares that person’s keys with the ones seen there', async () => {
    const [first, second] = [await showTab(), await showTab()];
    await first.hears(everyone);
    await second.hears(carasNew);
    assert.deepEqual([first.marks().warned, second.marks().warned], [[], [CARA]]);
    await assert.rejects(second.makeGroup([CARA]), /Check Person 3's security code first/);
    assert.deepEqual(wrapped, []);
    assert.equal((rows.get('directory') as Record<number, PublicKeysDTO>)[CARA], undefined);
  });

  test('two tabs that see a person first at the same moment remember the same keys', async () => {
    const [first, second] = [await showTab(), await showTab()];
    await Promise.all([first.hears(everyone), second.hears(carasNew)]);
    assert.deepEqual([...first.marks().warned, ...second.marks().warned], [CARA]);
  });

  test('a code checked in one tab counts in the other at once, and stays checked', async () => {
    const key = keyFrom(BO, bo);
    const meta = { conversationId: CHAT, senderId: CARA, urgent: false, clientId: 'c1' };
    const envelope = await encryptMessage(await importChatKey(key.raw), key.keyId, changed.signPrivate, meta, 'hello');
    const chat = await group([key], [ME, BO, CARA], { lastMessage: { ...meta, id: 5, kind: 'message', body: '', createdAt: 0, envelope } });
    const [first, second] = [await showTab(everyone), await showTab(everyone)];
    for (const tab of [first, second]) await tab.hears(carasNew, [chat]);
    for (const tab of [first, second]) assert.deepEqual([tab.marks(), tab.state().conversations[CHAT].lastMessage.security], [{ warned: [CARA], verified: [] }, 'failed']);

    await first.check(CARA);
    await until(() => second.marks().verified.length && second.state().conversations[CHAT].lastMessage.security === 'encrypted');
    await second.hears([...carasNew, person(5, dan)], [chat]);
    for (const tab of [first, second, await showTab(carasNew, [chat])]) {
      assert.deepEqual([tab.marks(), tab.state().conversations[CHAT].lastMessage.text], [{ warned: [], verified: [CARA] }, 'hello']);
    }
  });

  test('an answer that was on its way while the user checked a code in another tab brings no warning back', async () => {
    const [first, second] = [await showTab(everyone), await showTab(everyone)];
    for (const tab of [first, second]) await tab.hears(carasNew);
    let arrive!: () => void;
    answers = new Promise((resolve) => (arrive = resolve));
    const late = second.hears([...carasNew, person(5, dan)]);
    await first.check(CARA);
    await until(() => second.marks().verified.length);
    arrive();
    await late;
    assert.deepEqual([first.marks(), second.marks()], [{ warned: [], verified: [CARA] }, { warned: [], verified: [CARA] }]);
  });

  test('codes checked in two tabs all stay checked', async () => {
    const [first, second] = [await keyringTab(), await keyringTab()];
    for (const keyring of [first, second]) assert.deepEqual(await keyring.verifiedOf(everyone), new Set());
    await first.verify(everyone[1]);
    await second.verify(everyone[2]);
    for (const keyring of [first, second, await keyringTab()]) assert.deepEqual(await keyring.verifiedOf(everyone), new Set([BO, CARA]));
  });

  test('a key that one tab saw replaced seals in no tab, whichever saves last', async () => {
    const [older, newer] = [keyFrom(BO, bo), keyFrom(CARA, changed)];
    const before = await group([older], [ME, BO, CARA]);
    const [first, second] = [await keyringTab(before), await keyringTab(before)];
    await first.noteMembers([await group([older, newer], [ME, BO, CARA])], [], keysOf);
    await second.noteMembers([{ ...before, id: CHAT + 1, keyLinks: [{ keyId: before.keyId!, previousKeyId: 'earlier', iv: '', data: '' }] }], [], keysOf);
    for (const keyring of [first, second, await keyringTab()]) assert.equal(await seals(keyring, before), false);
    assert.deepEqual(rows.get('replaced'), { [CHAT]: [older.keyId], [CHAT + 1]: ['earlier'] });
  });

  for (const [name, count] of [['two tabs', 2], ['one tab', 1]] as const) {
    test(`a chat keeps its newest key when an older list finishes after a newer one in ${name}`, async (t) => {
      const [k0, k1, k2] = [keyFrom(BO, bo), keyFrom(BO, bo), keyFrom(BO, bo)];
      const [start, older, newer] = [await group([k0], [ME, BO, CARA]), await group([k0, k1], [ME, BO, CARA]), await group([k0, k1, k2], [ME, BO])];
      const first = await keyringTab(start);
      const second = count === 2 ? await keyringTab(start) : first;
      const go = holdNextSeal(t);
      const late = second.noteMembers([older], [], keysOf);
      await go.reached;
      await first.noteMembers([newer], [], keysOf);
      go.on();
      await late;
      assert.equal((rows.get(`taken:${ME}:${CHAT}`) as { keyId: string }).keyId, k2.keyId);
      for (const keyring of [first, second, await keyringTab()]) assert.deepEqual([await seals(keyring, older), await seals(keyring, newer)], [false, true]);
    });
  }

  test('a key that one tab made counts there only until another tab takes the next one', async () => {
    const [made, next, other] = [keyFrom(ME, me), keyFrom(BO, bo), keyFrom(CARA, cara)];
    const [start, now, stray] = [await group([made], [ME, BO, CARA]), await group([made, next], [ME, BO]), await group([made, other], [ME, BO, CARA])];
    const [first, second] = [await keyringTab(), await keyringTab()];
    await first.remember(CHAT, made.keyId, await importChatKey(made.raw));
    for (const list of [start, now]) await second.noteMembers([list], [], keysOf);
    for (const list of [start, stray]) await first.noteMembers([list], [], keysOf);
    assert.equal((rows.get(`taken:${ME}:${CHAT}`) as { keyId: string }).keyId, next.keyId);
    for (const keyring of [first, second, await keyringTab()]) assert.deepEqual([await seals(keyring, stray), await seals(keyring, now)], [false, true]);
  });

  for (const [name, byHand, lags] of [['by itself', false, false], ['by hand', true, false], ['by itself from an older list', false, true]] as const) {
    test(`a key that one tab made ${name} does not count once another tab took a newer one`, async () => {
      const [k0, next, other, unknown] = [keyFrom(BO, bo), keyFrom(BO, bo), keyFrom(CARA, cara), keyFrom(DAN, dan)];
      const start = await group([k0], [ME, BO, CARA, DAN]);
      const [first, second] = [await keyringTab(start), await keyringTab(start)];
      const from = byHand ? [unknown] : [k0];
      await first.open(await wrote(CARA, cara, k0), start, keysOf);
      const [asked] = await first.noteMembers([await group(from, [ME, BO, CARA], { needsNewKey: true })], [], keysOf);
      assert.equal(asked.keyByHand, byHand);
      const now = await group([k0, next], [ME, BO]);
      if (lags) await second.noteMembers([now], [], keysOf);
      const { input, key } = await first.rotateChatKey(asked, keysOf, everyone.slice(0, 3).map((u) => ({ id: u.id, name: u.displayName, keys: u.keys })));
      if (!lags) await second.noteMembers([now], [], keysOf);
      const { raw } = await openChatKeyBytes(input.wrappedKeys[2], { id: CARA, identity: cara }, { id: ME, dh: me.publicKeys.dh }, input.keyId, CHAT);
      const made = [...from, { keyId: input.keyId, raw, maker: { id: ME, identity: me } }];
      await first.remember(CHAT, input.keyId, key);
      for (const keys of [made, [...made, other]]) await first.noteMembers([await group(keys, [ME, BO, CARA])], [], keysOf);
      assert.equal((rows.get(`taken:${ME}:${CHAT}`) as { keyId: string }).keyId, next.keyId);
      for (const keyring of [first, second, await keyringTab()]) assert.equal(await seals(keyring, now), true);
    });
  }

  test('two tabs that see a chat’s first key at the same moment take one key', async (t) => {
    const [one, other] = [await group([keyFrom(BO, bo)], [ME, BO]), await group([keyFrom(BO, bo)], [ME, BO])];
    const [first, second] = [await keyringTab(), await keyringTab()];
    const go = holdNextSeal(t);
    const late = seals(second, other);
    await go.reached;
    assert.equal(await seals(first, one), true);
    go.on();
    assert.equal(await late, false);
  });

  test('a new key is made without a click only for a member the device last saw in the group, in any tab', async (t) => {
    const [k1, k2] = [keyFrom(BO, bo), keyFrom(BO, bo)];
    const start = await group([k1], [ME, BO, CARA]);
    const [first, second] = [await keyringTab(start), await keyringTab(start)];
    const [next, another] = [await group([k1, k2], [ME, BO]), await group([keyFrom(BO, bo)], [ME, BO], { id: CHAT + 1 })];
    const go = holdNextSeal(t);
    const late = second.noteMembers([start, another], [], keysOf);
    await go.reached;
    await first.noteMembers([next], [], keysOf);
    go.on();
    await late;
    const asked = await group([k1, k2], [ME, BO, DAN], { needsNewKey: true });
    for (const keyring of [first, second, await keyringTab()]) assert.equal((await keyring.noteMembers([asked], [], keysOf))[0].keyByHand, true);
    const left = await group([k1, k2], [ME], { needsNewKey: true });
    for (const keyring of [first, second, await keyringTab()]) assert.equal((await keyring.noteMembers([left], [], keysOf))[0].keyByHand, false);
  });

  test('what one tab knows of who holds a group’s key counts in every tab, and ends with a sign-out (K-201)', async () => {
    const k1 = keyFrom(BO, bo);
    const start = await group([k1], [ME, BO, CARA, DAN]);
    const asks = async (keyring: Awaited<ReturnType<typeof keyringTab>>, members: number[]) =>
      (await keyring.noteMembers([await group([k1], members, { needsNewKey: true })], [], keysOf))[0].keyByHand;
    const [first, second] = [await keyringTab(start), await keyringTab(start)];
    assert.deepEqual([await asks(first, [ME, BO, CARA]), await asks(second, [ME, BO, CARA])], [true, true]);
    await first.open(await wrote(CARA, cara, k1), start, keysOf);
    for (const keyring of [first, second, await keyringTab()]) assert.equal(await asks(keyring, [ME, BO, CARA]), false);
    await asks(second, [ME, CARA, DAN]);
    for (const keyring of [first, second, await keyringTab()]) assert.equal(await asks(keyring, [ME, BO]), true);
    await first.adopt(ME, mine);
    assert.equal(rows.has('holders'), false);
  });

  test('who had a group’s key counts in every tab, also in the next session, until a sign-out (K-361)', async () => {
    const k1 = keyFrom(BO, bo);
    const [start, now] = [await group([k1], [ME, BO, CARA]), await group([k1], [ME, BO])];
    const [first, second] = [await keyringTab(now), await keyringTab(now)];
    assert.deepEqual([await seals(first, now), await seals(second, now)], [true, true]);
    await first.noteMembers([start], [], keysOf);
    for (const keyring of [first, second, await keyringTab()]) assert.equal(await seals(keyring, now), false);
    await first.forget(false);
    await first.adopt(ME, mine);
    assert.equal(await seals(await keyringTab(), now), false);
    await first.forget(true);
    assert.equal(rows.has('had'), false);
  });

  test('who had a group’s key counts from a second tab too once the session ended in the first (K-361)', async () => {
    const [k1, k2] = [keyFrom(BO, bo), keyFrom(BO, bo)];
    const [first, second] = [await keyringTab(await group([k1], [ME, BO, CARA])), await keyringTab()];
    await first.forget(false);
    await second.noteMembers([await group([k1, k2], [ME, BO, CARA])], [], keysOf);
    await first.adopt(ME, mine);
    assert.equal(await seals(await keyringTab(), await group([k1, k2], [ME, BO])), false);
  });

  test('the first new key of a group in a new session waits for a click (K-361)', async () => {
    const k1 = keyFrom(CARA, cara);
    const [start, asked, now] = [await group([k1], [ME, BO, CARA]), await group([k1], [ME, BO], { needsNewKey: true }), await group([k1], [ME, CARA], { needsNewKey: true })];
    const first = await keyringTab(start);
    await first.noteMembers([asked], [], keysOf);
    await first.forget(false);
    await first.adopt(ME, mine);
    assert.equal((await (await keyringTab()).noteMembers([now], [], keysOf))[0].keyByHand, true);
  });

  for (const [where, count] of [['two tabs make', 2], ['one tab makes', 1]] as const) {
    for (const make of ['makeGroup', 'makeTeam'] as const) {
      test(`of two ${make === 'makeGroup' ? 'groups' : 'teams'} that ${where} at once under one id only the first gets a key (K-309)`, async (t) => {
        const first = await showTab(everyone);
        const second = count === 2 ? await showTab(everyone) : first;
        const { fetch } = globalThis;
        let asked = 0;
        let both!: () => void;
        const ready = new Promise<void>((resolve) => (both = resolve));
        t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
          if (input !== '/api/conversations/ids') return fetch(input, init);
          if (++asked === 2) both();
          await ready;
          return Response.json({ id: CHAT });
        });
        const made = await Promise.allSettled([first[make]([BO]), second[make]([CARA])]);
        assert.deepEqual(made.map((m) => (m as PromiseRejectedResult).reason.message), ['The test stops here.', "The server changed this chat's members."]);
        assert.deepEqual(wrapped, [[ME, BO]]);
      });
    }
  }

  test('a tab that knows fewer groups keeps the ones another tab saw', async () => {
    const start = await group([keyFrom(BO, bo)], [ME, BO, CARA]);
    const [first, second] = [await keyringTab(), await keyringTab({ ...start, id: CHAT + 1 })];
    await first.noteMembers([start], [], keysOf);
    await second.noteMembers([{ ...start, id: CHAT + 2 }], [], keysOf);
    await keyringTab();
    assert.deepEqual(rows.get('group-members'), Object.fromEntries([CHAT, CHAT + 1, CHAT + 2].map((id) => [id, [ME, BO, CARA]])));
  });

  test('two tabs that see a chat first at the same moment remember it as one thing', async () => {
    const tabs = [await keyringTab(), await keyringTab()];
    const [withBo, withCara] = await Promise.all([BO, CARA].map((other) => group([keyFrom(other, bo)], [ME, other], { type: 'direct' }))) as [ConversationDTO, ConversationDTO];
    const refused = async (...lists: ConversationDTO[]) => (await Promise.all(lists.map((list, i) => tabs[i]!.noteMembers([list], [], keysOf)))).map(([chat]) => chat.refused);
    assert.deepEqual([await refused(withBo, withCara), await refused(withBo, withBo)], [[false, true], [false, false]]);
  });
});

describe('Two tabs of one account go on as one tab does (K-287)', () => {
  test('a first contact shows no warning in either, and both can add the person to a group', async () => {
    const [first, second] = [await showTab(), await showTab()];
    for (const tab of [first, second]) await tab.hears(everyone);
    for (const tab of [first, second]) {
      assert.deepEqual(tab.marks(), { warned: [], verified: [] });
      await assert.rejects(tab.makeGroup([CARA, DAN]), /The test stops here/);
    }
    assert.deepEqual(wrapped, [[ME, CARA, DAN], [ME, CARA, DAN]]);
  });

  test('both warn about a person whose keys changed, until the user checks the code', async () => {
    const [first, second] = [await showTab(everyone), await showTab(everyone)];
    for (const tab of [first, second]) await tab.hears(carasNew);
    for (const tab of [first, second, await showTab(carasNew)]) assert.deepEqual(tab.marks(), { warned: [CARA], verified: [] });
  });

  test('both take the new key of a group at the same moment', async () => {
    const [k1, k2] = [keyFrom(BO, bo), keyFrom(BO, bo)];
    const start = await group([k1], [ME, BO, CARA]);
    const [first, second] = [await keyringTab(start), await keyringTab(start)];
    const next = await group([k1, k2], [ME, BO]);
    const noted = await Promise.all([first, second].map((keyring) => keyring.noteMembers([next], [], keysOf)));
    assert.deepEqual(noted.map(([chat]) => chat.keyByHand), [false, false]);
    assert.deepEqual([await seals(first, next), await seals(second, next)], [true, true]);
  });

  test('both go on in a direct chat that lost its key with the one that a tab makes for it', async () => {
    const start = await group([keyFrom(BO, bo)], [ME, BO], { type: 'direct' });
    const [first, second] = [await keyringTab(start), await keyringTab(start)];
    const [lost] = await first.noteMembers([{ ...start, keyId: null, myKey: null, keyLinks: [] }], [], keysOf);
    const { input, key } = await first.createChatKey(lost, known.map((u) => ({ id: u.id, name: u.displayName, keys: u.keys })));
    await first.remember(CHAT, input.keyId, key);
    const now = { ...start, keyId: input.keyId, myKey: { ...input.wrappedKeys[0], wrappedBy: ME } };
    assert.deepEqual([await seals(first, now), await seals(second, now)], [true, true]);
  });

  test('signing out in one keeps the pins, and the other then saves no mark and no member', async () => {
    const chat = await group([keyFrom(BO, bo)], [ME, BO, CARA]);
    const [first, second] = [await showTab(everyone, [chat]), await showTab(everyone, [chat])];
    await first.check(BO);
    await first.signOut();
    await until(() => reloads > 0);
    await second.check(CARA);
    await second.hears(everyone, [await group([keyFrom(BO, bo)], [ME, BO, CARA, DAN])]);
    assert.deepEqual([rows.has('identity'), rows.get('verified'), rows.get('group-members'), ids(rows.get('pins') as object)], [false, undefined, { [CHAT]: [] }, [ME, BO, CARA, DAN]]);
    await (await openTab()).keyring.adopt(ME, mine);
    assert.deepEqual((await showTab(carasNew, [chat])).marks(), { warned: [CARA], verified: [] });
  });

  test('once another account signed in, a tab of the first one saves nothing for it', async () => {
    const chat = await group([keyFrom(BO, bo)], [ME, BO, CARA]);
    const old = await showTab(everyone, [chat]);
    await (await openTab()).keyring.adopt(DAN, await createIdentity());
    const before = ['pins', 'verified', 'group-members', 'replaced', 'holders'].map((name) => rows.get(name));
    await old.check(BO);
    await old.hears(carasNew, [await group([keyFrom(BO, bo)], [ME, BO, CARA, DAN])]);
    assert.deepEqual(['pins', 'verified', 'group-members', 'replaced', 'holders'].map((name) => rows.get(name)), before);
  });

  test('a list of 300 people and 300 chats is remembered once, with no warning', async () => {
    const people = [person(ME, me), ...Array.from({ length: 300 }, (_, i) => person(i + 2, bo))];
    const chat = await group([keyFrom(BO, bo)], [ME, BO, CARA]);
    const chats = Array.from({ length: 300 }, (_, i) => ({ ...chat, id: 1000 + i, keyId: null, myKey: null }));
    const [first, second] = [await showTab(), await showTab()];
    await Promise.all([first.hears(people, chats), second.hears(people, chats)]);
    assert.deepEqual([first.marks(), second.marks()], [{ warned: [], verified: [] }, { warned: [], verified: [] }]);
    assert.deepEqual(['pins', 'group-members'].map((name) => ids(rows.get(name) as object).length), [301, 300]);
  });
});

describe('What the user read or dismissed in one tab counts in the others (K-288)', () => {
  async function urgentIn(id: number) {
    const key = keyFrom(BO, bo);
    const meta = { conversationId: CHAT + id, senderId: BO, urgent: true, clientId: `c${id}` };
    const envelope = await encryptMessage(await importChatKey(key.raw), key.keyId, bo.signPrivate, meta, 'Come now');
    return { chat: await group([key], [ME, BO], { id: CHAT + id }), message: { ...meta, id, kind: 'message', body: '', createdAt: 0, envelope } as MessageDTO };
  }
  async function launchUntilOneShows(...alerts: Array<Awaited<ReturnType<typeof urgentIn>>>) {
    const tab = await startTab({ users: known, conversations: alerts.map((a) => a.chat), urgent: alerts.map((a) => a.message), cursor: alerts.at(-1)!.message.id });
    await until(() => tab.urgent().length);
    return tab;
  }

  test('a doc read in each of two open tabs is read in both after a reload', async () => {
    const [first, second] = [await showTab(), await showTab()];
    first.read('one', 3);
    await first.saved();
    second.read('two', 5);
    assert.deepEqual((await second.saved()).seen, { one: 3, two: 5 });
    assert.deepEqual((await showTab()).seen(), { one: 3, two: 5 });
  });

  test('of two versions read in two tabs the newer one counts, whichever tab saves last', async () => {
    const [first, second] = [await showTab(), await showTab()];
    first.read('one', 4);
    await first.saved();
    second.read('one', 3);
    assert.deepEqual((await second.saved()).seen, { one: 4 });
    second.read('one', 5);
    assert.deepEqual((await second.saved()).seen, { one: 5 });
    assert.deepEqual((await showTab()).seen(), { one: 5 });
  });

  test('alerts dismissed in two tabs at the same moment all stay dismissed, and one nobody dismissed comes', async () => {
    const alerts = await Promise.all([urgentIn(1), urgentIn(2), urgentIn(3)]);
    const [first, second] = [await launchUntilOneShows(...alerts), await launchUntilOneShows(...alerts)];
    assert.deepEqual([first.urgent(), second.urgent()], [[1, 2, 3], [1, 2, 3]]);
    first.dismiss(alerts[0].message);
    second.dismiss(alerts[1].message);
    await first.saved();
    assert.deepEqual((await second.saved()).dismissed, [1, 2]);
    assert.deepEqual((await launchUntilOneShows(...alerts)).urgent(), [3]);
  });

  test('a tab that starts keeps an alert dismissed in another tab meanwhile, and drops only those that were read', async () => {
    const [waits, shows, late] = await Promise.all([urgentIn(2), urgentIn(3), urgentIn(7)]);
    rows.set('dismissed', [1, 2]);
    const first = await launchUntilOneShows(waits, shows);
    first.dismiss(late.message);
    await first.saved();
    const second = await launchUntilOneShows(waits, shows);
    assert.deepEqual((await second.saved()).dismissed, [2, 7]);
    assert.deepEqual((await launchUntilOneShows(waits, shows, late)).urgent(), [3]);
  });

  test('lists that a device already holds go on counting', async () => {
    rows.set('docs-seen', { one: 3 });
    rows.set('dismissed', [1]);
    const tab = await launchUntilOneShows(await urgentIn(1), await urgentIn(2));
    assert.deepEqual([tab.seen(), tab.urgent()], [{ one: 3 }, [2]]);
    tab.read('two', 1);
    assert.deepEqual(await tab.saved(), { seen: { one: 3, two: 1 }, dismissed: [1] });
  });

  for (const [name, next] of [['a sign-out in another tab', undefined], ['another account signed in', DAN]] as const) {
    test(`a tab saves nothing after ${name}`, async () => {
      const alert = await urgentIn(1);
      const [first, second] = [await launchUntilOneShows(alert), await launchUntilOneShows(alert)];
      await first.signOut();
      if (next) await (await openTab()).keyring.adopt(next, await createIdentity());
      second.read('one', 3);
      second.dismiss(alert.message);
      assert.deepEqual(await second.saved(), { seen: undefined, dismissed: undefined });
    });
  }
});
