// The locked room of an earlier release (docs/decisions/locked-room.md): a role account that held
// the agent's keys, its folders, its root-owned program and the system service that ran it. Setup
// builds none since D-166: what stays here finds a room, removes it, and moves the updater's program.
// Every command that runs as root is a `Cmd` made by a pure function here, and runs through one
// `Root`, which tests replace with a recorder. Root writes generated content through its stdin, into a
// folder only root can write, never through a file the owner could swap.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** What marks an account or group as setup's own, in its full name or comment: uninstall deletes only these. */
export const MARK = 'WebChat agent (made by webchat-agent setup)';

export interface Layout {
  platform: 'darwin' | 'linux';
  /** The role account, and the group only its owner is in, which may open the socket. */
  user: string;
  ipcGroup: string;
  /** The account's folder, mode 700, and the socket's, 2750. */
  data: string;
  ipc: string;
  /** The root-owned folder with the program and `bin/gh`. */
  programDir: string;
  /** The keyholder's LaunchDaemon file or systemd unit, and the service's name. */
  unit: string;
  label: string;
  /** The keyholder's log, which launchd needs made for it; Linux logs to the journal. */
  log: string;
  /** The updater's LaunchDaemon, or its systemd service and timer; its log on macOS, where Linux uses the journal. */
  updaterLabel: string;
  updaterUnit: string;
  updaterTimer: string;
  updaterLog: string;
  /** The only git the keyholder runs. */
  git: string;
  /** Who must own the program, git and gh: root, unless a test says otherwise. */
  rootUid: number;
}

/** The names and places for a system; a `suffix` such as `test` makes a layout that touches none of the real ones. */
export const layoutFor = (platform: 'darwin' | 'linux', suffix = ''): Layout =>
  platform === 'darwin'
    ? {
        platform,
        user: `_webchat${suffix}`,
        ipcGroup: `_webchat${suffix}ipc`,
        data: `/var/webchat${suffix}`,
        ipc: `/var/webchat${suffix}-ipc`,
        programDir: `/Library/WebChat${suffix}`,
        unit: `/Library/LaunchDaemons/com.webchat${suffix}.keyholder.plist`,
        label: `com.webchat${suffix}.keyholder`,
        log: `/Library/Logs/WebChat${suffix}/keyholder.log`,
        updaterLabel: `com.webchat${suffix}.updater`,
        updaterUnit: `/Library/LaunchDaemons/com.webchat${suffix}.updater.plist`,
        updaterTimer: '',
        updaterLog: `/Library/Logs/WebChat${suffix}/updater.log`,
        git: '/Library/Developer/CommandLineTools/usr/bin/git',
        rootUid: 0,
      }
    : {
        platform,
        user: `_webchat${suffix}`,
        ipcGroup: `_webchat${suffix}ipc`,
        data: `/var/lib/webchat${suffix}`,
        ipc: `/var/webchat${suffix}-ipc`,
        programDir: `/opt/webchat${suffix}`,
        unit: `/etc/systemd/system/webchat${suffix}-keyholder.service`,
        label: `webchat${suffix}-keyholder`,
        log: '',
        updaterLabel: `webchat${suffix}-updater`,
        updaterUnit: `/etc/systemd/system/webchat${suffix}-updater.service`,
        updaterTimer: `/etc/systemd/system/webchat${suffix}-updater.timer`,
        updaterLog: '',
        git: '/usr/bin/git',
        rootUid: 0,
      };

export const programOf = (l: Layout) => path.join(l.programDir, 'webchat-agent');
export const ghOf = (l: Layout) => path.join(l.programDir, 'bin', 'gh');
export const socketOf = (l: Layout) => path.join(l.ipc, 'keyholder.sock');
/** What the updater reads (written by setup) and keeps, both in the root-owned folder. */
export const updateConfigOf = (l: Layout) => path.join(l.programDir, 'update.json');
export const stateOf = (l: Layout) => path.join(l.programDir, 'update-state.json');
export const stagedOf = (l: Layout, release: string) => path.join(l.programDir, '.staged', `webchat-agent-${release}`);
/** A release as the server and the release files name it: three numbers, nothing else, so no plan can carry more. */
export const RELEASE = /^\d+\.\d+\.\d+$/;

