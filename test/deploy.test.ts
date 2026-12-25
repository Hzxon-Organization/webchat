import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { promisify } from 'node:util';
import { connectPostgres, type Sql } from '../server/sql.ts';
import { freshDatabase } from './database.ts';

const sh = promisify(execFile);
const repo = path.join(import.meta.dirname, '..');
const url = process.env.WEBCHAT_TEST_DATABASE_URL;

const COMMANDS = {
  'apt-get': '',
  chown: '',
  createdb: '',
  createuser: '',
  useradd: '',
  install: '',
  psql: 'PATH=${PATH#*:}; exec psql "$@" -d "$TEST_DATABASE"',
  runuser: 'shift 3; exec "$@"',
  tailscale: `[ "$1" != status ] || echo '{"MagicDNSSuffix":"example.ts.net"}'`,
  systemctl: `[ "$*" = "restart webchat" ] || exit 0
if [ -f "$ROOT/pid" ]; then
  kill "$(cat "$ROOT/pid")"
  while kill -0 "$(cat "$ROOT/pid")" 2>/dev/null; do sleep 0.05; done
fi
cd "$REPO"
DATABASE_URL=$TEST_DATABASE FILES_DIR=$ROOT/files PORT=$TEST_PORT "$NODE" --env-file="$ROOT/etc/webchat.env" --import tsx server/index.ts >>"$ROOT/log" 2>&1 &
echo $! >"$ROOT/pid"`,
};

