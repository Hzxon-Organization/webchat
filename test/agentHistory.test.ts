import { FakeContext } from './fakeAudio.ts';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test, type TestContext } from 'node:test';
import { chatKeyId, createIdentity, decryptMessage, encryptMessage, importIdentity, importChatKey, linkChatKey, newChatKeyBytes, openChatKeyBytes, openKeyLink, unwrapChatKey, wrapChatKey, type Identity } from '../shared/e2ee.ts';
import type { FirstChatKeyInput, KeyLinkDTO, MessageDTO, RotatedKeyInput, SendMessageInput, WrappedKeyInput } from '../shared/types.ts';
import { holdNextSeal } from './holdNextSeal.ts';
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
    get: (key: string) => ask('get', key, () => structuredClone(disk.get(key))),
    put: (value: unknown, key: string) => {
      const copy = structuredClone(value);
      return ask('put', key, () => disk.set(key, copy) && key);
    },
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

let toPage: (method: string, params: unknown) => void;
Object.assign(globalThis, { webchatDesktop: { onAgent: (listener: typeof toPage) => (toPage = listener) } });
const [clientCore, clientMembers, clientAgent, clientKeystore, clientKeyring, clientStore] = ['../client/src/chat/core.ts', '../client/src/chat/members.ts', '../client/src/chat/agent.ts', '../client/src/e2ee/keystore.ts', '../client/src/e2ee/keyring.ts', '../client/src/store.ts'];
const { deleteAccount, ensureChatKey, loadChat, loadFirst, loadRest, makeNewKey, openConversation, react, retryMessage, seen, sendMessage, sessionExpired, signOut, startChat, startDirectChat, startGroupChat, syncNow } = await import(clientCore);
const { addGroupMembers, addProjectMembers, createChannel, createProject, removeGroupMember, removeProjectMember } = await import(clientMembers);
const { trustKeys, verifyKeys } = await import(clientAgent);
const { keystore } = await import(clientKeystore);
const { keyring } = await import(clientKeyring);
const { actions, generalOf, store } = await import(clientStore);
delete (globalThis as { webchatDesktop?: object }).webchatDesktop;

const [ME, AGENT, BO, MALLORY, CHAT, PEOPLE] = [1, 2, 3, 4, 30, 31];
const mySecrets = await createIdentity();
const agentSecrets = await createIdentity();
const agent = await importIdentity(agentSecrets);
const mallorySecrets = await createIdentity();
const mallory = { id: MALLORY, identity: await importIdentity(mallorySecrets) };
const self = { id: ME, identity: await importIdentity(mySecrets) };
const raw = newChatKeyBytes();
const chatKey = await importChatKey(raw);
const DIRECT = await chatKeyId(raw, 'direct', [ME, AGENT]);
const myKey = { wrappedBy: AGENT, ...(await wrapChatKey(raw, { id: AGENT, identity: agent }, { id: ME, dh: mySecrets.publicKeys.dh }, DIRECT, CHAT)) };
const myGroupKey = { wrappedBy: AGENT, ...(await wrapChatKey(raw, { id: AGENT, identity: agent }, { id: ME, dh: mySecrets.publicKeys.dh }, 'k1', CHAT)) };
const myOwnKey = { wrappedBy: ME, ...(await wrapChatKey(raw, { id: ME, identity: await importIdentity(mySecrets) }, { id: ME, dh: mySecrets.publicKeys.dh }, 'k1', CHAT)) };
const myOldKey = { wrappedBy: AGENT, ...(await oldKeyCopy(raw, { id: AGENT, identity: agent }, { id: ME, dh: mySecrets.publicKeys.dh }, 'k1')) };
const myOwnOldKey = { wrappedBy: ME, ...(await oldKeyCopy(raw, { id: ME, identity: await importIdentity(mySecrets) }, { id: ME, dh: mySecrets.publicKeys.dh }, 'k1')) };

const copyForAgent = (held = raw) => wrapChatKey(held, self, { id: AGENT, dh: agentSecrets.publicKeys.dh }, 'k1', CHAT);

const START = Date.UTC(2026, 0, 1);
async function message(id: number, clientId = `c${id}`, createdAt = START + id * 60_000, keyId = DIRECT, by = { id: AGENT, identity: agent }): Promise<MessageDTO> {
  const meta = { conversationId: CHAT, senderId: by.id, urgent: false, clientId };
  return { ...meta, id, kind: 'message', body: '', createdAt, envelope: await encryptMessage(chatKey, keyId, by.identity.signPrivate, meta, `Secret ${id}`) };
}
const messages = (from: number, to: number) => Promise.all(Array.from({ length: to - from + 1 }, (_, i) => message(from + i)));
const written = await messages(1, 1200);

const mine = (id: number) => message(id, undefined, undefined, undefined, self);
const unsent = (id: number) => ({ userId: ME, tabId: 'closed', conversationId: CHAT, clientId: `c${id}`, urgent: false, createdAt: START, content: { text: `Secret ${id}` } });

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
let copyOfOther: object | null = null;
let posted: SendMessageInput[] = [];
let storesKeys = false;
let syncs = 0;

const world = () => ({
  users: [person(ME, mySecrets.publicKeys), person(AGENT, agentSecrets.publicKeys, ME), person(BO, null)],
  projects: [],
  conversations: [...(withAgent ? [chat(CHAT, AGENT, { keyId: DIRECT, myKey })] : []), chat(PEOPLE, BO)],
  docs: [],
  cursor: 0,
  ...changes,
});
const stampNow = () => JSON.stringify([world(), arriving]);
const answered = () => Response.json({ me: person(ME, mySecrets.publicKeys), stamp: stampNow(), urgent: [], ...world() });

globalThis.fetch = async (input, init) => {
  const url = new URL(String(input), 'http://localhost');
  if (url.pathname === '/api/bootstrap') return answerStart();
  if (url.pathname === '/api/sync') {
    const stamp = stampNow();
    syncs++;
    return Response.json(JSON.parse(String(init?.body)).stamp === stamp ? { changed: false, stamp, cursor: 0 } : { ...world(), changed: true, stamp, messages: arriving, more: false });
  }
  if (url.pathname === '/api/github') return Response.json({ account: null, events: [] });
  if (url.pathname === `/api/conversations/${PEOPLE}/messages`) return Response.json([]);
  if (url.pathname === `/api/conversations/${CHAT}/key/k1` && copyOfOther) return Response.json(copyOfOther);
  if (url.pathname === `/api/conversations/${CHAT}/key`) {
    const put: RotatedKeyInput = JSON.parse(String(init?.body));
    keysPut.push(put);
    if (storesKeys) {
      const { conversations: [now, ...rest] } = world();
      const own = put.wrappedKeys.find((k) => k.userId === ME)!;
      const next = { ...now!, keyId: put.keyId, myKey: { wrappedBy: ME, ...own }, keyLinks: [...now!.keyLinks, ...(put.link ? [{ keyId: put.keyId, ...put.link }] : [])], needsNewKey: false };
      changes = { ...changes, conversations: [next, ...rest] };
      return Response.json(next);
    }
  }
  if (url.pathname !== `/api/conversations/${CHAT}/messages`) return init?.method === 'GET' ? Response.json({}) : new Response(null, { status: 204 });
  if (init?.method === 'POST') posted.push(JSON.parse(String(init.body)));
  pages.push(url.search);
  if (hold) await hold;
  if (pages.length >= failAt) return Response.json({ error: 'Try again.' }, { status: 503 });
  const before = Number(url.searchParams.get('before') ?? Infinity);
  return Response.json(server.filter((m) => m.id < before).slice(url.searchParams.has('long') ? -200 : -50));
};

async function settled() {
  const before = syncs;
  await syncNow();
  while (syncs === before) await new Promise((resolve) => setImmediate(resolve));
}
async function openTab() {
  pages = [];
  assert.deepEqual(await startChat(noop), { status: 'ready' });
  await new Promise<void>((resolve) => {
    const stop = store.subscribe(() => {
      const peopleLoadLast = store.get().historyComplete[PEOPLE];
      if (peopleLoadLast) resolve(stop());
    });
  });
  await settled();
}
async function reset() {
  [withAgent, failAt, failing, hold, changes, arriving, keysPut, posted, storesKeys, answerStart, copyOfOther] = [true, Infinity, [], null, {}, [], [], [], false, answered, await copyForAgent()];
  for (const key of [...disk.keys()].filter((k) => /^(group-members|had|pins|replaced|taken:)/.test(k))) disk.delete(key);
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
    assert.doesNotMatch(JSON.stringify(savedKeys().map((key) => disk.get(key))), /Secret \d|"text"/);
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

  test('a message that a closed tab left as unsent counts as sent once its row comes from the device (K-335)', async () => {
    server = [...written.slice(0, 9), await mine(10), ...written.slice(10, 900)];
    await openTab();
    await keystore.setUnsent(unsent(10));
    const marks: unknown[] = [];
    const stop = store.subscribe(() => marks.push(store.get().pending.c10));
    await openTab();
    stop();
    assert.ok(marks.includes('failed'));
    assert.deepEqual(pages, ['']);
    assert.deepEqual([shown(), store.get().pending], [texts(server), {}]);
    await until(() => !disk.has('unsent:c10'));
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

describe('Messages and reactions while the page waits, in client/src/chat/core.ts', () => {
  beforeEach(async () => {
    await reset();
    server = written.slice(0, 100);
    changes = { conversations: [chat(CHAT, AGENT, { keyId: DIRECT, myKey, lastMessage: written[99] }), chat(PEOPLE, BO)], cursor: 100 };
  });
  afterEach(() => sessionExpired());
  const arrives = (next: MessageDTO, read = 0) => {
    server = [...server.filter((m) => m !== next), next];
    arriving = [next];
    const members = [ME, AGENT].map((userId) => ({ userId, lastReadId: read, lastDeliveredId: next.id }));
    changes = { conversations: [chat(CHAT, AGENT, { keyId: DIRECT, myKey, lastMessage: next, unread: read < next.id ? 1 : 0, members }), chat(PEOPLE, BO)], cursor: next.id };
  };

  test("a message that the desktop app's agent hands over is read while its chat is in view (K-423)", async (t) => {
    await openTab();
    actions.setAgentsOpen(true);
    await loadChat(CHAT);
    const reads: string[] = [];
    const answer = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
      if (String(input).endsWith('/read')) arrives(written[100]!, reads.push(String(init?.body)) && 101);
      return answer(input, init);
    });
    arrives(written[100]!, 100);
    toPage('message', { message: written[100]! });
    await until(() => shown().some((m) => m.id === 101));
    await settled();
    await settled();
    assert.deepEqual({ unread: store.get().conversations[CHAT].unread, reads }, { unread: 0, reads: ['{"messageId":101}'] });
  });

  test('a message that arrives while the first page of its chat is opened shows (K-436)', async (t) => {
    await openTab();
    store.set((s: { messages: object; historyComplete: object }) => ({ ...s, messages: {}, historyComplete: {} }));
    const { opened, open } = gate();
    const openMessage = keyring.open.bind(keyring);
    const page = t.mock.method(keyring, 'open', async (row: MessageDTO, ...rest: unknown[]) => {
      if (row.id <= 100) await opened;
      return openMessage(row, ...rest);
    });
    const loading = loadChat(CHAT);
    await until(() => page.mock.callCount() >= 50);
    arrives(written[100]!);
    await settled();
    open();
    await loading;
    assert.deepEqual(shown().slice(-2), texts(written.slice(99, 101)));
  });

  test('a reaction that did not send gives way to the last one the server has, however many wait at once (K-424)', async (t) => {
    await openTab();
    await loadChat(CHAT);
    const target = store.get().messages[CHAT].at(-1);
    const answer = globalThis.fetch;
    const waiting: Array<(id?: number) => void> = [];
    t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
      if (init?.method !== 'POST' || !String(input).endsWith(`/conversations/${CHAT}/messages`)) return answer(input, init);
      const id = await new Promise<number | undefined>((resolve) => waiting.push(resolve));
      if (!id) throw new TypeError('Failed to fetch');
      return Response.json({ ...written[0]!, id }, { status: 201 });
    });
    const mine = () => store.get().reactions[CHAT]?.[target.id]?.[ME]?.emoji ?? '';
    const both = async (emojis: string[], ...ids: Array<number | undefined>) => {
      const sending = [];
      for (const emoji of emojis) {
        sending.push(react(target, emoji));
        await until(() => waiting.length === sending.length);
        assert.equal(mine(), emoji, 'the page shows it at once');
      }
      for (const [i, id] of ids.entries()) {
        waiting[i]!(id);
        await sending[i];
      }
      waiting.length = 0;
      return mine();
    };
    assert.equal(await both(['👍', '❤️'], undefined, undefined), '');
    assert.equal(await both(['👍', '❤️'], 201, undefined), '👍');
    assert.equal(await both(['🎉', '❤️'], undefined, 202), '❤️');
  });
});

