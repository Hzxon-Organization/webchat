import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { json } from 'node:stream/consumers';
import { after, before, describe, test, type TestContext } from 'node:test';
import express from 'express';
import webpush from 'web-push';
import type { WebChatApp } from '../server/app.ts';
import type { Bark } from '../server/bark.ts';
import { loadConfig, type Config } from '../server/config.ts';
import { openDb, type Db } from '../server/db.ts';
import { diskStore } from '../server/files.ts';
import { createPush } from '../server/push.ts';
import { connectPostgres, type Sql } from '../server/sql.ts';
import { LIMITS, type EnvelopeDTO, type MessageDTO, type PushPayload, type SyncResponse, type UserDTO } from '../shared/types.ts';
import { createTestApp, freshDatabase, openTestSql } from './database.ts';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('the self-hosted file store (server/files.ts)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webchat-store-'));
  const store = diskStore(dir, 'test-secret', async (ids) => ids);
  const server = http.createServer(express().use('/api', store.router!));
  let base: string;
  const newId = () => crypto.randomBytes(16).toString('base64url');
  const downloadUrl = async (id: string) => new URL(await store.downloadUrl(id, Date.now() + 60_000), base);

  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('a dropped download closes its file', async () => {
    const id = newId();
    const file = path.join(dir, id);
    fs.writeFileSync(file, crypto.randomBytes(16 * 1024 * 1024));
    const { dev, ino } = fs.statSync(file);
    const openOnFile = () =>
      fs.readdirSync('/dev/fd').filter((fd) => {
        try {
          const stat = fs.fstatSync(Number(fd));
          return stat.dev === dev && stat.ino === ino;
        } catch {
          return false;
        }
      }).length;
    const url = await downloadUrl(id);
    for (let i = 0; i < 5; i++) {
      const controller = new AbortController();
      const res = await fetch(url, { signal: controller.signal });
      await res.body!.getReader().read();
      controller.abort();
    }
    for (let waited = 0; openOnFile() > 0 && waited < 2000; waited += 50) await sleep(50);
    assert.equal(openOnFile(), 0);
  });

  test('a file that cannot be read drops only its download', { timeout: 5000 }, async () => {
    const id = newId();
    fs.mkdirSync(path.join(dir, id));
    await assert.rejects(fetch(await downloadUrl(id)));
  });

  test('an upload address is checked before the body is read', { timeout: 5000 }, async () => {
    const forged = new URL(`/api/files/${newId()}/data?size=${LIMITS.fileBytes}&until=${Date.now() + 60_000}&sig=forged`, base);
    const req = http.request(forged, { method: 'PUT', headers: { 'content-length': LIMITS.fileBytes } });
    const answered = once(req, 'response');
    req.write('x');
    const [res] = (await answered) as [http.IncomingMessage];
    req.destroy();
    assert.equal(res.statusCode, 403);
  });

  test('an upload that starts before its address expires may end after it', async () => {
    const id = newId();
    const req = http.request(new URL(await store.uploadUrl(id, 2, Date.now() + 200), base), { method: 'PUT', headers: { 'content-length': 2 } });
    const answered = once(req, 'response');
    req.write('a');
    await sleep(300);
    req.end('b');
    const [res] = (await answered) as [http.IncomingMessage];
    assert.equal(res.statusCode, 204);
    assert.equal(fs.readFileSync(path.join(dir, id), 'utf8'), 'ab');
  });
});

describe('push (server/push.ts)', () => {
  test('a Bark failure while the web pushes run is no unhandled rejection', async () => {
    const { publicKey, privateKey } = webpush.generateVAPIDKeys();
    const config: Partial<Config> = {
      vapidPublicKey: publicKey,
      vapidPrivateKey: privateKey,
      vapidSubject: 'mailto:test@example.com',
      logger: { info() {}, warn() {}, error() {} },
    };
    const db: Partial<Db> = {
      pushSubscriptionsFor: async () => [{ endpoint: 'https://fcm.googleapis.com/fcm/send/x', user_id: 1, p256dh: 'bad', auth: 'bad' }],
      deletePushSubscription: () => sleep(50),
    };
    const bark: Partial<Bark> = { sendToUser: () => Promise.reject(new Error('database gone')) };
    const push = await createPush(db as Db, config as Config, bark as Bark);
    await assert.rejects(push.sendToUser(1, { kind: 'message', urgent: false, tag: 'chat-1' } as PushPayload), /database gone/);
  });
});

