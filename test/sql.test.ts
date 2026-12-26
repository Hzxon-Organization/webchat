import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mock, test, type TestContext } from 'node:test';
import tls from 'node:tls';
import { inspect } from 'node:util';
import pg from 'pg';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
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
  assert.equal(await sslFor('postgres://chat:secret@db:5432/webchat?sslmode=disable'), false);
});

test('a host that is not loopback still uses TLS by default', async () => {
  assert.deepEqual(await sslFor('postgres://chat:secret@db:5432/webchat'), { rejectUnauthorized: false });
  assert.deepEqual(await sslFor('postgres://chat:secret@db:5432/webchat?sslmode=require'), { rejectUnauthorized: false });
});

test('the IPv6 loopback address skips TLS', async () => {
  assert.equal(await sslFor('postgres://chat:secret@[::1]:5432/webchat'), false);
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

for (const [query, loopback, elsewhere] of [
  ['?sslmode=disable', 'plain', 'plain'],
  ['?sslmode=allow', 'plain', 'TLS'],
  ['?sslmode=prefer', 'plain', 'TLS'],
  ['?sslmode=no-verify', 'plain', 'TLS'],
  ['?sslmode=require&sslmode=require', 'TLS', 'TLS'],
] as const) {
  test(`${query} connects with ${loopback} on loopback and ${elsewhere} elsewhere`, async (t) => {
    const connect = await tlsPostgres(t);
    assert.deepEqual(await connect('127.0.0.1', query), { saw: [`${loopback} chat`], error: undefined });
    assert.deepEqual(await connect('0.0.0.0', query), { saw: [`${elsewhere} chat`], error: undefined });
  });
}

test('a URL without sslmode connects as before: plain on loopback, unverified elsewhere', async (t) => {
  const connect = await tlsPostgres(t);
  assert.deepEqual(await connect('127.0.0.1', ''), { saw: ['plain chat'], error: undefined });
  assert.deepEqual(await connect('0.0.0.0', ''), { saw: ['TLS chat'], error: undefined });
});

for (const [name, value] of [['PGSSLMODE', 'no-verify'], ['PGSSLMODE', 'require'], ['PGSSLNEGOTIATION', 'direct'], ['PGSSLNEGOTIATION', 'unknown']] as const) {
  for (const [host, query, saw, error] of [
    ['0.0.0.0', '?sslmode=disable', ['plain chat']],
    ['127.0.0.1', '', ['plain chat']],
    ['0.0.0.0', '?sslmode=require', ['TLS chat']],
    ['0.0.0.0', '?sslmode=verify-full', [], 'DEPTH_ZERO_SELF_SIGNED_CERT'],
  ] as const) {
    test(`${name}=${value} does not change the connection to ${host}${query}`, async (t) => {
      const connect = await tlsPostgres(t);
      const before = process.env[name];
      t.after(() => {
        if (before === undefined) delete process.env[name];
        else process.env[name] = before;
      });
      process.env[name] = value;
      assert.deepEqual(await connect(host, query), { saw, error });
    });
  }
}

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
    assert.match(warning ?? '', /not verified/);
    assert.doesNotMatch(warning!, /secret/);
    assert.deepEqual(more, []);
  }
  assert.deepEqual(await warnings('postgres://chat:secret@db:5432/webchat?sslmode=verify-full'), []);
  assert.deepEqual(await warnings('postgres://chat:secret@db:5432/webchat', 'a CA'), []);
  assert.deepEqual(await warnings('postgres://chat:secret@db:5432/webchat?ssl=true'), []);
  assert.deepEqual(await warnings('postgres://chat:secret@localhost:5432/webchat'), []);
  assert.deepEqual(await warnings('postgres://chat:secret@localhost:5432/webchat?host=/var/run/postgresql'), []);
});

test('the server stops on an address it cannot read, and names the setting without its value (D-307)', () => {
  const env = { ...process.env, DATABASE_URL: 'postgres://chat:tulip/heron@db/webchat', PORT: '0' };
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env, encoding: 'utf8' });
  assert.equal(status, 1);
  assert.match(stderr, /DATABASE_URL \(ERR_INVALID_URL\).*%2F/);
  assert.doesNotMatch(stdout + stderr, /tulip|heron/);
});

