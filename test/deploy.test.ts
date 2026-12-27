import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { promisify } from 'node:util';
import { diskStore } from '../server/files.ts';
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

// Nothing else is on the script's PATH, so a new command fails here before it can change the laptop.
const HARMLESS = ['cat', 'curl', 'dirname', 'grep', 'id', 'openssl', 'psql', 'python3', 'rm', 'sed', 'sh', 'sleep'];

describe('deploy/setup.sh on a server, with stand-ins for what needs root', { skip: !url && !process.env.GITHUB_ACTIONS && 'set WEBCHAT_TEST_DATABASE_URL to a Postgres that may create databases' }, () => {
  let database: Awaited<ReturnType<typeof freshDatabase>>;
  let sql: Sql;
  let root: string;
  let port: number;
  let env: NodeJS.ProcessEnv;
  const settings = () => fs.readFile(path.join(root, 'etc/webchat.env'), 'utf8');
  const setUp = (more?: NodeJS.ProcessEnv) => sh('sh', [path.join(root, 'setup.sh')], { env: { ...env, ...more } });
  const stored = () => sql.query<{ value: string }>("SELECT value FROM webchat.meta WHERE key = 'vapid_keys'");
  const served = async () => {
    const { stdout } = await sh('curl', ['-fsS', '--retry', '50', '--retry-delay', '1', '--retry-connrefused', `http://127.0.0.1:${port}/api/config`]);
    return (JSON.parse(stdout) as { vapidPublicKey: string }).vapidPublicKey;
  };
  const secrets = async () =>
    Object.fromEntries((await sql.query<{ key: string; value: string }>("SELECT key, value FROM webchat.meta WHERE key IN ('invite_code', 'files_secret')")).map((row) => [row.key, row.value]));
  const restartWith = async (change: (settings: string) => string) => {
    await fs.writeFile(path.join(root, 'etc/webchat.env'), change(await settings()));
    await sh(path.join(root, 'bin/systemctl'), ['restart', 'webchat'], { env });
    await served();
  };
  const signUp = async (username: string, inviteCode: string) => {
    const random = (bytes: number) => crypto.randomBytes(bytes).toString('base64url');
    const keys = { dh: random(65), sign: random(65), backup: { iv: random(12), data: random(100) } };
    const body = JSON.stringify({ username, displayName: username, authKey: random(32), keys, inviteCode });
    return (await fetch(`http://127.0.0.1:${port}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status;
  };
  /** Signs an address for a new file the way a reader of the dump would. */
  const leakFile = async (secret: string) => {
    const id = crypto.randomBytes(16).toString('base64url');
    await fs.mkdir(path.join(root, 'files'), { recursive: true });
    await fs.writeFile(path.join(root, 'files', id), 'ciphertext');
    const address = await diskStore('', secret, async () => []).downloadUrl(id, Date.now() + 3_600_000);
    return async () => (await fetch(`http://127.0.0.1:${port}${address}`)).status;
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
    for (const dir of ['bin', 'tools', 'sbin', 'etc/apt/sources.list.d', 'etc/systemd/system', 'etc/cron.d', 'app/repo/.git']) await fs.mkdir(path.join(root, dir), { recursive: true });
    await fs.writeFile(path.join(root, 'etc/apt/sources.list.d/done.list'), 'deb.nodesource.com apt.postgresql.org');
    await fs.writeFile(path.join(root, 'sbin/webchat-deploy'), '#!/bin/sh\n', { mode: 0o755 });
    for (const [command, body] of Object.entries(COMMANDS)) await fs.writeFile(path.join(root, 'bin', command), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    for (const command of HARMLESS) await fs.symlink((await sh('which', [command])).stdout.trim(), path.join(root, 'tools', command));
    const script = await fs.readFile(path.join(repo, 'deploy/setup.sh'), 'utf8');
    await fs.writeFile(path.join(root, 'setup.sh'), script.replaceAll('/etc/', `${root}/etc/`).replaceAll('/usr/local/sbin', `${root}/sbin`).replaceAll('/srv/webchat', `${root}/app`).replaceAll('127.0.0.1:3000', `127.0.0.1:${port}`));
    env = { ...process.env, SUDO_USER: '', PATH: `${root}/bin:${root}/tools`, ROOT: root, REPO: repo, NODE: process.execPath, TEST_DATABASE: database!.url, TEST_PORT: String(port) };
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
    assert.equal((await settings()).replace(/^BARK_TOKEN_SECRET=.*\n\n|\nFILES_SECRET=.*\n/gm, ''), `HOST=127.0.0.1\nINVITE_CODE=ours\nVAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\n`);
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

  test('moves the invite code and the files secret into the settings, where both keep working (K-192)', { timeout: 60_000 }, async () => {
    await restartWith((text) => text.replace(/^(INVITE_CODE|FILES_SECRET)=.*\n/gm, ''));
    const { invite_code: code, files_secret: secret } = await secrets();
    const download = await leakFile(secret!);
    assert.deepEqual([await signUp('before', code!), await download()], [201, 200], 'a server without the settings uses what it has');

    const { stdout, stderr } = await setUp();
    assert.deepEqual(await secrets(), {}, 'the database still holds them');
    assert.deepEqual([await signUp('after', code!), await download()], [201, 200], 'the code people were given, and an address that is out');
    for (const value of [code!, secret!]) assert.ok(!(stdout + stderr).includes(value));

    const before = await settings();
    await setUp();
    assert.equal(await settings(), before);
  });

  test('keeps the invite code of the settings, and drops an older one from the database (K-192)', { timeout: 60_000 }, async () => {
    await fs.writeFile(path.join(root, 'etc/webchat.env'), (await settings()).replace(/^INVITE_CODE=.*$/m, 'INVITE_CODE=ours'));
    await sql.query("INSERT INTO webchat.meta (key, value) VALUES ('invite_code', 'older') ON CONFLICT (key) DO UPDATE SET value = 'older'");
    await setUp();
    assert.deepEqual(await secrets(), {}, 'the database still holds them');
    assert.deepEqual((await settings()).match(/^INVITE_CODE=.*$/gm), ['INVITE_CODE=ours']);
    assert.deepEqual([await signUp('older', 'older'), await signUp('ours', 'ours')], [403, 201]);
  });

  test('loses and overrides nothing when the server ignores the settings, and says so (K-192)', { timeout: 60_000 }, async () => {
    await restartWith((text) => text.replace(/^(INVITE_CODE|FILES_SECRET)=.*\n/gm, ''));
    const kept = await secrets();
    const download = await leakFile(kept.files_secret!);
    await fs.appendFile(path.join(root, 'etc/webchat.env'), 'INVITE_CODE=ours\n');
    await assert.rejects(setUp({ INVITE_CODE: '', FILES_SECRET: '' }), /still keeps the invite code or the files secret in the database/);
    await served();
    assert.deepEqual(await secrets(), kept);
    assert.deepEqual((await settings()).match(/^(INVITE_CODE|FILES_SECRET)=.*$/gm), ['INVITE_CODE=ours', `FILES_SECRET=${kept.files_secret}`]);
    assert.deepEqual([await signUp('ignored', kept.invite_code!), await download()], [201, 200]);
  });

  test('gives a new server push keys that its database does not hold (K-140)', { timeout: 60_000 }, async () => {
    await fs.rm(path.join(root, 'etc/webchat.env'));
    await sql.query('DROP SCHEMA webchat CASCADE');
    await setUp();
    const publicKey = await served();
    assert.deepEqual(await stored(), [], 'the private key is still in the database');
    assert.match(await settings(), new RegExp(`^VAPID_PUBLIC_KEY=${publicKey}\\nVAPID_PRIVATE_KEY=[\\w-]{43}$`, 'm'));
    assert.match(await settings(), /^BARK_TOKEN_SECRET=[0-9a-f]{64}$/m);
    assert.deepEqual(await secrets(), {}, 'the invite code or the files secret is still in the database');
    assert.match(await settings(), /^INVITE_CODE=[\w-]{8}$/m);
    assert.match(await settings(), /^FILES_SECRET=[\w-]{43}$/m);
  });
});
