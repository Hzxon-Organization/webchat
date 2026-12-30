import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { createRings, watchWrites } from '../server/rings.ts';
import type { Sql } from '../server/sql.ts';
import { createTestApp } from './database.ts';
import { Person } from './person.ts';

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
  let instance: WebChatApp;
  let server: http.Server;
  let baseUrl: string;
  let alice: Person;
  let signedUp = 0;

  const signUp = (name: string) => Person.signUp(baseUrl, name, undefined, undefined, 1000);
  const changeSomething = () => signUp(`newcomer${signedUp++}`);
  const open = ({ cookie }: Person, signal?: AbortSignal) => fetch(`${baseUrl}/api/events`, { headers: { cookie }, signal });

  before(async () => {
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
