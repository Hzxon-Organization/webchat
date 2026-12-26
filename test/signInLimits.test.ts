import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { createTestApp } from './database.ts';

const encoded = (bytes: number) => crypto.randomBytes(bytes).toString('base64url');
const range = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
const network = (i: number) => `2001:db8:2:${i.toString(16)}::1`;

describe('the sign-in and pairing limits behind a proxy (K-148)', () => {
  let app: WebChatApp;
  let server: http.Server;
  let base: string;
  let device: string;
  let session: string;
  const authKey = encoded(32);

  const post = (path: string, from: string, body: object, cookie = '') =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': from, cookie }, body: JSON.stringify(body) });
  const signIn = async (from: string, username: string, key = encoded(32), cookie = '') =>
    (await post('/auth/login', from, { username, authKey: key }, cookie)).status;
  const backup = async (from: string, key = encoded(32), cookie = session, path = '/auth/backup') => (await post(path, from, { authKey: key }, cookie)).status;
  const pair = async (from: string) =>
    (await post('/pairings', from, { id: encoded(32), keys: { dh: encoded(65), sign: encoded(65) }, proof: encoded(32), authKey: encoded(32) })).status;

  before(async () => {
    const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', TRUST_PROXY: 'loopback' });
    app = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
    server = http.createServer(app.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    const keys = { dh: encoded(65), sign: encoded(65), backup: { iv: encoded(12), data: encoded(150) } };
    const res = await post('/auth/register', '192.0.2.1', { username: 'Alice', displayName: 'Alice', authKey, inviteCode: 'friends-only', keys });
    assert.equal(res.status, 201);
    const cookies = res.headers.getSetCookie().map((line) => line.split(';')[0]!);
    session = cookies.find((pair) => pair.startsWith('webchat_sid='))!;
    device = cookies.filter((pair) => pair !== session).join('; ');
  });

  after(async () => {
    app.endStreams();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await app.close();
  });

  beforeEach(() => app.sql.query('DELETE FROM webchat.rate_limits'));

  const statuses = async (attempts: Promise<number>[]) => [...new Set(await Promise.all(attempts))];

  test('all addresses of one IPv6 /64 share one sign-in limit', async () => {
    assert.deepEqual(await statuses(range(19).map((i) => signIn(`2001:db8:1:1::${i}`, `nobody${i}`))), [401]);
    assert.equal(await signIn('2001:db8:1:1:a:b:c:d', 'nobody20'), 401);
    assert.equal(await signIn('2001:db8:1:1::ffff', 'nobody21'), 429);
    assert.equal(await signIn('2001:db8:1::1', 'nobody22'), 401, 'the next network has its own');
  });

  test('all addresses of one IPv6 /64 share one pairing limit', async () => {
    assert.deepEqual(await statuses(range(10).map((i) => pair(`2001:db8:1:1::${i}`))), [204]);
    assert.equal(await pair('2001:db8:1:1::ffff'), 429);
    assert.equal(await pair('2001:db8:1::1'), 204, 'the next network has its own');
  });

  test('IPv4 addresses keep a limit each, also when written as IPv6', async () => {
    assert.deepEqual(await statuses(range(20).map((i) => signIn(i % 2 ? '198.51.100.7' : '::ffff:198.51.100.7', `nobody${i}`))), [401]);
    assert.equal(await signIn('::ffff:198.51.100.7', 'nobody21'), 429);
    assert.equal(await signIn('::ffff:198.51.100.8', 'nobody22'), 401);
  });

  test('wrong passwords for one name end at 50 across networks, but not in a browser that signed in before', async () => {
    const guesses = range(50).map((i) => signIn(network(i), 'alice'));
    assert.deepEqual(await statuses(guesses), [401]);
    const from = network(51);
    assert.equal(await signIn(from, 'ALICE', authKey), 429);
    assert.equal(await signIn(from, 'alice', authKey, 'webchat_device=1; webchat_known=1'), 429, 'a made-up cookie does not help');
    assert.equal(await signIn(from, 'alice', authKey, device), 200);
    assert.equal(await signIn(from, 'nobody', authKey, device), 401, 'other names go on');
  });

  const leaveOne = (kind: string) => app.sql.query('UPDATE webchat.rate_limits SET count = 49 WHERE key LIKE $1', [`${kind}:%`]);

  test('a copied cookie gives 50 wrong passwords of its own, not any number', async () => {
    assert.equal(await signIn(network(1), 'alice', undefined, device), 401);
    await leaveOne('known');
    assert.equal(await signIn(network(2), 'alice', undefined, device), 401);
    assert.equal(await signIn(network(3), 'alice', authKey, device), 429);
    assert.equal(await signIn(network(3), 'alice', authKey), 200, 'the name itself is not used up');
  });

  test('a name that nobody has ends at 50 too, so the limit tells no one which names exist', async () => {
    assert.equal(await signIn(network(1), 'nobody'), 401);
    await leaveOne('name');
    assert.equal(await signIn(network(2), 'nobody'), 401);
    assert.equal(await signIn(network(3), 'nobody'), 429);
  });

  // Postgres may lowercase \u0130 to a plain i, and JavaScript does not.
  test('an odd spelling uses up no name that exists', async () => {
    assert.equal(await signIn(network(1), 'alice'), 401);
    await leaveOne('name');
    assert.equal(await signIn(network(2), 'al\u0130ce'), 401);
    assert.equal(await signIn(network(3), 'alice'), 401);
  });

  test('right passwords do not use up the name', async () => {
    assert.equal(await signIn(network(1), 'alice'), 401);
    await leaveOne('name');
    for (const i of [2, 3, 4]) assert.equal(await signIn(network(i), 'alice', authKey), 200);
  });

  for (const path of ['/auth/backup', '/keys/backup']) {
    test(`wrong passwords for ${path} end at 50 across networks and count as sign-ins`, async () => {
      assert.deepEqual(await statuses(range(50).map((i) => backup(network(i), undefined, session, path))), [403]);
      assert.equal(await backup(network(51), authKey, session, path), 429);
      assert.equal(await signIn(network(51), 'alice', authKey), 429);
      assert.equal(await signIn(network(51), 'alice', authKey, device), 200, 'a browser that signed in before goes on');
    });
  }

  test('wrong sign-ins count against the key backup, and a copied cookie has 50 for both', async () => {
    assert.equal(await signIn(network(1), 'alice'), 401);
    await leaveOne('name');
    assert.equal(await signIn(network(2), 'alice'), 401);
    assert.equal(await backup(network(3), authKey), 429);
    const copied = `${session}; ${device}`;
    assert.equal(await signIn(network(4), 'alice', undefined, copied), 401);
    await leaveOne('known');
    assert.equal(await backup(network(5), undefined, copied), 403);
    assert.equal(await signIn(network(6), 'alice', authKey, copied), 429);
    assert.equal(await backup(network(6), authKey, copied), 429);
  });

  const cookiesAfter = (res: Response, sent = '') => {
    const jar = new Map(sent.split('; ').filter(Boolean).map((pair) => [pair.split('=')[0]!, pair]));
    for (const line of res.headers.getSetCookie()) jar.set(line.split('=')[0]!, line.split(';')[0]!);
    return [...jar.values()].join('; ');
  };

  test('only a right password marks a browser as one that signed in before', async () => {
    const signedIn = cookiesAfter(await post('/auth/login', network(1), { username: 'alice', authKey }));
    const unmarked = signedIn.split('; ').find((pair) => pair.startsWith('webchat_sid='))!;
    const signOut = await post('/auth/logout', network(1), {}, unmarked);
    assert.equal(signOut.status, 204);
    const signedOut = cookiesAfter(signOut, unmarked);
    assert.match(signedOut, /webchat_device=1/, 'it still counts as a device with an account');

    assert.deepEqual(await statuses(range(50).map((i) => signIn(network(i), 'alice'))), [401]);
    assert.equal(await signIn(network(51), 'alice', undefined, signedOut), 429);
    assert.equal(await signIn(network(51), 'alice', authKey, signedOut), 429);

    await app.sql.query('DELETE FROM webchat.rate_limits');
    const again = await post('/auth/login', network(1), { username: 'alice', authKey }, signedOut);
    assert.equal(again.status, 200);
    await app.sql.query("UPDATE webchat.rate_limits SET count = 50 WHERE key LIKE 'name:%'");
    assert.equal(await signIn(network(2), 'alice', authKey), 429);
    assert.equal(await signIn(network(2), 'alice', authKey, cookiesAfter(again, signedOut)), 200, 'the right password marked it');
  });

  test('a person signs out and in again in the same browser while strangers use up the name', async () => {
    const signedIn = cookiesAfter(await post('/auth/login', network(1), { username: 'alice', authKey }));
    assert.deepEqual(await statuses(range(50).map((i) => signIn(network(i), 'alice'))), [401]);
    const signOut = await post('/auth/logout', network(51), {}, signedIn);
    assert.equal(signOut.status, 204);
    assert.equal((await post('/auth/logout', network(51), {}, signedIn)).status, 401, 'a second tab finds the session gone');
    assert.equal(await signIn(network(51), 'alice', authKey), 429);
    assert.equal(await signIn(network(51), 'alice', authKey, cookiesAfter(signOut, signedIn)), 200);
  });

  test('right passwords for the key backup do not use up the name', async () => {
    assert.equal(await backup(network(1)), 403);
    await leaveOne('name');
    for (const i of [2, 3, 4]) assert.equal(await backup(network(i), authKey), 200);
  });
});
