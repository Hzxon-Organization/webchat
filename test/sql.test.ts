import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mock, test, type TestContext } from 'node:test';
import tls from 'node:tls';
import { connectPostgres } from '../server/sql.ts';

const warned = mock.method(console, 'warn', () => undefined).mock;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webchat-sql-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key.pem', '-out', 'cert.pem', '-subj', '/CN=db', '-addext', 'subjectAltName=IP:0.0.0.0'], { cwd: dir, stdio: 'ignore' });
const [key, cert] = ['key.pem', 'cert.pem'].map((name) => fs.readFileSync(path.join(dir, name), 'utf8'));
fs.rmSync(dir, { recursive: true });

async function tlsPostgres(t: TestContext, listen: net.ListenOptions = { port: 0, host: '0.0.0.0' }) {
  const logins: string[] = [];
  const signIn = (socket: net.Socket, startup: string | Buffer) => {
    logins.push(`${socket instanceof tls.TLSSocket ? 'TLS' : 'plain'} ${/user\0(\w+)/.exec(startup.toString())?.[1]}`);
    // AuthenticationOk, then ReadyForQuery.
    socket.write(Buffer.from('R\0\0\0\x08\0\0\0\0Z\0\0\0\x05I', 'latin1'));
  };
  const server = net.createServer((socket) => {
    socket.on('error', () => undefined);
    socket.once('data', (first) => {
      // Only an SSLRequest is 8 bytes long.
      if (first.length !== 8) return signIn(socket, first);
      socket.write('S');
      const secure = new tls.TLSSocket(socket, { isServer: true, key, cert });
      secure.on('error', () => undefined);
      secure.once('data', (startup) => signIn(secure, startup));
    });
  });
  await new Promise<void>((resolve) => server.listen(listen, resolve));
  t.after(() => server.close());
  // The address of a Unix socket is a string, without a port.
  const { port = 5432 } = server.address() as AddressInfo;
  return async (host: string, query: string, caCert?: string) => {
    logins.length = 0;
    const sql = connectPostgres({ connectionString: `postgres://chat:secret@${host}:${port}/webchat${query}`, caCert });
    const error = await sql.pool.connect().then((client) => client.release(true), (reason: NodeJS.ErrnoException) => reason);
    await sql.close();
    return { saw: [...logins], error: error?.code };
  };
}

async function sslFor(connectionString: string) {
  const sql = connectPostgres({ connectionString });
  await sql.close();
  // node-postgres lets sslmode in the URL override the ssl option, so it must be gone.
  assert.equal(new URL(sql.pool.options.connectionString!).searchParams.has('sslmode'), false);
  return sql.pool.options.ssl;
}

test('sslmode=disable turns TLS off for a host that is not loopback', async () => {
  assert.equal(await sslFor('postgres://chat:secret@db:5432/webchat?sslmode=disable'), undefined);
});

test('a host that is not loopback still uses TLS by default', async () => {
  assert.deepEqual(await sslFor('postgres://chat:secret@db:5432/webchat'), { rejectUnauthorized: false });
  assert.deepEqual(await sslFor('postgres://chat:secret@db:5432/webchat?sslmode=require'), { rejectUnauthorized: false });
});

test('the IPv6 loopback address skips TLS', async () => {
  assert.equal(await sslFor('postgres://chat:secret@[::1]:5432/webchat'), undefined);
});

