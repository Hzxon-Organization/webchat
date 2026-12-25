import { local } from './fakeBrowser.ts';
import { rows } from './fakeDisk.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import { BroadcastChannel } from 'node:worker_threads';
import * as React from 'react';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { createTestApp } from './database.ts';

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
Object.assign(globalThis, { React, BroadcastChannel, location: { search: '', pathname: '/', reload: () => reloads++ }, PushManager: noop, Notification: { permission: 'granted' } });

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
  const [{ begin }, { api }, core, { createProject }, account, { store }] = await Promise.all(
    ['App.tsx', 'api.ts', 'chat/core.ts', 'chat/members.ts', 'e2ee/account.ts', 'store.ts'].map(load),
  );
  let form = false;
  const start = async (): Promise<string> => {
    form = false;
    try {
      const result = await begin(() => (form = true));
      return form ? 'sign-in form' : result.status === 'locked' ? `unlock ${result.me.username}` : result.status;
    } catch (error) {
      return (error as Error).message;
    }
  };
  const tab = {
    ...core, createProject, store, account, start,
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
  const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0' });
  app = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
  server = http.createServer(app.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await register('bob');
  cookies.clear();
  rows.clear();
  await (await register('alice')).createProject('Team', []);
  await quiet();
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await app.close();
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
  return { ...tab, shows: await tab.launch() };
};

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
    assert.deepEqual([onDevice(), local.size, asked.some((call) => call.includes('/logout'))], [[], 0, false]);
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
  async function bobAdds(userId: number) {
    const maps: Array<Map<string, unknown>> = [rows, local, cookies];
    const kept = maps.map((map) => [...map]);
    const subscribed = subscription;
    for (const map of maps) map.clear();
    const bob = await openTab();
    await bob.launch();
    await bob.signIn('bob');
    await quiet();
    await bob.startGroupChat('Group', [userId]);
    await bob.close();
    await quiet();
    maps.forEach((map, i) => {
      map.clear();
      for (const [key, value] of kept[i]!) map.set(key, value);
    });
    subscription = subscribed;
  }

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
        assert.deepEqual(onDevice(), []);
        go();
        await checkIn;
        await quiet();
        assert.deepEqual(onDevice(), []);
      });
    }
  }
});
