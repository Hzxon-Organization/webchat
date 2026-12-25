import './fakeBrowser.ts';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createIdentity, decryptMessage, encryptMessage, importIdentity, importChatKey, newChatKeyBytes, openKeyLink, unwrapChatKey, wrapChatKey, type Identity } from '../shared/e2ee.ts';
import type { MessageDTO, RotatedKeyInput } from '../shared/types.ts';
import { oldKeyCopy } from './oldKeyCopy.ts';

type Range = { from?: string; to?: string; fromOpen?: boolean; toOpen?: boolean };
const noop = () => undefined;
const disk = new Map<string, unknown>();
let failing: string[] = [];
let transactions = Promise.resolve();
const within = (key: string, range: Range | string) =>
  typeof range === 'string'
    ? key === range
    : (range.from === undefined || key > range.from || (key === range.from && !range.fromOpen)) && (range.to === undefined || key < range.to || (key === range.to && !range.toOpen));
const keysIn = (range: Range | string) => [...disk.keys()].filter((key) => within(key, range)).sort();

function transaction() {
  const tx = { oncomplete: noop, onabort: noop, onerror: noop, error: new Error('The disk is full.'), objectStore: () => store };
  const asked: Array<() => void> = [];
  const ask = (name: string, at: Range | string, work: () => unknown) => {
    const request = { result: undefined as unknown, onsuccess: noop };
    asked.push(() => {
      if (failing.includes(name) && /^(history:|group-members)/.test((typeof at === 'string' ? at : at.from) ?? '')) throw tx.error;
      request.result = work();
      request.onsuccess();
    });
    return request;
  };
  const store = {
    get: (key: string) => ask('get', key, () => disk.get(key)),
    put: (value: unknown, key: string) => ask('put', key, () => disk.set(key, value) && key),
    delete: (at: Range | string) => ask('delete', at, () => keysIn(at).forEach((key) => disk.delete(key))),
    getAll: (at: Range) => ask('getAll', at, () => keysIn(at).map((key) => disk.get(key))),
    getAllKeys: (at: Range) => ask('getAllKeys', at, () => keysIn(at)),
  };
  transactions = transactions.then(async () => {
    await null;
    const before = [...disk];
    try {
      for (let next = asked.shift(); next; next = asked.shift()) next();
      tx.oncomplete();
    } catch {
      disk.clear();
      for (const [key, value] of before) disk.set(key, value);
      tx.onabort();
    }
  });
  return tx;
}