/** One command for root, or for the role account with `as`. `stdin` is how content reaches it; a code never goes in `argv`. */
export interface Cmd {
  argv: string[];
  as?: string;
  /** With `as`, the group it runs in, so the owner's session need not have joined it yet. */
  group?: string;
  stdin?: string | Buffer;
  /** Shows its output on the terminal, or with `tty` also reads the terminal. */
  stdio?: 'show' | 'tty';
  /** A failure is fine: the thing may not be there. */
  soft?: true;
  /** A failure is tried again, up to 10 times half a second apart. */
  again?: true;
}
export type Root = (cmd: Cmd) => Promise<string>;

/** Runs each command, and stops at the first that fails unless it is soft. */
export async function runAll(root: Root, cmds: Cmd[]) {
  for (const cmd of cmds) {
    for (let tries = 1; ; tries++) {
      try {
        await root(cmd);
        break;
      } catch (error) {
        if (cmd.again && tries < 10) await sleep(500);
        else if (cmd.soft) break;
        else throw error;
      }
    }
  }
}

/** `launchctl bootout` returns before launchd lets go of a running service, and a `bootstrap` right after fails with error 5, so it is tried again. */
export const bootstrap = (domain: string, file: string): Cmd => ({ argv: ['launchctl', 'bootstrap', domain, file], again: true });

/** Runs commands as the process that owns them, with `wrap` saying what to execute. Output is captured unless the command shows it. */
const rootVia =
  (wrap: (cmd: Cmd) => string[]): Root =>
  (cmd) =>
    new Promise((resolve, reject) => {
      const tty = cmd.stdio === 'tty';
      const [file, ...args] = wrap(cmd);
      // In `/`: the role account cannot read the owner's folder, and `gh auth login` runs git, which fails in a folder it cannot read.
      const child = spawn(file!, args, { cwd: '/', stdio:[tty ? 'inherit' : 'pipe', cmd.stdio ? 'inherit' : 'pipe', cmd.stdio ? 'inherit' : 'pipe'] });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout?.on('data', (chunk: Buffer) => out.push(chunk)).on('error', () => undefined);
      child.stderr?.on('data', (chunk: Buffer) => err.push(chunk)).on('error', () => undefined);
      child.stdin?.on('error', () => undefined).end(cmd.stdin);
      child.on('error', reject).on('close', (code) => (code === 0 ? resolve(Buffer.concat(out).toString()) : reject(new Error(`${cmd.argv[0]} failed with code ${code}. ${Buffer.concat(err).toString().trim()}`))));
    });

/** `sudo -n`: setup opened the password's cache before it. */
export const realRoot = rootVia((cmd) => ['sudo', '-n', ...(cmd.as ? ['-u', cmd.as] : []), ...(cmd.group ? ['-g', cmd.group] : []), '--', ...cmd.argv]);

/** The updater is root already, so it runs its commands itself: no sudo, and nothing as another account. */
export const selfRoot = rootVia((cmd) => {
  if (cmd.as) throw new Error('The updater runs nothing as another account.');
  return cmd.argv;
});

/** Writes `stdin` to `dst` by way of a sibling and a rename, so a running program is never written to. */
export const put = (dst: string, mode: '644' | '755', stdin: string | Buffer): Cmd => ({ argv: ['sh', '-c', `set -e; umask 022; cat > "$1.new"; chmod ${mode} "$1.new"; mv -f "$1.new" "$1"`, 'sh', dst], stdin });