describe('deploy/setup.sh on a server, with stand-ins for what needs root', { skip: !url && !process.env.GITHUB_ACTIONS && 'set WEBCHAT_TEST_DATABASE_URL to a Postgres that may create databases' }, () => {
  let database: Awaited<ReturnType<typeof freshDatabase>>;
  let sql: Sql;
  let root: string;
  let port: number;
  let env: NodeJS.ProcessEnv;
  const settings = () => fs.readFile(path.join(root, 'etc/webchat.env'), 'utf8');
  const setUp = () => sh('sh', [path.join(root, 'setup.sh')], { env });
  const stored = () => sql.query<{ value: string }>("SELECT value FROM webchat.meta WHERE key = 'vapid_keys'");
  const served = async () => {
    const { stdout } = await sh('curl', ['-fsS', '--retry', '50', '--retry-delay', '1', '--retry-connrefused', `http://127.0.0.1:${port}/api/config`]);
    return (JSON.parse(stdout) as { vapidPublicKey: string }).vapidPublicKey;
  };

  before(async () => {
    assert.ok(url, 'the job that runs this test must set WEBCHAT_TEST_DATABASE_URL');
    database = await freshDatabase();
    sql = connectPostgres({ connectionString: database!.url });
    const probe = net.createServer().listen(0, '127.0.0.1');
    await new Promise((resolve) => probe.once('listening', resolve));
    port = (probe.address() as net.AddressInfo).port;
    await new Promise((resolve) => probe.close(resolve));

    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-deploy-')));
    for (const dir of ['bin', 'sbin', 'etc/apt/sources.list.d', 'etc/systemd/system', 'etc/cron.d', 'app/repo/.git']) await fs.mkdir(path.join(root, dir), { recursive: true });
    await fs.writeFile(path.join(root, 'etc/apt/sources.list.d/done.list'), 'deb.nodesource.com apt.postgresql.org');
    await fs.writeFile(path.join(root, 'sbin/webchat-deploy'), '#!/bin/sh\n', { mode: 0o755 });
    for (const [command, body] of Object.entries(COMMANDS)) await fs.writeFile(path.join(root, 'bin', command), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    const script = await fs.readFile(path.join(repo, 'deploy/setup.sh'), 'utf8');
    await fs.writeFile(path.join(root, 'setup.sh'), script.replaceAll('/etc/', `${root}/etc/`).replaceAll('/usr/local/sbin', `${root}/sbin`).replaceAll('/srv/webchat', `${root}/app`).replaceAll('127.0.0.1:3000', `127.0.0.1:${port}`));
    env = { ...process.env, SUDO_USER: '', PATH: `${root}/bin:${process.env.PATH}`, ROOT: root, REPO: repo, NODE: process.execPath, TEST_DATABASE: database!.url, TEST_PORT: String(port) };
  });

  after(async () => {
    process.kill(Number(await fs.readFile(path.join(root, 'pid'), 'utf8')));
    await sql.close();
    await database!.drop();
    await fs.rm(root, { recursive: true, force: true });
  });

  test('moves the push keys a running server has into its settings, and a dump holds them no more (K-140)', { timeout: 60_000 }, async () => {
    await fs.writeFile(path.join(root, 'etc/webchat.env'), 'HOST=127.0.0.1\nINVITE_CODE=ours', { mode: 0o600 });
    await sh(path.join(root, 'bin/systemctl'), ['restart', 'webchat'], { env });
    const before = await served();
    const { publicKey, privateKey } = JSON.parse((await stored())[0]!.value) as { publicKey: string; privateKey: string };
    assert.equal(before, publicKey);

    await setUp();
    assert.equal(await served(), before, 'every push subscription depends on this key');
    assert.deepEqual(await stored(), [], 'the private key is still in the database');
    assert.equal((await settings()).replace(/^BARK_TOKEN_SECRET=.*\n\n/m, ''), `HOST=127.0.0.1\nINVITE_CODE=ours\nVAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\n`);
    assert.equal((await fs.stat(path.join(root, 'etc/webchat.env'))).mode & 0o777, 0o600);
  });

  test('changes nothing when it runs again (K-140)', { timeout: 60_000 }, async () => {
    const before = [await served(), await settings()];
    await setUp();
    assert.deepEqual([await served(), await settings()], before);
  });

  test('encrypts the tokens of Bark phones under a secret that it makes once and never prints (K-191)', { timeout: 60_000 }, async () => {
    const phone = 'ab'.repeat(32);
    await fs.writeFile(path.join(root, 'etc/webchat.env'), (await settings()).replace(/^BARK_TOKEN_SECRET=.*\n/m, ''));
    const [erin] = await sql.query<{ id: number }>("INSERT INTO webchat.users (username, display_name, password_hash, created_at) VALUES ('erin', 'Erin', '', 0) RETURNING id");
    await sql.query("INSERT INTO webchat.bark_devices (device_key, user_id, device_token, created_at, seen_at) VALUES ('key', $1, $2, 0, 0)", [erin!.id, phone]);
    const tokens = async () => (await sql.query<{ device_token: string }>('SELECT device_token FROM webchat.bark_devices')).map((row) => row.device_token);

    const { stdout, stderr } = await setUp();
    const [token] = await tokens();
    assert.notEqual(token, phone, 'the token is still in the database');
    const [, secret] = /^BARK_TOKEN_SECRET=([0-9a-f]{64})$/m.exec(await settings())!;
    assert.ok(!(stdout + stderr + (await fs.readFile(path.join(root, 'log'), 'utf8'))).includes(secret!));

    const before = await settings();
    await setUp();
    assert.deepEqual([await settings(), await tokens()], [before, [token]]);
  });

  test('gives a new server push keys that its database does not hold (K-140)', { timeout: 60_000 }, async () => {
    await fs.rm(path.join(root, 'etc/webchat.env'));
    await sql.query('DROP SCHEMA webchat CASCADE');
    await setUp();
    const publicKey = await served();
    assert.deepEqual(await stored(), [], 'the private key is still in the database');
    assert.match(await settings(), new RegExp(`^VAPID_PUBLIC_KEY=${publicKey}\\nVAPID_PRIVATE_KEY=[\\w-]{43}$`, 'm'));
    assert.match(await settings(), /^BARK_TOKEN_SECRET=[0-9a-f]{64}$/m);
  });
});