for (const sslmode of ['verify-ca', 'verify-full']) {
  test(`sslmode=${sslmode} signs in only to a server whose certificate it can check`, async (t) => {
    const connect = await tlsPostgres(t);
    assert.deepEqual(await connect('0.0.0.0', `?sslmode=${sslmode}`), { saw: [], error: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
    assert.deepEqual(await connect('0.0.0.0', `?sslmode=${sslmode}`, cert), { saw: ['TLS chat'], error: undefined });
  });

  test(`sslmode=${sslmode} holds on loopback, and refuses a certificate for another host`, async (t) => {
    const connect = await tlsPostgres(t);
    assert.deepEqual(await connect('127.0.0.1', `?sslmode=${sslmode}`, cert), { saw: [], error: 'ERR_TLS_CERT_ALTNAME_INVALID' });
  });
}

test('sslmode=require encrypts, on loopback too, and checks nothing without a CA', async (t) => {
  const connect = await tlsPostgres(t);
  assert.deepEqual(await connect('0.0.0.0', '?sslmode=require'), { saw: ['TLS chat'], error: undefined });
  assert.deepEqual(await connect('127.0.0.1', '?sslmode=require'), { saw: ['TLS chat'], error: undefined });
});

test('a URL without sslmode connects as before: plain on loopback, unverified elsewhere', async (t) => {
  const connect = await tlsPostgres(t);
  assert.deepEqual(await connect('127.0.0.1', ''), { saw: ['plain chat'], error: undefined });
  assert.deepEqual(await connect('0.0.0.0', ''), { saw: ['TLS chat'], error: undefined });
});

test('a host in the query gets the TLS of a host before the ?', async (t) => {
  const connect = await tlsPostgres(t);
  assert.deepEqual(await connect('127.0.0.1', '?host=0.0.0.0'), { saw: ['TLS chat'], error: undefined });
  assert.deepEqual(await connect('127.0.0.1', '?host=0.0.0.0', cert), { saw: ['TLS chat'], error: undefined });
  assert.deepEqual(await connect('127.0.0.1', '?host=127.0.0.1&host=0.0.0.0'), { saw: ['TLS chat'], error: undefined });
  assert.deepEqual(await connect('127.0.0.1', '?host=0.0.0.0&sslmode=disable'), { saw: ['plain chat'], error: undefined });
  assert.deepEqual(await connect('0.0.0.0', '?host=127.0.0.1'), { saw: ['plain chat'], error: undefined });
});

test('a Unix socket in the query stays plain', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'webchat-sql-'));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const connect = await tlsPostgres(t, { path: path.join(folder, '.s.PGSQL.5432') });
  assert.deepEqual(await connect('localhost', `?host=${folder}`), { saw: ['plain chat'], error: undefined });
  assert.deepEqual(await connect('db', `?host=${folder}`, cert), { saw: ['plain chat'], error: undefined });
});

for (const ssl of ['no-verify', '0']) {
  test(`ssl=${ssl} does not undo sslmode=verify-full`, async (t) => {
    const connect = await tlsPostgres(t);
    assert.deepEqual(await connect('0.0.0.0', `?sslmode=verify-full&ssl=${ssl}`), { saw: [], error: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
    assert.deepEqual(await connect('0.0.0.0', `?sslmode=verify-full&ssl=${ssl}`, cert), { saw: ['TLS chat'], error: undefined });
  });
}

test('ssl without sslmode checks the certificate, unless it is no-verify or 0', async (t) => {
  const connect = await tlsPostgres(t);
  for (const ssl of ['true', '1', 'TRUE', 'verify-full']) {
    assert.deepEqual(await connect('0.0.0.0', `?ssl=${ssl}`), { saw: [], error: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
    assert.deepEqual(await connect('0.0.0.0', `?ssl=${ssl}`, cert), { saw: ['TLS chat'], error: undefined });
  }
  assert.deepEqual(await connect('127.0.0.1', '?ssl=no-verify'), { saw: ['TLS chat'], error: undefined });
  assert.deepEqual(await connect('0.0.0.0', '?ssl=0'), { saw: ['plain chat'], error: undefined });
});

test('only an unverified connection to another host logs a warning, without the password', async () => {
  const warnings = async (connectionString: string, caCert?: string) => {
    warned.resetCalls();
    await connectPostgres({ connectionString, caCert }).close();
    return warned.calls.map((call) => String(call.arguments[0]));
  };
  for (const address of ['db:5432/webchat', 'db:5432/webchat?sslmode=require', 'db:5432/webchat?sslmode=disable', 'db:5432/webchat?ssl=no-verify', 'localhost:5432/webchat?host=db']) {
    const [warning, ...more] = await warnings(`postgres://chat:secret@${address}`);
    assert.match(warning ?? '', /db:5432.*not verified/);
    assert.doesNotMatch(warning!, /secret/);
    assert.deepEqual(more, []);
  }
  assert.deepEqual(await warnings('postgres://chat:secret@db:5432/webchat?sslmode=verify-full'), []);
  assert.deepEqual(await warnings('postgres://chat:secret@db:5432/webchat', 'a CA'), []);
  assert.deepEqual(await warnings('postgres://chat:secret@db:5432/webchat?ssl=true'), []);
  assert.deepEqual(await warnings('postgres://chat:secret@localhost:5432/webchat'), []);
  assert.deepEqual(await warnings('postgres://chat:secret@localhost:5432/webchat?host=/var/run/postgresql'), []);
});
