import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkInEvery } from '../agent/client.ts';
import { launchdPlist, pathFrom, quickPath, servicePath, systemdUnit } from '../agent/setup.ts';
import { agentSocket, answers } from '../agent/socket.ts';
import { waitFor } from './agentHelpers.ts';

test('the login shell’s PATH is what stands between the markers, whatever the profile prints', () => {
  const noisy = 'Last login: Tue\nWelcome to nvm!\n__webchat_path__/opt/homebrew/bin:/usr/bin__webchat_path__\n';
  assert.equal(pathFrom(noisy), '/opt/homebrew/bin:/usr/bin');
  assert.equal(pathFrom('no markers here'), '');
  assert.equal(pathFrom('__webchat_path__/cut off'), '', 'a shell that died halfway tells nothing');
});

test('the service’s PATH ends with the installers’ folder, once', () => {
  assert.equal(servicePath('/usr/bin:/bin', '/home/ann'), '/usr/bin:/bin:/home/ann/.local/bin');
  assert.equal(servicePath('/home/ann/.local/bin:/usr/bin::', '/home/ann'), '/home/ann/.local/bin:/usr/bin');
});

test('a saved PATH holds no folder of an AppImage, and keeps every other in its order (K-291)', () => {
  assert.equal(servicePath('/home/ann/bin:/tmp/.mount_WebChaL11i9p:/tmp/.mount_WebChaL11i9p/usr/sbin:/usr/bin:/var/tmp/appimage_extracted_0c1d/usr/bin:/bin', '/home/ann'), '/home/ann/bin:/usr/bin:/bin:/home/ann/.local/bin');
  assert.equal(servicePath('/home/ann/.mounts:/home/ann/my.mount_x:/opt/appimage', '/home/ann'), '/home/ann/.mounts:/home/ann/my.mount_x:/opt/appimage:/home/ann/.local/bin');
});

