import { spawn } from 'node:child_process';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export const MARK = 'WebChat agent (made by webchat-agent setup)';

export interface Layout {
  platform: 'darwin' | 'linux';
  user: string;
  ipcGroup: string;
  data: string;
  ipc: string;
  programDir: string;
  unit: string;
  label: string;
  /** The keyholder's log, which launchd needs made for it; Linux logs to the journal. */
  log: string;
  updaterLabel: string;
  updaterUnit: string;
  updaterTimer: string;
  updaterLog: string;
  git: string;
}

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
      };

export const programOf = (l: Layout) => path.join(l.programDir, 'webchat-agent');
export const ghOf = (l: Layout) => path.join(l.programDir, 'bin', 'gh');
export const socketOf = (l: Layout) => path.join(l.ipc, 'keyholder.sock');
export const stateOf = (l: Layout) => path.join(l.programDir, 'update-state.json');
export const stagedOf = (l: Layout, release: string) => path.join(l.programDir, '.staged', `webchat-agent-${release}`);
export const RELEASE = /^\d+\.\d+\.\d+$/;

export interface Cmd {
  argv: string[];
  as?: string;
  group?: string;
  stdin?: string | Buffer;
  stdio?: 'show' | 'tty';
  soft?: true;
  again?: true;
}
export type Root = (cmd: Cmd) => Promise<string>;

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

export const realRoot = rootVia((cmd) => ['sudo', '-n', ...(cmd.as ? ['-u', cmd.as] : []), ...(cmd.group ? ['-g', cmd.group] : []), '--', ...cmd.argv]);

export const selfRoot = rootVia((cmd) => {
  if (cmd.as) throw new Error('The updater runs nothing as another account.');
  return cmd.argv;
});

export const put = (dst: string, mode: '644' | '755', stdin: string | Buffer): Cmd => ({ argv: ['sh', '-c', `set -e; umask 022; cat > "$1.new"; chmod ${mode} "$1.new"; mv -f "$1.new" "$1"`, 'sh', dst], stdin });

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

const cleanEnv = (env: Record<string, string>) => ['env', '-i', ...Object.entries(env).map(([name, value]) => `${name}=${value}`)];

export const xml = (text: string) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

export const quoted = (value: string, variables = false) => {
  const escaped = value.replace(/[\\"]/g, '\\$&').replaceAll('%', '%%');
  return `"${variables ? escaped.replaceAll('$', () => '$$') : escaped}"`;
};

export type Own = 'none' | 'ours' | 'foreign';
export interface Found {
  user: Own;
  /** The account's own group, which macOS makes by hand and Linux makes with the account. */
  group: Own;
  ipc: Own;
  members: string[];
}
export type Read = (argv: string[]) => Promise<string | undefined>;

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

const CHECK_MINUTES = 15;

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

export const stopUpdaterPlan = (l: Layout): Cmd[] => [l.platform === 'darwin' ? { argv: ['launchctl', 'bootout', `system/${l.updaterLabel}`], soft: true } : { argv: ['systemctl', 'stop', `${l.updaterLabel}.timer`, `${l.updaterLabel}.service`], soft: true }];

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

export function swapPlan(l: Layout, release: string): Cmd[] {
  assertRelease(release);
  return [{ argv: ['sh', '-c', 'set -e; rm -f "$1/webchat-agent.previous"; ln "$1/webchat-agent" "$1/webchat-agent.previous"; mv -f "$1/.staged/webchat-agent-$2" "$1/webchat-agent"; rm -rf "$1/.staged"', 'sh', l.programDir, release] }];
}

export const restartPlan = (l: Layout): Cmd[] => [l.platform === 'darwin' ? { argv: ['launchctl', 'kickstart', '-k', `system/${l.label}`] } : { argv: ['systemctl', 'restart', l.label] }];

export const rollbackPlan = (l: Layout, restart = restartPlan(l)): Cmd[] => [{ argv: ['sh', '-c', 'p="$1/webchat-agent.previous"; [ ! -e "$p" ] || [ "$p" -ef "$1/webchat-agent" ] || mv -f "$p" "$1/webchat-agent"; rm -rf "$1/.staged"', 'sh', l.programDir] }, ...restart];

export const cleanupPlan = (l: Layout): Cmd[] => [{ argv: ['rm', '-rf', path.join(l.programDir, '.staged'), path.join(l.programDir, 'webchat-agent.previous')] }];

function assertRelease(release: string) {
  if (!RELEASE.test(release)) throw new Error(`${release} is not a release number.`);
}

const ghAs = (l: Layout, args: string[], env: Record<string, string> = keyholderEnv(l)): Cmd => ({ argv: [...cleanEnv(env), ghOf(l), ...args], as: l.user });

function assertOwn(l: Layout) {
  for (const p of [l.data, l.ipc, l.programDir, l.unit, l.updaterUnit, l.updaterTimer, ...(l.log ? [path.dirname(l.log)] : [])].filter(Boolean)) if (!path.isAbsolute(p) || p.split('/').filter(Boolean).length < 2 || p !== path.normalize(p)) throw new Error(`Refusing to remove ${p}.`);
}

export function uninstallPlan(l: Layout, ours: boolean): Cmd[] {
  assertOwn(l);
  const stop: Cmd[] =
    l.platform === 'darwin'
      ? [...stopUpdaterPlan(l), { argv: ['launchctl', 'bootout', `system/${l.label}`], soft: true }]
      : [{ argv: ['systemctl', 'disable', '--now', `${l.updaterLabel}.timer`], soft: true }, ...stopUpdaterPlan(l), { argv: ['systemctl', 'disable', '--now', l.label], soft: true }];
  const files: Cmd[] = [
    { argv: ['rm', '-f', l.unit, l.updaterUnit, ...(l.updaterTimer ? [l.updaterTimer] : [])] },
    ...(l.platform === 'linux' ? [{ argv: ['systemctl', 'daemon-reload'], soft: true } satisfies Cmd] : []),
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

