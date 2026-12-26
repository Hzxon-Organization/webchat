import { local } from './fakeBrowser.ts';
import { rows } from './fakeDisk.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, test, type TestContext } from 'node:test';
import { BroadcastChannel } from 'node:worker_threads';
import * as React from 'react';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { LIMITS } from '../shared/types.ts';
import { createTestApp } from './database.ts';
import { holdNextSeal } from './holdNextSeal.ts';

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const { search } = new URL(context.parentURL ?? 'file:///');
    return search.startsWith('?tab=') && /\/client\/src\/.*\.tsx?$/.test(found.url) ? { ...found, url: found.url + search } : found;
  },
  load(url, context, next) {
    const loaded = next(url, context);
    if (url.includes('/client/src/push.ts')) return { ...loaded, source: `import.meta.env = {};${loaded.source}` };
    return url.includes('/client/src/App.tsx') ? { ...loaded, source: `${loaded.source}\nexport { begin };` } : loaded;
  },
});

const noop = () => undefined;
let subscription: { endpoint: string } | null = null;
let pushes = 0;
const pushManager = {
  getSubscription: async () => subscription,
  subscribe: async () => {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${process.pid}-${++pushes}`;
    const keys = { p256dh: crypto.createECDH('prime256v1').generateKeys('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
    return (subscription = { endpoint, toJSON: () => ({ endpoint, keys }), unsubscribe: async () => ((subscription = null), true) } as { endpoint: string });
  },
};
const registration = { pushManager };
Object.assign((globalThis as unknown as { document: object }).document, { getElementById: () => null });
Object.assign(navigator, { sendBeacon: () => true, serviceWorker: Object.assign(new EventTarget(), { register: async () => registration, getRegistration: async () => registration, ready: registration }) });
let reloads = 0;
let device = 1;
class ChannelHere extends BroadcastChannel {
  constructor(name: string) {
    super(`${name}:${device}`);
  }
}
Object.assign(globalThis, { React, BroadcastChannel: ChannelHere, location: { search: '', pathname: '/', reload: () => (reloads++, 'reloaded') }, PushManager: noop, Notification: { permission: 'granted' } });

let again: (() => void) | undefined;
const { setTimeout } = globalThis;
Object.assign(globalThis, { setTimeout: (work: () => void, ...rest: unknown[]) => (String(work).includes('finishSignOut') ? void (again = work) : setTimeout(work, ...(rest as []))) });

type Cut = 'gone' | 'error' | 'silent';
let cut: (path: string) => Cut | undefined = noop;
let asked: string[] = [];
let busy = 0;
let base = '';
const cookies = new Map<string, string>();
const realFetch = globalThis.fetch;

async function send(path: string, init: RequestInit = {}) {
  const res = await realFetch(base + path, { ...init, headers: { ...(init.headers as object), cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') } });
  for (const line of res.headers.getSetCookie()) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
    if (value) cookies.set(name!, value);
    else cookies.delete(name!);
  }
  return res;
}

globalThis.fetch = async (input, init) => {
  const path = String(input);
  asked.push(`${init?.method ?? 'GET'} ${path}${init?.keepalive ? ', which outlives the page' : ''}`);
  const how = cut(path);
  if (how === 'gone') throw new TypeError('Failed to fetch');
  if (how === 'error') return Response.json({ error: 'Something went wrong.' }, { status: 500 });
  if (how === 'silent') return new Promise<never>(noop);
  busy++;
  return send(path, init).finally(() => busy--);
};

const tick = () => new Promise((resolve) => setImmediate(resolve));
const quiet = async () => {
  for (let calm = 0; calm < 20; await tick()) calm = busy === 0 ? calm + 1 : 0;
};
const until = async (done: () => unknown) => {
  for (const end = Date.now() + 5000; !(await done()); await tick()) assert.ok(Date.now() < end, 'It never came.');
};

let tabs: Array<{ close: () => Promise<unknown> }> = [];
let opened = 0;

async function openTab() {
  const name = ++opened;
  const load = (file: string) => import(`../client/src/${file}?tab=${name}`);
  const [{ begin }, { api }, core, { createProject }, account, { store }, { createBoard }] = await Promise.all(
    ['App.tsx', 'api.ts', 'chat/core.ts', 'chat/members.ts', 'e2ee/account.ts', 'store.ts', 'docs.ts'].map(load),
  );
  let form = false;
  const start = async (): Promise<string> => {
    form = false;
    try {
      const result = await begin(() => (form = true));
      if (result === 'reloaded') return Object.assign(tab, await openTab()).launch();
      return form ? 'sign-in form' : result.status === 'locked' ? `unlock ${result.me.username}` : result.status;
    } catch (error) {
      return (error as Error).message;
    }
  };
  const tab = {
    ...core, createProject, createBoard, store, account, start,
    form: () => form,
    launch: () => (api.bootstrapEarly(), start()),
    signIn: async (username: string) => (await account.signIn(username, PASSWORD), start()),
    close: core.sessionExpired as () => Promise<unknown>,
  };
  tabs.push(tab);
  return tab;
}

const PASSWORD = 'correct horse battery';
let app: WebChatApp;
let server: http.Server;
const filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webchat-files-'));

const session = async () => {
  const res = await send('/api/bootstrap');
  return res.status === 200 ? ((await res.json()) as { me: { username: string } }).me.username : 'none';
};
const pushedTo = async () => (await app.sql.query<{ endpoint: string }>('SELECT endpoint FROM webchat.push_subscriptions')).map((row) => row.endpoint);
const onDevice = () => [...rows.keys()].filter((key) => key !== 'pins' && key !== 'group-members' && !key.startsWith('taken:'));
const calls = () => asked.filter((call) => /logout|unsubscribe|bootstrap|login/.test(call));

async function register(username: string) {
  const tab = await openTab();
  await tab.account.register({ username, displayName: username, password: PASSWORD, inviteCode: 'friends-only' });
  assert.equal(await tab.start(), 'ready');
  return tab;
}

before(async () => {
  const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', FILES_DIR: filesDir, FILES_SECRET: 'signs file addresses' });
  app = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
  server = http.createServer(app.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const username of ['bob', 'dora']) {
    await register(username);
    cookies.clear();
    rows.clear();
  }
  await (await register('alice')).createProject('Team', []);
  await quiet();
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await app.close();
  fs.rmSync(filesDir, { recursive: true, force: true });
});
beforeEach(async () => {
  for (const tab of tabs.splice(0)) await tab.close();
  for (const map of [rows, local, cookies]) map.clear();
  [subscription, cut, again] = [null, noop, undefined];
  await app.sql.query('DELETE FROM webchat.push_subscriptions');
});

async function signedIn() {
  const tab = await openTab();
  assert.equal(await tab.launch(), 'sign-in form');
  assert.equal(await tab.signIn('alice'), 'ready');
  await until(async () => (await pushedTo()).length === 1 && rows.has('start'));
  await quiet();
  const [chat] = Object.keys(tab.store.get().conversations).map(Number);
  tab.saveDraft(chat, 'A draft');
  cut = (path) => (path.endsWith('/messages') ? 'gone' : undefined);
  await tab.sendMessage(chat, 'Not sent', false);
  cut = noop;
  for (const kind of ['identity', 'chat:', 'directory', 'draft:', 'unsent:', 'start']) assert.ok(onDevice().some((key) => key.startsWith(kind)), kind);
  [asked, reloads] = [[], 0];
  return tab;
}

const SIGN_OUT = 'POST /api/auth/logout, which outlives the page';

const launchAnother = async () => {
  const tab = await openTab();
  return Object.assign(tab, { shows: await tab.launch() });
};

async function elsewhere<T>(username: string, work: (tab: Awaited<ReturnType<typeof openTab>>) => Promise<T>) {
  const maps: Array<Map<string, unknown>> = [rows, local, cookies];
  const kept = maps.map((map) => [...map]);
  const subscribed = subscription;
  for (const map of maps) map.clear();
  device++;
  const tab = await openTab();
  await tab.launch();
  await tab.signIn(username);
  await quiet();
  const result = await work(tab);
  await tab.close();
  await quiet();
  maps.forEach((map, i) => {
    map.clear();
    for (const [key, value] of kept[i]!) map.set(key, value);
  });
  device--;
  subscription = subscribed;
  return result;
}

const UNHEARD = [
  ['no network', 'gone', 'Cannot reach the server. Check your connection.'],
  ['an error from the server', 'error', 'Something went wrong.'],
] as const;

describe('A sign-out that the server has not confirmed (K-317)', () => {
  for (const [name, how, message] of UNHEARD) {
    test(`with ${name}, the device is signed out at once, and the next page ends the session before it asks for anything`, async () => {
      const tab = await signedIn();
      cut = () => how;
      await tab.signOut();
      assert.deepEqual([tab.form(), onDevice(), subscription], [true, [], null]);

      for (const [network, kept] of [[cut, 'alice'], [noop, 'none']] as const) {
        [cut, asked, again] = [network, [], undefined];
        const next = await launchAnother();
        assert.deepEqual([next.shows, next.store.get().me], ['sign-in form', null]);
        await until(() => again ?? local.size === 0);
        assert.deepEqual([calls(), await session()], [[SIGN_OUT], kept]);
      }
    });

    test(`with ${name}, the page at the sign-in form ends the session by itself once it can`, async () => {
      const tab = await signedIn();
      cut = () => how;
      const wait = async () => {
        await until(() => again);
        const work = again!;
        again = undefined;
        work();
      };
      await tab.signOut();
      await wait();
      await until(() => again);
      assert.equal(await session(), 'alice');
      cut = noop;
      await wait();
      await until(() => local.size === 0);
      assert.deepEqual([await session(), again], ['none', undefined]);
    });

    for (const username of ['alice', 'bob']) {
      test(`with ${name}, a sign-in as ${username === 'alice' ? 'the same' : 'another'} account waits for the sign-out and then stays`, async () => {
        const tab = await signedIn();
        cut = () => how;
        await tab.signOut();
        cut = (path) => (path.endsWith('/logout') ? how : undefined);
        await assert.rejects(tab.signIn(username), { message });
        assert.deepEqual([await session(), onDevice()], ['alice', []]);

        cut = noop;
        assert.equal(await tab.signIn(username), 'ready');
        assert.equal((await launchAnother()).shows, 'ready');
        assert.deepEqual([await session(), local.size], [username, 0]);
        await until(async () => subscription && (await pushedTo()).includes(subscription.endpoint));
      });
    }

    test(`with ${name}, two open tabs both end`, async () => {
      const first = await signedIn();
      assert.equal((await launchAnother()).shows, 'ready');
      reloads = 0;
      cut = (path) => (path.endsWith('/logout') ? how : undefined);
      await first.signOut();
      await until(() => reloads > 0);
      assert.deepEqual([(await launchAnother()).shows, await session()], ['sign-in form', 'alice']);
      cut = noop;
      assert.deepEqual((await Promise.all([launchAnother(), launchAnother()])).map((tab) => tab.shows), ['sign-in form', 'sign-in form']);
      await until(async () => (await session()) === 'none');
    });
  }

  for (const wiped of [true, false]) {
    test(`a page that closes ${wiped ? 'before the answer' : 'before the device is cleared'} leaves the rest to the next one`, async () => {
      const tab = await signedIn();
      const kept = [...rows];
      cut = () => 'silent';
      void tab.signOut();
      await until(() => calls().length === 1);
      assert.deepEqual([tab.form(), onDevice()], [true, []]);
      await navigator.locks.request('webchat-sign-out', { steal: true }, noop);
      if (!wiped) for (const [key, value] of kept) rows.set(key, value);

      for (const network of ['silent', 'gone', undefined] as const) {
        cut = () => network;
        const next = await launchAnother();
        assert.deepEqual([next.shows, next.store.get().me, onDevice()], ['sign-in form', null, []]);
        if (network === 'silent') await navigator.locks.request('webchat-sign-out', { steal: true }, noop);
      }
      await until(async () => (await session()) === 'none');
      assert.deepEqual(await pushedTo(), []);
    });
  }

  test('a sign-in while the server still answers the sign-out is not ended by that answer', async (t) => {
    const tab = await signedIn();
    const { fetch } = globalThis;
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => (String(args[0]).endsWith('/logout') && (asked.push('held'), await held), fetch(...args)));
    const out = tab.signOut();
    await until(() => asked.includes('held'));
    assert.equal(tab.form(), true);
    const signIn = tab.signIn('alice');
    await until(() => asked.includes('GET /api/config'));
    answer();
    assert.equal(await signIn, 'ready');
    await out;
    assert.deepEqual([calls().slice(0, 2), await session()], [[SIGN_OUT, 'POST /api/auth/login'], 'alice']);
  });

  test('a tab that still shows one account does not end the session of another', async () => {
    const old = await signedIn();
    await (await openTab()).account.signIn('bob', PASSWORD);
    await old.signOut();
    assert.deepEqual([await session(), local.size, subscription !== null], ['bob', 0, true]);
  });
});

describe('Every other end of a session works as before (K-317)', () => {
  test('a sign-out that the server confirms leaves the browser subscribed for the next sign-in', async () => {
    const tab = await signedIn();
    const endpoint = subscription!.endpoint;
    await tab.signOut();
    assert.deepEqual([tab.form(), calls(), await session(), onDevice(), await pushedTo(), subscription?.endpoint, local.size], [true, [SIGN_OUT], 'none', [], [], endpoint, 0]);
    assert.equal(await tab.signIn('alice'), 'ready');
    await until(async () => (await pushedTo()).includes(endpoint));
  });

  test('an expired session owes no sign-out', async () => {
    const tab = await signedIn();
    await app.sql.query('DELETE FROM webchat.sessions');
    await tab.syncNow();
    await until(() => tab.form() && !subscription);
    assert.deepEqual([onDevice(), local.size, asked.some((call) => call.includes('/logout'))], [['had'], 0, false]);
    assert.equal(await tab.signIn('alice'), 'ready');
    await until(async () => (await pushedTo()).length === 1 && subscription);
  });

  test('deleting the account ends it only once the server did', async () => {
    const tab = await register('carol');
    cut = () => 'gone';
    await assert.rejects(tab.deleteAccount(), /Cannot reach the server/);
    assert.deepEqual([tab.form(), onDevice().includes('identity')], [false, true]);
    cut = noop;
    await tab.deleteAccount();
    assert.deepEqual([tab.form(), onDevice(), await session(), local.size], [true, [], 'none', 0]);
    assert.equal(await tab.signIn('alice'), 'ready');
  });
});

describe('A session that ends while chat keys are being opened (K-317)', () => {
  const bobAdds = (userId: number) => elsewhere('bob', (bob) => bob.startGroupChat('Group', [userId]));

  for (const [name, end] of [['a sign-out', 'signOut'], ['an expired session', 'sessionExpired']] as const) {
    for (const work of ['decrypt', 'digest'] as const) {
      test(`${name} leaves no chat key and no public keys on the device, when a check-in was at its first ${work}`, async (t) => {
        const tab = await signedIn();
        await bobAdds(tab.store.get().me.id);
        const { subtle } = globalThis.crypto;
        const real = (subtle[work] as (...args: unknown[]) => Promise<unknown>).bind(subtle);
        let go!: () => void;
        const held = new Promise<void>((resolve) => (go = resolve));
        let reached = false;
        t.mock.method(subtle, work, (...args: unknown[]) => ((reached = true), held.then(() => real(...args))));
        const checkIn = tab.syncNow();
        await until(() => reached);
        await tab[end]();
        const left = end === 'signOut' ? [] : ['had'];
        assert.deepEqual(onDevice(), left);
        go();
        await checkIn;
        await quiet();
        assert.deepEqual(onDevice(), left);
      });
    }
  }
});

describe('A page serves one account (K-323)', () => {
  type Tab = Awaited<ReturnType<typeof openTab>>;
  const idOf = (tab: Tab, username: string): number => (Object.values(tab.store.get().users) as Array<{ id: number; username: string }>).find((u) => u.username === username)!.id;
  const authors = async (table: 'messages' | 'doc_revisions') =>
    (await app.sql.query<{ username: string }>(`SELECT u.username FROM webchat.${table} t JOIN webchat.users u ON u.id = t.${table === 'messages' ? 'sender_id' : 'author_id'} ORDER BY t.id`)).map((row) => row.username);
  const doraReads = (chat: number) =>
    elsewhere('dora', async (tab) => {
      await tab.loadChat(chat);
      const { messages, reactions } = tab.store.get();
      const texts = messages[chat].map((m: { senderId: number; text: string }) => `${m.senderId === idOf(tab, 'alice') ? 'alice' : 'someone else'}: ${m.text}`);
      return reactions[chat] ? [...texts, 'a reaction'] : texts;
    });

  function holdAnswer(t: TestContext, method: string, ending: string, answer?: Response, askLate = false) {
    const { fetch } = globalThis;
    let go!: () => void;
    let reach!: () => void;
    const held = new Promise<void>((resolve) => (go = resolve));
    const reached = new Promise<void>((resolve) => (reach = resolve));
    let holding = true;
    t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
      if (!holding || args[1]?.method !== method || !new URL(String(args[0]), base).pathname.endsWith(ending)) return fetch(...args);
      holding = false;
      const got = answer ?? (askLate ? undefined : await fetch(...args));
      reach();
      await held;
      return got ?? fetch(...args);
    });
    return { reached, on: go };
  }

  async function signOutDuring(tab: Tab, { reached, on }: ReturnType<typeof holdNextSeal>, work: Promise<unknown>, next = 'bob') {
    await reached;
    await tab.signOut();
    assert.equal(await tab.signIn(next), 'ready');
    on();
    await work;
    await quiet();
  }

  async function together() {
    const alice = await openTab();
    await alice.launch();
    await alice.signIn('alice');
    const [bob, dora] = [idOf(alice, 'bob'), idOf(alice, 'dora')];
    const chat: number = await alice.startGroupChat('Together', [bob, dora]);
    const apart: number = await alice.startGroupChat('Without bob', [dora]);
    const channel: number = await alice.createProject('Shared', [bob, dora]);
    const team: number = alice.store.get().conversations[channel].projectId;
    await quiet();
    await app.sql.query('DELETE FROM webchat.messages');
    return { alice, chat, apart, team };
  }

  const file = { blob: new Blob(['A plan']), file: { name: 'plan.txt', type: 'text/plain', size: 6 } };

  for (const next of ['bob', 'alice']) {
    test(`after a sign-out, what still waited to be sent is not sent when ${next} signs in on that page`, async (t) => {
      const { alice, chat } = await together();
      const hold = holdAnswer(t, 'POST', '/messages');
      const sends = [alice.sendMessage(chat, 'First', false), alice.sendMessage(chat, 'Second', false), alice.sendFile(chat, file, false, null)];
      await signOutDuring(alice, hold, Promise.all(sends), next);
      assert.deepEqual([await authors('messages'), alice.store.get().pending, alice.store.get().toasts], [['alice'], {}, []]);
      assert.equal(onDevice().some((key) => key.startsWith('unsent:')), false);
      assert.deepEqual(await doraReads(chat), ['alice: First']);
    });
  }

  test('a send that the server refuses late tells the next account nothing', async (t) => {
    const { alice, chat } = await together();
    const hold = holdAnswer(t, 'POST', '/messages', Response.json({ error: 'Try again.' }, { status: 503 }));
    await signOutDuring(alice, hold, alice.sendMessage(chat, 'First', false));
    assert.deepEqual([alice.store.get().pending, alice.store.get().toasts], [{}, []]);
  });

  test('a file that was uploading is not sent by the next account', async (t) => {
    const { alice, chat } = await together();
    const hold = holdAnswer(t, 'PUT', '/data');
    await signOutDuring(alice, hold, alice.sendFile(chat, file, false, null));
    assert.deepEqual(await authors('messages'), []);
  });

  for (const during of ['its seal', 'its second try under a new key'] as const) {
    test(`a reaction that was at ${during} is not sent by the next account`, async (t) => {
      const { alice, chat } = await together();
      await alice.sendMessage(chat, 'Look', false);
      const [message] = alice.store.get().messages[chat];
      if (during !== 'its seal') await elsewhere('dora', (tab) => tab.makeNewKey(chat));
      const hold = during === 'its seal' ? holdNextSeal(t) : holdAnswer(t, 'POST', '/messages');
      await signOutDuring(alice, hold, alice.react(message, '👍'));
      assert.deepEqual([await authors('messages'), await doraReads(chat)], [['alice'], ['alice: Look']]);
    });
  }

  test('a doc that was being made is not made by the next account', async (t) => {
    const { alice, team } = await together();
    const hold = holdAnswer(t, 'GET', '/bootstrap');
    await signOutDuring(alice, hold, alice.createBoard(team, 'roadmap').catch(noop));
    assert.deepEqual(await authors('doc_revisions'), []);
  });

  test("a new chat key goes to no other account's device or page", async (t) => {
    const { alice, apart } = await together();
    const hold = holdAnswer(t, 'PUT', '/key');
    await signOutDuring(alice, hold, alice.makeNewKey(apart).catch(noop));
    assert.deepEqual([alice.store.get().conversations[apart], onDevice().filter((key) => key.startsWith(`chat:${apart}:`))], [undefined, []]);
  });

  test('a chat keeps a key that everyone can open, when the page that made the next one was signed out', async (t) => {
    const { alice, chat } = await together();
    const hold = holdNextSeal(t);
    await signOutDuring(alice, hold, alice.makeNewKey(chat).catch(noop));
    await elsewhere('dora', (tab) => tab.sendMessage(chat, 'Still works', false));
    assert.deepEqual(await authors('messages'), ['dora']);
  });

  for (const [name, status] of [['brings changes', 200], ['says that the session ended', 401]] as const) {
    test(`a check-in answer that ${name} does not reach the next account`, async (t) => {
      const { alice, apart } = await together();
      await elsewhere('dora', (tab) => tab.sendMessage(apart, 'For alice', false));
      const hold = holdAnswer(t, 'POST', '/sync', status === 401 ? Response.json({ error: 'Sign in first.' }, { status }) : undefined);
      await signOutDuring(alice, hold, alice.syncNow());
      const members = rows.get('group-members') as Record<number, number[]>;
      assert.deepEqual([alice.form(), alice.store.get().me?.username, onDevice().includes('identity'), members[apart] ?? []], [false, 'bob', true, []]);
    });
  }

  test('a second tab saves nothing after a sign-out, and its reload asks nothing', async (t) => {
    const asks = () => {
      const event = new Event('beforeunload', { cancelable: true });
      (globalThis as unknown as EventTarget).dispatchEvent(event);
      return event.defaultPrevented;
    };
    const { alice, chat } = await together();
    const second = await launchAnother();
    await until(() => second.store.get().conversations[chat]);
    const { reached, on } = holdAnswer(t, 'POST', '/messages');
    const send = second.sendMessage(chat, 'On its way', false);
    await reached;
    assert.equal(asks(), true);
    reloads = 0;
    await alice.signOut();
    await until(() => reloads > 0);
    assert.equal(asks(), false);
    second.saveDraft(chat, 'Typed late');
    void second.sendMessage(chat, 'Sent late', false);
    await quiet();
    assert.deepEqual(onDevice().filter((key) => /^(draft|unsent):/.test(key)), []);
    on();
    await send;
    assert.deepEqual(await authors('messages'), ['alice']);
  });

  test('messages in a row, a retry, a send while the page starts and a second tab work as before', async (t) => {
    const { alice, chat } = await together();
    await Promise.all(['One', 'Two', 'Three'].map((text) => alice.sendMessage(chat, text, false)));
    cut = (path) => (path.endsWith('/messages') ? 'gone' : undefined);
    await alice.sendMessage(chat, 'Four', false);
    const failed = alice.store.get().messages[chat].at(-1);
    assert.deepEqual([alice.store.get().pending[failed.clientId], onDevice().includes(`unsent:${failed.clientId}`)], ['failed', true]);
    cut = noop;
    alice.retryMessage(failed);
    await until(() => !onDevice().some((key) => key.startsWith('unsent:')));

    const { reached, on } = holdAnswer(t, 'GET', '/bootstrap');
    const second = await launchAnother();
    await reached;
    const [savedChat] = Object.keys(second.store.get().conversations).map(Number);
    await second.sendMessage(savedChat, 'While it starts', false);
    assert.deepEqual(second.store.get().pending, {});
    on();
    await until(() => second.store.get().conversations[chat]);
    await second.sendMessage(chat, 'Five', false);
    await alice.sendMessage(chat, 'Six', false);
    assert.deepEqual(await doraReads(chat), ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((text) => `alice: ${text}`));
    assert.deepEqual(await authors('messages'), Array(7).fill('alice'));
  });

  test('a first sign-in and an unlock need no reload, and a sign-in after a sign-out takes one', async () => {
    const tab = await openTab();
    await tab.launch();
    const loaded = opened;
    await tab.signIn('alice');
    assert.equal(opened, loaded);
    rows.clear();
    const locked = await launchAnother();
    assert.equal(locked.shows, 'unlock alice');
    await locked.account.unlock({ username: 'alice' }, PASSWORD);
    assert.deepEqual([await locked.start(), opened], ['ready', loaded + 1]);
    await locked.signOut();
    assert.deepEqual([await locked.signIn('bob'), locked.store.get().me.username, opened], ['ready', 'bob', loaded + 2]);
  });

  describe('A message sent while the page starts (K-318)', () => {
    const TOAST = 'A message you wrote was not sent.';
    const kept = () => onDevice().filter((key) => key.startsWith('unsent:')).length;
    const shows = (tab: Tab, chat: number) => {
      const { messages, pending, toasts } = tab.store.get();
      return [messages[chat].map((m: { clientId: string; text: string }) => [m.text, pending[m.clientId]]), toasts.map((toast: { body: string }) => toast.body)];
    };

    const SENT = [[['Meet at five', undefined]], []];
    const NOT_SENT = [[['Meet at five', 'failed']], []];

    function loseAnswers(t: TestContext) {
      const { fetch } = globalThis;
      return t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
        const answer = await fetch(...args);
        if (args[1]?.method === 'POST' && String(args[0]).endsWith('/messages')) throw new TypeError('Failed to fetch');
        return answer;
      });
    }

    async function starting(t: TestContext, askLate = false) {
      const { apart } = await together();
      const { reached, on } = holdAnswer(t, 'GET', '/bootstrap', undefined, askLate);
      const tab = await launchAnother();
      await reached;
      const [chat] = Object.keys(tab.store.get().conversations).map(Number) as [number];
      return { tab, chat, apart, go: () => (on(), started(tab, apart)) };
    }

    const started = async (tab: Tab, apart: number) => {
      const loadsAfterUnsent = () => tab.store.get().historyComplete[apart];
      await until(loadsAfterUnsent);
      await quiet();
    };

    async function reload(apart: number) {
      for (const { name } of (await navigator.locks.query()).held!) if (name!.startsWith('webchat-tab:')) await navigator.locks.request(name!, { steal: true }, noop);
      const tab = await launchAnother();
      await started(tab, apart);
      return tab;
    }

    for (const when of ['before', 'after'] as const) {
      test(`one that fails ${when} the page looks for unsent messages is still there after a reload, and a retry sends it`, async (t) => {
        const { tab, chat, apart, go } = await starting(t);
        const { reached, on } = holdAnswer(t, 'POST', '/messages', Response.json({ error: 'Try again.' }, { status: 503 }));
        const send = tab.sendMessage(chat, 'Meet at five', false);
        await reached;
        if (when === 'after') {
          await go();
          assert.deepEqual([shows(tab, chat), kept()], [[[['Meet at five', 'sending']], []], 1]);
        }
        on();
        await send;
        if (when === 'before') await go();
        assert.deepEqual([shows(tab, chat), kept()], [[[['Meet at five', 'failed']], ['Try again.']], 1]);

        const next = await reload(apart);
        assert.deepEqual([shows(next, chat), kept()], [[[['Meet at five', 'failed']], [TOAST]], 1]);
        next.retryMessage(next.store.get().messages[chat][0]);
        await until(() => kept() === 0);
        assert.deepEqual([shows(next, chat)[0], await authors('messages')], [[['Meet at five', undefined]], ['alice']]);
      });
    }

    test('one that is still on its way then arrives, shows once and leaves the device', async (t) => {
      const { tab, chat, apart, go } = await starting(t);
      const { reached, on } = holdAnswer(t, 'POST', '/messages');
      const send = tab.sendMessage(chat, 'Meet at five', false);
      await reached;
      await go();
      on();
      await send;
      await quiet();
      assert.deepEqual([shows(tab, chat), kept(), await authors('messages')], [[[['Meet at five', undefined]], []], 0, ['alice']]);
      assert.deepEqual(shows(await reload(apart), chat), [[['Meet at five', undefined]], []]);
    });

    test('one that the server stored although the page saw an error does not come back', async (t) => {
      const { tab, chat, apart, go } = await starting(t);
      loseAnswers(t);
      await tab.sendMessage(chat, 'Meet at five', false);
      assert.deepEqual([shows(tab, chat), kept(), await authors('messages')], [[[['Meet at five', 'failed']], []], 1, ['alice']]);
      await go();
      assert.deepEqual([shows(tab, chat), kept()], [[[['Meet at five', undefined]], []], 0]);
      assert.deepEqual(shows(await reload(apart), chat), [[['Meet at five', undefined]], []]);
    });

    describe('One that the server stored counts as sent, whatever the page heard (K-335)', () => {
      for (const when of ['before', 'after'] as const) {
        test(`when the server answers the first load after it, and the error comes ${when} the chat's history`, async (t) => {
          const { tab, chat, apart, go } = await starting(t, true);
          const { reached, on } = holdAnswer(t, 'POST', '/messages');
          loseAnswers(t);
          const send = tab.sendMessage(chat, 'Meet at five', false);
          await reached;
          if (when === 'after') await go();
          on();
          await send;
          if (when === 'before') {
            assert.deepEqual([shows(tab, chat), kept()], [NOT_SENT, 1]);
            await go();
          }
          assert.deepEqual([shows(tab, chat), kept(), await authors('messages')], [SENT, 0, ['alice']]);
          assert.deepEqual(shows(await reload(apart), chat), SENT);
        });
      }

      test('when a check-in brings it before the error', async (t) => {
        const { alice, chat } = await together();
        const { reached, on } = holdAnswer(t, 'POST', '/messages');
        loseAnswers(t);
        const send = alice.sendMessage(chat, 'Meet at five', false);
        await reached;
        await alice.syncNow();
        on();
        await send;
        assert.deepEqual([shows(alice, chat), kept()], [SENT, 0]);
      });

      test('when an older page of the chat brings it', async (t) => {
        const { tab, chat, apart, go } = await starting(t);
        await go();
        const { reached } = holdAnswer(t, 'POST', '/messages');
        void tab.sendMessage(chat, 'Meet at five', false);
        await reached;
        await app.sql.query(
          `INSERT INTO webchat.messages (conversation_id, sender_id, kind, body, envelope, urgent, client_id, created_at)
           SELECT conversation_id, sender_id, kind, body, envelope, urgent, 'copy-' || n, created_at FROM webchat.messages, generate_series(1, $1) n`,
          [LIMITS.pageSize],
        );
        const next = await reload(apart);
        const mark = () => {
          const { messages, pending } = next.store.get();
          return messages[chat].filter((m: { text: string }) => m.text === 'Meet at five').map((m: { id: number; clientId: string }) => [m.id > 0, pending[m.clientId]]);
        };
        assert.deepEqual([mark(), kept()], [[[false, 'failed']], 1]);
        await next.loadOlder(chat);
        await quiet();
        assert.deepEqual([mark(), kept()], [[[true, undefined]], 0]);
      });

      for (const answered of [true, false]) {
        test(`when a retry of it ${answered ? 'is answered' : 'fails too'}, and the server keeps one copy`, async (t) => {
          const { tab, chat, go } = await starting(t, true);
          const lost = loseAnswers(t);
          await tab.sendMessage(chat, 'Meet at five', false);
          lost.mock.restore();
          const { reached, on } = holdAnswer(t, 'POST', '/messages');
          if (!answered) loseAnswers(t);
          tab.retryMessage(tab.store.get().messages[chat][0]);
          await reached;
          await go();
          on();
          await quiet();
          assert.deepEqual([shows(tab, chat), kept(), await authors('messages')], [SENT, 0, ['alice']]);
        });
      }

      test("but not one that it never got, when another person's message has the same client id", async () => {
        const { alice, chat, apart } = await together();
        cut = (path) => (path.endsWith('/messages') ? 'gone' : undefined);
        await alice.sendMessage(chat, 'Meet at five', false);
        cut = noop;
        const { clientId } = alice.store.get().messages[chat][0];
        await elsewhere('bob', (bob) => bob.sendContent(chat, { text: 'From bob' }, false, clientId));
        const mine = (tab: Tab) => {
          const { me, messages, pending } = tab.store.get();
          return messages[chat].map((m: { senderId: number; text: string }) => [m.text, m.senderId === me.id && pending[clientId]]);
        };
        await alice.syncNow();
        assert.deepEqual([mine(alice), kept()], [[['From bob', false], ['Meet at five', 'failed']], 1]);
        assert.deepEqual([mine(await reload(apart)), kept()], [[['From bob', false], ['Meet at five', 'failed']], 1]);
      });
    });

    test('one that a second tab holds stays with that tab until it closes', async (t) => {
      const { tab, chat, apart, go } = await starting(t);
      cut = (path) => (path.endsWith('/messages') ? 'gone' : undefined);
      await tab.sendMessage(chat, 'Meet at five', false);
      await go();
      const second = await launchAnother();
      await started(second, apart);
      assert.deepEqual([shows(tab, chat), shows(second, chat), kept()], [[[['Meet at five', 'failed']], []], [[], []], 1]);
      assert.deepEqual(shows(await reload(apart), chat), [[['Meet at five', 'failed']], [TOAST]]);
    });

    test('one that the person removes meanwhile does not come back', async (t) => {
      const { tab, chat, go } = await starting(t);
      const history = holdAnswer(t, 'GET', '/messages');
      cut = (path) => (path.endsWith('/messages') ? 'gone' : undefined);
      await tab.sendMessage(chat, 'Meet at five', false);
      cut = noop;
      const start = go();
      await history.reached;
      tab.discardMessage(tab.store.get().messages[chat][0]);
      history.on();
      await start;
      assert.deepEqual([shows(tab, chat), kept()], [[[], []], 0]);
    });
  });
});