/** The program's PATH: only folders that root owns, so nothing the owner can write runs as the keyholder. */
export const keyholderPath = (l: Layout) => [...new Set([path.join(l.programDir, 'bin'), path.dirname(l.git), '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':');

export const keyholderEnv = (l: Layout): Record<string, string> => ({
  HOME: l.data,
  WEBCHAT_AGENT_HOME: l.data,
  WEBCHAT_SOCKET: socketOf(l),
  GH_CONFIG_DIR: path.join(l.data, 'gh'),
  PATH: keyholderPath(l),
  GH_NO_UPDATE_NOTIFIER: '1',
  GH_PROMPT_DISABLED: '1',
  GIT_TERMINAL_PROMPT: '0',
});

/** `env -i` with these variables, so a command as the role account gets nothing of the owner's. */
const cleanEnv = (env: Record<string, string>) => ['env', '-i', ...Object.entries(env).map(([name, value]) => `${name}=${value}`)];

export const xml = (text: string) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

/** A value in double quotes for a unit file: `\`, `"` and the specifier `%` escaped, and `$` too on a line that expands variables. */
export const quoted = (value: string, variables = false) => {
  const escaped = value.replace(/[\\"]/g, '\\$&').replaceAll('%', '%%');
  return `"${variables ? escaped.replaceAll('$', () => '$$') : escaped}"`;
};

/** The LaunchDaemon: it runs as the role account from boot, and again whenever the keyholder exits. */
export const keyholderPlist = (l: Layout, program: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(l.label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(program)}</string>
    <string>keyholder</string>
  </array>
  <key>UserName</key>
  <string>${xml(l.user)}</string>
  <key>GroupName</key>
  <string>${xml(l.user)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>Umask</key>
  <integer>63</integer>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(keyholderEnv(l))
  .map(([name, value]) => `    <key>${xml(name)}</key>\n    <string>${xml(value)}</string>`)
  .join('\n')}
  </dict>
  <key>StandardOutPath</key>
  <string>${xml(l.log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(l.log)}</string>
</dict>
</plist>
`;

/** The system unit. The sandbox lines keep the owner's folders out of its sight, which is the point of the room. */
export const keyholderUnit = (l: Layout, program: string) => `[Unit]
Description=WebChat agent keyholder
After=network-online.target
Wants=network-online.target

[Service]
User=${l.user}
Group=${l.user}
ExecStart=${quoted(program, true)} keyholder
StateDirectory=${path.basename(l.data)}
StateDirectoryMode=0700
UMask=0077
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=${l.data} ${l.ipc}
PrivateTmp=yes
NoNewPrivileges=yes
${Object.entries(keyholderEnv(l))
  .map(([name, value]) => `Environment=${quoted(`${name}=${value}`)}`)
  .join('\n')}
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
`;

export type Own = 'none' | 'ours' | 'foreign';
export interface Found {
  user: Own;
  /** The account's own group, which macOS makes by hand and Linux makes with the account. */
  group: Own;
  ipc: Own;
  members: string[];
}
/** Runs a read-only command and returns its output, or undefined when it fails. */
export type Read = (argv: string[]) => Promise<string | undefined>;

/** Which of the account and the groups exist, whether setup made them, and who is in the ipc group. */
export async function inspectRoom(l: Layout, read: Read): Promise<Found> {
  if (l.platform === 'darwin') {
    const own = async (kind: string, name: string): Promise<Own> => {
      const text = await read(['dscl', '.', '-read', `/${kind}/${name}`, 'RealName']);
      return text === undefined ? 'none' : text.includes(MARK) ? 'ours' : 'foreign';
    };
    const members = (await read(['dscl', '.', '-read', `/Groups/${l.ipcGroup}`, 'GroupMembership'])) ?? '';
    return { user: await own('Users', l.user), group: await own('Groups', l.user), ipc: await own('Groups', l.ipcGroup), members: members.replace(/^GroupMembership:/, '').trim().split(/\s+/).filter(Boolean) };
  }
  // Linux keeps a mark only on the account, so its groups are ours when it is.
  const [passwd, group, ipc] = await Promise.all([l.user, l.user, l.ipcGroup].map((name, i) => read(['getent', i ? 'group' : 'passwd', name])));
  const user: Own = passwd === undefined ? 'none' : passwd.split(':')[4]?.includes(MARK) ? 'ours' : 'foreign';
  const of = (line: string | undefined): Own => (line === undefined ? 'none' : user === 'ours' ? 'ours' : 'foreign');
  return { user, group: of(group), ipc: of(ipc), members: ipc?.trim().split(':')[3]?.split(',').filter(Boolean) ?? [] };
}

/** What the keyholder's service file says: the updater compares it with the file on disk after a release. */
export const unitText = (l: Layout, program: string) => (l.platform === 'darwin' ? keyholderPlist(l, program) : keyholderUnit(l, program));

/** Writes the service's file and starts it, replacing one that runs. */
export function servicePlan(l: Layout, program: string): Cmd[] {
  if (l.platform === 'darwin') return [put(l.unit, '644', unitText(l, program)), { argv: ['launchctl', 'bootout', `system/${l.label}`], soft: true }, bootstrap('system', l.unit)];
  return [put(l.unit, '644', unitText(l, program)), { argv: ['systemctl', 'daemon-reload'] }, { argv: ['systemctl', 'enable', l.label] }, { argv: ['systemctl', 'restart', l.label] }];
}

/** Minutes between checks. A check is one small request, and a release is rare. */
const CHECK_MINUTES = 15;

/** The timer: wall-clock quarter hours, which `Persistent` catches up after a suspend, a little apart across laptops. */
export const updaterTimerUnit = () => `[Unit]
Description=WebChat agent updater timer

[Timer]
OnBootSec=2min
OnCalendar=*:0/${CHECK_MINUTES}
RandomizedDelaySec=5min
Persistent=true

[Install]
WantedBy=timers.target
`;

/** Stops the updater, so it cannot swap the program under setup or restart the keyholder under uninstall. */
export const stopUpdaterPlan = (l: Layout): Cmd[] => [l.platform === 'darwin' ? { argv: ['launchctl', 'bootout', `system/${l.updaterLabel}`], soft: true } : { argv: ['systemctl', 'stop', `${l.updaterLabel}.timer`, `${l.updaterLabel}.service`], soft: true }];

/**
 * Stages a release's file, from the gzip bytes the updater already checked against the release's
 * checksum. It unzips into a folder of root's own and runs `--version` on the result before anything
 * moves, so a file that does not start never reaches the program's place. The release is an argument,
 * never part of the script.
 */
export function stagePlan(l: Layout, release: string, gz: Buffer): Cmd {
  assertRelease(release);
  return {
    argv: [
      'sh',
      '-c',
      'set -e; umask 022; mkdir -p "$1/.staged"; d=$(mktemp -d "$1/.staged/.in.XXXXXX"); trap \'rm -rf "$d"\' EXIT; cat > "$d/gz"; gunzip -c "$d/gz" > "$d/webchat-agent"; chmod 755 "$d/webchat-agent"; test "$("$d/webchat-agent" --version)" = "$2"; mv -f "$d/webchat-agent" "$1/.staged/webchat-agent-$2"',
      'sh',
      l.programDir,
      release,
    ],
    stdin: gz,
  };
}

/** The swap: the old program is kept under another name, and the new one takes its place by a rename, so no one ever sees half a file and a signed binary is never written over. */
export function swapPlan(l: Layout, release: string): Cmd[] {
  assertRelease(release);
  return [{ argv: ['sh', '-c', 'set -e; rm -f "$1/webchat-agent.previous"; ln "$1/webchat-agent" "$1/webchat-agent.previous"; mv -f "$1/.staged/webchat-agent-$2" "$1/webchat-agent"; rm -rf "$1/.staged"', 'sh', l.programDir, release] }];
}

/** The keyholder, started again from whatever the program's file is now. */
export const restartPlan = (l: Layout): Cmd[] => [l.platform === 'darwin' ? { argv: ['launchctl', 'kickstart', '-k', `system/${l.label}`] } : { argv: ['systemctl', 'restart', l.label] }];

/** Puts the kept program back, if the swap got as far as replacing it, drops the staged file of the release it skips, and restarts the keyholder. */
export const rollbackPlan = (l: Layout, restart = restartPlan(l)): Cmd[] => [{ argv: ['sh', '-c', 'p="$1/webchat-agent.previous"; [ ! -e "$p" ] || [ "$p" -ef "$1/webchat-agent" ] || mv -f "$p" "$1/webchat-agent"; rm -rf "$1/.staged"', 'sh', l.programDir] }, ...restart];

/** What a finished swap leaves: the kept program and any staged file. */
export const cleanupPlan = (l: Layout): Cmd[] => [{ argv: ['rm', '-rf', path.join(l.programDir, '.staged'), path.join(l.programDir, 'webchat-agent.previous')] }];

function assertRelease(release: string) {
  if (!RELEASE.test(release)) throw new Error(`${release} is not a release number.`);
}

/** What the account's own `gh` runs with: the keyholder's variables, so uninstall signs it out. */
const ghAs = (l: Layout, args: string[], env: Record<string, string> = keyholderEnv(l)): Cmd => ({ argv: [...cleanEnv(env), ghOf(l), ...args], as: l.user });

/** The paths uninstall removes with `rm -rf` must be a folder of their own, never a system one. */
function assertOwn(l: Layout) {
  for (const p of [l.data, l.ipc, l.programDir, l.unit, l.updaterUnit, l.updaterTimer, ...(l.log ? [path.dirname(l.log)] : [])].filter(Boolean)) if (!path.isAbsolute(p) || p.split('/').filter(Boolean).length < 2 || p !== path.normalize(p)) throw new Error(`Refusing to remove ${p}.`);
}

/** Uninstall, in order. The account and groups go only when setup made them (`ours`). */
export function uninstallPlan(l: Layout, ours: boolean): Cmd[] {
  assertOwn(l);
  // The updater first, so it cannot kick the keyholder awake while it goes.
  const stop: Cmd[] =
    l.platform === 'darwin'
      ? [...stopUpdaterPlan(l), { argv: ['launchctl', 'bootout', `system/${l.label}`], soft: true }]
      : [{ argv: ['systemctl', 'disable', '--now', `${l.updaterLabel}.timer`], soft: true }, ...stopUpdaterPlan(l), { argv: ['systemctl', 'disable', '--now', l.label], soft: true }];
  const files: Cmd[] = [
    { argv: ['rm', '-f', l.unit, l.updaterUnit, ...(l.updaterTimer ? [l.updaterTimer] : [])] },
    ...(l.platform === 'linux' ? [{ argv: ['systemctl', 'daemon-reload'], soft: true } satisfies Cmd] : []),
    // Logs the account out of GitHub here only: the token stays valid there until the owner revokes it.
    { ...ghAs(l, ['auth', 'logout', '--hostname', 'github.com']), soft: true },
    { argv: ['pkill', '-KILL', '-u', l.user], soft: true },
    { argv: ['rm', '-rf', l.data, l.ipc, l.programDir, ...(l.log ? [path.dirname(l.log)] : [])] },
  ];
  if (!ours) return [...stop, ...files];
  const gone: Cmd[] =
    l.platform === 'darwin'
      ? [{ argv: ['sysadminctl', '-deleteUser', l.user, '-secure'], soft: true }, { argv: ['dscl', '.', '-delete', `/Users/${l.user}`], soft: true }, { argv: ['dseditgroup', '-o', 'delete', l.ipcGroup], soft: true }, { argv: ['dseditgroup', '-o', 'delete', l.user], soft: true }]
      : [{ argv: ['userdel', l.user], soft: true }, { argv: ['groupdel', l.ipcGroup], soft: true }, { argv: ['groupdel', l.user], soft: true }];
  // Deleting a role account leaves its home, /var/empty, alone, so the folder goes by hand, once more in case it came back.
  return [...stop, ...files, ...gone, { argv: ['rm', '-rf', l.data] }];
}