Object.assign((globalThis as unknown as { document: object }).document, { getElementById: () => null });
Object.assign(globalThis, {
  location: { search: '', pathname: '/' },
  indexedDB: {
    open() {
      const request = { result: { transaction }, onsuccess: noop };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  },
  IDBKeyRange: {
    bound: (from: string, to: string, fromOpen = false, toOpen = false) => ({ from, to, fromOpen, toOpen }),
    upperBound: (to: string, toOpen = false) => ({ to, toOpen }),
    lowerBound: (from: string, fromOpen = false) => ({ from, fromOpen }),
  },
});

const [clientCore, clientKeystore, clientKeyring, clientStore] = ['../client/src/chat/core.ts', '../client/src/e2ee/keystore.ts', '../client/src/e2ee/keyring.ts', '../client/src/store.ts'];
const { ensureChatKey, loadChat, loadFirst, loadRest, makeNewKey, seen, sendMessage, sessionExpired, startChat, syncNow } = await import(clientCore);
const { keystore } = await import(clientKeystore);
const { keyring } = await import(clientKeyring);
const { actions, store } = await import(clientStore);

const [ME, AGENT, BO, MALLORY, CHAT, PEOPLE] = [1, 2, 3, 4, 30, 31];
const mySecrets = await createIdentity();
const agentSecrets = await createIdentity();
const agent = await importIdentity(agentSecrets);
const mallorySecrets = await createIdentity();
const mallory = { id: MALLORY, identity: await importIdentity(mallorySecrets) };
const raw = newChatKeyBytes();
const chatKey = await importChatKey(raw);
const myKey = { wrappedBy: AGENT, ...(await wrapChatKey(raw, { id: AGENT, identity: agent }, { id: ME, dh: mySecrets.publicKeys.dh }, 'k1', CHAT)) };
const myOldKey = { wrappedBy: AGENT, ...(await oldKeyCopy(raw, { id: AGENT, identity: agent }, { id: ME, dh: mySecrets.publicKeys.dh }, 'k1')) };

const START = Date.UTC(2026, 0, 1);
async function message(id: number, clientId = `c${id}`, createdAt = START + id * 60_000): Promise<MessageDTO> {
  const meta = { conversationId: CHAT, senderId: AGENT, urgent: false, clientId };
  return { ...meta, id, kind: 'message', body: '', createdAt, envelope: await encryptMessage(chatKey, 'k1', agent.signPrivate, meta, `Secret ${id}`) };
}
const messages = (from: number, to: number) => Promise.all(Array.from({ length: to - from + 1 }, (_, i) => message(from + i)));
const written = await messages(1, 1200);

const person = (id: number, keys: unknown, agentOwner: number | null = null) => ({ id, displayName: `Person ${id}`, keys, agentOwner, deleted: false });
const chat = (id: number, other: number, fields = {}) => ({
  id,
  type: 'direct',
  members: [ME, other].map((userId) => ({ userId, lastReadId: 0, lastDeliveredId: 0 })),
  lastMessage: null,
  unread: 0,
  updatedAt: 0,
  keyId: null,
  myKey: null,
  keyLinks: [],
  muted: false,
  ...fields,
});

let server: MessageDTO[] = [];
let withAgent = true;
let failAt = Infinity;
let pages: string[] = [];
let hold: Promise<void> | null = null;
let changes: object = {};
let answerStart: () => Promise<Response> | Response;
let arriving: MessageDTO[] = [];
let keysPut: RotatedKeyInput[] = [];

const world = () => ({
  users: [person(ME, mySecrets.publicKeys), person(AGENT, agentSecrets.publicKeys, ME), person(BO, null)],
  projects: [],
  conversations: [...(withAgent ? [chat(CHAT, AGENT, { keyId: 'k1', myKey })] : []), chat(PEOPLE, BO)],
  docs: [],
  cursor: 0,
  ...changes,
});
const answered = () => Response.json({ me: person(ME, mySecrets.publicKeys), stamp: 's', urgent: [], ...world() });

globalThis.fetch = async (input, init) => {
  const url = new URL(String(input), 'http://localhost');
  if (url.pathname === '/api/bootstrap') return answerStart();
  if (url.pathname === '/api/sync') return Response.json({ ...world(), changed: true, stamp: 's', messages: arriving, more: false });
  if (url.pathname === '/api/github') return Response.json({ account: null, events: [] });
  if (url.pathname === `/api/conversations/${PEOPLE}/messages`) return Response.json([]);
  if (url.pathname === `/api/conversations/${CHAT}/key`) keysPut.push(JSON.parse(String(init?.body)));
  if (url.pathname !== `/api/conversations/${CHAT}/messages`) return init?.method === 'GET' ? Response.json({}) : new Response(null, { status: 204 });
  pages.push(url.search);
  if (hold) await hold;
  if (pages.length >= failAt) return Response.json({ error: 'Try again.' }, { status: 503 });
  const before = Number(url.searchParams.get('before') ?? Infinity);
  return Response.json(server.filter((m) => m.id < before).slice(url.searchParams.has('long') ? -200 : -50));
};

async function openTab() {
  pages = [];
  assert.deepEqual(await startChat(noop), { status: 'ready' });
  await new Promise<void>((resolve) => {
    const stop = store.subscribe(() => {
      const peopleLoadLast = store.get().historyComplete[PEOPLE];
      if (peopleLoadLast) resolve(stop());
    });
  });
}
async function reset() {
  [withAgent, failAt, failing, hold, changes, arriving, keysPut, answerStart] = [true, Infinity, [], null, {}, [], [], answered];
  disk.delete('group-members');
  await keyring.adopt(ME, mySecrets);
}
const until = async (done: () => unknown) => {
  while (!done()) await new Promise((resolve) => setImmediate(resolve));
};
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}
const shown = (): Array<{ id: number; text: string }> => (store.get().messages[CHAT] ?? []).map((m: { id: number; text: string }) => ({ id: m.id, text: m.text }));
const texts = (rows: MessageDTO[]) => rows.map((m) => ({ id: m.id, text: `Secret ${m.id}` }));
const savedKeys = () => [...disk.keys()].filter((key) => key.startsWith('history:'));
const saved = async (): Promise<number[]> => (await keystore.getHistory(ME, CHAT)).map((m: MessageDTO) => m.id);
const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe("The device's copy of an agent chat, in client/src/chat/core.ts (D-267)", () => {
  beforeEach(async () => {
    await reset();
    server = written.slice(0, 900);
  });
  afterEach(() => sessionExpired());

  test('a second tab asks the server only for what the device lacks, and shows the whole chat', async () => {
    await openTab();
    assert.equal(pages.length, 6);
    assert.deepEqual(shown(), texts(server));
    server = written.slice(0, 1050);
    await openTab();
    assert.deepEqual(pages, ['', '?before=1001&long=1']);
    assert.deepEqual(shown(), texts(server));
    assert.equal(store.get().historyComplete[CHAT], true);
    assert.deepEqual(await saved(), ids(1, 1040));
  });

  test('a saved entry holds the sealed messages as the server sent them, and no opened text', async () => {
    await openTab();
    assert.deepEqual(await keystore.getHistory(ME, CHAT), server.slice(0, 890));
    assert.doesNotMatch(JSON.stringify(savedKeys().map((key) => disk.get(key))), /Secret|"text"/);
  });

  test('a message changed on the device shows as unreadable, since its signature is checked again', async () => {
    await openTab();
    const [key] = savedKeys();
    disk.set(key!, (disk.get(key!) as MessageDTO[]).map((m) => (m.id === 5 ? { ...m, urgent: true } : m)));
    await openTab();
    assert.equal(store.get().messages[CHAT].find((m: MessageDTO) => m.id === 5).security, 'failed');
  });

  test('a gap of more than one page is filled from the server', async () => {
    await openTab();
    server = written.slice(0, 1200);
    await openTab();
    assert.deepEqual(pages, ['', '?before=1151&long=1', '?before=951&long=1']);
    assert.deepEqual(shown(), texts(server));
    assert.deepEqual(await saved(), ids(1, 1190));
  });

  test('a request that fails midway saves nothing, and the next tab loads the rest', async () => {
    failAt = 3;
    await openTab();
    assert.deepEqual(savedKeys(), []);
    assert.equal(store.get().historyComplete[CHAT], false);
    failAt = Infinity;
    await openTab();
    server = written.slice(0, 1200);
    failAt = 3;
    await openTab();
    assert.deepEqual(await saved(), ids(1, 890));
    failAt = Infinity;
    await openTab();
    assert.deepEqual(shown(), texts(server));
  });

  test('a copy that differs from the server is dropped and loaded again', async () => {
    const restored = await Promise.all(ids(801, 1000).map((id) => message(id, `again${id}`)));
    const missing = written.slice(0, 900).filter((m) => m.id !== 870);
    for (const [name, now] of Object.entries({
      'ids given out again after a restored backup': [...written.slice(0, 800), ...restored],
      'a server whose newest message is older than the newest saved one': written.slice(0, 700),
      'a message the copy missed': written.slice(0, 900),
    })) {
      server = name.startsWith('a message') ? missing : written.slice(0, 900);
      await openTab();
      server = now;
      await openTab();
      assert.deepEqual(shown(), texts(now), name);
      assert.deepEqual(await saved(), ids(1, now.length - 10), name);
      assert.deepEqual(await keystore.getHistory(ME, CHAT), now.slice(0, -10), name);
      await openTab();
      assert.ok(pages.length <= 2, name);
    }
  });

  test('no message of the last 10 minutes is saved, nor one after it, since a send may commit late', async () => {
    const late = await message(880, 'c880', START + 895 * 60_000);
    server = written.slice(0, 900).map((m) => (m.id === 880 ? late : m));
    await openTab();
    assert.deepEqual(await saved(), ids(1, 879));
  });

  test('when IndexedDB fails or is full, the chat loads from the server, with no message to the user', async () => {
    failing = ['put'];
    await openTab();
    assert.deepEqual(shown(), texts(server));
    assert.deepEqual(savedKeys(), []);
    failing = [];
    await openTab();
    server = written.slice(0, 1050);
    for (const operations of [['put'], ['getAll', 'getAllKeys', 'delete', 'put']]) {
      failing = operations;
      await openTab();
      assert.deepEqual(shown(), texts(server));
      assert.deepEqual(store.get().toasts, []);
    }
    failing = [];
    assert.deepEqual(await saved(), ids(1, 890));
  });

  test('signing out removes the copy, and a write still running then saves nothing', async () => {
    await openTab();
    assert.notDeepEqual(savedKeys(), []);
    await sessionExpired();
    await keystore.addHistory(ME, CHAT, 0, server);
    assert.deepEqual(savedKeys(), []);
  });

  test('two tabs that save at once leave no hole', async () => {
    const add = (after: number, from: number, to: number) => keystore.addHistory(ME, CHAT, after, written.slice(from - 1, to));
    await add(0, 1, 40);
    await add(50, 51, 60);
    assert.deepEqual(await saved(), ids(1, 40), 'the rows it follows are gone');
    await Promise.all([add(40, 41, 55), add(40, 41, 60)]);
    assert.deepEqual(await saved(), ids(1, 60));
    await add(40, 41, 50);
    assert.deepEqual(await saved(), ids(1, 60));
  });

  test("a chat that is gone leaves the device, in an open tab and at a new tab's start", async () => {
    await openTab();
    withAgent = false;
    await syncNow();
    await keystore.getIdentity();
    assert.deepEqual(savedKeys(), []);

    withAgent = true;
    await openTab();
    assert.notDeepEqual(savedKeys(), []);
    withAgent = false;
    await openTab();
    assert.deepEqual(savedKeys(), []);
  });

  test('after a request fails midway, loadRest resumes from there and reads older messages from the device', async () => {
    await openTab();
    server = written.slice(0, 1200);
    failAt = 3;
    await openTab();
    assert.equal(store.get().historyComplete[CHAT], false);
    assert.deepEqual(pages, ['', '?before=1151&long=1', '?before=951&long=1']);

    pages = [];
    failAt = 1;
    await assert.rejects(loadRest(CHAT));
    assert.equal(store.get().historyComplete[CHAT], false);
    assert.deepEqual(pages, ['?before=951&long=1']);

    pages = [];
    failAt = Infinity;
    await loadRest(CHAT);
    assert.deepEqual(pages, ['?before=951&long=1']);
    assert.equal(store.get().historyComplete[CHAT], true);
    assert.deepEqual(shown(), texts(server));
    assert.deepEqual(await saved(), ids(1, 1190));

    pages = [];
    await loadRest(CHAT);
    assert.deepEqual(pages, []);
    assert.deepEqual(await saved(), ids(1, 1190));
  });

  test('a second loadRest while a load runs does not start another one', async () => {
    await openTab();
    server = written.slice(0, 1200);
    failAt = 3;
    await openTab();

    pages = [];
    failAt = Infinity;
    let release!: () => void;
    hold = new Promise<void>((resolve) => (release = resolve));
    const first = loadRest(CHAT);
    const second = loadRest(CHAT);
    while (pages.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
    const third = loadRest(CHAT);
    release();
    hold = null;
    await Promise.all([first, second, third]);
    assert.deepEqual(pages, ['?before=951&long=1']);
    assert.equal(store.get().historyComplete[CHAT], true);
    assert.deepEqual(shown(), texts(server));
  });
});

describe("The device's copy of the chat list, in client/src/chat/core.ts (D-273)", () => {
  const listed = () => Object.keys(store.get().conversations).map(Number);
  const withNew = (id: number, fields = {}) => ({ conversations: [chat(CHAT, AGENT, { keyId: 'k1', myKey, lastMessage: written[id - 1], unread: 1, ...fields }), chat(PEOPLE, BO), chat(32, BO)], cursor: id });
  const held = () => {
    const { opened, open } = gate();
    answerStart = () => opened.then(answered);
    return open;
  };

  beforeEach(async () => {
    await reset();
    server = written.slice(0, 100);
    await openTab();
  });
  afterEach(() => sessionExpired());

  test('a launch shows it before the server answers, and then what the server has', async () => {
    changes = withNew(101);
    const release = held();
    assert.deepEqual(await startChat(noop), { status: 'ready' });
    assert.deepEqual(listed(), [CHAT, PEOPLE]);
    release();
    await until(() => store.get().conversations[32]);
    assert.equal(store.get().conversations[CHAT].lastMessage.text, 'Secret 101');
  });

  test('a launch with no network shows it, and once the server answers the page catches up and loads its chats', async () => {
    answerStart = () => Promise.reject(new TypeError('Failed to fetch'));
    pages = [];
    assert.deepEqual(await startChat(noop), { status: 'ready' });
    await until(() => !store.get().connected);
    assert.deepEqual([listed(), pages], [[CHAT, PEOPLE], []]);
    [changes, answerStart] = [withNew(100), answered];
    await syncNow();
    await until(() => store.get().historyComplete[PEOPLE]);
    assert.equal(store.get().connected, true);
    assert.deepEqual(listed(), [CHAT, PEOPLE, 32]);
    assert.deepEqual(shown(), texts(server));
  });

  test('of what came while the page was closed only an urgent message alerts, and a later message alerts as always', async () => {
    const urgent = await (async () => {
      const meta = { conversationId: CHAT, senderId: AGENT, urgent: true, clientId: 'now' };
      return { ...meta, id: 99, kind: 'message', body: '', createdAt: START, envelope: await encryptMessage(chatKey, 'k1', agent.signPrivate, meta, 'Come now') };
    })();
    changes = { ...withNew(100), urgent: [urgent] };
    await startChat(noop);
    await until(() => store.get().urgent.length);
    assert.deepEqual([store.get().urgent.map((m: MessageDTO) => m.id), store.get().toasts], [[99], []]);
    [changes, arriving] = [withNew(101), [written[99]!, written[100]!]];
    await syncNow();
    await until(() => store.get().toasts.length);
    assert.deepEqual(store.get().toasts.map((t: { body: string }) => t.body), ['Secret 101']);
  });

  test('a card from GitHub marked urgent in the database alerts and shows as a normal one, since nobody signed it (D-078)', async () => {
    const pull = { repo: 'team/app', number: 7, title: 'Add login', url: 'https://github.com/team/app/pull/7' };
    const card = { id: 150, conversationId: PEOPLE, senderId: null, kind: 'github' as const, body: JSON.stringify({ event: 'opened', pull, author: 'bo' }), envelope: null, urgent: true, createdAt: START, clientId: null };
    [changes, arriving] = [{ conversations: [chat(PEOPLE, BO, { lastMessage: card, unread: 1 })], cursor: 150 }, [card]];
    await syncNow();
    await until(() => store.get().toasts.length + store.get().urgent.length);
    const { urgent, toasts, conversations } = store.get();
    assert.deepEqual(
      { urgent: urgent.length, toasts: toasts.map((t: { body: string }) => t.body), marked: conversations[PEOPLE].lastMessage.urgent },
      { urgent: 0, toasts: ['bo opened a pull request: Add login (team/app#7)'], marked: false },
    );
  });

  test('a chat opened before the server answered also gets the message that came in between', async () => {
    changes = withNew(101);
    const release = held();
    await startChat(noop);
    pages = [];
    const opening = loadFirst(CHAT);
    await until(() => pages.length);
    server = written.slice(0, 101);
    release();
    await opening;
    assert.equal(shown().at(-1)?.id, 101);
  });

  test('it follows what changes while the page is open, at most every two seconds', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    await openTab();
    t.mock.timers.tick(2000);
    const saves = t.mock.method(keystore, 'setStart');
    for (const id of [98, 99, 100]) {
      changes = withNew(id);
      void syncNow();
      await until(() => store.get().conversations[CHAT].lastMessage?.id === id);
    }
    assert.equal(saves.mock.callCount(), 0);
    t.mock.timers.tick(2000);
    assert.equal(saves.mock.callCount(), 1);
    assert.deepEqual(saves.mock.calls[0]!.arguments[0].conversations, world().conversations);
  });

  test('in the desktop app what came since the page before this one still alerts (D-234)', async () => {
    Object.assign(globalThis, { webchatDesktop: { kept: JSON.stringify({ userId: ME, cursor: 99, seen: [100] }) } });
    const desktop = await import(`${clientCore}?desktop`);
    delete (globalThis as { webchatDesktop?: object }).webchatDesktop;
    [changes, arriving] = [withNew(101), [written[99]!, written[100]!]];
    await desktop.startChat(noop);
    await until(() => store.get().toasts.length);
    assert.deepEqual(store.get().toasts.map((t: { body: string }) => t.body), ['Secret 101']);
    await desktop.sessionExpired();
  });

  test('a session that ended leads to the sign-in form and removes it', async () => {
    for (const ended of [() => new Response(null, { status: 204 }), () => Response.json({ ...world(), me: person(BO, null), stamp: 's', urgent: [] })]) {
      await keyring.adopt(ME, mySecrets);
      answerStart = answered;
      await openTab();
      answerStart = ended;
      let form = false;
      assert.deepEqual(await startChat(() => (form = true)), { status: 'ready' });
      await until(() => form);
      assert.deepEqual([disk.has('start'), listed()], [false, []]);
    }
  });

  test('a session that ended while a check-in of the page before still runs leads there too', async (t) => {
    const { opened, open } = gate();
    const answer = globalThis.fetch;
    let asked = false;
    t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
      if (input === '/api/sync') {
        asked = true;
        await opened;
      }
      return answer(input, init);
    });
    void syncNow();
    await until(() => asked);
    answerStart = () => new Response(null, { status: 204 });
    let form = false;
    assert.deepEqual(await startChat(() => (form = true)), { status: 'ready' });
    await new Promise((resolve) => setImmediate(resolve));
    open();
    await until(() => form);
  });

  test('it is sealed as the server sent it, belongs to one account, and no write brings it back after the sign-out', async () => {
    changes = withNew(100);
    await openTab();
    await keystore.getIdentity();
    const start = disk.get('start') as { me: object; conversations: object[] };
    assert.deepEqual(start.conversations, world().conversations);
    assert.doesNotMatch(JSON.stringify(start), /Secret/);

    disk.set('start', { ...start, me: person(BO, null) });
    held();
    const race = await Promise.race([startChat(noop), new Promise((resolve) => setTimeout(resolve, 20, 'waits for the server'))]);
    assert.equal(race, 'waits for the server');

    await sessionExpired();
    await keystore.setStart(start);
    assert.equal(disk.has('start'), false);
  });
});