describe('message ids on Postgres (server/db/messages.ts)', () => {
  // PGlite runs one transaction at a time, so only a real Postgres can commit two sends out of order.
  const url = process.env.WEBCHAT_TEST_DATABASE_URL;

  test('a send that commits after a newer one in its chat still changes the fingerprint', { skip: !url && !process.env.GITHUB_ACTIONS && 'set WEBCHAT_TEST_DATABASE_URL to a throwaway Postgres database' }, async () => {
    assert.ok(url, 'the job that runs this test must set WEBCHAT_TEST_DATABASE_URL');
    const pg = connectPostgres({ connectionString: url });
    let inserted!: () => void;
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => (inserted = resolve));
    const released = new Promise<void>((resolve) => (resume = resolve));
    let held = false;
    const sql: Sql = {
      ...pg,
      transaction: (work) =>
        pg.transaction((tx) =>
          work({
            async query<R>(text: string, params?: unknown[]) {
              const rows = await tx.query<R>(text, params);
              if (!held && text.includes('INSERT INTO webchat.messages')) {
                held = true;
                inserted();
                await released;
              }
              return rows;
            },
          }),
        ),
    };
    try {
      const db = await openDb(sql);
      const tag = crypto.randomBytes(4).toString('hex');
      const [ann, bo] = (
        await sql.query<{ id: number }>(
          "INSERT INTO webchat.users (username, display_name, password_hash, created_at) VALUES ($1, 'Ann', '', 0), ($2, 'Bo', '', 0) RETURNING id",
          [`ann-${tag}`, `bo-${tag}`],
        )
      ).map((u) => u.id) as [number, number];
      const [{ id: chat }] = (await sql.query<{ id: number }>(
        "INSERT INTO webchat.conversations (type, key_id, created_at, updated_at) VALUES ('group', 'k', 0, 0) RETURNING id",
      )) as [{ id: number }];
      for (const user of [ann, bo]) await sql.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, 0)', [chat, user]);
      const envelope = { kid: 'k' } as EnvelopeDTO;

      const older = db.insertMessage(chat, ann, 'reaction', envelope, false, 'older');
      await paused;
      const newer = db.insertMessage(chat, bo, 'reaction', envelope, false, 'newer');
      await Promise.race([newer, sleep(300)]);
      const seen = await db.stamp(bo);
      resume();
      await older;
      assert.notEqual(await db.stamp(bo), seen, 'a page that checked in between still learns of the older send');
      await newer;
    } finally {
      await pg.close();
    }
  });
});

