// The pure parts of agent/setup.ts and the check-in pace (docs/roadmap/new-agent-setup.md). The
// whole of `setup` against a server is in test/agent.test.ts.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { checkInEvery } from '../agent/client.ts';
import { installSteps, launchdPlist, pathFrom, servicePath, systemdUnit } from '../agent/setup.ts';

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

test('a LaunchAgent runs the agent at login and again after it exits, or the updater every 15 minutes, with the saved PATH, and escapes what XML reserves', async () => {
  const plist = launchdPlist('webchat-agent', ['/Users/ann/.webchat/bin/webchat-agent', 'run'], '/a&b:/usr/bin', '/Users/ann/.webchat/agent.log');
  assert.match(plist, /<string>\/Users\/ann\/\.webchat\/bin\/webchat-agent<\/string>\s*<string>run<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>\s*<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(plist, /<key>PATH<\/key>\s*<string>\/a&amp;b:\/usr\/bin<\/string>/);
  assert.match(plist, /<key>StandardErrorPath<\/key>\s*<string>\/Users\/ann\/\.webchat\/agent\.log<\/string>/);
  const updater = launchdPlist('webchat-agent-update', ['/x/webchat-agent', 'update'], '/usr/bin', '/x/update.log', 900);
  assert.match(updater, /<key>StartInterval<\/key>\s*<integer>900<\/integer>/);
  assert.doesNotMatch(updater, /KeepAlive/);
  // macOS has the real parser: a program path with markup in it must still load.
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
  // Environment= expands nothing, so `$` stays as it is.
  assert.match(unit, /^Environment="PATH=\/home\/a b\/bin:\/100%%:\/q\\"uote:\/\$HOME"$/m);
  assert.match(unit, /^Restart=always$/m);
  assert.match(unit, /^WantedBy=default\.target$/m);
  // The updater is a oneshot its timer starts: no restart, and nothing starts it at login but the timer.
  const updater = systemdUnit(['/x/webchat-agent', 'update'], '/usr/bin', true);
  assert.match(updater, /^Type=oneshot$/m);
  assert.doesNotMatch(updater, /Restart=|WantedBy=/);
});

test('setup installs a missing harness with its own installer, and nothing with sudo', () => {
  assert.deepEqual(installSteps(['claude', 'codex']), [
    { say: 'install Claude Code with its own installer: curl -fsSL https://claude.ai/install.sh | bash', commands: [['sh', '-c', 'curl -fsSL https://claude.ai/install.sh | bash']] },
    { say: 'install Codex with its own installer: curl -fsSL https://chatgpt.com/codex/install.sh | sh', commands: [['sh', '-c', 'curl -fsSL https://chatgpt.com/codex/install.sh | sh']] },
  ]);
  assert.deepEqual(installSteps([]), []);
});

test('an idle agent checks in every minute only once an hour passed with nothing to do', () => {
  assert.equal(checkInEvery(0), 15_000);
  assert.equal(checkInEvery(59 * 60_000 + 59_000), 15_000);
  assert.equal(checkInEvery(60 * 60_000), 60_000);
  assert.equal(checkInEvery(5 * 60 * 60_000), 60_000);
});