test('the desktop app’s agent starts on the PATH of its last start, and takes the login shell’s once it answers (D-224)', { skip: process.platform === 'win32' }, async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-path-'));
  const kept = path.join(home, 'path');
  const shell = path.join(home, 'shell');
  await fs.writeFile(shell, '#!/bin/sh\n/bin/sleep 0.5\nprintf __webchat_path__/from/shell__webchat_path__\n', { mode: 0o755 });
  const fromShell = servicePath('/from/shell', os.homedir());
  const before = { PATH: process.env.PATH, SHELL: process.env.SHELL };
  try {
    process.env.SHELL = shell;
    await quickPath(home);
    assert.equal(process.env.PATH, fromShell);
    assert.equal(await fs.readFile(kept, 'utf8'), fromShell);
    assert.equal((await fs.stat(kept)).mode & 0o777, 0o600);

    await fs.writeFile(kept, '/kept/bin');
    const started = Date.now();
    await quickPath(home);
    assert.ok(Date.now() - started < 300, `it waited ${Date.now() - started} ms for the shell`);
    assert.equal(process.env.PATH, servicePath('/kept/bin', os.homedir()));
    await waitFor('the shell’s PATH is kept for the next start', async () => (await fs.readFile(kept, 'utf8')) === fromShell);
    assert.equal(process.env.PATH, fromShell, 'the shell’s PATH replaces the kept one');
  } finally {
    Object.assign(process.env, before);
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('the desktop app’s agent drops an AppImage’s folder from the PATH of its last start before the login shell sees it (K-291)', { skip: process.platform === 'win32' }, async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'k291-'));
  const kept = path.join(home, 'path');
  const shell = path.join(home, 'shell');
  await fs.writeFile(shell, '#!/bin/sh\nprintf "__webchat_path__$PATH:/from/shell__webchat_path__"\n', { mode: 0o755 });
  await fs.writeFile(kept, '/home/ann/bin:/tmp/.mount_WebChaL11i9p:/tmp/.mount_WebChaL11i9p/usr/sbin:/usr/bin:/bin');
  const before = { PATH: process.env.PATH, SHELL: process.env.SHELL };
  try {
    process.env.SHELL = shell;
    await quickPath(home);
    assert.equal(process.env.PATH, servicePath('/home/ann/bin:/usr/bin:/bin', os.homedir()));
    const next = `${process.env.PATH}:/from/shell`;
    await waitFor('the shell’s PATH is kept for the next start', async () => (await fs.readFile(kept, 'utf8')) === next);
  } finally {
    Object.assign(process.env, before);
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('the agent loads without Node’s fetch library and never calls fetch, which holds megabytes of its memory (D-232)', async () => {
  const repo = path.join(import.meta.dirname, '..');
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', "await import('./agent/start.ts'); console.log(process.moduleLoadList.filter((m) => m.includes('undici')).length)"], { cwd: repo });
  assert.equal(stdout.trim(), '0', 'a module of the agent loaded undici');
  for (const file of await fs.readdir(path.join(repo, 'agent'))) {
    if (file.endsWith('.ts')) assert.doesNotMatch(await fs.readFile(path.join(repo, 'agent', file), 'utf8'), /(await|return|void|[=(,>]) ?fetch\(/, `${file} calls fetch`);
  }
});

const built = process.env.WEBCHAT_BUILT_AGENT;

// The port of Node's debugger.
const debugged = () =>
  new Promise<boolean>((resolve) => {
    const s = net.connect(9229, '127.0.0.1');
    s.once('connect', () => (s.destroy(), resolve(true))).once('error', () => resolve(false));
  });

for (const command of ['run', 'desktop']) {
  test(`the built agent opens no debugger while \`${command}\` runs, and goes on answering (K-319)`, { skip: built ? false : 'needs a built agent' }, async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'k319-'));
    assert.equal(await debugged(), false, 'another program holds the port');
    const child = spawn(path.resolve(built!), [command], { env: { ...process.env, HOME: home, WEBCHAT_AGENT_HOME: home }, stdio: ['pipe', 'ignore', 'ignore'] });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    try {
      await waitFor('the agent answers', () => answers(agentSocket(home)));
      child.kill('SIGUSR1');
      for (const end = Date.now() + 2_000; Date.now() < end; await sleep(100)) assert.equal(await debugged(), false, 'the port is open');
      assert.equal(await answers(agentSocket(home)), true, 'the agent is gone');
    } finally {
      child.kill();
      await exited;
      await fs.rm(home, { recursive: true, force: true });
    }
  });
}

test('a LaunchAgent runs the agent at login and again after it exits, or the updater every 15 minutes, with the saved PATH, and escapes what XML reserves', async () => {
  const plist = launchdPlist('webchat-agent', ['/Users/ann/.webchat/bin/webchat-agent', 'run'], '/a&b:/usr/bin', '/Users/ann/.webchat/agent.log');
  assert.match(plist, /<string>\/Users\/ann\/\.webchat\/bin\/webchat-agent<\/string>\s*<string>run<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>\s*<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(plist, /<key>PATH<\/key>\s*<string>\/a&amp;b:\/usr\/bin<\/string>/);
  assert.match(plist, /<key>StandardErrorPath<\/key>\s*<string>\/Users\/ann\/\.webchat\/agent\.log<\/string>/);
  const updater = launchdPlist('webchat-agent-update', ['/x/webchat-agent', 'update'], '/usr/bin', '/x/update.log', 900);
  assert.match(updater, /<key>StartInterval<\/key>\s*<integer>900<\/integer>/);
  assert.doesNotMatch(updater, /KeepAlive/);
  if (process.platform !== 'darwin') return;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-plist-'));
  try {
    for (const [i, text] of [launchdPlist('webchat-agent', ['/Users/a<b>&c/webchat-agent', 'run'], '/a&b:/usr/bin', '/tmp/x.log'), updater].entries()) {
      const file = path.join(dir, `${i}.plist`);
      await fs.writeFile(file, text);
      await promisify(execFile)('plutil', ['-lint', file]);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a systemd unit quotes its program and PATH, escapes % everywhere and $ where a line expands variables', () => {
  const unit = systemdUnit(['/home/a b/100%/we"ird$dir/webchat-agent', 'run'], '/home/a b/bin:/100%:/q"uote:/$HOME');
  assert.match(unit, /^ExecStart="\/home\/a b\/100%%\/we\\"ird\$\$dir\/webchat-agent" run$/m);
  assert.match(unit, /^Environment="PATH=\/home\/a b\/bin:\/100%%:\/q\\"uote:\/\$HOME"$/m);
  assert.match(unit, /^Restart=always$/m);
  assert.match(unit, /^WantedBy=default\.target$/m);
  const updater = systemdUnit(['/x/webchat-agent', 'update'], '/usr/bin', true);
  assert.match(updater, /^Type=oneshot$/m);
  assert.doesNotMatch(updater, /Restart=|WantedBy=/);
});

test('an idle agent checks in every minute only once an hour passed with nothing to do', () => {
  assert.equal(checkInEvery(0), 15_000);
  assert.equal(checkInEvery(59 * 60_000 + 59_000), 15_000);
  assert.equal(checkInEvery(60 * 60_000), 60_000);
  assert.equal(checkInEvery(5 * 60 * 60_000), 60_000);
});