describe('a long history (server/db/messages.ts)', () => {
  test('neither a check-in nor the unread count of a push reads the whole messages table (D-272)', async () => {
    const pg = await openTestSql();
    const asked: { text: string; params?: unknown[] }[] = [];
    try {
      const db = await openDb({ ...pg, query: (text, params) => (asked.push({ text, params }), pg.query(text, params)) });
      await pg.query("INSERT INTO webchat.users (username, display_name, password_hash, created_at) SELECT 'u' || n, 'U', '', 0 FROM generate_series(1, 40) n");
      await pg.query("INSERT INTO webchat.conversations (type, created_at, updated_at) SELECT 'group', 0, 0 FROM generate_series(1, 40)");
      await pg.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at, last_read_id) SELECT c, u, 0, 4990 FROM generate_series(1, 40) c, generate_series(1, 40) u WHERE (c + u) % 4 = 0');
      await pg.query("INSERT INTO webchat.messages (conversation_id, sender_id, body, created_at) SELECT 1 + n % 40, 1 + n % 39, repeat('x', 200), n FROM generate_series(1, 5000) n");
      await pg.query('ANALYZE');
      asked.length = 0;
      assert.deepEqual((await db.messagesSince(1, 4990)).map((m) => m.id), [4994, 4998]);
      assert.equal(await db.unreadTotal(1), 2);
      for (const { text, params } of asked) {
        const plan = (await pg.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${text}`, params)).map((row) => row['QUERY PLAN']).join('\n');
        assert.doesNotMatch(plan, /Seq Scan on messages/, plan);
      }
    } finally {
      await pg.close();
    }
  });
});

describe('what a check-in answers with (server/db/messages.ts)', () => {
  test('each new message once and in order, however many, and those of the last 15 seconds again (D-048)', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const sql = await openTestSql();
    try {
      const db = await openDb(sql);
      await sql.query("INSERT INTO webchat.users (username, display_name, password_hash, created_at) VALUES ('ann', 'Ann', '', 0), ('bo', 'Bo', '', 0)");
      await sql.query("INSERT INTO webchat.conversations (type, created_at, updated_at) SELECT 'group', 0, 0 FROM generate_series(1, 3)");
      await sql.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES (1, 1, 0), (2, 1, 0), (1, 2, 0), (2, 2, 0), (3, 2, 0)');
      const send = async (count: number, secondsAgo: number) => {
        const rows = await sql.query<{ id: number; conversation_id: number }>(
          "INSERT INTO webchat.messages (conversation_id, sender_id, body, created_at) SELECT 1 + n % 3, 2, 'x', $2 FROM generate_series(1, $1::int) n RETURNING id, conversation_id",
          [count, Date.now() - secondsAgo * 1000],
        );
        return rows.filter((m) => m.conversation_id !== 3).map((m) => m.id);
      };
      const checkIn = async (cursor: number) => (await db.messagesSince(1, cursor)).map((m) => m.id);

      const missed = await send(1800, 3600);
      const pages = [await checkIn(0)];
      while (pages.at(-1)!.length > 0) pages.push(await checkIn(pages.at(-1)!.at(-1)!));
      assert.deepEqual(pages.map((page) => page.length), [500, 500, 200, 0]);
      assert.deepEqual(pages.flat(), missed);

      const recent = await send(300, 14);
      const fresh = await send(300, 0);
      assert.deepEqual(await checkIn(recent.at(-1)!), [...recent, ...fresh]);
    } finally {
      await sql.close();
    }
  });
});

describe('the urgent ring (server/db/rows.ts)', () => {
  test('an agent, which never reads, keeps no urgent message ringing (D-079)', async () => {
    const sql = await openTestSql();
    try {
      const db = await openDb(sql);
      const [ann, bo, otto] = (
        await sql.query<{ id: number }>(
          "INSERT INTO webchat.users (username, display_name, password_hash, created_at) VALUES ('ann', 'Ann', '', 0), ('bo', 'Bo', '', 0), ('otto', 'Otto', '', 0) RETURNING id",
        )
      ).map((u) => u.id) as [number, number, number];
      await sql.query('UPDATE webchat.users SET agent_owner = $2 WHERE id = $1', [otto, ann]);
      const [{ id: chat }] = (await sql.query<{ id: number }>(
        "INSERT INTO webchat.conversations (type, key_id, created_at, updated_at) VALUES ('group', 'k', 0, 0) RETURNING id",
      )) as [{ id: number }];
      for (const user of [ann, bo, otto]) await sql.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, 0)', [chat, user]);
      const stored = await db.insertMessage(chat, ann, 'message', { kid: 'k' } as EnvelopeDTO, true, 'meeting-now');
      assert.ok(typeof stored === 'object');
      const { message } = stored;
      await db.markRead(chat, bo, message.id);

      assert.deepEqual(await db.urgentRings(), []);
    } finally {
      await sql.close();
    }
  });
});

describe('the list of people (server/db/accounts.ts)', () => {
  test('people with one name keep their order when a row changes', async () => {
    const sql = await openTestSql();
    try {
      const db = await openDb(sql);
      await sql.query("INSERT INTO webchat.users (username, display_name, password_hash, created_at) VALUES ('ann', 'Sam', '', 0), ('bo', 'Sam', '', 0)");
      const before = (await db.listUsers(0)).map((u) => u.username);
      await sql.query("UPDATE webchat.users SET last_active_at = 1 WHERE username = 'ann'");
      assert.deepEqual((await db.listUsers(0)).map((u) => u.username), before);
    } finally {
      await sql.close();
    }
  });
});

describe('two requests at the same time (K-142, K-179, K-196, K-233, K-265, K-355, K-389)', () => {
  let app: WebChatApp;
  let server: http.Server;
  let github: http.Server;
  let base: string;
  const HEAD = 'a'.repeat(40);
  const revoked: string[] = [];
  const filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webchat-files-'));

  // One answer for every address of GitHub's that these requests read.
  const githubAnswer = (code = '') => ({
    id: 4242,
    login: 'octo',
    name: null,
    access_token: `gho_${code}`,
    installations: [{ id: 1 }],
    repositories: [{ id: 7, full_name: 'acme/app', permissions: { admin: true } }],
    data: {
      viewer: { login: 'octo' },
      search: { nodes: [] },
      nodes: [{ id: 'PR_left', state: 'MERGED', mergedBy: null }],
      repository: {
        pullRequest: {
          id: `PR_${crypto.randomUUID()}`, number: 1, title: 'A plan', url: 'https://github.com/acme/app/pull/1', state: 'OPEN', isDraft: false,
          baseRefName: 'main', headRefOid: HEAD, createdAt: '2026-12-25T00:00:00Z', commits: { nodes: [] }, comments: { totalCount: 0, nodes: [] },
          repository: { nameWithOwner: 'acme/app', squashMergeAllowed: true },
        },
      },
    },
  });

  before(async () => {
    assert.ok(process.env.WEBCHAT_TEST_DATABASE_URL || !process.env.GITHUB_ACTIONS, 'the job that runs this test must set WEBCHAT_TEST_DATABASE_URL');
    github = http.createServer(async (req, res) => {
      const body = req.method === 'GET' ? {} : ((await json(req)) as { code?: string; access_token?: string });
      if (req.method === 'DELETE' && req.url === '/applications/id/grant') revoked.push(body.access_token!);
      res.end(JSON.stringify(githubAnswer(body.code)));
    });
    await new Promise<void>((resolve) => github.listen(0, '127.0.0.1', resolve));
    const githubUrl = `http://127.0.0.1:${(github.address() as AddressInfo).port}`;
    const config = loadConfig({ PGLITE_DIR: ':memory:', FILES_DIR: filesDir, INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret', GITHUB_APP_SLUG: 'webchat', GITHUB_APP_CLIENT_ID: 'app', GITHUB_APP_CLIENT_SECRET: 'secret', GITHUB_WEBHOOK_SECRET: 'secret' });
    const barkApnsKey = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    app = await createTestApp({ ...config, barkApnsKey, githubOauthUrl: githubUrl, githubApiUrl: githubUrl, logger: { info() {}, warn() {}, error() {} } }, freshDatabase);
    server = http.createServer(app.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });

  after(async () => {
    app.endStreams();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await app.close();
    await new Promise<void>((resolve) => github.close(() => resolve()));
    fs.rmSync(filesDir, { recursive: true, force: true });
  });

  const random = (bytes: number) => crypto.randomBytes(bytes).toString('base64url');
  const keys = () => ({ dh: random(65), sign: random(65), backup: { iv: random(12), data: random(100) } });

  async function call<T = unknown>(method: string, path: string, cookie = '', body?: unknown) {
    const res = await fetch(base + path, { method, redirect: 'manual', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    const location = res.headers.get('location');
    return { status: res.status, location, cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), data: (text && !location ? JSON.parse(text) : undefined) as T };
  }

  async function signUp(username: string) {
    const authKey = random(32);
    const { status, cookie, data } = await call<UserDTO>('POST', '/auth/register', '', { username, displayName: username, authKey, keys: keys(), inviteCode: 'friends-only' });
    assert.equal(status, 201);
    return { id: data.id, username, authKey, cookie };
  }

  async function newPairing() {
    const pairing = { id: random(32), keys: keys(), proof: random(32), authKey: random(32) };
    assert.equal((await call('POST', '/pairings', '', pairing)).status, 204);
    return pairing;
  }

  const approve = (pairing: { id: string }, cookie: string) => call<UserDTO>('POST', `/pairings/${pairing.id}/approve`, cookie, { displayName: 'Otto', proof: random(32) });
  const liveAgentsOf = (owner: number) => app.sql.query('SELECT id FROM webchat.users WHERE agent_owner = $1 AND deleted_at IS NULL', [owner]);

  function gate() {
    let reach!: () => void;
    let open!: () => void;
    const reached = new Promise<void>((resolve) => (reach = resolve));
    const opened = new Promise<void>((resolve) => (open = resolve));
    return { reached, open, wait: () => (reach(), opened) };
  }

  async function signInDuring(t: TestContext, { username, authKey }: { username: string; authKey: string }, remove: () => Promise<{ status: number }>) {
    const { scrypt } = crypto;
    const check = gate();
    t.mock.method(crypto, 'scrypt', (...args: Parameters<typeof scrypt>) => void check.wait().then(() => scrypt(...args)), { times: 1 });
    const signIn = call('POST', '/auth/login', '', { username, authKey });
    await check.reached;
    assert.equal((await remove()).status, 204);
    check.open();
    return (await signIn).cookie;
  }

  test('a sign-in that checks its password meanwhile opens nothing', async (t) => {
    const ann = await signUp('ann');
    assert.equal((await call('GET', '/bootstrap', (await call('POST', '/auth/login', '', ann)).cookie)).status, 200);
    const late = await signInDuring(t, ann, () => call('DELETE', '/auth/account', ann.cookie));
    assert.equal((await call('GET', '/bootstrap', late)).status, 401);
  });

  test('a removed agent that signs in meanwhile approves no pairing as a person', async (t) => {
    const bob = await signUp('bob');
    const pairing = await newPairing();
    const approved = await approve(pairing, bob.cookie);
    assert.equal(approved.status, 201);
    const agent = { username: approved.data.username, authKey: pairing.authKey };
    const late = await signInDuring(t, agent, () => call('DELETE', `/agents/${approved.data.id}`, bob.cookie));
    assert.equal((await approve(await newPairing(), late)).status, 401);
  });

  async function deleteDuring(t: TestContext, pauseBefore: 'start' | 'insert' | 'commit', { cookie }: { cookie: string }, request: () => Promise<{ status: number }>, path = '/auth/account', statement?: string) {
    const { query, transaction } = app.sql;
    const held = gate();
    let caught = false;
    const hold: Sql['transaction'] = async (work) => {
      if (caught) return transaction(work);
      caught = true;
      if (pauseBefore === 'start') await held.wait();
      return transaction(async (tx) => {
        const result = await work({
          async query(text, params) {
            if (pauseBefore === 'insert' && text.includes('INSERT INTO')) await held.wait();
            return tx.query(text, params);
          },
        });
        if (pauseBefore === 'commit') await held.wait();
        return result;
      });
    };
    t.mock.method(app.sql, 'transaction', hold);
    t.mock.method(app.sql, 'query', ((text, params, planName) =>
      statement && text.includes(statement) ? hold((tx) => tx.query(text, params)) : query(text, params, planName)) as Sql['query']);
    const answer = request();
    await held.reached;
    const deletion = call('DELETE', path, cookie);
    await (pauseBefore === 'start' ? deletion : Promise.race([deletion, sleep(300)]));
    held.open();
    return [(await answer).status, (await deletion).status];
  }

  test('an approval that passed the sign-in check makes no agent once the deletion commits', async (t) => {
    const cyd = await signUp('cyd');
    const pairing = await newPairing();
    assert.deepEqual(await deleteDuring(t, 'start', cyd, () => approve(pairing, cyd.cookie)), [404, 204]);
    assert.deepEqual(await liveAgentsOf(cyd.id), []);
  });

  test('a deletion takes along the agent of an approval that has yet to commit', async (t) => {
    const dee = await signUp('dee');
    const pairing = await newPairing();
    assert.deepEqual(await deleteDuring(t, 'commit', dee, () => approve(pairing, dee.cookie)), [201, 204]);
    assert.deepEqual(await liveAgentsOf(dee.id), []);
  });

  type Person = Awaited<ReturnType<typeof signUp>>;
  const someone = () => signUp(crypto.randomBytes(6).toString('hex'));
  const wrappedFor = (...people: Person[]) => people.map(({ id }) => ({ userId: id, iv: random(12), data: random(48) }));

  async function firstKey(...people: Person[]) {
    const { data } = await call<{ id: number }>('POST', '/conversations/ids', people[0]!.cookie);
    return { conversationId: data.id, keyId: random(16), wrappedKeys: wrappedFor(...people) };
  }

  type Prepare = (me: Person, other: Person) => Promise<() => Promise<{ status: number }>>;
  const creating = (path: string): Prepare => async (me, other) => {
    const body = { userId: other.id, title: 'Lab', name: 'Lab', memberIds: [other.id], key: await firstKey(me, other) };
    return () => call('POST', path, me.cookie, body);
  };
  const newGroup = creating('/conversations/group');
  const newTeam = creating('/projects');

  async function connectGithub({ cookie }: Person, code: string) {
    const { location, cookie: state } = await call('GET', '/github/connect', cookie);
    return () => call('GET', `/github/callback?code=${code}&state=${new URL(location!).searchParams.get('state')}`, `${cookie}; ${state}`);
  }

  const sealed = (keyId: string) => ({ v: 1, kid: keyId, iv: random(12), ct: random(100), sig: random(64) });

  const writes: { name: string; prepare: Prepare; done: number; refused: number; owned?: string[]; statement?: string }[] = [
    { name: 'a new direct chat', prepare: creating('/conversations/direct'), done: 200, refused: 404 },
    { name: 'a new group', prepare: newGroup, done: 201, refused: 404 },
    { name: 'a new group of their own', prepare: (me, other) => newGroup(other, me), done: 201, refused: 404, owned: ['members', 'conversation_keys'] },
    { name: 'a new team', prepare: newTeam, done: 201, refused: 404 },
    { name: 'a new team of their own', prepare: (me, other) => newTeam(other, me), done: 201, refused: 404, owned: ['members', 'project_members', 'conversation_keys'] },
    {
      name: 'an addition to a group',
      prepare: async (me, other) => {
        const third = await someone();
        const key = await firstKey(me, third);
        assert.equal((await call('POST', '/conversations/group', me.cookie, { title: 'Lab', memberIds: [third.id], key })).status, 201);
        const body = { userIds: [other.id], key: { keyId: key.keyId, wrappedKeys: wrappedFor(other) } };
        return () => call('POST', `/conversations/${key.conversationId}/members`, me.cookie, body);
      },
      done: 200,
      refused: 409,
    },
    {
      name: 'an addition to a team',
      prepare: async (me, other) => {
        const key = await firstKey(me);
        const { data } = await call<{ project: { id: number } }>('POST', '/projects', me.cookie, { name: 'Lab', memberIds: [], key });
        const body = { userIds: [other.id], channelKeys: [{ conversationId: key.conversationId, keyId: key.keyId, wrappedKeys: wrappedFor(other) }] };
        return () => call('POST', `/projects/${data.project.id}/members`, me.cookie, body);
      },
      done: 200,
      refused: 409,
    },
    {
      name: 'a GitHub sign-in',
      prepare: (_me, other) => connectGithub(other, 'good-code'),
      done: 303,
      refused: 303,
    },
    {
      name: 'the end of a GitHub poll',
      prepare: async (_me, other) => {
        await (await connectGithub(other, 'good-code'))();
        const left = { id: 'PR_left', repo: 'acme/app', number: 2, title: 'A private plan', url: 'https://github.com/acme/app/pull/2' };
        await app.sql.query('UPDATE webchat.github_accounts SET pulls = $2 WHERE user_id = $1', [other.id, JSON.stringify({ authored: [left], reviewRequested: [] })]);
        return () => call('GET', '/github?refresh=1', other.cookie);
      },
      done: 200,
      refused: 200,
    },
    {
      name: 'a sign-in to the GitHub App',
      prepare: async (_me, other) => {
        const { data } = await call<{ project: { id: number } }>('POST', '/projects', other.cookie, { name: 'Lab', memberIds: [], key: await firstKey(other) });
        const { location, cookie } = await call('GET', `/github/app/link?project=${data.project.id}`, other.cookie);
        return () => call('GET', `/github/app/callback?code=good-code&state=${new URL(location!).searchParams.get('state')}`, `${other.cookie}; ${cookie}`);
      },
      done: 303,
      refused: 303,
    },
    {
      name: 'a pull request sent to land',
      prepare: async (_me, other) => {
        await (await connectGithub(other, 'good-code'))();
        return () => call('POST', '/github/pulls/acme/app/1/land', other.cookie, { method: 'squash', head: HEAD });
      },
      statement: 'INSERT INTO webchat.land_line',
      done: 204,
      refused: 204,
    },
    {
      name: 'a push subscription',
      prepare: async (_me, other) => {
        const body = { endpoint: `https://fcm.googleapis.com/fcm/send/${random(16)}`, keys: { p256dh: random(65), auth: random(16) } };
        return () => call('POST', '/push/subscribe', other.cookie, body);
      },
      statement: 'INSERT INTO webchat.push_subscriptions',
      done: 204,
      refused: 409,
    },
    {
      name: 'the repositories of a check-in',
      prepare: async (_me, other) => () => call('POST', '/sync', other.cookie, { attentive: true, tabId: 'tab', repos: ['acme/app', 'acme/site'] }),
      statement: 'INSERT INTO webchat.agent_repos',
      done: 200,
      refused: 200,
    },
    {
      name: 'the push address of a check-in',
      prepare: async (_me, other) => () => call('POST', '/sync', other.cookie, { attentive: true, tabId: 'tab', endpoint: 'https://fcm.googleapis.com/fcm/send/tab' }),
      statement: 'SET last_active_at',
      done: 200,
      refused: 200,
    },
    {
      name: 'a Bark link',
      prepare: async (_me, other) => () => call('POST', '/bark/link', other.cookie),
      statement: 'INSERT INTO webchat.bark_links',
      done: 200,
      refused: 200,
    },
    {
      name: 'an iPhone that registers with a Bark link',
      prepare: async (_me, other) => {
        const { data } = await call<{ link: { serverUrl: string } }>('POST', '/bark/link', other.cookie);
        const path = `/bark/${data.link.serverUrl.split('/').at(-1)}/register?devicetoken=${crypto.randomBytes(32).toString('hex')}`;
        return () => call('GET', path);
      },
      statement: 'INSERT INTO webchat.bark_devices',
      done: 200,
      refused: 404,
    },
    {
      name: 'the lock of a doc section',
      prepare: async (me, other) => {
        const key = await firstKey(me, other);
        assert.equal((await call('POST', '/projects', me.cookie, { name: 'Lab', memberIds: [other.id], key })).status, 201);
        const id = random(16);
        assert.equal((await call('POST', '/docs', me.cookie, { id, conversationId: key.conversationId, revisions: [{ section: 'title', envelope: sealed(key.keyId) }] })).status, 201);
        return () => call('POST', `/docs/${id}/sections/title/lock`, other.cookie);
      },
      statement: 'INSERT INTO webchat.doc_locks',
      done: 204,
      refused: 409,
    },
    {
      name: 'the count of an upload',
      prepare: async (me, other) => {
        const key = await firstKey(me, other);
        assert.equal((await call('POST', '/conversations/group', me.cookie, { title: 'Lab', memberIds: [other.id], key })).status, 201);
        return () => call('POST', `/conversations/${key.conversationId}/files`, other.cookie, { size: 100 });
      },
      done: 201,
      refused: 404,
    },
  ];

  async function lateSend(t: TestContext, earlier = 0) {
    const [me, other] = [await someone(), await someone()];
    const newChat = async () => {
      const key = await firstKey(me, other);
      assert.equal((await call('POST', '/conversations/group', me.cookie, { title: 'Lab', memberIds: [other.id], key })).status, 201);
      return { id: key.conversationId, send: () => call<MessageDTO>('POST', `/conversations/${key.conversationId}/messages`, me.cookie, { clientId: random(16), envelope: sealed(key.keyId) }) };
    };
    const [quiet, busy] = [await newChat(), await newChat()];
    const fill = async (count: number) => {
      const rows = await app.sql.query<{ id: number }>(
        "INSERT INTO webchat.messages (conversation_id, sender_id, body, created_at) SELECT $1, $2, 'x', $3 FROM generate_series(1, $4::int) RETURNING id",
        [busy.id, me.id, Date.now(), count],
      );
      const ids = rows.map((m) => m.id);
      await app.sql.query('UPDATE webchat.conversations SET last_event_id = $2, last_message_id = $2 WHERE id = $1', [busy.id, Math.max(...ids)]);
      return ids;
    };
    if (earlier) await fill(earlier);

    const { transaction } = app.sql;
    const commit = gate();
    const held: Sql['transaction'] = (work) =>
      transaction(async (tx) => {
        const result = await work(tx);
        await commit.wait();
        return result;
      });
    t.mock.method(app.sql, 'transaction', held, { times: 1 });
    const sending = quiet.send();
    await commit.reached;
    const { data: later } = await busy.send();

    let seen = { cursor: 0, stamp: '', more: false };
    const checkIn = async (told: object = {}) => {
      const { data } = await call<SyncResponse>('POST', '/sync', other.cookie, { ...seen, ...told, attentive: true, tabId: 'tab' });
      seen = { more: false, ...data };
      return data.changed ? data.messages.map((m) => m.id) : [];
    };
    return { other, quiet, busy, newChat, later, checkIn, hasMore: () => seen.more, fill, commit: async () => (commit.open(), (await sending).data) };
  }

  for (const { during, seconds } of [{ during: true, seconds: 0 }, { during: true, seconds: 60 }, { during: false, seconds: 60 }]) {
    test(`a message that commits ${during ? 'while' : 'after'} a check-in answers with a later one of another chat comes with the next check-in ${seconds} s later (K-265, K-389)`, async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const { later, checkIn, commit } = await lateSend(t);
      const { query } = app.sql;
      if (during) {
        t.mock.method(app.sql, 'query', (async (text, params, planName) => {
          const rows = await query(text, params, planName);
          if (text.includes('msg.created_at >')) await commit();
          return rows;
        }) as Sql['query']);
      }

      assert.deepEqual(await checkIn(), [later.id]);
      const late = await commit();
      assert.ok(late.id < later.id, 'the message took its id first and committed last');
      t.mock.timers.tick(seconds * 1000);
      assert.ok((await checkIn()).includes(late.id), 'the late message came');
    });
  }

  test('a check-in after a long sleep repeats no old message, also when its reader left or joined a chat (K-389)', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const { other, quiet, busy, newChat, checkIn, hasMore, commit, fill } = await lateSend(t);
    const late = await commit();
    assert.ok((await checkIn()).includes(late.id));

    t.mock.timers.tick(3_600_000);
    assert.equal((await call('POST', `/conversations/${quiet.id}/leave`, other.cookie)).status, 204);
    const news = await fill(3);
    assert.deepEqual(await checkIn(), news);

    t.mock.timers.tick(3_600_000);
    await app.sql.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, $3)', [quiet.id, other.id, Date.now()]);
    const { data: first } = await (await newChat()).send();
    assert.deepEqual(await checkIn(), [first.id]);

    const { query } = app.sql;
    let during: number | undefined;
    t.mock.method(app.sql, 'query', (async (text, params, planName) => {
      if (text.includes('msg.created_at >')) during ??= (await busy.send()).data.id;
      return query(text, params, planName);
    }) as Sql['query']);
    t.mock.timers.tick(3_600_000);
    assert.deepEqual([await checkIn({ stamp: '' }), hasMore()], [[during], true]);
    t.mock.timers.tick(3_600_000);
    assert.deepEqual(await checkIn(), [], 'a message of the answer that said more does not come again');
  });

  test('a fingerprint that a page made up brings each message of its own chats at most once (K-389)', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const { other, quiet, busy, later, checkIn, commit } = await lateSend(t);
    const late = await commit();
    await checkIn();
    t.mock.timers.tick(60_000);
    for (const stamp of ['', '12345.0', 7, { toString: 1 }, '1:99999999999999999999,x:1']) assert.deepEqual(await checkIn({ stamp }), []);
    assert.deepEqual(await checkIn({ stamp: `${quiet.id}:0,${busy.id}:0,`.repeat(10_000) }), [late.id, later.id]);
    assert.equal((await call('POST', `/conversations/${quiet.id}/leave`, other.cookie)).status, 204);
    assert.deepEqual(await checkIn({ stamp: `${quiet.id}:0,${busy.id}:0` }), [later.id]);
  });

  for (const fresh of [0, 600]) {
    test(`a message that commits late, after 600 others in 15 seconds, comes with the next check-in beside ${fresh} new ones (K-355)`, async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const { later, checkIn, hasMore, commit, fill } = await lateSend(t, 600);
      do await checkIn();
      while (hasMore());
      const late = await commit();
      assert.ok(late.id < later.id, 'the message took its id first and committed last');
      const news = fresh ? await fill(fresh) : [];

      const pages = [await checkIn()];
      while (hasMore()) pages.push(await checkIn());
      assert.ok(pages[0]!.includes(late.id), 'the late message came');
      assert.ok(pages.every((page) => page.length <= 500), 'a check-in answers with at most 500');
      const got = [...new Set(pages.flat())].filter((id) => id > later.id);
      assert.deepEqual(got, news, 'every new message came, in the order of the ids');
    });
  }

  test('a GitHub poll that a new sign-in overtakes saves nothing under the new account (K-440)', async (t) => {
    const me = await someone();
    await (await connectGithub(me, 'first'))();
    const { query } = app.sql;
    const save = gate();
    let polls = 0;
    t.mock.method(app.sql, 'query', (async (text, params, planName) => {
      if (/SET login = \$\d, pulls/.test(text) && !polls++) await save.wait();
      return query(text, params, planName);
    }) as Sql['query']);
    await query('UPDATE webchat.github_accounts SET polled_at = 0 WHERE user_id = $1', [me.id]);
    const poll = call('GET', '/github?refresh=1', me.cookie);
    await save.reached;
    await (await connectGithub(me, 'second'))();
    const now = JSON.stringify({ authored: [], reviewRequested: [], second: true });
    await query("UPDATE webchat.github_accounts SET login = 'second', pulls = $2 WHERE user_id = $1", [me.id, now]);
    save.open();
    assert.equal((await poll).status, 200);
    assert.deepEqual(await query('SELECT login, pulls FROM webchat.github_accounts WHERE user_id = $1', [me.id]), [{ login: 'second', pulls: now }]);
    assert.equal((await call('DELETE', '/github', me.cookie)).status, 200);
  });

  test('a NUL in a name, an address or a sign-in is refused as a request that cannot be read (K-442)', async () => {
    const me = await someone();
    const body = { name: 'a\0b', memberIds: [], key: await firstKey(me) };
    assert.equal((await call('POST', '/projects', me.cookie, body)).status, 400);
    assert.equal((await call('GET', '/pairings/%00')).status, 400);
    assert.equal((await call('POST', '/auth/login', '', { username: 'a\0b', authKey: random(32) })).status, 400);
  });

  test('an agent is removed while its own message is on the way (K-197)', async (t) => {
    const owner = await someone();
    const pairing = await newPairing();
    const { data: agent } = await approve(pairing, owner.cookie);
    const { cookie } = await call('POST', '/auth/login', '', { username: agent.username, authKey: pairing.authKey });
    const key = await firstKey(owner, { ...agent, authKey: pairing.authKey, cookie });
    assert.equal((await call('POST', '/conversations/group', owner.cookie, { title: 'Lab', memberIds: [agent.id], key })).status, 201);
    const send = () => call('POST', `/conversations/${key.conversationId}/messages`, cookie, { clientId: random(16), envelope: sealed(key.keyId) });

    assert.deepEqual(await deleteDuring(t, 'insert', owner, send, `/agents/${agent.id}`), [201, 204]);
    assert.deepEqual(await liveAgentsOf(owner.id), []);
    assert.equal((await app.sql.query('SELECT 1 FROM webchat.messages WHERE sender_id = $1', [agent.id])).length, 1);
    assert.equal((await send()).status, 401);
  });

  async function rowsOf({ id }: Person) {
    const tables = ['members', 'project_members', 'conversation_keys', 'github_accounts', 'github_events', 'github_app_grants', 'land_line', 'push_subscriptions', 'agent_repos', 'bark_links', 'bark_devices', 'doc_locks'];
    const rows = await Promise.all(tables.map((table) => app.sql.query(`SELECT 1 FROM webchat.${table} WHERE user_id = $1`, [id])));
    const seen = await app.sql.query('SELECT 1 FROM webchat.users WHERE id = $1 AND deleted_at IS NOT NULL AND (last_active_at IS NOT NULL OR attentive_endpoint IS NOT NULL)', [id]);
    const counts = await app.sql.query('SELECT 1 FROM webchat.meta WHERE key LIKE $1', [`uploads:%:${id}`]);
    return [...tables.filter((_, i) => rows[i]!.length > 0), ...(seen.length ? ['users'] : []), ...(counts.length ? ['meta'] : [])];
  }

  for (const [pauseBefore, name] of [['start', 'that a deletion overtook'], ['commit', 'that commits just before the deletion']] as const) {
    test(`GitHub is asked to revoke a sign-in ${name}`, async (t) => {
      const other = await someone();
      const code = random(8);
      const codes = await deleteDuring(t, pauseBefore, other, await connectGithub(other, code));
      const asked = revoked.filter((token) => token === `gho_${code}`).length;
      assert.deepEqual({ codes, rows: await rowsOf(other), asked }, { codes: [303, 204], rows: [], asked: 1 });
    });
  }

  for (const { name, prepare, done, refused, owned, statement } of writes) {
    test(`${name} writes nothing for an account whose deletion committed first`, async (t) => {
      const [me, other] = [await someone(), await someone()];
      const write = await prepare(me, other);
      const [answer, deletion] = await deleteDuring(t, 'start', other, write, undefined, statement);
      assert.deepEqual({ answer, deletion, rows: await rowsOf(other) }, { answer: refused, deletion: 204, rows: [] });
    });

    test(`${name} that has yet to commit ${owned ? 'stops the deletion of its owner' : 'leaves nothing for a deleted account'}`, async (t) => {
      const [me, other] = [await someone(), await someone()];
      const write = await prepare(me, other);
      const [answer, deletion] = await deleteDuring(t, 'commit', other, write, undefined, statement);
      assert.deepEqual({ answer, deletion, rows: await rowsOf(other) }, { answer: done, deletion: owned ? 409 : 204, rows: owned ?? [] });
    });
  }
});

describe('how many files each person sent in a month (K-202)', () => {
  async function counting(t: TestContext) {
    const sql = await openTestSql();
    t.after(() => sql.close());
    const db = await openDb(sql);
    await db.claimMeta('vapid_keys', 'the push keys');
    await sql.query("INSERT INTO webchat.users (id, username, display_name, password_hash, created_at) OVERRIDING SYSTEM VALUE VALUES (12, 'ann', 'Ann', '', 0), (112, 'bo', 'Bo', '', 0)");
    const [{ id: chat }] = (await sql.query<{ id: number }>("INSERT INTO webchat.conversations (type, created_at, updated_at) VALUES ('group', 0, 0) RETURNING id")) as [{ id: number }];
    const rows = async () => Object.fromEntries((await sql.query<{ key: string; value: string }>('SELECT key, value FROM webchat.meta')).map((row) => [row.key, row.value]));
    const kept = await rows();
    t.mock.timers.enable({ apis: ['Date'] });
    return {
      db,
      async upload(at: string, ...people: number[]) {
        t.mock.timers.setTime(Date.parse(at));
        for (const person of people) assert.equal(await db.insertFile(crypto.randomUUID(), chat, person, 100), null);
      },
      async counts() {
        const { vapid_keys, schema_version, ...counts } = await rows();
        assert.deepEqual({ vapid_keys, schema_version }, kept);
        return counts;
      },
    };
  }

  test('the counts of a month go once it is over in UTC, and those of this month stay', async (t) => {
    const { db, upload, counts } = await counting(t);
    await upload('2026-12-31T23:59:59.999Z', 12, 112, 12);
    await db.purgeExpired();
    assert.deepEqual(await counts(), { 'uploads:2026-12': '3', 'uploads:2026-12:12': '2', 'uploads:2026-12:112': '1' });
    await upload('2027-01-01T00:00:00Z', 12);
    await db.purgeExpired();
    assert.deepEqual(await counts(), { 'uploads:2027-01': '1', 'uploads:2027-01:12': '1' });
  });

  test("a deleted account takes its own counts, not another account's or the shared ones", async (t) => {
    const { db, upload, counts } = await counting(t);
    await upload('2026-11-30T12:00:00Z', 12);
    await upload('2026-12-01T12:00:00Z', 12, 112);
    assert.ok(await db.deleteUser(12));
    assert.deepEqual(await counts(), { 'uploads:2026-11': '1', 'uploads:2026-12': '2', 'uploads:2026-12:112': '1' });
  });
});

describe('the chat key under its lock (K-97)', () => {
  test('a send, a new doc and a section save that passed the route check are refused once a removal commits', async () => {
    const sql = await openTestSql();
    try {
      const db = await openDb(sql);
      const [ann, bo] = (
        await sql.query<{ id: number }>(
          "INSERT INTO webchat.users (username, display_name, password_hash, created_at) VALUES ('ann', 'Ann', '', 0), ('bo', 'Bo', '', 0) RETURNING id",
        )
      ).map((u) => u.id) as [number, number];
      const [{ id: chat }] = (await sql.query<{ id: number }>(
        "INSERT INTO webchat.conversations (type, key_id, created_at, updated_at) VALUES ('group', 'k1', 0, 0) RETURNING id",
      )) as [{ id: number }];
      for (const user of [ann, bo]) await sql.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, 0)', [chat, user]);
      const sealed = (kid: string) => ({ kid }) as EnvelopeDTO;
      assert.equal(typeof (await db.insertMessage(chat, ann, 'message', sealed('k1'), false, 'before')), 'object');
      assert.equal(await db.createDoc('doc-k97', chat, ann, [{ section: 'title', envelope: sealed('k1') }]), null);
      assert.equal((await db.lockSection('doc-k97', 'title', ann, 'tab'))?.held, true);

      await sql.query("UPDATE webchat.conversations SET key_id = 'k2' WHERE id = $1", [chat]);
      assert.equal(await db.insertMessage(chat, ann, 'message', sealed('k1'), false, 'after'), 'stale_key');
      assert.equal(await db.createDoc('doc-k97-2', chat, ann, [{ section: 'title', envelope: sealed('k1') }]), 'stale_key');
      assert.equal(await db.saveSection('doc-k97', chat, 'title', ann, 'tab', sealed('k1')), 'stale_key');

      await sql.query('DELETE FROM webchat.members WHERE conversation_id = $1 AND user_id = $2', [chat, bo]);
      await sql.query('UPDATE webchat.conversations SET needs_new_key = true WHERE id = $1', [chat]);
      assert.equal(await db.insertMessage(chat, ann, 'message', sealed('k2'), false, 'waits'), 'needs_new_key');
      assert.equal(await db.insertMessage(chat, bo, 'message', sealed('k2'), false, 'gone'), 'not_member');
      assert.equal((await sql.query('SELECT 1 FROM webchat.messages')).length, 1, 'only the send before the removal is stored');
    } finally {
      await sql.close();
    }
  });
});
