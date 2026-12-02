// The pure parts of the locked room that remain (docs/decisions/locked-room.md, D-166): the command
// lists uninstall and the updater run, and the service files. They run on any machine, and nothing
// here runs as root. The whole of setup against a server is in test/agent.test.ts.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import {
  cleanupPlan, inspectRoom, keyholderPlist, keyholderUnit, layoutFor, programOf, put, restartPlan, rollbackPlan, runAll, selfRoot, servicePlan, stagePlan, stopUpdaterPlan, swapPlan, uninstallPlan, updaterTimerUnit,
  type Cmd, type Found,
} from '../agent/lockroom.ts';
import { uninstall } from '../agent/setup.ts';
import { fakeRoom, testLayout } from './fakeRoom.ts';

const mac = layoutFor('darwin');
const linux = layoutFor('linux');
const none: Found = { user: 'none', group: 'none', ipc: 'none', members: [] };
const words = (cmds: Cmd[]) => cmds.map((cmd) => cmd.argv.join(' '));

test('the layout names one account, two groups and a folder for each, on each system', () => {
  assert.deepEqual([mac.user, mac.ipcGroup, mac.data, mac.ipc, mac.programDir, mac.unit, mac.log], ['_webchat', '_webchatipc', '/var/webchat', '/var/webchat-ipc', '/Library/WebChat', '/Library/LaunchDaemons/com.webchat.keyholder.plist', '/Library/Logs/WebChat/keyholder.log']);
  assert.deepEqual([linux.data, linux.ipc, linux.programDir, linux.unit, linux.log], ['/var/lib/webchat', '/var/webchat-ipc', '/opt/webchat', '/etc/systemd/system/webchat-keyholder.service', '']);
  assert.equal(layoutFor('linux', 'test').user, '_webchattest', 'a test layout shares no name with the real one');
  assert.equal(mac.git, '/Library/Developer/CommandLineTools/usr/bin/git');
});

test('reads who made an account, and whether setup made it', async () => {
  const room = fakeRoom(testLayout('/x'));
  const layout = testLayout('/x');
  assert.deepEqual(await inspectRoom(layout, room.read), none);
  room.system.made = true;
  room.system.members = ['ann'];
  const ours = await inspectRoom(layout, room.read);
  assert.deepEqual([ours.user, ours.group, ours.ipc, ours.members], ['ours', 'ours', 'ours', ['ann']]);
  room.system.foreign = true;
  const foreign = await inspectRoom(layout, room.read);
  assert.equal(foreign.user, 'foreign');
});

test('writes generated content through stdin into a folder only root writes, by a rename, and never takes a path from the owner', () => {
  const file = put('/Library/WebChat/webchat-agent', '755', Buffer.from('bytes'));
  assert.deepEqual(file.argv.slice(0, 2), ['sh', '-c']);
  assert.match(file.argv[2]!, /cat > "\$1\.new"; chmod 755 "\$1\.new"; mv -f "\$1\.new" "\$1"/);
  assert.equal(file.argv.at(-1), '/Library/WebChat/webchat-agent', 'the destination is an argument, so it is never part of a script');
  assert.equal(String(file.stdin), 'bytes');
});

