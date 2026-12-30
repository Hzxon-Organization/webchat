import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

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

test('the Windows line asks for the installer by the name that its build gives it, with no space (D-183)', async () => {
  const name = /^nsis:\n(?: .*\n)*? {2}artifactName: (.+)$/m.exec(await fs.readFile('desktop/electron-builder.yml', 'utf8'))![1]!;
  const file = name.replace('${productName}', 'WebChat').replace('${version}', '$version').replace('${ext}', 'exe');
  assert.match(file, /^[\w$.-]+$/);
  assert.ok((await fs.readFile('desktop/install.ps1', 'utf8')).includes(`"$base/${file}"`));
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
