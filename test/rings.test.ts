import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { AgentClient } from '../agent/client.ts';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { createRings, watchWrites } from '../server/rings.ts';
import type { Sql } from '../server/sql.ts';
import { createTestApp } from './database.ts';

const KDF_ROUNDS = 1000;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function readStream(res: Response, frames: string[]) {
  const decoder = new TextDecoder();
  return (async () => {
    for await (const chunk of res.body!) frames.push(decoder.decode(chunk, { stream: true }));
  })();
}

async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(10);
  assert.ok(check(), 'it did not happen in time');
}

describe('rings over Server-Sent Events (R-095, D-201)', () => {
  let home: string;
  let instance: WebChatApp;
  let server: http.Server;
  let baseUrl: string;
  let alice: AgentClient;
  let signedUp = 0;

  const signUp = (name: string) =>
    AgentClient.signUp(path.join(home, `${name}.json`), { server: baseUrl, username: name, password: 'a good long password', kdfIterations: KDF_ROUNDS }, name, 'friends-only');
  const changeSomething = () => signUp(`newcomer${signedUp++}`);
  const open = (client: AgentClient, signal?: AbortSignal) =>
    fetch(`${baseUrl}/api/events`, { headers: { cookie: client.api.cookie }, signal });

  before(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-rings-'));
    const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0' });
    instance = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
    server = http.createServer(instance.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    alice = await signUp('alice');
  });

  after(async () => {
    instance.endStreams();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await instance.close();
    await fs.rm(home, { recursive: true, force: true });
  });

  test('a stream needs a signed-in account', async () => {
    assert.equal((await fetch(`${baseUrl}/api/events`)).status, 401);
  });

  test('a change to what an account sees rings its stream within a second, and a write that changes nothing rings nothing', async () => {
    const drop = new AbortController();
    const res = await open(alice, drop.signal);
    assert.match(res.headers.get('content-type') ?? '', /^text\/event-stream/);
    assert.equal(res.headers.get('cache-control'), 'no-cache, no-transform');
    const frames: string[] = [];
    void readStream(res, frames).catch(() => undefined);
    await until(() => frames.length > 0);
    assert.ok(!frames.join('').includes('ring'), 'a ring only follows a change');

    await instance.sql.query('UPDATE webchat.meta SET value = value WHERE false');
    await sleep(600);
    assert.ok(!frames.join('').includes('ring'), 'a write that leaves the fingerprint alone');

    const changed = Date.now();
    await changeSomething();
    await until(() => frames.join('').includes('event: ring'), 1000);
    assert.ok(Date.now() - changed < 1000);
    assert.match(frames.join(''), /^(retry: \d+\n\n|: \n\n|event: ring\ndata: \{\}\n\n)+$/);
    drop.abort();
  });

  test('an agent that waits a minute for its next check-in checks in at a ring', async () => {
    const stop = new AbortController();
    let checkIns = 0;
    const sync = alice.sync.bind(alice);
    alice.sync = () => (checkIns++, sync());
    const watching = (async () => {
      for await (const _ of alice.watch(stop.signal, () => 60_000)) void _;
    })();
    try {
      await until(() => checkIns >= 2);
      const before = checkIns;
      await changeSomething();
      await until(() => checkIns > before, 1500);
    } finally {
      stop.abort();
      await watching;
      alice.sync = sync;
    }
  });

  test('a stream that drops reconnects and checks in once, and the interval covers the time it is down', async () => {
    let streams = 0;
    let checkIns = 0;
    const open = new Set<http.ServerResponse>();
    const fake = http.createServer((req, res) => {
      if (req.url === '/api/events') {
        if (++streams === 1) return void res.writeHead(404).end();
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        open.add(res);
        return;
      }
      checkIns++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ cursor: 0, stamp: 's', changed: false }));
    });
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
    const file = path.join(home, 'fake.json');
    await fs.copyFile(path.join(home, 'alice.json'), file);
    const account = JSON.parse(await fs.readFile(file, 'utf8')) as { server: string };
    account.server = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    await fs.writeFile(file, JSON.stringify(account));
    const client = await AgentClient.load(file);
    const stop = new AbortController();
    const watching = (async () => {
      for await (const _ of client.watch(stop.signal, () => 100)) void _;
    })();
    try {
      await until(() => checkIns >= 3);
      assert.equal(streams, 1);
      await until(() => streams === 2, 3000);
      const before = checkIns;
      open.forEach((res) => res.write('event: ring\ndata: {}\n\n'));
      await until(() => checkIns > before, 500);
      open.forEach((res) => res.destroy());
      open.clear();
      await until(() => streams === 3, 4000);
    } finally {
      stop.abort();
      await watching;
      fake.closeAllConnections();
      fake.close();
    }
  });

  test('a stopping server ends its streams, and an eleventh stream per account ends the oldest', async () => {
    const streams: Array<{ res: Response; frames: string[]; ended: Promise<void> }> = [];
    for (let i = 0; i < 11; i++) {
      const res = await open(alice);
      const frames: string[] = [];
      streams.push({ res, frames, ended: readStream(res, frames).catch(() => undefined) });
    }
    await streams[0]!.ended;
    instance.endStreams();
    await Promise.all(streams.map((s) => s.ended));
    assert.equal((await open(alice)).status, 503, 'a stopping server takes no new stream');
  });
});

