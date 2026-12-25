// Temporary: saves of the account file on a real Windows. Removed before this pull request is ready.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { AgentClient } from '../agent/client.ts';
import { loadConfig } from '../server/config.ts';
import { newPairingCode } from '../shared/e2ee.ts';
import { approve, KDF_ROUNDS, PASSWORD } from './agentHelpers.ts';
import { createTestApp } from './database.ts';

const home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-save-'));
const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', SESSION_DAYS: '1', FILES_DIR: path.join(home, 'files') });
const instance = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
const server = http.createServer(instance.app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const owner = await AgentClient.signUp(path.join(home, 'owner.json'), { server: baseUrl, username: 'owner', password: PASSWORD, kdfIterations: KDF_ROUNDS }, 'Owner', 'friends-only');
const file = path.join(home, 'agent', 'account.json');
const code = newPairingCode();
const pairing = AgentClient.pair(file, baseUrl, code, 10);
await approve(owner, code, 'Agent');
const agent = await pairing;
await agent.sync();
const read = async () => JSON.parse(await fs.readFile(file, 'utf8')) as { pins: Record<string, string>; running?: Array<{ message: number }> };
const { pins } = await read();
assert.ok(pins[owner.id]);
const run = (message: number) => [{ message, conversation: 1, card: 'K-1' }];
const restarted = await AgentClient.load(file);
await restarted.sync();
await Promise.all([1, 2, 3].flatMap((n) => [agent, restarted].map((client) => client.saveRunning(run(n)))));
assert.deepEqual([(await read()).pins, (await read()).running?.[0]?.message], [pins, 3]);
console.log(process.platform, process.version, 'uv', process.versions.uv, '- paired, started again and saved twice at once');

const [written, renamed] = [path.join(home, 'written'), path.join(home, 'renamed')];
async function hold(share: string, ms: number) {
  const opened = path.join(home, `opened-${share.replace(/\W/g, '')}-${ms}`);
  const now = '[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()';
  const script = `$held = @('${file}', '${written}', '${renamed}') | ForEach-Object { [IO.File]::Open($_, 'Open', 'Read', '${share}') }; $from = ${now}; [IO.File]::WriteAllText('${opened}', 'x'); Start-Sleep -Milliseconds ${ms}; $to = ${now}; $held | ForEach-Object { $_.Close() }; "$from $to"`;
  const program = spawn('powershell', ['-NoProfile', '-Command', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  program.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
  const closed = new Promise<number[]>((resolve) => program.once('close', () => resolve(out.trim().split(' ').map(Number))));
  while (!existsSync(opened)) await new Promise((resolve) => setTimeout(resolve, 5));
  return { closed };
}
const outcome = (work: Promise<unknown>) => work.then(() => 'worked', (error: NodeJS.ErrnoException) => error.code);
let message = 10;
for (const share of ['ReadWrite, Delete', 'ReadWrite', 'Read', 'None']) {
  for (const ms of [500, 3000]) {
    for (const probe of [written, renamed, `${renamed}.tmp`]) await fs.writeFile(probe, 'x');
    const { closed } = await hold(share, ms);
    const inPlace = await outcome(fs.writeFile(written, 'y'));
    const once = await outcome(fs.rename(`${renamed}.tmp`, renamed));
    const start = Date.now();
    const saved = await outcome(agent.saveRunning(run(++message)));
    const end = Date.now();
    const [from, to] = await closed;
    console.log(`shared for ${share}, held ${ms} ms: a write in place ${inPlace}; one rename ${once}; the save ${saved}, from ${start - from!} to ${end - from!} ms, the file closed at ${to! - from!} ms`);
    const now = await read();
    assert.deepEqual(now.pins, pins);
    assert.equal(now.running?.[0]?.message, saved === 'worked' ? message : now.running?.[0]?.message);
    if (ms === 500) assert.equal(saved, 'worked');
  }
}
await agent.saveRunning(run(99));
assert.equal((await read()).running?.[0]?.message, 99);
server.closeAllConnections();
server.close();
await instance.close();
process.exit(0);