test('the LaunchDaemon runs the keyholder as the role account from root-owned folders only, and escapes what XML reserves', async () => {
  const plist = keyholderPlist(mac, '/Library/WebChat/webchat-agent');
  assert.match(plist, /<key>ProgramArguments<\/key>\s*<array>\s*<string>\/Library\/WebChat\/webchat-agent<\/string>\s*<string>keyholder<\/string>/);
  assert.match(plist, /<key>UserName<\/key>\s*<string>_webchat<\/string>\s*<key>GroupName<\/key>\s*<string>_webchat<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>\s*<key>KeepAlive<\/key>\s*<true\/>\s*<key>ThrottleInterval<\/key>\s*<integer>10<\/integer>\s*<key>Umask<\/key>\s*<integer>63<\/integer>/);
  for (const [name, value] of [['HOME', '/var/webchat'], ['GH_CONFIG_DIR', '/var/webchat/gh'], ['GH_NO_UPDATE_NOTIFIER', '1'], ['GH_PROMPT_DISABLED', '1'], ['GIT_TERMINAL_PROMPT', '0'], ['WEBCHAT_SOCKET', '/var/webchat-ipc/keyholder.sock']]) {
    assert.match(plist, new RegExp(`<key>${name}</key>\\s*<string>${value}</string>`));
  }
  assert.match(plist, /<key>PATH<\/key>\s*<string>\/Library\/WebChat\/bin:\/Library\/Developer\/CommandLineTools\/usr\/bin:\/usr\/bin:\/bin:\/usr\/sbin:\/sbin<\/string>/, 'no folder the owner writes, such as Homebrew’s');
  assert.match(plist, /<key>StandardErrorPath<\/key>\s*<string>\/Library\/Logs\/WebChat\/keyholder\.log<\/string>/);
  // macOS has the real parser.
  if (process.platform !== 'darwin') return;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-plist-'));
  try {
    const file = path.join(dir, 'keyholder.plist');
    await fs.writeFile(file, keyholderPlist({ ...mac, user: '_we<b>&', label: 'com.a&b' }, '/Library/We<b>&c/webchat-agent'));
    await promisify(execFile)('plutil', ['-lint', file]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('the systemd unit runs the keyholder as the role account in a sandbox with no view of the owner’s folders', () => {
  const unit = keyholderUnit(linux, '/opt/we ird/100%/webchat-agent');
  assert.match(unit, /^User=_webchat$/m);
  assert.match(unit, /^ExecStart="\/opt\/we ird\/100%%\/webchat-agent" keyholder$/m);
  for (const line of ['StateDirectory=webchat', 'StateDirectoryMode=0700', 'UMask=0077', 'ProtectHome=yes', 'ProtectSystem=strict', 'ReadWritePaths=/var/lib/webchat /var/webchat-ipc', 'PrivateTmp=yes', 'NoNewPrivileges=yes', 'Restart=always', 'WantedBy=multi-user.target']) {
    assert.ok(unit.split('\n').includes(line), line);
  }
  assert.match(unit, /^Environment="PATH=\/opt\/webchat\/bin:\/usr\/bin:\/bin:\/usr\/sbin:\/sbin"$/m, 'git is /usr/bin/git, so the folder is listed once');
  assert.match(unit, /^Environment="GH_CONFIG_DIR=\/var\/lib\/webchat\/gh"$/m);
});

test('starts the service from a file written through stdin, then loads it', () => {
  const [file, ...load] = servicePlan(mac, programOf(mac));
  assert.ok(file!.argv.at(-1) === mac.unit && String(file!.stdin).includes('<key>Label</key>'));
  assert.deepEqual(words(load), ['launchctl bootout system/com.webchat.keyholder', `launchctl bootstrap system ${mac.unit}`]);
  const [unit, ...enable] = servicePlan(linux, programOf(linux));
  assert.ok(unit!.argv.at(-1) === linux.unit && String(unit!.stdin).includes('[Service]'));
  assert.deepEqual(words(enable), ['systemctl daemon-reload', 'systemctl enable webchat-keyholder', 'systemctl restart webchat-keyholder']);
});

test('the owner’s updater timer runs every 15 minutes, and catches up after a suspend', () => {
  const timer = updaterTimerUnit();
  for (const line of ['OnBootSec=2min', 'OnCalendar=*:0/15', 'RandomizedDelaySec=5min', 'Persistent=true', 'WantedBy=timers.target']) assert.ok(timer.split('\n').includes(line), line);
});

test('stops the room’s updater by name', () => {
  assert.deepEqual(words(stopUpdaterPlan(mac)), ['launchctl bootout system/com.webchat.updater']);
  assert.deepEqual(words(stopUpdaterPlan(linux)), ['systemctl stop webchat-updater.timer webchat-updater.service']);
});

test('the swap plans carry the release only as an argument, in the program’s own folder, and refuse what is not three numbers', () => {
  const gz = Buffer.from('bytes');
  const stage = stagePlan(linux, '0.10.0', gz);
  assert.deepEqual([stage.argv.slice(4), stage.stdin], [['/opt/webchat', '0.10.0'], gz]);
  assert.match(stage.argv[2]!, /--version\)" = "\$2"/, 'the new file must print the release before it is moved');
  const [swap] = swapPlan(linux, '0.10.0');
  assert.deepEqual(swap!.argv.slice(4), ['/opt/webchat', '0.10.0']);
  assert.match(swap!.argv[2]!, /mv -f "\$1\/\.staged\/webchat-agent-\$2" "\$1\/webchat-agent"/, 'a rename in the same folder');
  assert.deepEqual(words(restartPlan(mac)), ['launchctl kickstart -k system/com.webchat.keyholder']);
  assert.deepEqual(words(restartPlan(linux)), ['systemctl restart webchat-keyholder']);
  assert.deepEqual(words(rollbackPlan(linux)).slice(1), ['systemctl restart webchat-keyholder']);
  assert.deepEqual(words(cleanupPlan(linux)), ['rm -rf /opt/webchat/.staged /opt/webchat/webchat-agent.previous']);
  for (const release of ['0.10.0; rm -rf /', 'v1.0.0', '1.0', '1.0.0\n', '../1.0.0', '']) {
    assert.throws(() => stagePlan(linux, release, gz), /is not a release number/, release);
    assert.throws(() => swapPlan(linux, release), /is not a release number/, release);
  }
});

test('uninstall goes in order, deletes the account and groups only when setup made them, and keeps to its own folders', () => {
  assert.deepEqual(words(uninstallPlan(mac, true)).filter((line) => !line.includes('env -i')), [
    'launchctl bootout system/com.webchat.updater',
    'launchctl bootout system/com.webchat.keyholder',
    'rm -f /Library/LaunchDaemons/com.webchat.keyholder.plist /Library/LaunchDaemons/com.webchat.updater.plist',
    'pkill -KILL -u _webchat',
    'rm -rf /var/webchat /var/webchat-ipc /Library/WebChat /Library/Logs/WebChat',
    'sysadminctl -deleteUser _webchat -secure',
    'dscl . -delete /Users/_webchat',
    'dseditgroup -o delete _webchatipc',
    'dseditgroup -o delete _webchat',
    'rm -rf /var/webchat',
  ]);
  const logout = uninstallPlan(mac, true).find((cmd) => cmd.argv.includes('logout'))!;
  assert.deepEqual([logout.as, logout.soft], ['_webchat', true]);
  assert.deepEqual(logout.argv.slice(-5), ['/Library/WebChat/bin/gh', 'auth', 'logout', '--hostname', 'github.com']);
  assert.deepEqual(words(uninstallPlan(linux, true)).filter((line) => !line.includes('env -i')), [
    'systemctl disable --now webchat-updater.timer',
    'systemctl stop webchat-updater.timer webchat-updater.service',
    'systemctl disable --now webchat-keyholder',
    'rm -f /etc/systemd/system/webchat-keyholder.service /etc/systemd/system/webchat-updater.service /etc/systemd/system/webchat-updater.timer',
    'systemctl daemon-reload',
    'pkill -KILL -u _webchat',
    'rm -rf /var/lib/webchat /var/webchat-ipc /opt/webchat',
    'userdel _webchat',
    'groupdel _webchatipc',
    'groupdel _webchat',
    'rm -rf /var/lib/webchat',
  ]);
  // An account that is not setup's stays, and so do the groups; the files setup put in its own folders go.
  assert.ok(!words(uninstallPlan(mac, false)).some((line) => /deleteUser|dscl|dseditgroup|userdel|groupdel/.test(line)));
  assert.throws(() => uninstallPlan({ ...linux, programDir: '/opt' }, true), /Refusing to remove \/opt/);
  assert.throws(() => uninstallPlan({ ...linux, data: '/' }, true), /Refusing to remove/);
  assert.throws(() => uninstallPlan({ ...linux, ipc: 'var/x' }, true), /Refusing to remove/);
  assert.throws(() => uninstallPlan({ ...linux, updaterTimer: '/etc' }, true), /Refusing to remove \/etc/);
});

test('a failing command stops a run of them, unless it is one that may fail', async () => {
  const seen: string[] = [];
  const root = async (cmd: Cmd) => {
    seen.push(cmd.argv[0]!);
    if (cmd.argv[0] === 'bad') throw new Error('failed');
    return '';
  };
  await runAll(root, [{ argv: ['a'] }, { argv: ['bad'], soft: true }, { argv: ['b'] }]);
  await assert.rejects(runAll(root, [{ argv: ['bad'] }, { argv: ['never'] }]), /failed/);
  assert.deepEqual(seen, ['a', 'bad', 'b', 'bad']);
});

test('loading a service tries again while launchd still lets go of the one it replaces', async () => {
  let refused = 2;
  const root = async (cmd: Cmd) => {
    if (cmd.argv[1] === 'bootstrap' && refused-- > 0) throw new Error('launchctl failed with code 5. Bootstrap failed: 5: Input/output error');
    return '';
  };
  await runAll(root, servicePlan(mac, programOf(mac)));
  assert.equal(refused, -1, 'loaded on the third try');
});

test('a root command starts in /, since the role account cannot read the owner folder setup runs from', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-cwd-'));
  const before = process.cwd();
  process.chdir(dir);
  try {
    assert.equal((await selfRoot({ argv: ['pwd'] })).trim(), '/');
  } finally {
    process.chdir(before);
    await fs.rm(dir, { recursive: true });
  }
});

test('uninstall refuses an account setup did not make and removes nothing', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-foreign-'));
  try {
    const layout = testLayout(dir);
    const room = fakeRoom(layout);
    room.system = { made: true, members: [], foreign: true };
    await fs.mkdir(layout.data);
    await assert.rejects(uninstall(path.join(dir, 'agent'), async () => true, { layout, root: room.root, read: room.read }), /is not an account setup made, so setup leaves it alone\. Nothing was removed/);
    assert.deepEqual([room.log.length, await fs.stat(layout.data).then(() => true, () => false)], [0, true]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