describe("The device's copy of the chat list, in client/src/chat/core.ts (D-273)", () => {
  const listed = () => Object.keys(store.get().conversations).map(Number);
  const withNew = (id: number, fields = {}) => ({ conversations: [chat(CHAT, AGENT, { keyId: DIRECT, myKey, lastMessage: written[id - 1], unread: 1, ...fields }), chat(PEOPLE, BO), chat(32, BO)], cursor: id });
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
      return { ...meta, id: 99, kind: 'message', body: '', createdAt: START, envelope: await encryptMessage(chatKey, DIRECT, agent.signPrivate, meta, 'Come now') };
    })();
    changes = { ...withNew(100), urgent: [urgent] };
    await startChat(noop);
    await until(() => store.get().urgent.length);
    assert.deepEqual([store.get().urgent.map((m: MessageDTO) => m.id), store.get().toasts], [[99], []]);
    [changes, arriving] = [withNew(101), [written[99]!, written[100]!]];
    await syncNow();
    await until(() => store.get().toasts.length);
    assert.deepEqual(store.get().toasts.map((t: { body: string; preview?: true }) => [t.body, t.preview]), [['Secret 101', true]]);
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
  const at = (id: number, fields = {}) => ({ users, cursor: id, conversations: [chat(CHAT, AGENT, { keyId: DIRECT, myKey, lastMessage: written[id - 1], updatedAt: 1, ...fields }), chat(PEOPLE, BO)] });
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

  test('a notification of a chat that is gone says so when it starts the app, once the server answered (K-518)', async (t) => {
    const page = globalThis as unknown as { location: { search: string }; history?: { replaceState: (state: null, title: string, url: string) => void } };
    const { location, history } = page;
    t.after(() => Object.assign(page, { location, history }));
    page.location = { ...location, search: '?chat=999' };
    page.history = { replaceState: (_state, _title, url) => void Object.assign(page.location, { search: url.slice(1) }) };
    const { opened, open } = gate();
    answerStart = async () => (await opened, answered());
    await startChat(noop);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual([store.get().toasts, page.location.search], [[], '?chat=999'], 'what this device kept may be old');
    open();
    await until(() => store.get().toasts.length);
    assert.deepEqual([store.get().toasts.map((toast: { title: string }) => toast.title), page.location.search], [['Chat not available'], '']);
    store.set((state: object) => ({ ...state, toasts: [] }));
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
    await keystore.setUnsent(unsent(102));
    [server, changes] = [[...written.slice(0, 101), await mine(102)], at(102)];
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

describe('An open urgent alert, in client/src/store.ts (D-078)', () => {
  const OTHER = 32;
  const users = [person(ME, mySecrets.publicKeys), person(AGENT, agentSecrets.publicKeys), person(BO, null)];
  const alerts = () => store.get().urgent.map((m: MessageDTO) => m.id);
  const urgent = async (id: number, conversationId = CHAT): Promise<MessageDTO> => {
    const meta = { conversationId, senderId: AGENT, urgent: true, clientId: `u${id}` };
    return { ...meta, id, kind: 'message', body: '', createdAt: START, envelope: await encryptMessage(chatKey, DIRECT, agent.signPrivate, meta, 'Come now') };
  };
  let answers = 0;
  async function checkIn(readUpTo: number, messages: MessageDTO[] = []) {
    const updatedAt = ++answers;
    const conversations = [CHAT, OTHER].map(async (id) =>
      chat(id, AGENT, {
        keyId: DIRECT,
        myKey: { wrappedBy: AGENT, ...(await wrapChatKey(raw, { id: AGENT, identity: agent }, { id: ME, dh: mySecrets.publicKeys.dh }, DIRECT, id)) },
        members: [ME, AGENT].map((userId) => ({ userId, lastReadId: userId === ME && id === CHAT ? readUpTo : 0, lastDeliveredId: 0 })),
        lastMessage: messages.findLast((m) => m.conversationId === id) ?? null,
        updatedAt,
      }),
    );
    [changes, arriving] = [{ users, conversations: [...(await Promise.all(conversations)), chat(PEOPLE, BO)] }, messages];
    void syncNow();
    await until(() => store.get().conversations[OTHER]?.updatedAt === updatedAt);
  }
  async function rings(t: TestContext) {
    const tones = () => FakeContext.made.at(-1)!.tones.length;
    await new Promise((resolve) => setImmediate(resolve));
    const before = tones();
    t.mock.timers.tick(2500);
    await new Promise((resolve) => setImmediate(resolve));
    return tones() > before;
  }

  beforeEach(async (t) => {
    (t as TestContext).mock.timers.enable({ apis: ['setInterval'] });
    await reset();
    server = [];
    await openTab();
  });
  afterEach(() => sessionExpired());

  test('ends with its ringing once another device has read the message', async (t) => {
    await checkIn(0, [await urgent(101)]);
    assert.deepEqual([alerts(), await rings(t)], [[101], true]);
    await checkIn(101);
    assert.deepEqual([alerts(), await rings(t)], [[], false]);
  });

  test('stays and rings on while its own message is unread, whatever was read before it or in another chat', async (t) => {
    await checkIn(0, [await urgent(101), await urgent(102, OTHER), await urgent(103)]);
    await checkIn(101);
    assert.deepEqual([alerts(), await rings(t)], [[102, 103], true]);
    await checkIn(103);
    assert.deepEqual([alerts(), await rings(t)], [[102], true]);
  });

  test('opens for a message that arrives with the read of an earlier one, whose alert ends', async (t) => {
    await checkIn(0, [await urgent(101)]);
    await checkIn(101, [await urgent(102)]);
    assert.deepEqual([alerts(), await rings(t)], [[102], true]);
  });

  test('ends the same way when it opened with the page, for a message missed while the page was closed', async (t) => {
    changes = { ...changes, urgent: [await urgent(101)] };
    await startChat(noop);
    await until(() => alerts().length);
    assert.equal(await rings(t), true);
    await checkIn(101);
    assert.deepEqual([alerts(), await rings(t)], [[], false]);
  });

  test('ends at once when this device opens the chat, though a check-in does not know of the read yet', async (t) => {
    await checkIn(0, [await urgent(101)]);
    await openConversation(CHAT);
    assert.deepEqual([alerts(), await rings(t)], [[], false]);
    await checkIn(0);
    assert.deepEqual(alerts(), []);
  });
});

describe('A member only the server added, in client/src/chat/core.ts and shared/keyring.ts (K-134)', () => {
  const [TEAM, OTHER_TEAM] = [7, 8];
  const users = [person(ME, mySecrets.publicKeys), person(AGENT, agentSecrets.publicKeys), person(BO, null), person(MALLORY, mallorySecrets.publicKeys)];
  const changed = users.map((u) => (u.id === AGENT ? { ...u, keys: mallorySecrets.publicKeys } : u));
  const kinds = { direct: {}, group: { type: 'group', title: 'Study' }, channel: { type: 'channel', title: 'general', projectId: TEAM } };
  const keyed = (kind: keyof typeof kinds) => (kind === 'direct' ? { keyId: DIRECT, myKey } : { keyId: 'k1', myKey: myGroupKey });
  const scene = (kind: keyof typeof kinds, members: number[], fields = {}, team = [ME, AGENT]) => ({
    users,
    projects: [TEAM, OTHER_TEAM].map((id) => ({ id, name: 'Thesis', ownerId: ME, createdAt: 0, memberIds: team })),
    conversations: [chat(CHAT, AGENT, { ...keyed(kind), ...kinds[kind], members: members.map((userId) => ({ userId, lastReadId: 0, lastDeliveredId: 0 })), ...fields }), chat(PEOPLE, BO)],
  });
  async function readsThrough(reader: { id: number; identity: Identity }) {
    const put = keysPut.at(-1);
    const copy = put?.wrappedKeys.find((k) => k.userId === reader.id);
    if (!put || !copy) return null;
    const key = await unwrapChatKey(copy, reader, { id: ME, dh: mySecrets.publicKeys.dh }, put.keyId, CHAT);
    const meta = { conversationId: CHAT, senderId: AGENT, urgent: false, clientId: 'c1' };
    return decryptMessage(await openKeyLink(key, put.keyId, CHAT, put.link, put.link!.previousKeyId), agentSecrets.publicKeys.sign, meta, written[0]!.envelope!);
  }

  beforeEach(async () => {
    await reset();
    server = [];
  });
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
      await assert.rejects(keyring.shareChatKey(store.get().conversations[CHAT], () => mallorySecrets.publicKeys, []), /server changed/);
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
      const lastMessage = await message(2001, undefined, undefined, 'k1');
      changes = scene(kind, everyone, { myKey: myOldKey, lastMessage }, everyone);
      await openTab();
      changes = scene(kind, [ME, AGENT], { myKey: myOldKey, lastMessage, needsNewKey: true });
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

    for (const [what, before] of [
      ['a member out in the same update', [[ME, AGENT, BO]]],
      ['a member out in a later update', [[ME, AGENT, BO], [ME, AGENT, BO, MALLORY]]],
      ['out another account it added', [[ME, AGENT], [ME, AGENT, BO, MALLORY]]],
    ] as const) {
      test(`a ${kind} gets no new key from the page for a member the server added when it also takes ${what} (K-201)`, async () => {
        changes = scene(kind, [...before[0]], {}, [...before[0]]);
        await openTab();
        for (const list of before.slice(1)) await arrive(scene(kind, [...list], {}, [...list]));
        changes = scene(kind, everyone, { needsNewKey: true }, everyone);
        void syncNow();
        await until(() => listed().needsNewKey || keysPut.length);
        await ensureChatKey(CHAT).catch(noop);
        assert.equal(await readsThrough(mallory), null);
      });
    }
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
  for (const [state, before, fields] of [['no key', {}, noKey], ['a key whose copy names no chat', { keyId: 'k1', myKey: myOldKey }, { keyId: 'k1', myKey: myOldKey }]] as const) {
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
        storesKeys = true;
        await makeNewKey(CHAT);
        assert.deepEqual(keyedFor(), [[ME, AGENT]]);
        await syncNow();
        assert.equal(store.get().conversations[CHAT].keyByHand, false);
        assert.equal((await ensureChatKey(CHAT)).keyId, keysPut[0]!.keyId);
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

  type Maker = { id: number; identity: Identity };
  type Key = { raw: Uint8Array<ArrayBuffer>; fields: { keyId: string; myKey: object; keyLinks: KeyLinkDTO[] } };
  const ann = { id: AGENT, identity: agent };
  const firstOf = (kind: keyof typeof kinds): Key => ({ raw, fields: { ...keyed(kind), keyLinks: [] } });
  const first = firstOf('group');
  const copyFrom = async (maker: Maker, held: Uint8Array<ArrayBuffer>, keyId: string) => ({ wrappedBy: maker.id, ...(await wrapChatKey(held, maker, { id: ME, dh: mySecrets.publicKeys.dh }, keyId, CHAT)) });
  async function after(before: Key, maker: Maker, id: string, held = before.raw): Promise<Key> {
    const next = newChatKeyBytes();
    const keyId = before.fields.keyId === DIRECT || id === 'direct' ? await chatKeyId(next, 'direct', [ME, AGENT]) : id;
    const link = await linkChatKey(await importChatKey(next), keyId, CHAT, held, before.fields.keyId);
    return { raw: next, fields: { keyId, myKey: await copyFrom(maker, next, keyId), keyLinks: [...before.fields.keyLinks, { keyId, previousKeyId: before.fields.keyId, ...link }] } };
  }
  const arrive = async (next: ReturnType<typeof scene>) => {
    changes = next;
    const { myKey: copy, members } = next.conversations[0] as { myKey: { data: string } | null; members: object[] };
    void syncNow();
    await until(() => listed()?.members.length === members.length && listed().myKey?.data === copy?.data);
    await settled();
  };
  async function says(text: string, key: Key) {
    posted = [];
    await sendMessage(CHAT, text, false);
    const sent = posted.at(-1);
    if (!sent) return null;
    const meta = { conversationId: CHAT, senderId: ME, urgent: false, clientId: sent.clientId! };
    return decryptMessage(await importChatKey(key.raw), mySecrets.publicKeys.sign, meta, sent.envelope).catch(() => null);
  }
  async function writes(by: Maker, key: Key, conversationId = CHAT): Promise<MessageDTO> {
    const meta = { conversationId, senderId: by.id, urgent: false, clientId: `w${by.id}` };
    return { ...meta, id: 2000 + by.id, kind: 'message', body: '', createdAt: START, envelope: await encryptMessage(await importChatKey(key.raw), key.fields.keyId, by.identity.signPrivate, meta, 'Hello') };
  }
  const listed = () => store.get().conversations[CHAT];
  async function myNextKey(): Promise<Key> {
    const { keyId, myKey: copy, keyLinks } = listed();
    const { raw: mine } = await openChatKeyBytes(copy, { id: ME, identity: await importIdentity(mySecrets) }, { id: ME, dh: mySecrets.publicKeys.dh }, keyId, CHAT);
    return { raw: mine, fields: { keyId, myKey: copy, keyLinks } };
  }

  for (const [name, answered] of [['with', true], ['without', false]] as const) {
    test(`a group this page makes takes no other key, after an answer ${name} one and after a new sign-in (K-229)`, async (t) => {
      changes = { users, conversations: [chat(PEOPLE, BO)] };
      await openTab();
      const theirs = await after(first, mallory, 'k2');
      const swapped = scene('group', everyone, { ...theirs.fields, keyLinks: [] });
      const answer = globalThis.fetch;
      t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
        if (input === '/api/conversations/ids') return Response.json({ id: CHAT });
        return input === '/api/conversations/group' ? Response.json((answered ? swapped : scene('group', everyone, noKey)).conversations[0]) : answer(input, init);
      });
      await startGroupChat('Study', [AGENT]);
      await arrive(swapped);
      assert.equal(await says('Meet at five', theirs), null);
      await sessionExpired();
      await keyring.adopt(ME, mySecrets);
      changes = swapped;
      await openTab();
      assert.equal(await says('Meet at six', theirs), null);
      assert.equal(listed().keyByHand, true);
    });
  }

  for (const kind of ['group', 'channel'] as const) {
    const withThem = (members: number[], fields = {}) => scene(kind, members, fields, members);
    const leaves = async (members: number[], fields = {}) => {
      await arrive(withThem(members, { needsNewKey: true, ...fields }));
      await ensureChatKey(CHAT).catch(noop);
    };

    test(`a real leave in a ${kind} waits for a click while this device has no proof of someone who stays, and the next one does not (K-201)`, async () => {
      storesKeys = true;
      changes = withThem([...everyone, BO]);
      await openTab();
      await leaves(everyone);
      assert.deepEqual([listed().keyByHand, listed().unproven, keysPut], [true, [MALLORY], []]);
      await makeNewKey(CHAT);
      const made = await myNextKey();
      await arrive(withThem(everyone, made.fields));
      await leaves([ME, MALLORY], made.fields);
      assert.deepEqual(keyedFor(), [everyone, [ME, MALLORY]]);
    });

    test(`a real leave in a ${kind} needs no click once everyone who stays wrote under its key (K-201)`, async () => {
      changes = withThem([...everyone, BO], { lastMessage: await writes(mallory, first) });
      await openTab();
      await leaves(everyone);
      assert.deepEqual(keyedFor(), [everyone]);
    });

    test(`a ${kind} gets no new key from the page for someone who left and whom the server put back (K-201)`, async () => {
      changes = withThem([...everyone, BO], { lastMessage: await writes(ann, first) });
      await openTab();
      await leaves([ME, MALLORY, BO]);
      await leaves([ME, AGENT]);
      assert.deepEqual([listed().unproven, keysPut], [[AGENT], []]);
    });

    test(`what someone wrote under an older key of a ${kind} proves nothing about the next one (K-201)`, async () => {
      const lastMessage = await writes(mallory, first);
      changes = withThem([...everyone, BO], { lastMessage });
      await openTab();
      const next = await after(first, ann, 'k2');
      await arrive(withThem([...everyone, BO], { ...next.fields, lastMessage }));
      await leaves(everyone, next.fields);
      assert.deepEqual([listed().unproven, keysPut], [[MALLORY], []]);
    });

    test(`what someone wrote in another chat whose key has the same id proves nothing in a ${kind} (K-201)`, async () => {
      const theirs = { raw: newChatKeyBytes(), fields: first.fields };
      const copy = { wrappedBy: MALLORY, ...(await wrapChatKey(theirs.raw, mallory, { id: ME, dh: mySecrets.publicKeys.dh }, 'k1', 32)) };
      const other = chat(32, MALLORY, { type: 'group', keyId: 'k1', myKey: copy, lastMessage: await writes(mallory, theirs, 32) });
      const beside = (seen: ReturnType<typeof scene>) => ({ ...seen, conversations: [...seen.conversations, other] });
      changes = beside(withThem([...everyone, BO]));
      await openTab();
      assert.equal(store.get().conversations[32].lastMessage.text, 'Hello');
      await arrive(beside(withThem(everyone, { needsNewKey: true })));
      assert.deepEqual([listed().unproven, keysPut], [[MALLORY], []]);
    });

    test(`what someone wrote under another key with the id of the last one proves nothing in a ${kind}, also after a new sign-in (K-201)`, async () => {
      const theirs = { raw: newChatKeyBytes(), fields: first.fields };
      const copy = await copyFrom(mallory, theirs.raw, 'k1');
      changes = withThem([ME, AGENT]);
      await openTab();
      await sessionExpired();
      await keyring.adopt(ME, mySecrets);
      const lastMessage = await writes(mallory, theirs);
      changes = withThem([...everyone, BO], { myKey: copy, lastMessage });
      await openTab();
      assert.equal(listed().lastMessage.text, 'Hello');
      await arrive(withThem([...everyone, BO], { lastMessage }));
      await leaves(everyone);
      assert.deepEqual([listed().unproven, keysPut], [[MALLORY], []]);
    });

    test(`a ${kind} takes nobody's word but the copy itself for who made its key (K-201)`, async () => {
      changes = withThem([...everyone, BO]);
      await openTab();
      await leaves(everyone, { myKey: { ...myGroupKey, wrappedBy: MALLORY } });
      assert.deepEqual([listed().unproven, keysPut], [[AGENT, MALLORY], []]);
    });
  }

  for (const [what, kind, before, act] of [
    ['made a group with', 'group', null, () => startGroupChat('Study', [AGENT, MALLORY])],
    ['added to a group', 'group', scene('group', [ME, MALLORY], { myKey: myOwnKey }), () => addGroupMembers(CHAT, [AGENT])],
    ['added to a team', 'channel', scene('channel', [ME, MALLORY], { myKey: myOwnKey }, [ME, MALLORY]), () => addProjectMembers(TEAM, [AGENT])],
  ] as const) {
    test(`a leave needs no click for someone this device ${what} (K-201)`, async (t) => {
      changes = before ?? { users, conversations: [chat(PEOPLE, BO)] };
      await openTab();
      const answer = globalThis.fetch;
      t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
        if (input === '/api/conversations/ids') return Response.json({ id: CHAT });
        if (init?.method !== 'POST' || !/\/(group|members)$/.test(String(input))) return answer(input, init);
        const { key } = JSON.parse(String(init.body)) as { key?: FirstChatKeyInput };
        const next = scene(kind, everyone, before ? { myKey: myOwnKey } : { keyId: key!.keyId, myKey: { wrappedBy: ME, ...key!.wrappedKeys.find((k) => k.userId === ME)! } }, everyone);
        changes = next;
        return Response.json(kind === 'channel' ? next.projects[0] : next.conversations[0]);
      });
      await act();
      await until(() => listed()?.members.length === 3);
      const { keyId, myKey: copy } = listed();
      await arrive(scene(kind, [ME, AGENT], { keyId, myKey: copy, needsNewKey: true }));
      await ensureChatKey(CHAT).catch(noop);
      assert.deepEqual([listed().unproven, keyedFor()], [[], [[ME, AGENT]]]);
    });
  }

  for (const [state, fields] of [['a key', {}], ['no key', noKey], ['a key it has no copy of', { myKey: null }]] as const) {
    test(`the page makes no chat under the id of one it knows with ${state} (K-229)`, async (t) => {
      changes = scene('group', [ME, AGENT], fields);
      await openTab();
      const answer = globalThis.fetch;
      const made: string[] = [];
      t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
        if (input === '/api/conversations/ids') return Response.json({ id: CHAT });
        if (input === '/api/conversations/group') made.push(String(init!.body));
        return answer(input, init);
      });
      await assert.rejects(startGroupChat('Another', [MALLORY]), /server changed/);
      assert.deepEqual(made, []);
    });
  }

  test('a direct chat takes only a next key that follows the last, also after a new sign-in (K-229)', async () => {
    changes = scene('direct', [ME, AGENT]);
    await openTab();
    const lost = await after(firstOf('direct'), ann, 'k2');
    await arrive(scene('direct', [ME, AGENT], { ...lost.fields, keyLinks: [] }));
    assert.equal(await says('Meet at five', lost), null);
    await sessionExpired();
    await keyring.adopt(ME, mySecrets);
    await openTab();
    assert.equal(await says('Meet at six', lost), null);
    assert.deepEqual(keysPut, []);
    const next = await after(firstOf('direct'), ann, 'k3');
    await arrive(scene('direct', [ME, AGENT], next.fields));
    assert.equal(await says('Meet at seven', next), 'Meet at seven');
  });

  for (const kind of ['direct', 'group'] as const) {
    test(`a ${kind} chat takes no next key whose copy does not name its maker (K-229)`, async () => {
      changes = scene(kind, [ME, AGENT]);
      await openTab();
      const { id: _, ...unnamed } = person(MALLORY, mallorySecrets.publicKeys);
      const theirs = await after(firstOf(kind), { ...mallory, id: undefined! }, 'k2');
      const next = scene(kind, [AGENT, undefined!], { ...theirs.fields, keyLinks: [] });
      await arrive({ ...next, users: [...users, unnamed as (typeof users)[number]] });
      assert.equal(await says('Meet at five', theirs), null);
    });

    test(`a key this page made for one chat counts for no other ${kind} chat (K-229)`, async (t) => {
      const both = scene(kind, [ME, AGENT]);
      both.conversations[1] = chat(PEOPLE, MALLORY, { ...kinds.group, ...noKey });
      changes = both;
      await openTab();
      let theirs!: Key;
      const answer = globalThis.fetch;
      t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
        if (input !== `/api/conversations/${PEOPLE}/key`) return answer(input, init);
        const { keyId, wrappedKeys }: RotatedKeyInput = JSON.parse(String(init!.body));
        const { raw: held } = await openChatKeyBytes(wrappedKeys.find((k) => k.userId === MALLORY)!, mallory, { id: ME, dh: mySecrets.publicKeys.dh }, keyId, PEOPLE);
        theirs = { raw: held, fields: { keyId, myKey: await copyFrom(mallory, held, keyId), keyLinks: [] } };
        return Response.json(scene(kind, kind === 'direct' ? [AGENT, MALLORY] : everyone, theirs.fields).conversations[0]);
      });
      await makeNewKey(PEOPLE);
      assert.equal(listed().keyId, theirs.fields.keyId);
      assert.equal(await says('Meet at five', theirs), null);
    });
  }

  const oldDirect = first;
  const myOldDirect: Key = { raw, fields: { ...first.fields, myKey: myOwnKey } };
  const knowOldKey = async () => disk.set(`taken:${ME}:${CHAT}`, { keyId: 'k1', ...(await linkChatKey(chatKey, 'k1', CHAT, new Uint8Array(32), 'k1')) });
  const answerKeyPuts = (t: TestContext, answered: () => Response | undefined | Promise<Response>) => {
    const answer = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => (input === `/api/conversations/${CHAT}/key` && (await answered())) || answer(input, init));
  };

  for (const by of ['an answer', 'a list'] as const) {
    test(`a direct chat that ${by} brings to a device new to it gets a key for its two people before the first message (K-315)`, async (t) => {
      storesKeys = true;
      const seen = scene('direct', [ME, AGENT], oldDirect.fields);
      changes = listing([]);
      await openTab();
      if (by === 'a list') await arrive(seen);
      else {
        answerNewChats(t, [99], () => {
          changes = seen;
          return { channel: seen.conversations[0]! };
        });
        await startDirectChat(AGENT);
      }
      assert.equal(await says('Meet at five', oldDirect), null);
      assert.deepEqual(keyedFor(), [[ME, AGENT]]);
      assert.equal(await says('Meet at six', await myNextKey()), 'Meet at six');
      assert.equal(await readsThrough(ann), 'Secret 1');
      assert.equal(keysPut.length, 1);
    });
  }

  for (const [state, copy, does] of [
    ['held too', copyForAgent(), 'goes on'],
    ['never held', copyForAgent(newChatKeyBytes()), 'stops'],
    ['has no copy of', null, 'stops'],
  ] as const) {
    test(`a direct chat ${does} from an earlier key of this account that the other person ${state} (K-315)`, async () => {
      [storesKeys, copyOfOther] = [true, await copy];
      changes = scene('direct', [ME, AGENT], myOldDirect.fields);
      await openTab();
      await sendMessage(CHAT, 'Meet at five', false);
      assert.deepEqual([posted.length, await readsThrough(ann)], does === 'stops' ? [0, null] : [1, 'Secret 1']);
      if (does === 'stops') assert.match(store.get().toasts.at(-1).body, /server changed/);
    });
  }

  for (const [state, refuse, why] of [
    ['cannot store its new key', () => Response.json({ error: 'Try again.' }, { status: 503 }), 'Try again.'],
    ['names another new key and shows none', () => Response.json({ error: 'Try again.', code: 'stale_key' }, { status: 409 }), "This chat's new key is not ready yet. Try again."],
    ['cannot be reached', () => Promise.reject(new TypeError()), undefined],
  ] as const) {
    test(`a message in a direct chat with an earlier key waits as not sent while the server ${state}, and goes out once under the new key (K-315)`, async (t) => {
      let down = true;
      answerKeyPuts(t, () => (down ? refuse() : undefined));
      storesKeys = true;
      await knowOldKey();
      changes = scene('direct', [ME, AGENT], oldDirect.fields);
      await openTab();
      await sendMessage(CHAT, 'Meet at five', false);
      assert.deepEqual([posted, store.get().toasts.at(-1)?.body], [[], why]);
      await openTab();
      await until(() => store.get().toasts.some((toast: { body: string }) => toast.body === 'A message you wrote was not sent.'));
      const [waiting] = store.get().messages[CHAT];
      assert.deepEqual([posted, waiting.text, store.get().pending[waiting.clientId]], [[], 'Meet at five', 'failed']);
      down = false;
      retryMessage(waiting);
      await until(() => !store.get().pending[waiting.clientId]);
      const { raw: held } = await myNextKey();
      const meta = { conversationId: CHAT, senderId: ME, urgent: false, clientId: waiting.clientId };
      assert.deepEqual([posted.length, keysPut.length], [1, 1]);
      assert.equal(await decryptMessage(await importChatKey(held), mySecrets.publicKeys.sign, meta, posted[0]!.envelope), 'Meet at five');
      assert.deepEqual([...disk.keys()].filter((key) => key.startsWith('unsent:')), []);
      await arrive(scene('direct', [ME, AGENT], { ...oldDirect.fields, updatedAt: 1 }));
      assert.equal(await says('Meet at six', oldDirect), null);
      assert.deepEqual(posted, []);
    });
  }

  for (const [how, status] of [['comes second', 409], ['is not taken', 503]] as const) {
    test(`a page whose new key ${how} takes the one another device made, and the chat goes on (K-315)`, async (t) => {
      await knowOldKey();
      const theirs = await after(myOldDirect, self, 'direct');
      const next = scene('direct', [ME, AGENT], theirs.fields);
      answerKeyPuts(t, async () => {
        if (status === 503) await arrive(next);
        changes = next;
        return Response.json({ error: 'Try again.', ...(status === 409 && { code: 'stale_key' }) }, { status });
      });
      changes = scene('direct', [ME, AGENT], myOldDirect.fields);
      await openTab();
      assert.equal(await says('Meet at five', theirs), 'Meet at five');
    });
  }

  test("the page gives the chats of the user's own agents a new key by itself, and other direct chats one before a message (K-315)", async () => {
    storesKeys = true;
    const seen = scene('direct', [ME, AGENT], oldDirect.fields);
    changes = seen;
    await openTab();
    assert.deepEqual(keysPut, []);
    await keyring.keepAgent(AGENT);
    await arrive({ ...seen, users: seen.users.map((u) => (u.id === AGENT ? { ...u, agentOwner: ME } : u)) });
    await until(() => keysPut.length);
    assert.deepEqual(keyedFor(), [[ME, AGENT]]);
  });

  test("the history of an agent's chat that loads while the page replaces its key opens in full (K-315)", async (t) => {
    storesKeys = true;
    await knowOldKey();
    server = await Promise.all(ids(1, 3).map((id) => message(id, undefined, undefined, 'k1')));
    const { opened, open } = gate();
    hold = opened;
    const noteMembers = keyring.noteMembers;
    t.mock.method(keyring, 'noteMembers', async (...args: Parameters<typeof noteMembers>) => {
      const noted = await noteMembers(...args);
      if (noted[0]?.id !== CHAT || noted[0].keyId === 'k1') return noted;
      open();
      for (let i = 0; i < 50; i++) await new Promise((resolve) => setImmediate(resolve));
      return noted;
    });
    const { users: people, ...rest } = scene('direct', [ME, AGENT], oldDirect.fields);
    changes = { ...rest, users: people.map((u) => (u.id === AGENT ? { ...u, agentOwner: ME } : u)) };
    await openTab();
    await until(() => store.get().historyComplete[CHAT]);
    assert.deepEqual([keysPut.length, shown()], [1, texts(server)]);
  });

  for (const [answer, status] of [['takes it', 200], ['fails', 503]] as const) {
    test(`a page that signed out drops the new key it was making, when the server ${answer} later (K-315)`, async (t) => {
      storesKeys = true;
      await knowOldKey();
      changes = scene('direct', [ME, AGENT], oldDirect.fields);
      await openTab();
      const { opened, open } = gate();
      const fetched = globalThis.fetch;
      t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
        const response = await fetched(input, init);
        if (input !== `/api/conversations/${CHAT}/key`) return response;
        await opened;
        return status === 200 ? response : Response.json({ error: 'Try again.' }, { status });
      });
      const sending = sendMessage(CHAT, 'Meet at five', false);
      await until(() => keysPut.length);
      await sessionExpired();
      await keyring.adopt(MALLORY, mallorySecrets);
      open();
      await sending;
      assert.deepEqual([posted, [...disk.keys()].filter((key) => key.startsWith('chat:'))], [[], []]);
    });
  }

  test("a direct chat takes no key for another pair, and passes none on (K-315)", async () => {
    const copy = { wrappedBy: ME, ...(await wrapChatKey(raw, self, { id: ME, dh: mySecrets.publicKeys.dh }, DIRECT, CHAT)) };
    changes = scene('direct', [ME, MALLORY], { myKey: copy });
    await openTab();
    assert.equal(await says('Meet at five', first), null);
    await assert.rejects(ensureChatKey(CHAT), /server changed/);
    assert.deepEqual(keysPut, []);
  });

  for (const [from, to] of [['direct', 'group'], ['direct', 'channel'], ['group', 'direct'], ['group', 'channel'], ['channel', 'direct'], ['channel', 'group']] as const) {
    test(`a key for a ${from} chat serves no ${to} chat, also on a device new to it, and goes to nobody else (K-315)`, async () => {
      const keyId = await chatKeyId(raw, from, [ME, AGENT]);
      const meta = { conversationId: CHAT, senderId: AGENT, urgent: false, clientId: 'c1' };
      const lastMessage = { ...written[0]!, envelope: await encryptMessage(chatKey, keyId, agent.signPrivate, meta, 'Secret 1') };
      const fields = { keyId, myKey: await copyFrom(ann, raw, keyId), lastMessage };
      const all = to === 'direct' ? [ME, AGENT] : [...everyone, BO];
      changes = scene(to, all, fields, all);
      await openTab();
      assert.equal(listed().lastMessage.text, '');
      assert.equal(await says('Meet at five', first), null);
      if (to !== 'direct') await arrive(scene(to, everyone, { ...fields, needsNewKey: true }, everyone));
      await assert.rejects(makeNewKey(CHAT), /server changed/);
      assert.deepEqual(keysPut, []);
      await reset();
      changes = scene(from, [ME, AGENT], fields);
      await openTab();
      assert.equal(listed().lastMessage.text, 'Secret 1');
      assert.equal(await says('Meet at six', first), 'Meet at six');
      assert.deepEqual(keysPut, []);
    });
  }

  for (const [from, type] of [['direct', `direct|low:${ME}|high:${AGENT}`], ['channel', ['channel']]] as const) {
    test(`a ${from} chat whose kind is none of the three gets no message and no new key (K-315)`, async () => {
      const keyId = await chatKeyId(raw, from, [ME, AGENT]);
      const fields = { type, keyId, myKey: await copyFrom(ann, raw, keyId) };
      changes = scene('group', [...everyone, BO], fields);
      await openTab();
      assert.equal(await says('Meet at five', first), null);
      await arrive(scene('group', everyone, { ...fields, needsNewKey: true }));
      await assert.rejects(makeNewKey(CHAT), /server changed/);
      assert.deepEqual(keysPut, []);
    });
  }

  test('a group whose key does not follow keeps its button beside an older direct chat with a key of the same id (K-315)', async () => {
    changes = scene('group', everyone);
    await openTab();
    const theirs = await after(first, mallory, 'k2');
    const copy = await wrapChatKey(theirs.raw, mallory, { id: ME, dh: mySecrets.publicKeys.dh }, 'k2', 32);
    for (const updatedAt of [1, 2, 3, 4]) {
      const next = scene('group', everyone, { ...theirs.fields, keyLinks: [], updatedAt });
      next.conversations.push(chat(32, MALLORY, { keyId: 'k2', myKey: { wrappedBy: MALLORY, ...copy } }));
      await arrive(next);
      assert.equal(listed().keyByHand, true, `after check-in ${updatedAt}`);
    }
  });

  for (const kind of ['group', 'channel'] as const) {
    const withAll = (fields: object) => scene(kind, everyone, fields, everyone);

    test(`what a ${kind} takes for one account changes nothing for another on the same browser (K-229)`, async () => {
      storesKeys = true;
      const theirs = await after(first, mallory, 'k2');
      const alone = { ...theirs, fields: { ...theirs.fields, keyLinks: [] } };
      changes = scene(kind, [ME, AGENT]);
      await openTab();
      await sessionExpired();
      await keyring.adopt(MALLORY, mallorySecrets);
      await keyring.remember(CHAT, 'k2', await importChatKey(theirs.raw));
      await keyring.sealingKey(withAll({ ...alone.fields, myKey: { wrappedBy: MALLORY, ...(await wrapChatKey(theirs.raw, mallory, { id: MALLORY, dh: mallorySecrets.publicKeys.dh }, 'k2', CHAT)) } }).conversations[0], () => mallorySecrets.publicKeys);
      await sessionExpired();
      await keyring.adopt(ME, mySecrets);
      changes = withAll(alone.fields);
      await openTab();
      assert.equal(await says('Meet at five', alone), null);
      assert.equal(listed().keyByHand, true);
    });

    test(`the page hands nobody a key of a ${kind} that does not follow the last (K-229)`, async () => {
      changes = scene(kind, [ME, AGENT]);
      await openTab();
      const theirs = await after(first, mallory, 'k2', newChatKeyBytes());
      await arrive(withAll(theirs.fields));
      const share = () => keyring.shareChatKey(listed(), (id: number) => (id === MALLORY ? mallorySecrets : agentSecrets).publicKeys, [person(AGENT, agentSecrets.publicKeys)]);
      await assert.rejects(share(), /server changed/);
      const next = await after(first, ann, 'k3');
      await arrive(scene(kind, [ME, AGENT], next.fields));
      assert.equal((await share()).length, 1);
    });

    test(`a ${kind} seals nothing with a next key whose maker did not hold the last one, and shows who would get a new one (K-229)`, async () => {
      const guessed = await after(first, mallory, 'k2', newChatKeyBytes());
      const alone = { ...guessed, fields: { ...guessed.fields, keyLinks: [] } };
      for (const next of [guessed, alone]) {
        await reset();
        changes = scene(kind, [ME, AGENT]);
        await openTab();
        await arrive(withAll(next.fields));
        assert.equal(await says('Meet at five', next), null);
        assert.equal(listed().keyByHand, true);
        assert.match(store.get().toasts.at(-1).body, /needs a new key first/);
        await arrive(scene(kind, [ME, AGENT], next.fields));
        assert.equal(await says('Meet at six', next), null);
        await sessionExpired();
      }
    });

    test(`a ${kind} seals nothing with a key from someone who is no member any more (K-229)`, async () => {
      const theirs = await after(first, mallory, 'k2', newChatKeyBytes());
      changes = withAll(theirs.fields);
      await openTab();
      await arrive(scene(kind, [ME, AGENT], theirs.fields));
      assert.equal(await says('Meet at five', theirs), null);
      assert.equal(listed().keyByHand, true);
    });

    test(`a ${kind} takes its first key only from someone this device saw there without one (K-229)`, async () => {
      changes = scene(kind, [ME, AGENT], noKey);
      await openTab();
      await arrive(withAll(noKey));
      const theirs = await after(first, mallory, 'k2');
      await arrive(withAll({ ...theirs.fields, keyLinks: [] }));
      assert.equal(await says('Meet at five', theirs), null);
      assert.equal(listed().keyByHand, true);
      await arrive(withAll(first.fields));
      assert.equal(await says('Meet at six', first), 'Meet at six');
      assert.equal(listed().keyByHand, false);
    });

    test(`a ${kind} whose key is gone takes no other first key, also after a new sign-in (K-229)`, async () => {
      const theirs = await after(first, mallory, 'k2');
      changes = scene(kind, [ME, AGENT]);
      await openTab();
      await arrive(withAll(noKey));
      await sessionExpired();
      await keyring.adopt(ME, mySecrets);
      changes = withAll({ ...theirs.fields, keyLinks: [] });
      await openTab();
      assert.equal(await says('Meet at five', theirs), null);
    });

    test(`a ${kind} takes no other key under the id of its last one, also after a new sign-in (K-229)`, async () => {
      const other = newChatKeyBytes();
      const theirs = { raw: other, fields: { ...first.fields, myKey: await copyFrom(mallory, other, 'k1') } };
      changes = scene(kind, [ME, AGENT]);
      await openTab();
      await sessionExpired();
      await keyring.adopt(ME, mySecrets);
      changes = withAll(theirs.fields);
      await openTab();
      assert.equal(await says('Meet at five', theirs), null);
    });

    test(`a ${kind} goes on with no click through each new key of a member while the device was off, also after a new sign-in (K-229)`, async () => {
      changes = scene(kind, [ME, AGENT]);
      await openTab();
      await sessionExpired();
      const second = await after(first, ann, 'k2');
      const third = await after(second, mallory, 'k3');
      const fourth = await after(third, ann, 'k4');
      changes = withAll(third.fields);
      await keyring.adopt(ME, mySecrets);
      await openTab();
      assert.equal(await says('From someone new', third), 'From someone new');
      await arrive(scene(kind, [ME, AGENT], fourth.fields));
      assert.equal(await says('After they left', fourth), 'After they left');
      assert.deepEqual([listed().keyByHand, keysPut], [false, []]);
    });

    test(`a ${kind} whose key is from before keys named their chat takes only a next key that follows from it (K-229)`, async () => {
      const old = { ...first, fields: { ...first.fields, myKey: myOldKey } };
      changes = scene(kind, [ME, AGENT], old.fields);
      await openTab();
      const theirs = await after(old, mallory, 'k2', newChatKeyBytes());
      await arrive(withAll(theirs.fields));
      assert.equal(await says('Meet at five', theirs), null);
      const next = await after(old, ann, 'k3');
      await arrive(scene(kind, [ME, AGENT], next.fields));
      assert.equal(await says('Meet at six', next), 'Meet at six');
    });

    test(`a ${kind} gets a new key with no click when whoever made the last one leaves (K-229)`, async () => {
      storesKeys = true;
      changes = withAll({});
      await openTab();
      const theirs = await after(first, mallory, 'k2');
      await arrive(withAll({ ...theirs.fields, lastMessage: await writes(ann, theirs) }));
      await arrive(scene(kind, [ME, AGENT], { ...theirs.fields, needsNewKey: true }));
      await until(() => listed().myKey.wrappedBy === ME);
      const made = await myNextKey();
      assert.equal(await says('Meet at five', made), 'Meet at five');
      assert.deepEqual([listed().keyByHand, keyedFor()], [false, [[ME, AGENT]]]);
    });

    for (const [how, reopen] of [['while the page was open', false], ['while it was closed', true]] as const) {
      test(`a ${kind} needs a new key once someone who had the last one is no longer listed, seen ${how} (K-361)`, async () => {
        storesKeys = true;
        const lastMessage = await writes(ann, first);
        changes = withAll({ lastMessage });
        await openTab();
        assert.equal(await says('Before', first), 'Before');
        const without = scene(kind, [ME, AGENT], { lastMessage });
        if (reopen) {
          changes = without;
          disk.delete('start');
          await openTab();
        } else await arrive(without);
        assert.equal(await says('After', first), null);
        assert.deepEqual([await says('Later', await myNextKey()), listed().keyByHand, keyedFor()], ['Later', false, [[ME, AGENT]]]);
        assert.equal(await readsThrough(ann), 'Secret 1');
      });
    }

    test(`a ${kind} new to this device needs a new key once it opens what someone no longer listed wrote under the last one (K-361)`, async () => {
      storesKeys = true;
      changes = scene(kind, [ME, AGENT]);
      server = [await writes(mallory, first)];
      await openTab();
      await openConversation(CHAT);
      assert.deepEqual(shown().map((m) => m.text), ['Hello']);
      assert.equal(await says('After', first), null);
      assert.deepEqual([await says('Later', await myNextKey()), keyedFor()], ['Later', [[ME, AGENT]]]);
    });

    test(`that new key of a ${kind} waits for a click while this device has no proof of someone who stays, and is made once (K-361)`, async () => {
      storesKeys = true;
      const four = [...everyone, BO];
      changes = scene(kind, four, {}, four);
      await openTab();
      await arrive(withAll({}));
      assert.equal(await says('After', first), null);
      assert.match(store.get().toasts.at(-1).body, /needs a new key first/);
      assert.deepEqual([listed().keyByHand, listed().unproven, keysPut], [true, [MALLORY], []]);
      await makeNewKey(CHAT);
      const made = await myNextKey();
      await arrive(withAll({ ...made.fields, unread: 1 }));
      assert.deepEqual([await says('Later', made), listed().keyByHand, keyedFor()], ['Later', false, [everyone]]);
    });

    test(`a ${kind} needs one more key when someone this device made the last one for is not listed with it (K-361)`, async (t) => {
      storesKeys = true;
      const lastMessage = await writes(ann, first);
      changes = withAll({ lastMessage });
      await openTab();
      answerKeyPuts(t, () => void (changes = scene(kind, [ME, AGENT], { lastMessage })));
      await makeNewKey(CHAT);
      const made = await myNextKey();
      assert.equal(await says('After', made), null);
      assert.deepEqual([await says('Later', await myNextKey()), listed().keyByHand, keyedFor()], ['Later', false, [everyone, [ME, AGENT]]]);
    });

    test(`of two devices that make that new key of a ${kind} at once, the second takes the key of the first (K-361)`, async (t) => {
      const lastMessage = await writes(ann, first);
      changes = withAll({ lastMessage });
      await openTab();
      const theirs = await after(first, ann, 'k2');
      serve(t, {
        [`/api/conversations/${CHAT}/key`]: (body) => {
          keysPut.push(body as unknown as RotatedKeyInput);
          changes = scene(kind, [ME, AGENT], { ...theirs.fields, lastMessage });
          return Response.json({ error: 'Stale.', code: 'stale_key' }, { status: 409 });
        },
      });
      changes = scene(kind, [ME, AGENT], { lastMessage });
      void syncNow();
      await until(() => listed().keyId === 'k2');
      assert.deepEqual([await says('Later', theirs), listed().keyByHand, keyedFor()], ['Later', false, [[ME, AGENT]]]);
    });

    for (const [who, asked] of [['everyone', [ME, AGENT]], ['the others', [ME]]] as const) test(`a ${kind} waits for a new key the server asked ${who} for until there is one (K-361)`, async () => {
      changes = scene(kind, [...asked], { needsNewKey: true });
      await openTab();
      for (const members of [[ME, AGENT], [ME, AGENT, 0]]) {
        await arrive(scene(kind, members, {}, members));
        assert.deepEqual([await says('After', first), listed().keyByHand, keysPut], [null, true, []]);
      }
      const next = await after(first, ann, 'k2');
      await arrive(scene(kind, [ME, AGENT], next.fields));
      assert.deepEqual([await says('Later', next), listed().keyByHand], ['Later', false]);
    });

    test(`a ${kind} keeps its key while people join, also someone who left before (K-361)`, async () => {
      storesKeys = true;
      const lastMessage = await writes(ann, first);
      changes = scene(kind, [ME, AGENT], { lastMessage });
      await openTab();
      await arrive(withAll({ lastMessage }));
      assert.equal(await says('Welcome', first), 'Welcome');
      changes = scene(kind, [ME, AGENT], { lastMessage, needsNewKey: true });
      void syncNow();
      await until(() => listed().myKey.wrappedBy === ME);
      const made = await myNextKey();
      await arrive(withAll({ ...made.fields, lastMessage }));
      assert.deepEqual([await says('Welcome back', made), listed().keyByHand, keyedFor()], ['Welcome back', false, [[ME, AGENT]]]);
    });

    test(`a ${kind} can go on from any key once someone here makes a new one (K-229)`, async () => {
      storesKeys = true;
      changes = scene(kind, [ME, AGENT]);
      await openTab();
      const theirs = await after(first, mallory, 'k2', newChatKeyBytes());
      await arrive(scene(kind, [ME, AGENT], { ...theirs.fields, needsNewKey: true }));
      assert.deepEqual([listed().keyByHand, keysPut], [true, []]);
      await makeNewKey(CHAT);
      const made = await myNextKey();
      assert.equal(await says('Meet at five', made), 'Meet at five');
      await openTab();
      assert.equal(await says('Meet at six', made), 'Meet at six');
      const next = await after(made, ann, 'k4');
      await arrive(scene(kind, [ME, AGENT], next.fields));
      assert.equal(await says('Meet at seven', next), 'Meet at seven');
    });
  }

  const signInAgain = async () => {
    await sessionExpired();
    await keyring.adopt(ME, mySecrets);
    await openTab();
  };
  const people = (kind: string) => (kind === 'direct' ? [ME, AGENT] : everyone);
  const elsewhere = { projectId: OTHER_TEAM };
  for (const [from, name, to, fields] of [
    ['direct', 'a group', 'group', {}],
    ['direct', "a team's channel", 'channel', {}],
    ['group', 'a direct chat', 'direct', {}],
    ['group', "a team's channel", 'channel', {}],
    ['channel', 'a direct chat', 'direct', {}],
    ['channel', 'a group', 'group', {}],
    ['channel', "another team's channel", 'channel', elsewhere],
  ] as const) {
    test(`a ${from} chat the server now calls ${name} opens, seals and gets no key until it is itself again, also after a new sign-in (K-247)`, async () => {
      const itself = scene(from, people(from), {}, everyone);
      changes = itself;
      await openTab();
      const called = (more = {}) => scene(to, [ME, AGENT], { ...fields, lastMessage: written[0], ...more }, everyone);
      await arrive(called());
      assert.equal(listed().lastMessage.text, '');
      assert.equal(await says('Meet at five', first), null);
      assert.match(store.get().toasts.at(-1).body, /server changed/);
      await assert.rejects(makeNewKey(CHAT), /server changed/);
      await arrive(called({ needsNewKey: true }));
      await assert.rejects(ensureChatKey(CHAT), /server changed/);
      await signInAgain();
      assert.equal(await says('Meet at six', first), null);
      await arrive(itself);
      assert.equal(await says('Meet at seven', first), 'Meet at seven');
      assert.deepEqual(keysPut, []);
    });
  }

  for (const [state, before, fields] of [['no key', {}, noKey], ['a key this page made before keys named their chat', { keyId: 'k1', myKey: myOwnOldKey }, { keyId: 'k1', myKey: myOwnOldKey }]] as const) {
    test(`a direct chat with ${state} gets one only for the two people this device saw in it, also after a new sign-in (K-247)`, async () => {
      changes = scene('direct', [ME, AGENT], before);
      await openTab();
      await arrive(scene('direct', [ME, MALLORY], fields));
      await sendMessage(CHAT, 'Hi', false);
      assert.match(store.get().toasts.at(-1).body, /server changed/);
      await signInAgain();
      await sendMessage(CHAT, 'Hi', false);
      assert.deepEqual(keyedFor(), []);
      await arrive(scene('direct', [AGENT, ME], fields));
      await sendMessage(CHAT, 'Hi', false);
      assert.deepEqual(keyedFor(), [[AGENT, ME]]);
    });
  }

  test('a direct chat gets no key on a device it is new to unless it lists the user (K-247)', async () => {
    changes = scene('direct', [AGENT, MALLORY], noKey);
    await openTab();
    await sendMessage(CHAT, 'Hi', false);
    assert.deepEqual(keyedFor(), []);
  });

  for (const kind of ['direct', 'group'] as const) {
    test(`a ${kind} chat the server puts in a team seals nothing, also on a device it is new to (K-247)`, async () => {
      changes = scene(kind, [ME, AGENT], { projectId: TEAM });
      await openTab();
      assert.equal(await says('Meet at five', first), null);
      await arrive(scene(kind, [ME, AGENT]));
      assert.equal(await says('Meet at six', first), 'Meet at six');
    });
  }

  for (const [name, kind, team, fields, does] of [
    ['its own channel', 'channel', TEAM, {}, 'keys'],
    ['a direct chat in it', 'direct', TEAM, { projectId: TEAM }, 'leaves out'],
    ['a group when it has no id', 'group', undefined, { projectId: undefined }, 'leaves out'],
    ['a group the server now calls its channel', 'group', TEAM, kinds.channel, 'stops at'],
    ["another team's channel", 'channel', TEAM, { projectId: TEAM }, 'stops at'],
  ] as const) {
    test(`changing who is in a team ${does} ${name} (K-247)`, async (t) => {
      const memberIds = [ME, AGENT, MALLORY];
      const inTeam = (seen: ReturnType<typeof scene>) => ({ ...seen, projects: [...seen.projects, { ...seen.projects[0]!, id: team as number }] });
      const asked: Array<{ channelKeys: Array<{ conversationId: number; wrappedKeys: Array<{ userId: number }> }> }> = [];
      const answer = globalThis.fetch;
      t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
        if (!String(input).startsWith(`/api/projects/${team}/members`)) return answer(input, init);
        asked.push(JSON.parse(String(init!.body)));
        return Response.json(scene('channel', memberIds, {}, memberIds).projects[0]);
      });
      changes = inTeam(scene(kind, [ME, AGENT], kind === 'channel' && does === 'stops at' ? elsewhere : {}, memberIds));
      await openTab();
      await arrive(inTeam(scene(kind, [ME, AGENT], fields, memberIds)));
      const work = [addProjectMembers(team, [MALLORY]), removeProjectMember(team, MALLORY)];
      if (does === 'stops at') for (const change of work) await assert.rejects(change, /server changed/);
      else await Promise.all(work);
      const keyed = asked.map(({ channelKeys }) => channelKeys.map((k) => [k.conversationId, k.wrappedKeys.map((w) => w.userId)])).sort();
      assert.deepEqual(keyed, { keys: [[[CHAT, [ME, AGENT]]], [[CHAT, [MALLORY]]]], 'leaves out': [[], []], 'stops at': [] }[does]);
      assert.equal(generalOf(store.get(), team)?.id, does === 'leaves out' ? undefined : CHAT);
    });
  }

  test('no key goes to an id that is not a number (K-247)', async (t) => {
    const as = String(AGENT) as never;
    changes = scene('channel', [ME, AGENT]);
    await openTab();
    const answer = globalThis.fetch;
    const made: string[] = [];
    let id = 99;
    t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
      if (input === '/api/conversations/ids') return Response.json({ id: id++ });
      if (init?.method === 'POST' && /channels|group/.test(String(input))) made.push(String(init.body));
      return answer(input, init);
    });
    await arrive({ ...scene('channel', [ME, AGENT], {}, [ME, as]), users: changed });
    await assert.rejects(createChannel(TEAM, 'parts'), /security code/);
    await arrive({ ...scene('channel', [ME, AGENT]), users: changed.map((u) => (u.id === AGENT ? { ...u, id: as } : u)) });
    await assert.rejects(startGroupChat('Study', [as]), /security code/);
    assert.deepEqual(made, []);
  });

  test('a new chat gets no key when a list called it something else first (K-247)', async (t) => {
    changes = { users, conversations: [chat(PEOPLE, BO)] };
    await openTab();
    const answer = globalThis.fetch;
    const made: string[] = [];
    t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
      if (input === '/api/conversations/group') made.push(String(init!.body));
      if (input !== '/api/conversations/ids') return answer(input, init);
      await arrive(scene('direct', [ME, AGENT], noKey));
      for (const read of ['getTaken', 'getChat'] as const) t.mock.method(keystore, read, async () => undefined);
      return Response.json({ id: CHAT });
    });
    await assert.rejects(startGroupChat('Study', [AGENT, MALLORY]), /server changed/);
    assert.deepEqual(made, []);
  });

  test('a new direct chat opens only when it is with the person the user picked (K-247)', async (t) => {
    changes = { users, conversations: [chat(PEOPLE, BO)] };
    await openTab();
    const answer = globalThis.fetch;
    let opened: object = {};
    let id = 99;
    t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
      if (input === '/api/conversations/ids') return Response.json({ id: id++ });
      return input === '/api/conversations/direct' ? Response.json(opened) : answer(input, init);
    });
    for (const answered of [scene('direct', [ME, MALLORY]), scene('group', everyone)]) {
      opened = answered.conversations[0]!;
      await assert.rejects(startDirectChat(AGENT), /server changed/);
      assert.equal(listed(), undefined);
    }
  });

  test('a direct chat this page makes stays one with the person the user picked (K-247)', async (t) => {
    changes = { users, conversations: [chat(PEOPLE, BO)] };
    await openTab();
    const answer = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
      if (input === '/api/conversations/ids') return Response.json({ id: CHAT });
      return input === '/api/conversations/direct' ? Response.json(scene('group', everyone, noKey).conversations[0]) : answer(input, init);
    });
    await assert.rejects(startDirectChat(AGENT), /server changed/);
    await arrive(scene('group', everyone, noKey));
    await assert.rejects(ensureChatKey(CHAT), /server changed/);
    await arrive(scene('direct', [ME, AGENT], noKey));
    assert.equal(listed().refused, false);
  });

  test("a new team's first chat stays a channel, and of the team it is first listed in, also after a lost answer and a new sign-in (K-247)", async (t) => {
    changes = { users, conversations: [chat(PEOPLE, BO)] };
    await openTab();
    const answer = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
      if (input === '/api/conversations/ids') return Response.json({ id: CHAT });
      return input === '/api/projects' ? Response.json({ error: 'Try again.' }, { status: 500 }) : answer(input, init);
    });
    await assert.rejects(createProject('Thesis', [AGENT, MALLORY]));
    await signInAgain();
    for (const [kind, fields, refused] of [['direct', {}, true], ['group', {}, true], ['channel', { projectId: null }, true], ['channel', {}, false], ['channel', elsewhere, true], ['channel', {}, false]] as const) {
      const seen = scene(kind, people(kind), { ...noKey, ...fields }, everyone);
      seen.projects.push({ ...seen.projects[0]!, id: null as never });
      await arrive(seen);
      assert.equal(listed().refused, refused);
    }
  });

  const NEW_TEAM = 9;
  const teamOf = (id: number, others = [AGENT]) => ({ id, name: 'Thesis', ownerId: ME, createdAt: 0, memberIds: [ME, ...others] });
  const listing = (projects: Array<ReturnType<typeof teamOf>>, made: object[] = []) => ({ users, projects, conversations: [...made, chat(PEOPLE, BO)] });
  const madeWith = ({ conversationId, keyId, wrappedKeys }: FirstChatKeyInput, fields: object) =>
    chat(conversationId, AGENT, { ...fields, keyId, myKey: { wrappedBy: ME, ...wrappedKeys.find((k) => k.userId === ME)! }, members: wrappedKeys.map(({ userId }) => ({ userId })) });
  const make = {
    direct: ([other]: readonly number[]) => startDirectChat(other),
    group: (others: readonly number[]) => startGroupChat('Study', [...others]),
    channel: () => createChannel(TEAM, 'parts'),
    team: (others: readonly number[]) => createProject('Thesis', [...others]),
  };
  function answerNewChats(t: TestContext, ids: number[], made: (key: FirstChatKeyInput) => { project?: object; channel: object } | Promise<{ project?: object; channel: object }>) {
    const answer = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
      if (input === '/api/conversations/ids') return Response.json({ id: ids.shift() });
      if (!/\/(group|direct|channels|projects)$/.test(String(input))) return answer(input, init);
      const answered = await made(JSON.parse(String(init!.body)).key);
      return Response.json(input === '/api/projects' ? answered : answered.channel);
    });
  }

  let tabs = 0;
  async function secondTab() {
    const tab: typeof keyring = (await import(`${clientKeyring}?${++tabs}`)).keyring;
    await tab.load(ME);
    await tab.checkKeys(users);
    return { sees: ({ conversations, projects }: Pick<Scene, 'conversations' | 'projects'>) => tab.noteMembers(conversations, projects, (id: number) => users.find((u) => u.id === id)?.keys) };
  }

  for (const kind of ['group', 'channel', 'team'] as const) {
    test(`a new ${kind} opens only as the chat this page made the key for (K-283)`, async (t) => {
      changes = listing([teamOf(TEAM)]);
      await openTab();
      const { projects, conversations } = store.get();
      answerNewChats(t, [99], () => ({ project: teamOf(OTHER_TEAM), channel: scene(kind === 'group' ? 'group' : 'channel', everyone, kind === 'group' ? {} : elsewhere).conversations[0]! }));
      await assert.rejects(make[kind]([AGENT]), /server changed/);
      assert.deepEqual([store.get().projects, store.get().conversations], [projects, conversations]);
    });
  }

  for (const [source, id] of [['its answer', TEAM], ['a list', TEAM], ['a list, which gave its id as text before,', String(TEAM) as never]] as const) {
    test(`a new team's first chat seals nothing when ${source} puts it in a team this page knew before it made the key, also after a new sign-in (K-283)`, async (t) => {
      changes = listing([teamOf(id)]);
      await openTab();
      changes = listing([]);
      await settled();
      let key!: FirstChatKeyInput;
      answerNewChats(t, [CHAT], (sent) => {
        key = sent;
        if (source !== 'its answer') throw new Error('The answer was lost.');
        return { project: teamOf(TEAM), channel: madeWith(key, kinds.channel) };
      });
      const making = make.team([AGENT]);
      if (source === 'its answer') await making;
      else await assert.rejects(making, /Cannot reach/);
      const sealsNothing = async () => {
        assert.equal(await says('Meet at five', first), null);
        assert.deepEqual(posted, []);
        assert.match(store.get().toasts.at(-1).body, /server changed/);
      };
      if (source === 'its answer') await sealsNothing();
      changes = listing([teamOf(TEAM)], [madeWith(key, kinds.channel)]);
      await settled();
      await sealsNothing();
      await signInAgain();
      await sealsNothing();
      changes = listing([teamOf(TEAM), teamOf(NEW_TEAM)], [madeWith(key, { ...kinds.channel, projectId: NEW_TEAM })]);
      await settled();
      assert.equal(await says('Meet at six', await myNextKey()), 'Meet at six');
    });
  }

  for (const [kind, others] of [['direct', [AGENT]], ['group', [AGENT, MALLORY]], ['channel', []], ['channel', [AGENT]], ['team', []], ['team', [AGENT, MALLORY]]] as const) {
    for (const when of ['at once', 'after a check-in that brings it', 'after a second tab saw it', 'late, after a check-in and a second tab saw it', 'at a second try'] as const) {
      test(`a new ${kind} with ${others.length} others opens and sends when its answer comes ${when} (K-283)`, async (t) => {
        changes = listing([teamOf(TEAM, [...others])]);
        await openTab();
        const tab = await secondTab();
        const refused: boolean[] = [];
        let nextTeam = NEW_TEAM;
        answerNewChats(t, when === 'at a second try' ? [98, CHAT] : [CHAT], async (key) => {
          const project = teamOf(kind === 'team' ? nextTeam++ : TEAM, [...others]);
          const channel = madeWith(key, kind === 'direct' || kind === 'group' ? kinds[kind] : { ...kinds.channel, projectId: project.id });
          const { projects, conversations } = world();
          changes = { users, projects: [...projects.filter((p: { id: number }) => p.id !== project.id), project], conversations: [channel, ...conversations] };
          if (key.conversationId !== CHAT) throw new Error('The answer was lost.');
          if (/check-in/.test(when)) {
            await settled();
            refused.push(listed().refused);
          }
          if (/tab/.test(when)) refused.push((await tab.sees(world()))[0].refused);
          return { project, channel };
        });
        if (when === 'at a second try') await assert.rejects(make[kind](others), /Cannot reach/);
        const seal = when.startsWith('late') ? holdNextSeal(t) : null;
        const making = make[kind](others);
        if (seal) {
          await seal.reached;
          changes = { ...changes, conversations: world().conversations.map((c) => ({ ...c, updatedAt: 1 })) };
          await settled();
          await tab.sees(world());
          seal.on();
        }
        assert.equal(await making, CHAT);
        assert.deepEqual(refused, (when.match(/check-in|tab/g) ?? []).map(() => false));
        await settled();
        assert.equal(await says('Meet at five', await myNextKey()), 'Meet at five');
        assert.equal(listed().keyByHand ?? false, false);
      });
    }
  }

  for (const kind of ['direct', 'group', 'channel', 'team'] as const) {
    const other = kind === 'direct' ? ann : mallory;
    for (const [name, where, maker] of [['in this tab', 'here', other], ['in a second tab', 'there', other], ['beside another device of the account', 'here', self]] as const) {
      test(`a new ${kind} chat takes only the key this page makes, ${name} (K-309)`, async (t) => {
        const others = kind === 'direct' ? [AGENT] : [AGENT, MALLORY];
        const project = teamOf(kind === 'team' ? NEW_TEAM : TEAM, others);
        const fields = { ...(kind === 'team' ? { ...kinds.channel, projectId: NEW_TEAM } : kinds[kind]), members: [ME, ...others].map((userId) => ({ userId })) };
        const theirs = chat(CHAT, AGENT, { ...fields, ...(await after(firstOf(kind === 'direct' ? kind : 'group'), maker, 'k2')).fields, keyLinks: [] });
        const lists = (made: object, updatedAt: number) => listing([project], [{ ...made, updatedAt }]) as Scene;
        changes = listing(kind === 'channel' ? [project] : []);
        await openTab();
        const tab = await secondTab();
        let mine!: object;
        answerNewChats(t, [CHAT], (key) => ({ project, channel: (mine = madeWith(key, fields)) }));
        const seal = holdNextSeal(t);
        const making = make[kind]([AGENT]);
        await seal.reached;
        if (where === 'here') await arrive(lists(theirs, 1));
        else await tab.sees(lists(theirs, 1));
        seal.on();
        assert.equal(await making, CHAT);
        await arrive(lists(theirs, 2));
        await says('Meet at five', first);
        assert.deepEqual(posted, []);
        await arrive(lists(mine, 3));
        assert.equal(await says('Meet at six', await myNextKey()), 'Meet at six');
      });
    }
  }

  test('a new chat gets no key under an id that is not a whole number, and the others go on (K-283)', async (t) => {
    changes = listing([teamOf(TEAM)]);
    await openTab();
    let made = 0;
    answerNewChats(t, Array(3).fill(`${CHAT}:chat`), (key) => (made++, { project: teamOf(NEW_TEAM), channel: madeWith(key, kinds.group) }));
    for (const kind of ['group', 'channel', 'team'] as const) await assert.rejects(make[kind]([AGENT]), /server changed/);
    assert.equal(made, 0);
    await arrive(scene('group', [ME, AGENT]));
    assert.equal(await says('Meet at five', first), 'Meet at five');
  });

  test('a new channel gets no key in a team whose id is not a whole number (K-283)', async (t) => {
    let made = 0;
    answerNewChats(t, [99, 98, 97], (key) => (made++, { channel: madeWith(key, kinds.channel) }));
    for (const id of [undefined, null, String(OTHER_TEAM)] as never[]) {
      changes = listing([teamOf(TEAM), teamOf(id)]);
      await openTab();
      await assert.rejects(createChannel(id, 'parts'), /Team not found/);
    }
    assert.equal(made, 0);
  });

  test('a chat whose record this version cannot read stays refused, and the others go on (K-283)', async () => {
    disk.set(`taken:${ME}:${CHAT}:chat`, {});
    changes = scene('channel', [ME, AGENT]);
    await openTab();
    assert.deepEqual([CHAT, PEOPLE].map((id) => store.get().conversations[id].refused), [true, false]);
  });

  for (const [state, seen] of [['have already', false], ['made at the same moment, which a check-in brought first', true]] as const) {
    test(`a new direct chat opens as the one the two people ${state} (K-283)`, async (t) => {
      changes = listing([]);
      await openTab();
      const theirs = scene('direct', [ME, AGENT]);
      answerNewChats(t, [99], async () => {
        if (seen) await arrive(theirs);
        return { channel: theirs.conversations[0]! };
      });
      assert.equal(await startDirectChat(AGENT), CHAT);
      assert.equal(await says('Meet at five', first), 'Meet at five');
    });
  }

  for (const [name, fields] of [['its own id', { id: String(CHAT) }], ["a member's id", { members: [{ userId: ME }, { userId: String(AGENT) }] }]] as const) {
    test(`a chat that gives ${name} as text gets no key (K-247)`, async () => {
      const mine = { myKey: await copyFrom({ id: ME, identity: await importIdentity(mySecrets) }, raw, 'k1') };
      changes = scene('group', [ME, AGENT], mine);
      await openTab();
      await arrive(scene('group', [ME, AGENT], { ...mine, needsNewKey: true, ...fields }));
      await assert.rejects(ensureChatKey(CHAT), /server changed/);
      assert.deepEqual(keyedFor(), []);
    });
  }

  test('after a sign-out the device keeps the kind and team of each chat, and the two account ids of a direct one (K-247)', async () => {
    const seen = scene('direct', [AGENT, ME]);
    seen.conversations[1] = chat(PEOPLE, BO, { ...kinds.channel, members: [{ userId: ME }, { userId: AGENT }] });
    changes = seen;
    await openTab();
    await sessionExpired();
    assert.deepEqual([CHAT, PEOPLE].map((id) => disk.get(`taken:${ME}:${id}:chat`)), [JSON.stringify(['direct', null, ME, AGENT]), JSON.stringify(['channel', TEAM])]);
  });

  for (const kind of ['direct', 'group', 'channel'] as const) {
    test(`a ${kind} chat goes on with no click on a device that kept only the records of D-277 and D-303 (K-247)`, async () => {
      changes = scene(kind, people(kind), {}, everyone);
      await openTab();
      disk.delete(`taken:${ME}:${CHAT}:chat`);
      await signInAgain();
      assert.equal(await says('Meet at five', first), 'Meet at five');
      const next = await after(firstOf(kind), ann, 'k2');
      await arrive(scene(kind, people(kind), next.fields, everyone));
      assert.equal(await says('Meet at six', next), 'Meet at six');
      assert.deepEqual([listed().keyByHand ?? false, keysPut], [false, []]);
    });
  }

  test('a device that kept only the records of D-277 refuses its group as a direct chat, and goes on once it is a group again (K-247)', async () => {
    changes = scene('group', [ME, AGENT]);
    await openTab();
    disk.delete(`taken:${ME}:${CHAT}:chat`);
    changes = scene('direct', [ME, AGENT]);
    await signInAgain();
    assert.equal(await says('Meet at five', first), null);
    await arrive(scene('group', [ME, AGENT]));
    assert.equal(await says('Meet at six', first), 'Meet at six');
  });

  for (const [name, kind, team, path, act] of [
    ['a new channel', 'channel', [ME, AGENT], `/api/projects/${TEAM}/channels`, () => createChannel(TEAM, 'parts')],
    ['removing someone from a team', 'channel', [ME, AGENT, BO], `/api/projects/${TEAM}/members/${BO}`, () => removeProjectMember(TEAM, BO)],
    ['removing someone from a group', 'group', [ME, AGENT, BO], `/api/conversations/${CHAT}/members/${BO}`, () => removeGroupMember(CHAT, BO)],
  ] as const) {
    test(`${name} makes keys for the people who were listed when the user asked for it (K-201)`, async (t) => {
      const answer = globalThis.fetch;
      const keyed: number[][] = [];
      let reserved = 98;
      t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
        if (input === '/api/conversations/ids') return Response.json({ id: ++reserved });
        if (input !== path) return answer(input, init);
        const { key, channelKeys } = JSON.parse(String(init!.body)) as { key?: FirstChatKeyInput; channelKeys?: RotatedKeyInput[] };
        keyed.push((key ?? channelKeys![0]!).wrappedKeys.map((k) => k.userId));
        if (keyed.length === 1) changes = scene(kind, [...team, ...joins], {}, [...team, ...joins]);
        return Response.json({ error: 'Stale.', code: kind === 'group' ? 'stale_group' : 'stale_project' }, { status: 409 });
      });
      let joins: number[] = [];
      for (const [someone, message] of [[[], 'Stale.'], [[MALLORY], 'Someone was added just now. Check who is listed, then try again.']] as const) {
        joins = [...someone];
        keyed.length = 0;
        changes = scene(kind, [...team], {}, [...team]);
        await openTab();
        await assert.rejects(act(), { message });
        assert.deepEqual(keyed, someone.length ? [[ME, AGENT]] : [[ME, AGENT], [ME, AGENT]]);
      }
    });
  }

  type Scene = ReturnType<typeof scene>;
  type Copy = WrappedKeyInput & { keyId: string; chat: number };
  const mine = { myKey: myOwnKey };
  type Way = [name: string, seen: Scene, act: () => Promise<unknown>];
  const newChats: Way[] = [
    ['a new direct chat', scene('group', [ME, AGENT]), () => startDirectChat(AGENT)],
    ['a new group', scene('group', [ME, AGENT]), () => startGroupChat('Study', [AGENT])],
    ['a new team', scene('group', [ME, AGENT]), () => createProject('Thesis', [AGENT])],
    ['a new channel', scene('channel', [ME, AGENT], mine), () => createChannel(TEAM, 'parts')],
  ];
  const ways: Way[] = [
    ...newChats,
    ['a message in a direct chat with no key', scene('direct', [ME, AGENT], noKey), () => ensureChatKey(CHAT)],
    ['joining a group', scene('group', [ME, MALLORY], mine), () => addGroupMembers(CHAT, [AGENT])],
    ['joining a team', scene('channel', [ME, MALLORY], mine, [ME, MALLORY]), () => addProjectMembers(TEAM, [AGENT])],
    ['someone leaving a group', scene('group', everyone, mine), () => removeGroupMember(CHAT, MALLORY)],
    ['someone leaving a team', scene('channel', everyone, mine, everyone), () => removeProjectMember(TEAM, MALLORY)],
    ['a new key by hand', scene('group', [ME, AGENT], mine), () => makeNewKey(CHAT)],
  ];
  function serve(t: TestContext, answers: Record<string, (body: { stamp: string } | null) => Promise<Response> | Response | undefined> = {}) {
    const answer = globalThis.fetch;
    const copies: Copy[] = [];
    t.mock.method(globalThis, 'fetch', async (...[input, init]: Parameters<typeof fetch>) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      const chat = Number(/conversations\/(\d+)/.exec(String(input))?.[1]);
      for (const key of [body, body?.key, ...(body?.channelKeys ?? [])]) for (const copy of key?.wrappedKeys ?? []) copies.push({ ...copy, keyId: key.keyId, chat: key.conversationId ?? chat });
      return (await answers[String(input)]?.(body)) ?? (input === '/api/conversations/ids' ? Response.json({ id: 99 }) : answer(input, init));
    });
    const opens = (copy: Copy, identity: Identity) => openChatKeyBytes(copy, { id: AGENT, identity }, { id: ME, dh: mySecrets.publicKeys.dh }, copy.keyId, copy.chat).then(() => true, () => false);
    return async () => {
      const theirs = copies.filter((copy) => copy.userId === AGENT);
      const count = async (identity: Identity) => (await Promise.all(theirs.map((copy) => opens(copy, identity)))).filter(Boolean).length;
      return { pinned: await count(agent), changed: await count(mallory.identity) };
    };
  }
  const synced = (seen: Scene) => Response.json({ ...world(), ...seen, changed: true, stamp: 'next', messages: [], more: false });
  async function dropAnswer(t: TestContext, seen: Scene) {
    let answers = 0;
    const read = serve(t, { '/api/sync': (body) => (answers++ ? Response.json({ changed: false, stamp: body!.stamp, cursor: 0 }) : synced(seen)) });
    const answer = syncNow();
    actions.setMuted(PEOPLE, true);
    await answer;
    return read;
  }
  const marks = () => [store.get().keyWarnings, store.get().verified].map((ids) => Object.keys(ids).map(Number));

  for (const [name, seen, act] of ways) {
    test(`${name} gives no key to keys that are not the pinned ones (K-255)`, async (t) => {
      changes = seen;
      await openTab();
      await arrive({ ...seen, users: changed });
      const read = await dropAnswer(t, seen);
      const failed = await act().then(() => null, (err: Error) => err.message);
      assert.deepEqual(await read(), { pinned: 0, changed: 0 });
      assert.match(failed!, /security code/);
      assert.deepEqual(marks(), [[AGENT], []]);
    });

    for (const [when, start] of [
      ['someone whose keys never changed', async () => {}],
      ['someone this device never saw', async () => {
        disk.delete('pins');
        await signInAgain();
      }],
      ['someone after a new sign-in', signInAgain],
      ['someone after an edit during a check-in', (t: TestContext) => dropAnswer(t, seen)],
    ] as const) {
      test(`${name} still gives a key to ${when} (K-255)`, async (t) => {
        changes = seen;
        await openTab();
        const read = (await start(t)) ?? serve(t);
        await act().catch(noop);
        assert.deepEqual(await read(), { pinned: 1, changed: 0 });
        assert.deepEqual(marks(), [[], []]);
      });
    }

    test(`${name} gives a key to someone's new keys once the user checked their code (K-255)`, async (t) => {
      changes = seen;
      await openTab();
      await arrive({ ...seen, users: changed });
      assert.deepEqual(marks(), [[AGENT], []]);
      await verifyKeys(store.get().users[AGENT]);
      assert.deepEqual(marks(), [[], [AGENT]]);
      const read = serve(t);
      await act().catch(noop);
      assert.deepEqual(await read(), { pinned: 0, changed: 1 });
    });
  }

  for (const [name, seen, act] of newChats) {
    test(`${name} compares the keys it is about to wrap for with the pinned ones (K-255)`, async (t) => {
      changes = seen;
      await openTab();
      await arrive({ ...seen, users: changed });
      const { opened, open } = gate();
      const read = serve(t, { '/api/conversations/ids': () => opened.then(() => Response.json({ id: 99 })) });
      const failed = act().then(() => null, (err: Error) => err.message);
      await arrive(seen);
      assert.deepEqual(marks(), [[], []]);
      open();
      assert.match((await failed)!, /security code/);
      assert.deepEqual(await read(), { pinned: 0, changed: 0 });
    });
  }

  async function overlap(t: TestContext, before: Scene, listed: Scene, act: () => Promise<unknown>) {
    changes = before;
    await openTab();
    const late = gate();
    const read = serve(t, {
      '/api/sync': () => late.opened.then(() => synced(before)),
      [`/api/conversations/${CHAT}/messages`]: (body) => (body ? Response.json({ error: 'Stale.', code: 'stale_key' }, { status: 409 }) : undefined),
      [`/api/conversations/${CHAT}/members/${MALLORY}`]: () => Response.json({ error: 'Stale.', code: 'stale_group' }, { status: 409 }),
    });
    const checkIn = syncNow();
    answerStart = () => Response.json({ me: person(ME, mySecrets.publicKeys), stamp: 'start', urgent: [], ...world(), ...listed, users: changed });
    const { noteMembers } = keyring;
    let first = true;
    t.mock.method(keyring, 'noteMembers', async (...args: unknown[]) => {
      if (first) {
        first = false;
        late.open();
        await checkIn;
      }
      return noteMembers(...args);
    });
    await act();
    return read;
  }

  test('a send that loads the page again gives no key to keys that are not the pinned ones (K-255)', async (t) => {
    const read = await overlap(t, scene('direct', [ME, AGENT]), scene('direct', [ME, AGENT], noKey), () => sendMessage(CHAT, 'Hi', false));
    assert.deepEqual(await read(), { pinned: 0, changed: 0 });
    assert.match(store.get().toasts.at(-1).body, /security code/);
    assert.deepEqual(marks(), [[AGENT], []]);
  });

  test('a list that loads again makes no next key by itself for keys that are not the pinned ones (K-255)', async (t) => {
    server = [await writes(ann, first)];
    const read = await overlap(t, scene('group', everyone, mine), scene('group', [ME, AGENT], { ...mine, needsNewKey: true }), () => removeGroupMember(CHAT, MALLORY));
    const failed = await ensureChatKey(CHAT).then(() => null, (err: Error) => err.message);
    assert.deepEqual(await read(), { pinned: 1, changed: 0 }, 'only the request the server refused held a copy');
    assert.match(failed!, /security code/);
  });

  for (const kind of ['direct', 'group'] as const) {
    test(`a ${kind} chat takes no first key from keys that are not the pinned ones (K-255)`, async (t) => {
      const seen = scene(kind, [ME, AGENT], noKey);
      changes = seen;
      await openTab();
      const theirs = await after(firstOf(kind), { id: AGENT, identity: mallory.identity }, 'k2');
      const keyed = scene(kind, [ME, AGENT], { ...theirs.fields, keyLinks: [] });
      await arrive({ ...keyed, users: changed });
      await dropAnswer(t, seen);
      assert.equal(await says('Meet at five', theirs), null);
      assert.match(store.get().toasts.at(-1).body, /security code/);
    });
  }

  test('a message signed with keys that are not the pinned ones stays unreadable (K-255)', async (t) => {
    const seen = scene('group', everyone, mine);
    [changes, failAt] = [seen, 1];
    await openTab();
    await verifyKeys(users[1]);
    await arrive({ ...seen, users: changed });
    await dropAnswer(t, seen);
    const meta = { conversationId: CHAT, senderId: AGENT, urgent: false, clientId: 'f1' };
    server = [{ ...meta, id: 3000, kind: 'message', body: '', createdAt: START, envelope: await encryptMessage(chatKey, 'k1', mallory.identity.signPrivate, meta, 'Meet at six') }];
    failAt = Infinity;
    await loadChat(CHAT);
    assert.deepEqual(shown(), [{ id: 3000, text: '' }]);
    assert.deepEqual(marks(), [[AGENT], []]);
  });

  test('a check of a code while a check-in is on its way ends the warning for good (K-255)', async (t) => {
    const seen = { ...scene('direct', [ME, AGENT]), users: changed };
    changes = scene('direct', [ME, AGENT]);
    await openTab();
    await arrive(seen);
    const { opened, open } = gate();
    serve(t, { '/api/sync': (body) => (body!.stamp === 'next' ? Response.json({ changed: false, stamp: 'next', cursor: 0 }) : opened.then(() => synced(seen))) });
    const { noteMembers } = keyring;
    t.mock.method(keyring, 'noteMembers', async (...args: unknown[]) => {
      const noted = await noteMembers(...args);
      if (store.get().keyWarnings[AGENT]) await trustKeys(store.get().users[AGENT]);
      return noted;
    });
    const checkIn = syncNow();
    open();
    await checkIn;
    await syncNow();
    assert.deepEqual(marks(), [[], []]);
  });

  for (const [name, end] of [['a sign-out', signOut], ['an expired session', sessionExpired], ['a deleted account', deleteAccount]] as const) {
    test(`${name} during a check-in leaves every key pin on the device, so changed keys still warn after a new sign-in (K-267)`, async (t) => {
      const seen = scene('direct', [ME, AGENT]);
      changes = { ...seen, users: users.filter((u) => u.id !== MALLORY) };
      await openTab();
      changes = seen;
      const digest = crypto.subtle.digest.bind(crypto.subtle);
      const [asked, held] = [gate(), gate()];
      t.mock.method(crypto.subtle, 'digest', (...args: Parameters<typeof digest>) => (asked.open(), held.opened.then(() => digest(...args))));
      const checkIn = syncNow();
      await asked.opened;
      Object.assign(navigator, { sendBeacon: noop });
      await end();
      held.open();
      await checkIn;
      t.mock.restoreAll();
      changes = { ...seen, users: changed };
      await keyring.adopt(ME, mySecrets);
      await openTab();
      assert.deepEqual(marks(), [[AGENT], []]);
    });
  }
});