describe("The device's copy of a chat with people, in client/src/chat/core.ts (D-273)", () => {
  const users = [person(ME, mySecrets.publicKeys), person(AGENT, agentSecrets.publicKeys), person(BO, null)];
  const at = (id: number, fields = {}) => ({ users, cursor: id, conversations: [chat(CHAT, AGENT, { keyId: 'k1', myKey, lastMessage: written[id - 1], updatedAt: 1, ...fields }), chat(PEOPLE, BO)] });
  const shownIds = () => shown().map((m) => m.id);

  beforeEach(async () => {
    await reset();
    changes = at(100);
    server = written.slice(0, 100);
    await openTab();
  });
  afterEach(() => sessionExpired());

  test('opening it shows its newest page at once, unread until the server answers, then the messages since', async () => {
    [server, changes] = [written.slice(0, 103), at(103, { unread: 3 })];
    const { opened, open } = gate();
    hold = opened;
    await startChat(noop);
    const opening = loadChat(CHAT);
    await until(() => shown().length);
    assert.deepEqual(shown(), texts(written.slice(50, 100)));
    await until(() => store.get().conversations[CHAT].unread === 3);
    open();
    await opening;
    assert.deepEqual(shownIds(), ids(54, 103));
  });

  test('after more than a page of new messages only the page of the server stays, so no gap shows', async () => {
    [server, changes] = [written.slice(0, 300), at(300)];
    await startChat(noop);
    await loadChat(CHAT);
    assert.deepEqual(shownIds(), ids(251, 300));
  });

  test('with no network it shows the page without an error, and catches up once the server answers', async () => {
    answerStart = () => Promise.reject(new TypeError('Failed to fetch'));
    [failAt, server] = [0, written.slice(0, 103)];
    await startChat(noop);
    store.set((s: object) => ({ ...s, activeId: CHAT }));
    await loadChat(CHAT);
    await until(() => !store.get().connected);
    assert.deepEqual([shownIds(), store.get().toasts], [ids(51, 100), []]);
    [failAt, answerStart, changes] = [Infinity, answered, at(103)];
    await syncNow();
    await until(() => shown().at(-1)?.id === 103);
    assert.deepEqual(shownIds(), ids(54, 103));
  });

  test('a message that did arrive is not called unsent because the saved page lacks it', async () => {
    await keystore.setUnsent({ userId: ME, tabId: 'closed', conversationId: CHAT, clientId: 'c102', urgent: false, createdAt: START, content: { text: 'Secret 102' } });
    [server, changes] = [written.slice(0, 102), at(102)];
    const { opened, open } = gate();
    hold = opened;
    await startChat(noop);
    const opening = loadChat(CHAT);
    await until(() => shown().length);
    setTimeout(open, 20);
    await opening;
    await until(() => ![...disk.keys()].some((key) => key.startsWith('unsent:')) || store.get().toasts.length);
    assert.deepEqual(store.get().toasts, []);
  });

  test('it also holds, sealed, what was sent or arrived while the page was open', async () => {
    seen.add(101);
    [server, changes, arriving] = [written.slice(0, 102), at(102), written.slice(100, 102)];
    await syncNow();
    await until(() => shown().at(-1)?.id === 102);
    assert.deepEqual(await saved(), ids(51, 102));
    assert.doesNotMatch(JSON.stringify(savedKeys().map((key) => disk.get(key))), /Secret|"text"/);
  });
});