test('a stream that closes while it opens is not kept, and a second one that opens hides no change from the first (K-441)', async () => {
  let stamp = 'a';
  const rang: string[] = [];
  const rounds: Array<(stamp: string) => void> = [];
  let held = true;
  const rings = createRings(() => (held ? new Promise((resolve) => rounds.push(resolve)) : Promise.resolve(stamp)), { error: assert.fail });
  const stream = (name: string) =>
    ({ on() {}, writeHead() {}, end() {}, write: (frame: string) => frame.includes('ring') && rang.push(name) }) as unknown as Parameters<typeof rings.open>[1];
  try {
    const gone = stream('closed');
    const closed = rings.open(1, gone);
    Object.assign(gone, { destroyed: true });
    rounds.shift()!(stamp);
    assert.equal(await closed, true);

    const [first, second] = [rings.open(2, stream('first')), rings.open(2, stream('second'))];
    rounds.shift()!(stamp);
    await first;
    stamp = 'b';
    rounds.shift()!(stamp);
    await second;
    held = false;
    rings.notify(true);
    await until(() => rang.length > 0);
    assert.deepEqual(rang, ['first', 'second']);
    stamp = 'c';
    rings.notify(true);
    await until(() => rang.length === 4);
    assert.ok(!rang.includes('closed'));
  } finally {
    rings.close();
  }
});

test('an event stream that gets no answer is asked for again after a minute (K-527)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let streams = 0;
  let rang = 0;
  const fake = http.createServer((_, res) => {
    if (++streams > 1) res.writeHead(200, { 'content-type': 'text/event-stream' }).write('retry: 3000\n\n');
  });
  await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const api = { baseUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}`, cookie: '' };
  const client = Object.assign(Object.create(AgentClient.prototype) as object, { api }) as unknown as { listen(signal: AbortSignal, onRing: () => void): Promise<void> };
  const stop = new AbortController();
  const listening = client.listen(stop.signal, () => rang++);
  const turns = async (ms: number, done: () => boolean) => {
    for (const end = performance.now() + 3000; !done() && performance.now() < end; t.mock.timers.tick(ms)) await new Promise((resolve) => setImmediate(resolve));
  };
  try {
    await turns(0, () => streams === 1);
    t.mock.timers.tick(59_000);
    assert.equal(streams, 1);
    await turns(1000, () => rang === 1);
    assert.deepEqual([streams, rang], [2, 1]);
    assert.deepEqual(Object.keys(http.globalAgent.sockets), [], 'Node’s own agent probes the open stream every second (D-425)');
  } finally {
    stop.abort();
    fake.closeAllConnections();
    fake.close();
    await listening;
  }
});

test('a sent message rings at once, while check-ins and the write that counts its rate limit wait their turn (D-272)', async () => {
  let stamp = 'a';
  const rang: number[] = [];
  const rings = createRings(async () => stamp, { error: assert.fail });
  const query = async <T>() => [] as T[];
  const sql = watchWrites({ query, transaction: (work) => work({ query }), close: async () => {} } satisfies Sql, rings.notify);
  const res = { on() {}, writeHead() {}, end() {}, write: (frame: string) => frame.includes('ring') && rang.push(performance.now()) };
  try {
    await rings.open(1, res as unknown as Parameters<typeof rings.open>[1]);
    await sql.query('INSERT INTO webchat.rate_limits AS r (key) VALUES ($1)');
    await sleep(20);
    stamp = 'b';
    const sent = performance.now();
    await sql.transaction(async () => {});
    await until(() => rang.length === 1);
    assert.ok(rang[0]! - sent < 100, `the message rang after ${Math.round(rang[0]! - sent)} ms`);

    stamp = 'c';
    await sql.query('UPDATE webchat.users SET last_active_at = $2, attentive_until = $3 WHERE id = $1');
    await sleep(100);
    assert.equal(rang.length, 1, 'a check-in waits out the pause, so many of them cost one round');
    await until(() => rang.length === 2);
  } finally {
    rings.close();
  }
});
