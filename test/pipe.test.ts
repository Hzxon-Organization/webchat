// K-98 on Windows itself, as a second local account that desktop.yml makes on its Windows runner:
// that account can neither block the agent's pipe nor reach it. Skipped anywhere else.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { callRoom, Room, type Handlers } from '../agent/room.ts';
import { agentSocket, answers, newPipe } from '../agent/socket.ts';
import { waitFor } from './agentHelpers.ts';

const run = promisify(execFile);

/** The other account: it squats the agent's last name, then tries the agent's new pipe every way it can. */
const other = `import fs from 'node:fs';
import net from 'node:net';
const [stale, dir] = process.argv.slice(2);
const at = (file) => dir + '\\\\' + file;
net.createServer((s) => s.on('error', () => {}).on('data', (d) => s.write(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(String(d).split('\\n')[0]).id, result: { version: 'x' } }) + '\\n')))
  .once('error', (e) => fs.writeFileSync(at('ready'), e.code))
  .listen(stale, () => fs.writeFileSync(at('ready'), 'ok'));
const wait = setInterval(async () => {
  if (!fs.existsSync(at('go'))) return;
  clearInterval(wait);
  const name = fs.readFileSync(at('go'), 'utf8');
  const write = await new Promise((r) => {
    const c = net.connect(name).once('error', (e) => r(e.code)).once('connect', () => {
      let got = '';
      c.on('data', (d) => (got += d)).write('{"jsonrpc":"2.0","id":1,"method":"hello","params":{"role":"cli","version":""}}\\n');
      setTimeout(() => (c.destroy(), r(got ? 'answered' : 'connected')), 1000);
    });
  });
  const read = await new Promise((r) => {
    let fd;
    try { fd = fs.openSync(name, 'r'); } catch (e) { return r(e.code); }
    let got = 0;
    fs.createReadStream(null, { fd }).on('data', (d) => (got += d.length)).on('error', (e) => r(e.code));
    setTimeout(() => r(got ? 'heard ' + got : 'heard nothing'), 2000);
  });
  const listen = await new Promise((r) => net.createServer().once('error', (e) => r(e.code)).listen(name, () => r('listened')));
  fs.writeFileSync(at('result'), JSON.stringify({ write, read, listen }));
  process.exit(0);
}, 100);
`;

const user = process.env.WEBCHAT_OTHER_USER;

test('on Windows another account can neither block the agent’s pipe nor reach it (K-98)', { skip: process.platform !== 'win32' || !user ? 'needs Windows and a second account' : false, timeout: 60_000 }, async () => {
  // Where both accounts can write; the pipe's names go in files, never on a command line.
  const dir = path.join(process.env.PUBLIC ?? 'C:\\Users\\Public', `k98-${randomBytes(4).toString('hex')}`);
  await fs.mkdir(dir);
  await run('icacls', [dir, '/grant', '*S-1-5-32-545:(OI)(CI)M']);
  await fs.writeFile(path.join(dir, 'other.mjs'), other);
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'k98-'));
  // The agent's last name, which the other account could list while the agent ran.
  const stale = await newPipe(home);
  const credential = `New-Object System.Management.Automation.PSCredential($env:WEBCHAT_OTHER_USER, (ConvertTo-SecureString $env:WEBCHAT_OTHER_PASSWORD -AsPlainText -Force))`;
  await run('powershell', ['-NoProfile', '-Command', `Start-Process -FilePath '${process.execPath}' -ArgumentList '${path.join(dir, 'other.mjs')}','${stale}','${dir}' -WorkingDirectory '${dir}' -WindowStyle Hidden -Credential (${credential})`]);
  const said = (file: string) => fs.readFile(path.join(dir, file), 'utf8').catch(() => '');
  await waitFor('the other account starts', async () => Boolean(await said('ready')));
  assert.equal(await said('ready'), 'ok', 'it holds the agent’s last name');

  // As agent/index.ts starts the agent: what answers on the last name does not prove itself, so a new one.
  assert.equal(await answers(agentSocket(home)), false);
  const name = await newPipe(home);
  const room = new Room({ version: pkg.version });
  try {
    await room.listen(name, { status: async () => ({ text: 'Taking cards.', paired: true, asleep: false }) } as unknown as Handlers);
    assert.equal((await callRoom(agentSocket(home), 'status', {}, pkg.version)).text, 'Taking cards.', 'the owner reaches the agent');

    await fs.writeFile(path.join(dir, 'go'), name);
    await waitFor('the other account tries the pipe', async () => Boolean(await said('result')));
    const { write, read, listen } = JSON.parse(await said('result')) as Record<string, string>;
    console.log({ write, read, listen });
    assert.ok(['EPERM', 'EACCES'].includes(write!), `it cannot write to the pipe: ${write}`);
    assert.ok(['EPERM', 'EACCES', 'heard nothing'].includes(read!), `it hears nothing on the pipe: ${read}`);
    assert.notEqual(listen, 'listened', 'it cannot serve under the agent’s name');
  } finally {
    room.close();
    await fs.rm(home, { recursive: true, force: true });
  }
});
