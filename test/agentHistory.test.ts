import './fakeBrowser.ts';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createIdentity, encryptMessage, importIdentity, importChatKey, newChatKeyBytes, wrapChatKey } from '../shared/e2ee.ts';
import type { MessageDTO } from '../shared/types.ts';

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
      if (failing.includes(name) && (typeof at === 'string' ? at : at.from)?.startsWith('history:')) throw tx.error;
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
const { loadRest, sessionExpired, startChat, syncNow } = await import(clientCore);
const { keystore } = await import(clientKeystore);
const { keyring } = await import(clientKeyring);
const { store } = await import(clientStore);

const [ME, AGENT, BO, CHAT, PEOPLE] = [1, 2, 3, 30, 31];
const mySecrets = await createIdentity();
const agentSecrets = await createIdentity();
const agent = await importIdentity(agentSecrets);
const raw = newChatKeyBytes();
const chatKey = await importChatKey(raw);
const myKey = { wrappedBy: AGENT, ...(await wrapChatKey(raw, { id: AGENT, identity: agent }, { id: ME, dh: mySecrets.publicKeys.dh }, 'k1', CHAT)) };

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

const world = () => ({
  users: [person(ME, mySecrets.publicKeys), person(AGENT, agentSecrets.publicKeys, ME), person(BO, null)],
  projects: [],
  conversations: [...(withAgent ? [chat(CHAT, AGENT, { keyId: 'k1', myKey })] : []), chat(PEOPLE, BO)],
  docs: [],
  cursor: 0,
});

globalThis.fetch = async (input, init) => {
  const url = new URL(String(input), 'http://localhost');
  if (url.pathname === '/api/bootstrap') return Response.json({ ...world(), me: person(ME, mySecrets.publicKeys), stamp: 's', urgent: [] });
  if (url.pathname === '/api/sync') return Response.json({ ...world(), changed: true, stamp: 's', messages: [], more: false });
  if (url.pathname === '/api/github') return Response.json({ account: null, events: [] });
  if (url.pathname === `/api/conversations/${PEOPLE}/messages`) return Response.json([]);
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
const shown = (): Array<{ id: number; text: string }> => (store.get().messages[CHAT] ?? []).map((m: { id: number; text: string }) => ({ id: m.id, text: m.text }));
const texts = (rows: MessageDTO[]) => rows.map((m) => ({ id: m.id, text: `Secret ${m.id}` }));
const savedKeys = () => [...disk.keys()].filter((key) => key.startsWith('history:'));
const saved = async (): Promise<number[]> => (await keystore.getHistory(ME, CHAT)).map((m: MessageDTO) => m.id);
const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe("The device's copy of an agent chat, in client/src/chat/core.ts (D-267)", () => {
  beforeEach(async () => {
    [withAgent, failAt, failing, hold] = [true, Infinity, [], null];
    await keyring.adopt(ME, mySecrets);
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