describe('A member only the server added, in client/src/chat/core.ts and shared/keyring.ts (K-134)', () => {
  const TEAM = 7;
  const users = [person(ME, mySecrets.publicKeys), person(AGENT, agentSecrets.publicKeys), person(BO, null), person(MALLORY, mallorySecrets.publicKeys)];
  const kinds = { direct: {}, group: { type: 'group', title: 'Study' }, channel: { type: 'channel', title: 'general', projectId: TEAM } };
  const scene = (kind: keyof typeof kinds, members: number[], fields = {}, team = [ME, AGENT]) => ({
    users,
    projects: [{ id: TEAM, name: 'Thesis', ownerId: ME, createdAt: 0, memberIds: team }],
    conversations: [chat(CHAT, AGENT, { keyId: 'k1', myKey, ...kinds[kind], members: members.map((userId) => ({ userId, lastReadId: 0, lastDeliveredId: 0 })), ...fields }), chat(PEOPLE, BO)],
  });
  async function readsThrough(reader: { id: number; identity: Identity }) {
    const put = keysPut.at(-1);
    const copy = put?.wrappedKeys.find((k) => k.userId === reader.id);
    if (!put || !copy) return null;
    const key = await unwrapChatKey(copy, reader, { id: ME, dh: mySecrets.publicKeys.dh }, put.keyId, CHAT);
    const meta = { conversationId: CHAT, senderId: AGENT, urgent: false, clientId: 'c1' };
    return decryptMessage(await openKeyLink(key, put.keyId, CHAT, put.link, 'k1'), agentSecrets.publicKeys.sign, meta, written[0]!.envelope!);
  }

  beforeEach(reset);
  afterEach(() => sessionExpired());

  for (const [kind, name, members] of [
    ['direct', 'a direct chat with a third member', [ME, AGENT, MALLORY]],
    ['direct', 'a direct chat whose other person the server swapped', [ME, MALLORY]],
    ['channel', 'a channel with someone outside its team', [ME, AGENT, MALLORY]],
  ] as const) {
    test(`${name} gets no new key from the page, so that member reads no history`, async () => {
      changes = scene(kind, [...members], { needsNewKey: true });
      await openTab();
      await ensureChatKey(CHAT).catch(noop);
      assert.equal(await readsThrough(mallory), null);
    });
  }

  test('a direct chat stays refused while the page still lists that member, after it dropped the answer without them', async () => {
    changes = scene('direct', [ME, AGENT, MALLORY], { needsNewKey: true });
    await openTab();
    changes = {};
    const answer = syncNow();
    actions.setMuted(PEOPLE, true);
    await answer;
    assert.equal(store.get().conversations[CHAT].members.length, 3);
    await ensureChatKey(CHAT).catch(noop);
    assert.equal(await readsThrough(mallory), null);
  });

  for (const [kind, name] of [['direct', 'a direct chat with a third member'], ['channel', 'a channel with someone outside its team']] as const) {
    test(`${name} opens no key that member made, and seals nothing with it`, async () => {
      const theirs = newChatKeyBytes();
      const meta = { conversationId: CHAT, senderId: MALLORY, urgent: false, clientId: 'm1' };
      const lastMessage = { ...meta, id: 2000, kind: 'message', body: '', createdAt: START, envelope: await encryptMessage(await importChatKey(theirs), 'k2', mallory.identity.signPrivate, meta, 'Under my key') };
      const copy = { wrappedBy: MALLORY, ...(await wrapChatKey(theirs, mallory, { id: ME, dh: mySecrets.publicKeys.dh }, 'k2', CHAT)) };
      changes = scene(kind, [ME, AGENT, MALLORY], { keyId: 'k2', myKey: copy, lastMessage });
      await openTab();
      assert.equal(store.get().conversations[CHAT].lastMessage.text, '');
      await assert.rejects(ensureChatKey(CHAT));
      await assert.rejects(keyring.shareChatKey(store.get().conversations[CHAT], () => mallorySecrets.publicKeys, [], new Set()), /server changed/);
    });
  }

  const everyone = [ME, AGENT, MALLORY];
  for (const kind of ['group', 'channel'] as const) {
    test(`a ${kind} gets no new key from the page for a member the server added while nobody left (K-173)`, async () => {
      changes = scene(kind, [ME, AGENT]);
      await openTab();
      changes = scene(kind, everyone, { needsNewKey: true }, everyone);
      void syncNow();
      await until(() => store.get().conversations[CHAT].needsNewKey || keysPut.length);
      await ensureChatKey(CHAT).catch(noop);
      assert.equal(await readsThrough(mallory), null);
    });

    test(`a ${kind} gets no new key from a page that never saw it without that member (K-173)`, async () => {
      changes = scene(kind, everyone, { needsNewKey: true }, everyone);
      await openTab();
      await ensureChatKey(CHAT).catch(noop);
      assert.equal(await readsThrough(mallory), null);
    });

    test(`a ${kind} that someone really left still gets a new key, for exactly those who stay`, async () => {
      changes = scene(kind, everyone, {}, everyone);
      await openTab();
      changes = scene(kind, [ME, AGENT], { needsNewKey: true });
      void syncNow();
      await until(() => keysPut.length);
      assert.deepEqual(keysPut[0]!.wrappedKeys.map((k) => k.userId), [ME, AGENT]);
      assert.equal(await readsThrough({ id: AGENT, identity: agent }), 'Secret 1');
    });

    test(`a ${kind} whose key copy names no chat still gets a new key once someone really left (K-200)`, async () => {
      changes = scene(kind, everyone, { myKey: myOldKey }, everyone);
      await openTab();
      changes = scene(kind, [ME, AGENT], { myKey: myOldKey, needsNewKey: true });
      void syncNow();
      await until(() => keysPut.length);
      assert.deepEqual(keysPut[0]!.wrappedKeys.map((k) => k.userId), [ME, AGENT]);
    });

    test(`a ${kind} that someone left while the page was closed gets one too, also when the first try failed (K-173)`, async () => {
      changes = scene(kind, everyone, {}, everyone);
      await openTab();
      changes = scene(kind, [ME, AGENT], { needsNewKey: true });
      for (const tries of [1, 2]) {
        disk.delete('start');
        await openTab();
        await until(() => keysPut.length === tries);
      }
    });

    test(`the members of a ${kind} that no page makes a key for get one when someone asks for it (K-173)`, async () => {
      changes = scene(kind, [ME, AGENT], { needsNewKey: true });
      await openTab();
      await assert.rejects(ensureChatKey(CHAT), /needs a new key first/);
      assert.deepEqual([keysPut, store.get().conversations[CHAT].keyByHand], [[], true]);
      await makeNewKey(CHAT).catch(noop);
      assert.deepEqual(keysPut[0]!.wrappedKeys.map((k) => k.userId), [ME, AGENT]);
    });
  }

  test('signing out on a full disk removes the keys and keeps the ids of the groups', async () => {
    changes = scene('group', [ME, AGENT], {});
    await openTab();
    assert.equal(disk.has('identity'), true);
    failing = ['put'];
    await sessionExpired();
    assert.equal(disk.has('identity'), false);
    assert.deepEqual(Object.keys(disk.get('group-members') ?? {}), [String(CHAT)]);
  });

  const keyedFor = () => keysPut.map((put) => put.wrappedKeys.map((k) => k.userId));
  const noKey = { keyId: null, myKey: null };
  for (const [state, before, fields] of [['no key', {}, noKey], ['a key whose copy names no chat', { myKey: myOldKey }, { myKey: myOldKey }]] as const) {
    for (const kind of ['group', 'channel'] as const) {
      test(`a send makes no key in a ${kind} with ${state} for a member the server added (K-200)`, async () => {
        changes = scene(kind, [ME, AGENT], before);
        await openTab();
        changes = scene(kind, everyone, fields, everyone);
        void syncNow();
        await until(() => store.get().conversations[CHAT].members.length === 3);
        await sendMessage(CHAT, 'Hi', false);
        assert.deepEqual(keyedFor(), []);
        assert.match(store.get().toasts.at(-1).body, /needs a new key first/);
      });

      test(`the members of a ${kind} with ${state} get one when someone asks for it, and can send (K-200)`, async () => {
        changes = scene(kind, [ME, AGENT], fields);
        await openTab();
        assert.equal(store.get().conversations[CHAT].keyByHand, true);
        await makeNewKey(CHAT).catch(noop);
        assert.deepEqual(keyedFor(), [[ME, AGENT]]);
        const { keyId, wrappedKeys } = keysPut[0]!;
        changes = scene(kind, [ME, AGENT], { keyId, myKey: { wrappedBy: ME, ...wrappedKeys[0] } });
        await syncNow();
        assert.equal(store.get().conversations[CHAT].keyByHand, false);
        assert.equal((await ensureChatKey(CHAT)).keyId, keyId);
      });
    }

    for (const kind of ['group', 'channel'] as const) {
      test(`a send makes no key in a ${kind} with ${state} that the server now calls a direct chat (K-200)`, async () => {
        const pair = [ME, MALLORY];
        changes = scene(kind, pair, before, pair);
        await openTab();
        changes = scene('direct', pair, fields);
        void syncNow();
        await until(() => store.get().conversations[CHAT].type === 'direct');
        await sendMessage(CHAT, 'Hi', false);
        assert.deepEqual(keyedFor(), []);
        assert.match(store.get().toasts.at(-1).body, /server changed/);
      });
    }

    test(`a send makes no key in a group with ${state} that comes back as a direct chat after a new sign-in (K-200)`, async () => {
      changes = scene('group', [ME, AGENT], before);
      await openTab();
      await sessionExpired();
      await keyring.adopt(ME, mySecrets);
      assert.deepEqual(disk.get('group-members'), { [CHAT]: [] });
      changes = scene('direct', [ME, AGENT], fields);
      await openTab();
      await sendMessage(CHAT, 'Hi', false);
      assert.deepEqual(keyedFor(), []);
    });

    test(`a send still makes the key of a direct chat with ${state}`, async () => {
      changes = scene('direct', [ME, AGENT], fields);
      await openTab();
      await sendMessage(CHAT, 'Hi', false);
      assert.deepEqual(keyedFor(), [[ME, AGENT]]);
    });
  }
});
