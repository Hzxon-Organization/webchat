import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { beforeEach, test } from 'node:test';
import { newPairingCode } from '../shared/e2ee.ts';
import { AGENT_RELEASES } from '../shared/types.ts';
import './fakeBrowser.ts';

const agentDialog = '../client/src/components/AgentDialog.tsx';
const { installLine } = await import(agentDialog);

const code = newPairingCode();
const name = `webchat-agent-${process.platform}-${process.arch}.gz`;
const record = 'ps -axww -o args= >> "$HOME/seen"';
const program = `#!/bin/sh\nif [ "$1" = --version ]; then echo 9.9.9; else ${record}; echo "handed over: $* with $WEBCHAT_PAIRING"; fi\n`;
let release: string;
let home: string;
let bin: string;

function install() {
  const line = installLine('9.9.9', `https://chat.example#${code}`).replace(`${AGENT_RELEASES}/v9.9.9`, pathToFileURL(release).href);
  const terminal = promisify(execFile)('bash', { env: { PATH: `${bin}:${process.env.PATH}`, HOME: home } });
  terminal.child.stdin!.end(line);
  return terminal;
}

beforeEach(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-install-'));
  release = path.join(root, 'release');
  home = path.join(root, 'home');
  bin = path.join(root, 'bin');
  for (const dir of [release, home, bin]) await fs.mkdir(dir);
  const packed = gzipSync(program);
  await fs.writeFile(path.join(release, name), packed);
  await fs.writeFile(path.join(release, `${name}.sha256`), `${createHash('sha256').update(packed).digest('hex')}  ${name}\n`);
  await fs.writeFile(path.join(release, 'install.sh'), (await fs.readFile('agent/install.sh', 'utf8')).replaceAll('@BASE@', pathToFileURL(release).href));
  await fs.writeFile(path.join(bin, 'curl'), `#!/bin/sh\n${record}\nPATH='${process.env.PATH}' exec curl "$@"\n`, { mode: 0o755 });
});

test('the Connect dialog’s line puts the checked file on the laptop and hands the code over to setup', async () => {
  const { stdout } = await install();
  assert.match(stdout, /Installed webchat-agent 9\.9\.9/);
  assert.ok(stdout.includes(`handed over: setup with https://chat.example#${code}`), stdout);
  assert.equal(await fs.readFile(path.join(home, '.local/bin/webchat-agent'), 'utf8'), program);
  assert.deepEqual(await fs.readdir(path.join(home, '.local/bin')), ['webchat-agent']);
});

test('no process lists the pairing code in its arguments while the line installs (D-280)', async () => {
  await install();
  const seen = (await fs.readFile(path.join(home, 'seen'), 'utf8')).split('\n');
  assert.equal(seen.filter((args) => args.includes(`${bin}/curl`)).length, 3, 'it looked during each download');
  assert.equal(seen.filter((args) => args.includes(`${home}/.local/bin/webchat-agent setup`)).length, 1, 'and once setup ran');
  assert.deepEqual(seen.filter((args) => args.includes(code)), []);
});

test('the installer installs nothing when a byte changed', async () => {
  await fs.writeFile(path.join(release, name), gzipSync(program.replace('9.9.9', '9.9.8')));
  await assert.rejects(install(), /does not match the release's checksum/);
  assert.equal(existsSync(path.join(home, '.local/bin/webchat-agent')), false);
});

async function upload(failures: number) {
  const bin = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-upload-'));
  const calls = path.join(bin, 'calls');
  await fs.writeFile(path.join(bin, 'gh'), `#!/bin/sh\necho "$*" >> ${calls}\n[ "$(wc -l < ${calls})" -gt ${failures} ]\n`, { mode: 0o755 });
  const ran = await promisify(execFile)('sh', ['scripts/release-upload.sh', 'v9.9.9', 'app.dmg', 'app.zip'], { env: { PATH: `${bin}:${process.env.PATH}`, RELEASE_UPLOAD_WAIT: '0' } }).then(() => 0, (error: { code: number }) => error.code);
  return { ran, calls: (await fs.readFile(calls, 'utf8')).trim().split('\n') };
}

test('a release upload that fails is tried again, replacing what it left, and gives up after four tries', async () => {
  const slow = await upload(2);
  assert.equal(slow.ran, 0, 'the third try got through');
  assert.deepEqual(slow.calls, Array(3).fill('release upload v9.9.9 --clobber app.dmg app.zip'));
  const down = await upload(9);
  assert.equal(down.ran, 1, 'a release with no way up fails the job');
  assert.equal(down.calls.length, 4);
});

const desktop = `${process.platform}-${process.arch}`;
test('the desktop line installs the app of its own release', { skip: !['darwin-arm64', 'linux-x64'].includes(desktop) }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-desktop-'));
  const tag = path.join(root, 'v9.9.9');
  const home = path.join(root, 'home');
  await fs.mkdir(tag);
  const run = promisify(execFile);
  if (desktop === 'darwin-arm64') {
    const app = path.join(root, 'image', 'WebChat.app', 'Contents');
    await fs.mkdir(app, { recursive: true });
    await fs.writeFile(path.join(app, 'version'), '9.9.9');
    await fs.writeFile(path.join(app, 'framework'), 'Electron '.repeat(100_000));
    await run('tar', ['-cJf', path.join(tag, 'WebChat-9.9.9-arm64.tar.xz'), '-C', path.join(root, 'image'), 'WebChat.app']);
  } else {
    await fs.writeFile(path.join(tag, 'WebChat-9.9.9.AppImage'), '9.9.9');
  }
  await fs.mkdir(path.join(home, 'Applications', 'WebChat.app', 'Contents'), { recursive: true });
  await fs.writeFile(path.join(home, 'Applications', 'WebChat.app', 'Contents', 'old'), '');
  const script = path.join(root, 'install-desktop.sh');
  await fs.writeFile(script, (await fs.readFile('desktop/install.sh', 'utf8')).replaceAll('@BASE@', pathToFileURL(tag).href));
  const { stdout } = await run('sh', [script], { env: { PATH: process.env.PATH, HOME: home } });
  assert.match(stdout, /Installed WebChat 9\.9\.9/);
  if (desktop === 'darwin-arm64') {
    assert.equal(await fs.readFile(path.join(home, 'Applications/WebChat.app/Contents/version'), 'utf8'), '9.9.9');
    assert.equal(existsSync(path.join(home, 'Applications/WebChat.app/Contents/old')), false, 'the older app is replaced, not merged');
    assert.deepEqual(await fs.readdir(path.join(home, 'Applications')), ['WebChat.app']);
    const framework = path.join(home, 'Applications/WebChat.app/Contents/framework');
    assert.equal(await fs.readFile(framework, 'utf8'), 'Electron '.repeat(100_000));
    const { blocks, size } = await fs.stat(framework);
    assert.ok(blocks * 512 < size / 2, 'it takes half the room on disk, or less');
    await fs.writeFile(script, (await fs.readFile(script, 'utf8')).replaceAll('/usr/bin/aa', '/usr/bin/false'));
    await run('sh', [script], { env: { PATH: process.env.PATH, HOME: home } });
    assert.equal(await fs.readFile(framework, 'utf8'), 'Electron '.repeat(100_000));
    assert.ok((await fs.stat(framework)).blocks * 512 >= size, 'as a plain copy');
  } else {
    assert.equal(await fs.readFile(path.join(home, 'Applications/WebChat.AppImage'), 'utf8'), '9.9.9');
  }
});
