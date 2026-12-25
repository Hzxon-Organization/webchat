import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { json } from 'node:stream/consumers';
import { after, afterEach, before, describe, test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import type { GithubDTO, UserDTO } from '../shared/types.ts';
import { createTestApp, freshDatabase } from './database.ts';

const random = (bytes: number) => crypto.randomBytes(bytes).toString('base64url');

describe('what a GitHub connection leaves on GitHub (D-033)', () => {
  let app: WebChatApp;
  let server: http.Server;
  let github: http.Server;
  let base: string;

  // As GitHub documents it, a person's grant holds every token of theirs, and deleting it ends them all.
  const live = new Map<string, number>();
  const grants = new Set<number>();
  const down = new Set<string>();
  let polling: Promise<void> | undefined;

  before(async () => {
    assert.ok(process.env.WEBCHAT_TEST_DATABASE_URL || !process.env.GITHUB_ACTIONS, 'the job that runs this test must set WEBCHAT_TEST_DATABASE_URL');
    github = http.createServer(async (req, res) => {
      const path = req.url!;
      const send = (status: number, data?: unknown) => void res.writeHead(status).end(JSON.stringify(data));
      const body = req.method === 'GET' ? {} : ((await json(req)) as { code?: string; access_token?: string });
      if (down.has(path)) return void req.socket.destroy();
      if (path === '/login/oauth/access_token') {
        const [token, person] = [`gho_${body.code}`, Number(body.code!.split('-')[0])];
        live.set(token, person);
        grants.add(person);
        return send(200, { access_token: token });
      }
      if (req.method === 'DELETE') {
        const person = live.get(body.access_token!);
        if (person === undefined) return send(404);
        live.delete(body.access_token!);
        if (path === '/applications/id/grant') {
          grants.delete(person);
          for (const [token, owner] of live) if (owner === person) live.delete(token);
        } else assert.equal(path, '/applications/id/token');
        return void res.writeHead(204).end();
      }
      if (path === '/graphql') await polling;
      const person = live.get(req.headers.authorization!.slice('Bearer '.length));
      if (person === undefined) return send(401);
      const login = `octo-${person}`;
      send(200, path === '/user' ? { id: person, login, name: null } : { data: { viewer: { login }, search: { nodes: [] } } });
    });
    await new Promise<void>((resolve) => github.listen(0, '127.0.0.1', resolve));
    const githubUrl = `http://127.0.0.1:${(github.address() as AddressInfo).port}`;
    const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret' });
    app = await createTestApp({ ...config, githubOauthUrl: githubUrl, githubApiUrl: githubUrl, logger: { info() {}, warn() {}, error() {} } }, freshDatabase);
    server = http.createServer(app.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });

  afterEach(() => {
    down.clear();
    polling = undefined;
  });

  after(async () => {
    app.endStreams();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await app.close();
    await new Promise<void>((resolve) => github.close(() => resolve()));
  });

  interface Person {
    id: number;
    cookie: string;
  }

  async function call<T = unknown>(method: string, path: string, cookie = '', body?: unknown) {
    const res = await fetch(base + path, { method, redirect: 'manual', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    const location = res.headers.get('location');
    return { status: res.status, location, cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), data: (text && !location ? JSON.parse(text) : undefined) as T };
  }

  const keys = () => ({ dh: random(65), sign: random(65), backup: { iv: random(12), data: random(100) } });

  async function signUp(): Promise<Person> {
    const username = crypto.randomBytes(6).toString('hex');
    const { status, cookie, data } = await call<UserDTO>('POST', '/auth/register', '', { username, displayName: username, authKey: random(32), keys: keys(), inviteCode: 'friends-only' });
    assert.equal(status, 201);
    return { id: data.id, cookie };
  }

  async function agentOf(owner: Person): Promise<Person> {
    const pairing = { id: random(32), keys: keys(), proof: random(32), authKey: random(32) };
    assert.equal((await call('POST', '/pairings', '', pairing)).status, 204);
    const { data } = await call<UserDTO>('POST', `/pairings/${pairing.id}/approve`, owner.cookie, { displayName: 'Otto', proof: random(32) });
    const { cookie } = await call('POST', '/auth/login', '', { username: data.username, authKey: pairing.authKey });
    return { id: data.id, cookie };
  }

  let people = 0;
  const onGithub = () => ++people;

  async function signIn({ cookie }: Person, person: number, code = `${person}-${random(8)}`) {
    const { location, cookie: state } = await call('GET', '/github/connect', cookie);
    const callback = `/github/callback?code=${code}&state=${new URL(location!).searchParams.get('state')}`;
    return { code, token: `gho_${code}`, finish: async () => (await call('GET', callback, `${cookie}; ${state}`)).location };
  }

  async function connect(me: Person, person: number, code?: string) {
    const { finish, ...rest } = await signIn(me, person, code);
    assert.equal(await finish(), '/?github=connected');
    return rest;
  }

  const tokensOf = (person: number) => [...live].flatMap(([token, owner]) => (owner === person ? [token] : []));
  const left = (person: number) => ({ grant: grants.has(person), tokens: tokensOf(person) });
  const NOTHING = { grant: false, tokens: [] };

  /** The GitHub name that WebChat still reads pull requests as, once it has asked GitHub. */
  async function worksAs({ id, cookie }: Person) {
    await app.sql.query('UPDATE webchat.github_accounts SET polled_at = 0 WHERE user_id = $1', [id]);
    const { data } = await call<GithubDTO>('GET', '/github', cookie);
    return data.reconnect || data.error ? 'refused' : (data.account?.login ?? null);
  }

  function beforeNextTransaction(t: TestContext, meanwhile: () => Promise<unknown>) {
    const { transaction } = app.sql;
    t.mock.method(app.sql, 'transaction', (async (work) => (await meanwhile(), transaction(work))) as typeof transaction, { times: 1 });
  }

  test('a disconnect that a sign-in to another GitHub account crosses leaves neither', async (t) => {
    const [me, first, second] = [await signUp(), onGithub(), onGithub()];
    await connect(me, first);
    const { finish } = await signIn(me, second);
    beforeNextTransaction(t, finish);
    assert.equal((await call('DELETE', '/github', me.cookie)).status, 200);
    assert.equal(await worksAs(me), null);
    assert.deepEqual([left(first), left(second)], [NOTHING, NOTHING]);
  });

  test('a disconnect that a new sign-in crosses leaves nothing when GitHub had ended the first token', async (t) => {
    const [me, person] = [await signUp(), onGithub()];
    const { token } = await connect(me, person);
    live.delete(token);
    const { finish } = await signIn(me, person);
    beforeNextTransaction(t, finish);
    assert.equal((await call('DELETE', '/github', me.cookie)).status, 200);
    assert.equal(await worksAs(me), null);
    assert.deepEqual(left(person), NOTHING);
  });

  test('connecting another GitHub account revokes the grant of the first', async () => {
    const [me, first, second] = [await signUp(), onGithub(), onGithub()];
    await connect(me, first);
    const { token } = await connect(me, second);
    assert.equal(await worksAs(me), `octo-${second}`);
    assert.deepEqual([left(first), left(second)], [NOTHING, { grant: true, tokens: [token] }]);
  });

  test('connecting the same GitHub account again ends only the token before', async () => {
    const [me, person] = [await signUp(), onGithub()];
    await connect(me, person);
    const { token } = await connect(me, person);
    assert.equal(await worksAs(me), `octo-${person}`);
    assert.deepEqual(left(person), { grant: true, tokens: [token] });
  });

  test('connecting again keeps working when GitHub gives the same token', async () => {
    const [me, person] = [await signUp(), onGithub()];
    const { code, token } = await connect(me, person);
    await connect(me, person, code);
    assert.equal(await worksAs(me), `octo-${person}`);
    assert.deepEqual(left(person), { grant: true, tokens: [token] });
  });

  test('two tabs that connect at the same moment leave only the token that is kept', async (t) => {
    const [me, person] = [await signUp(), onGithub()];
    const [one, two] = [await signIn(me, person), await signIn(me, person)];
    const { transaction } = app.sql;
    let other: Promise<unknown> | undefined;
    const holdCommit: typeof transaction = (work) =>
      transaction(async (tx) => {
        const result = await work(tx);
        other = two.finish();
        await Promise.race([other, sleep(300)]);
        return result;
      });
    t.mock.method(app.sql, 'transaction', holdCommit, { times: 1 });
    assert.equal(await one.finish(), '/?github=connected');
    assert.equal(await other, '/?github=connected');
    assert.equal(await worksAs(me), `octo-${person}`);
    assert.deepEqual(left(person), { grant: true, tokens: [two.token] });
  });

  test('a poll that began with the token before does not end the new connection', { timeout: 10_000 }, async () => {
    const [me, person] = [await signUp(), onGithub()];
    await connect(me, person);
    let answer!: () => void;
    polling = new Promise((resolve) => (answer = resolve));
    const asked = once(github, 'request');
    const poll = call('GET', '/github', me.cookie);
    await asked;
    await connect(me, person);
    answer();
    await poll;
    const { data } = await call<GithubDTO>('GET', '/github', me.cookie);
    assert.deepEqual([data.account?.login, data.reconnect, data.error], [`octo-${person}`, false, null]);
  });

  test('a sign-in that fails after GitHub gave its token ends that token', async () => {
    const [me, person] = [await signUp(), onGithub()];
    down.add('/user');
    assert.equal(await (await signIn(me, person)).finish(), '/?github=error');
    assert.deepEqual(tokensOf(person), []);
  });

  test('a sign-in that fails leaves the connection there was, whether GitHub gave a new token or the same', async () => {
    const [me, person] = [await signUp(), onGithub()];
    const { code, token } = await connect(me, person);
    down.add('/user');
    assert.equal(await (await signIn(me, person)).finish(), '/?github=error');
    assert.equal(await (await signIn(me, person, code)).finish(), '/?github=error');
    assert.equal(await worksAs(me), `octo-${person}`);
    assert.deepEqual(left(person), { grant: true, tokens: [token] });
  });

  test('a sign-in that WebChat fails to save leaves nothing', async (t) => {
    const [me, person] = [await signUp(), onGithub()];
    const { finish } = await signIn(me, person);
    beforeNextTransaction(t, () => Promise.reject(new Error('database gone')));
    assert.equal(await finish(), '/?github=error');
    assert.deepEqual(left(person), NOTHING);
  });

  test('removing an agent revokes the grant it had', async () => {
    const [owner, person] = [await signUp(), onGithub()];
    const agent = await agentOf(owner);
    await connect(agent, person);
    assert.equal((await call('DELETE', `/agents/${agent.id}`, owner.cookie)).status, 204);
    assert.deepEqual(left(person), NOTHING);
  });

  test('deleting an account revokes the grants of its agents too', async () => {
    const [owner, person, other] = [await signUp(), onGithub(), onGithub()];
    await connect(owner, person);
    await connect(await agentOf(owner), other);
    assert.equal((await call('DELETE', '/auth/account', owner.cookie)).status, 204);
    assert.deepEqual([left(person), left(other)], [NOTHING, NOTHING]);
  });

  test('removing an agent leaves its owner connected as the same person on GitHub', async () => {
    const [owner, person] = [await signUp(), onGithub()];
    const agent = await agentOf(owner);
    const { token } = await connect(owner, person);
    await connect(agent, person);
    assert.equal((await call('DELETE', `/agents/${agent.id}`, owner.cookie)).status, 204);
    assert.equal(await worksAs(owner), `octo-${person}`);
    assert.deepEqual(left(person), { grant: true, tokens: [token] });
  });

  test('disconnecting leaves another WebChat account that uses the same GitHub account connected', async () => {
    const [me, other, person] = [await signUp(), await signUp(), onGithub()];
    await connect(me, person);
    const { token } = await connect(other, person);
    assert.equal((await call('DELETE', '/github', me.cookie)).status, 200);
    assert.equal(await worksAs(other), `octo-${person}`);
    assert.deepEqual(left(person), { grant: true, tokens: [token] });
    assert.equal((await call('DELETE', '/github', other.cookie)).status, 200);
    assert.deepEqual(left(person), NOTHING);
  });

  test('disconnecting revokes the grant when GitHub no longer accepts the other account that used it', async () => {
    const [me, other, person] = [await signUp(), await signUp(), onGithub()];
    live.delete((await connect(other, person)).token);
    assert.equal(await worksAs(other), 'refused');
    await connect(me, person);
    assert.equal((await call('DELETE', '/github', me.cookie)).status, 200);
    assert.deepEqual(left(person), NOTHING);
  });

  /** Runs the disconnect up to its first write, and goes on once `other` has ended or waits for it. */
  async function disconnectDuring(t: TestContext, me: Person, start: () => Promise<unknown>) {
    await app.sql.query("INSERT INTO webchat.github_events (user_id, kind, repo, number, title, url, created_at) VALUES ($1, 'merged', 'acme/app', 1, 'A plan', '', 0)", [me.id]);
    const { transaction } = app.sql;
    let other: Promise<unknown> | undefined;
    const holdAfterFirst: typeof transaction = (work) =>
      transaction((tx) =>
        work({
          async query(text, params) {
            const rows = await tx.query(text, params);
            other ??= start();
            await Promise.race([other, sleep(300)]);
            return rows as never;
          },
        }),
      );
    t.mock.method(app.sql, 'transaction', holdAfterFirst, { times: 1 });
    return [(await call('DELETE', '/github', me.cookie)).status, await other];
  }

  test('a disconnect and a sign-in to another GitHub account that run at once both finish', async (t) => {
    const [me, first, second] = [await signUp(), onGithub(), onGithub()];
    await connect(me, first);
    const { finish } = await signIn(me, second);
    assert.deepEqual(await disconnectDuring(t, me, finish), [200, '/?github=connected']);
    assert.equal(await worksAs(me), `octo-${second}`);
    assert.deepEqual(left(first), NOTHING);
  });

  test('a disconnect and the deletion of the account that run at once both finish', async (t) => {
    const [me, person] = [await signUp(), onGithub()];
    await connect(me, person);
    const deletion = async () => (await call('DELETE', '/auth/account', me.cookie)).status;
    assert.deepEqual(await disconnectDuring(t, me, deletion), [200, 204]);
    assert.deepEqual(left(person), NOTHING);
  });

  test('a new connection stands when GitHub cannot revoke the old one', async () => {
    const [me, first, second] = [await signUp(), onGithub(), onGithub()];
    await connect(me, first);
    for (const what of ['grant', 'token']) down.add(`/applications/id/${what}`);
    await connect(me, second);
    await connect(me, second);
    assert.equal(await worksAs(me), `octo-${second}`);
  });

  test('a disconnect works while GitHub is down, and after GitHub ended the token', async () => {
    const [me, person] = [await signUp(), onGithub()];
    await connect(me, person);
    down.add('/applications/id/grant');
    assert.equal((await call<GithubDTO>('DELETE', '/github', me.cookie)).data.account, null);
    down.clear();
    live.delete((await connect(me, person)).token);
    assert.equal((await call<GithubDTO>('DELETE', '/github', me.cookie)).data.account, null);
  });
});