test('no part of the password is printed when the first connection fails (D-307)', async (t) => {
  // A Postgres that refuses the user chat, and anyone else's database by its name.
  const server = net.createServer((socket) => {
    socket.once('data', (startup) => {
      const asked = startup.toString();
      const refusal = asked.includes('user\0chat\0') ? '28P01\0Mpassword authentication failed for user "chat"' : `3D000\0Mdatabase "${/database\0([^\0]+)/.exec(asked)?.[1]}" does not exist`;
      const fields = `SFATAL\0C${refusal}\0\0`;
      const head = Buffer.from('E\0\0\0\0');
      head.writeInt32BE(4 + fields.length, 1);
      socket.end(Buffer.concat([head, Buffer.from(fields)]));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  t.after(() => server.close());
  // Where node-postgres connects when an address holds no host.
  Object.assign(process.env, { PGHOST: '127.0.0.1', PGPORT: String(port) });

  for (const [address, reason] of [
    ['postgres://chat:tulip/heron@db/webchat', 'ERR_INVALID_URL'],
    ['postgres://chat:tulip?heron@db/webchat', 'ERR_INVALID_URL'],
    ['postgres://chat:tulip#heron@db/webchat', 'ERR_INVALID_URL'],
    ['postgres://chat:tulip@db:99999/webchat', 'ERR_INVALID_URL'],
    ['postgres://chat:tulip@db:54e2/webchat', 'ERR_INVALID_URL'],
    ['"postgres://chat:tulip@db/webchat"', 'ERR_INVALID_URL'],
    ['host=db user=chat password=tulip', 'ERR_INVALID_URL'],
    ['postgres://chat:tulip%E0heron@db/webchat', 'URIError'],
    ['postgres://chat:tulip@127.0.0.1/webchat?port=99999', 'ERR_SOCKET_BAD_PORT'],
    ['postgres://chat:tulip@127.0.0.1:1/webchat', 'ECONNREFUSED'],
    [`postgres://chat:tulip@127.0.0.1:${port}/webchat`, '28P01'],
    [`postgres://chat:tulip@127.0.0.1:${port}/webchat?sslmode=require`, 'There was an error establishing an SSL connection'],
    // Part of the password reads as the host or the port.
    ['postgres://chat:x@tulip.localhost:1#heron@db/webchat'],
    ['postgres://chat:x@tulip.localhost:1/heron@db/webchat'],
    ['postgres://chat:x@tulip.localhost:1?heron@db/webchat'],
    ['postgres://chat:x@tulip.localhost:1'],
    ['postgres://chat.localhost:4821/heron@db/webchat'],
    // Part of the password reads as the database.
    [`postgres://127.0.0.1:${port}/heron@db/webchat`, '3D000'],
    ['postgres:/chat:tulip@db/webchat', '3D000'],
    ['chat:tulip@db/webchat', '3D000'],
  ] as const) {
    await t.test(address, async () => {
      warned.resetCalls();
      const error = await createApp(loadConfig({ DATABASE_URL: address })).then(() => assert.fail('the app opened'), (failure: Error) => failure);
      assert.doesNotMatch(inspect([error, warned.calls.map((call) => call.arguments)], { depth: null }), /ulip|heron|4821/);
      assert.match(error.message, new RegExp(`DATABASE_URL \\(${reason ?? '\\w+'}\\).*%2F`));
    });
  }
});

for (const parameter of ['sslrootcert=/tulip', 'sslcert=/tulip', 'sslkey=/tulip', 'sslnegotiation=direct']) {
  test(`the server stops on ${parameter}, and names the settings to use instead (D-325)`, async () => {
    for (const sslmode of ['', 'sslmode=disable&', 'sslmode=verify-full&']) {
      warned.resetCalls();
      const config = loadConfig({ DATABASE_URL: `postgres://chat:tulip@0.0.0.0:1/webchat?${sslmode}${parameter}`, DATABASE_CA_CERT: cert });
      const error = await createApp(config).then(() => assert.fail('the app opened'), (failure: Error) => failure);
      assert.match(error.message, /sslmode=verify-full.*DATABASE_CA_CERT/);
      assert.doesNotMatch(inspect(error), /tulip/);
      assert.equal(warned.callCount(), 0);
    }
  });
}

for (const query of ['sslmode=VERIFY-FULL', 'sslmode=verify_full', 'sslmode=', 'sslmode=disable&sslmode=verify-full']) {
  test(`the server stops on ${query}, and lists the values that sslmode takes (D-344)`, async () => {
    for (const host of ['127.0.0.1', '0.0.0.0']) {
      warned.resetCalls();
      const error = await createApp(loadConfig({ DATABASE_URL: `postgres://chat:tulip@${host}:1/webchat?${query}` })).then(() => assert.fail('the app opened'), (failure: Error) => failure);
      assert.match(error.message, /sslmode in DATABASE_URL.* disable, allow, prefer, require, verify-ca, verify-full, no-verify\./);
      assert.doesNotMatch(inspect(error), /tulip|VERIFY|verify_full/);
      assert.equal(warned.callCount(), 0);
    }
  });
}

test('a password escaped as that message says arrives as it was', async () => {
  const sql = connectPostgres({ connectionString: 'postgres://chat:%25%2F%3F%23%40@localhost:5432/webchat' });
  await sql.close();
  assert.equal(new pg.Client(sql.pool.options).password, '%/?#@');
});
