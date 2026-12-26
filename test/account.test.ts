import './fakeBrowser.ts';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import type { UserDTO } from '../shared/types.ts';
import { createTestApp } from './database.ts';

const PASSWORD = 'correct horse battery';
const rows = new Map<string, unknown>();
const sent: string[] = [];
const cookies = new Map<string, { pair: string; path: string }>();
const answers = new Map<string, () => Response>();
const noop = () => undefined;
const realFetch = globalThis.fetch;
let base: string;

Object.assign(globalThis, {
  // PGlite reads the page's address as soon as there is a window.
  location: { pathname: '/' },
  indexedDB: {
    open() {
      const transaction = () => {
        const tx = { oncomplete: noop, objectStore: () => store };
        const answer = (result: unknown) => (queueMicrotask(() => tx.oncomplete()), { result });
        const store = { get: (key: string) => answer(rows.get(key)), put: (value: unknown, key: string) => answer(rows.set(key, value)), delete: () => answer(rows.clear()) };
        return tx;
      };
      const request = { result: { transaction }, onsuccess: noop };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  },
  IDBKeyRange: { upperBound: noop, lowerBound: noop, bound: noop },
  fetch: async (path: string, { method, headers, body }: RequestInit) => {
    sent.push(`${method} ${path} ${body ?? ''}`);
    const answer = answers.get(path);
    if (answer) return answer();
    const cookie = [...cookies.values()].filter((c) => path.startsWith(c.path)).map((c) => c.pair).join('; ');
    const res = await realFetch(base + path, { method, body, headers: { ...headers, cookie } });
    for (const line of res.headers.getSetCookie()) cookies.set(line.split('=')[0]!, { pair: line.split(';')[0]!, path: /path=([^;]+)/i.exec(line)![1]! });
    return res;
  },
});
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;

const clientAccount = '../client/src/e2ee/account.ts';
const { register, signIn, unlock } = (await import(clientAccount)) as {
  register: (input: { username: string; displayName: string; password: string; inviteCode: string }) => Promise<void>;
  signIn: (username: string, password: string) => Promise<void>;
  unlock: (me: Pick<UserDTO, 'username'>, password: string) => Promise<void>;
};

describe('What the page sends when a person types their password (K-146)', () => {
  let app: WebChatApp;
  let server: http.Server;

  before(async () => {
    const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0' });
    app = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
    server = http.createServer(app.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await register({ username: 'alice', displayName: 'Alice', password: PASSWORD, inviteCode: 'friends-only' });
  });

  after(async () => {
    app.endStreams();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await app.close();
  });

  beforeEach(async () => {
    await app.sql.query("UPDATE webchat.users SET auth_version = 2 WHERE username = 'alice'");
    answers.clear();
    await signIn('alice', PASSWORD);
    rows.clear();
    sent.length = 0;
  });

  const typed = {
    'a sign-in': () => signIn('alice', PASSWORD),
    'an unlock': () => unlock({ username: 'alice' }, PASSWORD),
  };
  const passwordIn = () => sent.filter((request) => request.includes(PASSWORD)).map((request) => request.split(' ', 2).join(' '));

  for (const [name, type] of Object.entries(typed)) {
    test(`${name} opens the key backup and sends no password`, async () => {
      await type();
      assert.ok(rows.has('identity'));
      assert.deepEqual(passwordIn(), []);
    });

    test(`${name} sends no password after someone writes auth_version 1 into the database`, async () => {
      await app.sql.query("UPDATE webchat.users SET auth_version = 1 WHERE username = 'alice'");
      const error = await type().then(noop, (err: Error) => err);
      assert.deepEqual(passwordIn(), []);
      assert.match(error!.message, /from before encryption/);
    });

    test(`${name} sends no password to a server that asks for the upgrade`, async () => {
      const asks = () => Response.json({ error: 'Upgrade first.', code: 'upgrade_required' }, { status: 409 });
      answers.set('/api/auth/login', asks).set('/api/auth/backup', asks);
      const error = await type().then(noop, (err: Error) => err);
      assert.deepEqual(passwordIn(), []);
      assert.equal(error!.message, 'Upgrade first.');
    });

    test(`${name} makes no new keys for an account that the server holds none for`, async () => {
      const none = () => Response.json({ user: { id: 1, keys: null }, backup: null });
      answers.set('/api/auth/login', none).set('/api/auth/backup', none);
      await assert.rejects(type(), /no encryption keys for your account/);
      assert.ok(!rows.has('identity'));
      assert.ok(sent.every((request) => !request.startsWith('PUT ')));
    });
  }

  test('an unlock survives typing mistakes, also while strangers guess at the name (K-259)', async () => {
    const stranger = () => realFetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'alice', authKey: 'wrong' }) });
    assert.equal((await stranger()).status, 401);
    await app.sql.query("UPDATE webchat.rate_limits SET count = 50 WHERE key LIKE 'name:%'");
    assert.equal((await stranger()).status, 429);
    for (let i = 0; i < 3; i++) await assert.rejects(unlock({ username: 'alice' }, 'a typing mistake'), /Wrong password/);
    await unlock({ username: 'alice' }, PASSWORD);
    assert.ok(rows.has('identity'));
  });
});
