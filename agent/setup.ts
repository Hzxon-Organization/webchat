// The agent's setup commands (docs/roadmap/new-agent-setup.md, D-155, D-166, D-167). `setup` checks
// the laptop read-only, asks once, then installs the agent as its owner: the program in the agent's
// own folder, a login service that runs it, and one that runs `update` every 15 minutes. It makes no
// account, runs nothing as root and asks for no password. `doctor` repeats the checks, `status` says
// what runs, `update` follows the server's release, and `uninstall` takes it all away, with the
// locked room of an earlier release (agent/lockroom.ts), which only uninstall still reaches. Nothing
// here changes a security setting: where one blocks the agent, it prints the fix.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, openSync, realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import tty from 'node:tty';
import { promisify } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { AGENT_RELEASES, HARNESS_ROW_WORDS, HARNESS_WARNING, harnessRow, type ConfigDTO, type HarnessState, type PairingPick, type SetupChoice } from '../shared/types.ts';
import { Api } from './api.ts';
import { onPath } from './claude.ts';
import { AgentClient, readPairing, type AccountFile } from './client.ts';
import { BROWSER_ASSET } from './browser.ts';
import { ghAsset, pinnedArchive } from './gh.ts';
import { harnessFinder, SUPPORTED, supported } from './harnesses.ts';
import { sha256 } from './keep.ts';
import {
  bootstrap, createPlan, foldersPlan, browserPlan, freeIds, ghPlan, idsOf, inspectRoom, layoutFor, programOf, programPlan, quoted, realRoot, RELEASE, runAll, selfRoot, socketOf, uninstallPlan, updaterTimerUnit, xml,
  type Layout, type Read, type Root,
} from './lockroom.ts';
import { callRoom, type RoomStatus } from './room.ts';
import { messageOf } from './runs.ts';
import { compareReleases, describeState, ownLayout, readState, tick, type TickOptions } from './update.ts';

const exec = promisify(execFile);
/** The services' names on both systems: webchat-agent.plist, webchat-agent.service, and the updater's. */
const NAME = 'webchat-agent';
const UPDATER = 'webchat-agent-update';
/** Seconds between the updater's checks. A check is one small request, and a release is rare. */
const CHECK_SECONDS = 15 * 60;
/** Claude Code's own installer, which puts `claude` in ~/.local/bin. */
const CLAUDE_INSTALL = 'curl -fsSL https://claude.ai/install.sh | bash';
/** Codex's own installer, from https://learn.chatgpt.com/docs/codex/cli. */
const CODEX_INSTALL = 'curl -fsSL https://chatgpt.com/codex/install.sh | sh';
const GIB = 2 ** 30;

/** What `status`, `doctor`, setup and the room's old services say on a laptop that has the locked room (D-166). */
export const ROOM_GONE =
  'This laptop has the agent’s locked room from an earlier release, which is out of use. Run `webchat-agent uninstall`: it asks for your administrator password one last time. Then run the line in WebChat’s Connect dialog to pair again.';

/** One line of the summary. `needs` names the harness setup would install for a `todo`. */
interface Row {
  level: 'ok' | 'warn' | 'todo' | 'fail';
  text: string;
  fix?: string;
  needs?: 'claude' | 'codex';
}
const ok = (text: string): Row => ({ level: 'ok', text });
const run = (cmd: string, args: string[]) => exec(cmd, args, { timeout: 30_000 }).then((r) => r.stdout);
const works = (cmd: string, args: string[]) => run(cmd, args).then(() => true, () => false);

const MARK = '__webchat_path__';

/** The PATH an interactive login shell printed between two markers, which keep what a profile echoes out of it. Empty when they are missing. */
export function pathFrom(output: string) {
  const parts = output.split(MARK);
  return parts.length === 3 ? parts[1]! : '';
}

/** The service's PATH: the login shell's, then the folder the installers use, which a profile may not list until a new login. */
export const servicePath = (login: string, home: string) => [...new Set([...login.split(path.delimiter).filter(Boolean), path.join(home, '.local', 'bin')])].join(path.delimiter);

/** What a terminal has on its PATH is not what a service gets, so ask the shell the way a login does. */
async function loginPath() {
  const shell = process.env.SHELL || '/bin/sh';
  const printed = await exec(shell, ['-ilc', `printf '%s%s%s' ${MARK} "$PATH" ${MARK}`], { timeout: 10_000 }).then((r) => r.stdout, () => '');
  return pathFrom(printed) || process.env.PATH || '';
}

/** A LaunchAgent: it starts at login, and then again whenever it exits, or every `every` seconds. */
export const launchdPlist = (label: string, args: string[], pathEnv: string, log: string, every?: number) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((arg) => `    <string>${xml(arg)}</string>`).join('\n')}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(pathEnv)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
${every ? `  <key>StartInterval</key>\n  <integer>${every}</integer>` : '  <key>KeepAlive</key>\n  <true/>'}
  <key>StandardOutPath</key>
  <string>${xml(log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(log)}</string>
</dict>
</plist>
`;

/** A `systemd --user` unit, restarted when it exits, or a oneshot that a timer starts. RestartSec keeps one that fails at once from hitting systemd's start limit. */
export const systemdUnit = ([program, ...args]: string[], pathEnv: string, oneshot = false) => `[Unit]
Description=WebChat agent${oneshot ? ' updater' : ''}
After=network-online.target

[Service]
${oneshot ? 'Type=oneshot' : 'Restart=always\nRestartSec=10'}
ExecStart=${quoted(program!, true)} ${args.join(' ')}
Environment=${quoted(`PATH=${pathEnv}`)}
${oneshot ? '' : '\n[Install]\nWantedBy=default.target\n'}`;

const mac = () => process.platform === 'darwin';
const plistFile = (label: string) => path.join(os.homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
const unitFile = (name: string) => path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), 'systemd', 'user', name);
const domain = () => `gui/${process.getuid!()}`;
const accountFile = (home: string) => path.join(home, 'laptop', 'account.json');
const readAccount = (home: string) => fs.readFile(accountFile(home), 'utf8').then((text) => JSON.parse(text) as AccountFile, () => null);
/** Where `~/.local/bin/webchat-agent` is, the name the installer gives the program. */
const linkFile = () => path.join(os.homedir(), '.local', 'bin', 'webchat-agent');
/** The agent's own socket, where the commands find it. */
export const agentSocket = (home: string) => socketOf(ownLayout(home));
const logFile = (home: string) => path.join(home, 'agent.log');

/** The files of both services, as each system names them. */
const serviceFiles = () => (mac() ? [plistFile(NAME), plistFile(UPDATER)] : [`${NAME}.service`, `${UPDATER}.service`, `${UPDATER}.timer`].map(unitFile));

/** Installs the agent's service and the updater's, or replaces those there, and starts them. */
async function installServices(program: string, pathEnv: string, home: string) {
  if (mac()) {
    for (const [label, args, log, every] of [[NAME, [program, 'run'], logFile(home)], [UPDATER, [program, 'update'], path.join(home, 'update.log'), CHECK_SECONDS]] as const) {
      const file = plistFile(label);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, launchdPlist(label, [...args], pathEnv, log, every));
      await runAll((cmd) => run(cmd.argv[0]!, cmd.argv.slice(1)), [{ argv: ['launchctl', 'bootout', `${domain()}/${label}`], soft: true }, bootstrap(domain(), file)]);
    }
    return;
  }
  const [agent, updater, timer] = serviceFiles();
  await fs.mkdir(path.dirname(agent!), { recursive: true });
  await fs.writeFile(agent!, systemdUnit([program, 'run'], pathEnv));
  await fs.writeFile(updater!, systemdUnit([program, 'update'], pathEnv, true));
  await fs.writeFile(timer!, updaterTimerUnit());
  for (const args of [['daemon-reload'], ['enable', NAME], ['restart', NAME], ['enable', '--now', `${UPDATER}.timer`]]) await run('systemctl', ['--user', ...args]);
}

async function removeServices() {
  if (mac()) for (const label of [UPDATER, NAME]) await run('launchctl', ['bootout', `${domain()}/${label}`]).catch(() => undefined);
  else await run('systemctl', ['--user', 'disable', '--now', `${UPDATER}.timer`, NAME]).catch(() => undefined);
  await Promise.all(serviceFiles().map((file) => fs.rm(file, { force: true })));
  if (!mac()) await run('systemctl', ['--user', 'daemon-reload']).catch(() => undefined);
}

/** The agent's login service, which the updater restarts after a swap. */
const restartAgent = () => [mac() ? { argv: ['launchctl', 'kickstart', '-k', `${domain()}/${NAME}`] } : { argv: ['systemctl', '--user', 'restart', NAME] }];

async function serviceState(): Promise<'running' | 'stopped' | 'missing'> {
  if (!existsSync(serviceFiles()[0]!)) return 'missing';
  const said = mac() ? await run('launchctl', ['print', `${domain()}/${NAME}`]).catch(() => '') : await run('systemctl', ['--user', 'is-active', NAME]).catch(() => '');
  return (mac() ? /state = running/.test(said) : said.trim() === 'active') ? 'running' : 'stopped';
}

/** Whether the locked room of an earlier release is on this laptop, by any of its files (D-166). */
const roomThere = (l: Layout) => [l.unit, l.updaterUnit, l.programDir, l.data, l.ipc].some((file) => existsSync(file));

async function systemRow(): Promise<Row> {
  const name = mac()
    ? `macOS ${(await run('sw_vers', ['-productVersion']).catch(() => '')).trim()}`
    : /^PRETTY_NAME="?([^"\n]*)/m.exec(await fs.readFile('/etc/os-release', 'utf8').catch(() => ''))?.[1] || 'Linux';
  return ok(`System: ${name} on ${os.arch()}`);
}

/** The login service needs launchd, or `systemd --user`; WSL2 starts without systemd unless its owner turns it on. */
async function serviceRow(): Promise<Row> {
  if (mac()) return ok('Login service: launchd');
  if (await works('systemctl', ['--user', 'show-environment'])) return ok('Login service: systemd --user');
  const wsl = /microsoft/i.test(await fs.readFile('/proc/version', 'utf8').catch(() => ''));
  return {
    level: 'fail',
    text: `Login service: systemd --user does not run${wsl ? ' in this WSL2 distribution' : ' here'}.`,
    fix: wsl
      ? 'Add these lines to /etc/wsl.conf (setup changes nothing there):\n  [boot]\n  systemd=true\nThen run `wsl --shutdown` in Windows, open Ubuntu again and run the line again.'
      : 'The agent needs systemd to start at login and to start again after a failure.',
  };
}

/** The owner's own git, which the agent fetches and pushes with (D-167). Setup installs none: it says how. */
async function gitRow(): Promise<Row> {
  const git = await onPath('git');
  if (git) return ok(`git: ${git}`);
  return { level: 'fail', text: 'git: not installed.', fix: mac() ? 'Run `xcode-select --install`, which installs Apple’s command line tools with git.' : 'Install git with your system’s packager, such as `sudo apt-get install git`.' };
}

/** The owner's own `gh`, signed in as them, which the agent opens pull requests with (D-167). Setup installs none and signs nobody in. */
async function ghRow(): Promise<Row> {
  const why = 'Cards, clones and private repositories need it.';
  if (!(await onPath('gh'))) return { level: 'warn', text: `GitHub CLI: not installed. ${why}`, fix: 'Install it from https://cli.github.com, then run `gh auth login`.' };
  const login = (await run('gh', ['api', 'user', '--jq', '.login']).catch(() => '')).trim();
  return login ? ok(`GitHub CLI: signed in as ${login}, which the agent works as`) : { level: 'warn', text: `GitHub CLI: not signed in. ${why}`, fix: 'Run `gh auth login`.' };
}

async function diskRow(): Promise<Row> {
  const { bavail, bsize } = await fs.statfs(os.homedir());
  const free = (bavail * bsize) / GIB;
  const text = `Disk space: ${free.toFixed(1)} GiB free`;
  return free < 2 ? { level: 'warn', text: `${text}. Clones and runs need room.` } : ok(text);
}

async function networkRow(server: string | undefined): Promise<Row> {
  if (!server) return ok('Network: not paired yet, so nothing to reach');
  try {
    const { release } = await new Api(server).request<ConfigDTO>('GET', '/config');
    if (release === pkg.version) return ok(`Network: ${server} answers, release ${release}`);
    const ahead = RELEASE.test(release ?? '') && compareReleases(release, pkg.version) > 0;
    return {
      level: 'warn',
      text: `Network: ${server} runs release ${release ?? 'unknown'}, and this agent is ${pkg.version}.`,
      fix: ahead ? 'It works. The updater moves the agent to that release within about 15 minutes, once no card runs.' : 'It works, but run the line in WebChat’s Connect dialog again to get the matching agent.',
    };
  } catch (error) {
    return { level: 'fail', text: `Network: ${server} did not answer. ${messageOf(error)}` };
  }
}

/** A supported harness as this laptop has it, for the summary and for the owner's picks. */
interface Found {
  id: string;
  name: string;
  command: string;
  program?: string;
  version?: string;
  signedIn?: boolean;
}

/**
 * Each supported harness: where it is, its version, whether it is signed in, and whether the owner
 * linked it, from the setup the agent keeps (docs/decisions/harness-linking.md). `Found` says what
 * the owner can pick; the rows are `harnessRow`'s four states.
 */
async function harnessRows(home: string, said?: RoomStatus): Promise<{ rows: Row[]; found: Found[] }> {
  const dataDir = path.join(home, 'laptop');
  const adapters = await harnessFinder({ dataDir })();
  // The running agent holds what the owner linked; a stopped one has it in its file.
  const stored: Partial<SetupChoice> | undefined = said?.linked ? { linked: said.linked } : (await fs.readFile(path.join(dataDir, 'laptop', 'setup.json'), 'utf8').then((t) => JSON.parse(t) as { choice?: SetupChoice }, () => null))?.choice;
  const found: Found[] = await Promise.all(
    adapters.map(async (adapter, i) => {
      const { id, name, command } = SUPPORTED[i]!;
      const { path: program, version, signedIn } = await adapter.found();
      return { id, name, command, program, version, signedIn };
    }),
  );
  const rows = await Promise.all(
    found.map(async ({ id, name, command, program, version, signedIn }, i): Promise<Row> => {
      const linked = !!stored?.linked?.includes(name) && !stored.off?.includes(name);
      const problem = await adapters[i]!.refusal();
      const state: HarnessState = { name, path: program, linked, ...(linked && (problem || signedIn === false) && { attention: problem ?? 'Not signed in.' }), knobs: [] };
      const kind = harnessRow(state);
      if (kind === 'missing') return id === 'claude' ? { level: 'todo', text: `${name}: not installed. The agent can run its cards and answers with it.`, needs: 'claude' } : ok(`${name}: not installed.`);
      const text = `${name}${version ? ` ${version}` : ''}${signedIn ? ', signed in' : ''}: ${HARNESS_ROW_WORDS[kind].toLowerCase()}.`;
      return problem || signedIn === false ? { level: 'warn', text, fix: problem ?? `Run \`${command}\` once and sign in.` } : ok(text);
    }),
  );
  return { rows, found };
}

/** What the running agent says about itself, or undefined when it does not answer. */
const askAgent = (home: string) => callRoom<RoomStatus>(agentSocket(home), 'status', {}, pkg.version).catch(() => undefined);

/** Read-only commands: `dscl` and `getent` list accounts to anyone. */
export const read: Read = (argv) => run(argv[0]!, argv.slice(1)).then((out) => out, () => undefined);

/** Whether macOS turned a service off under Login Items, by its plist, in the output of `sfltool dumpbtm`, which needs no sudo. */
export const turnedOff = (dump: string, plist: string) => dump.split(/^\s*UUID:/m).some((item) => item.includes(`URL: ${plist}\n`) && /Disposition: \[disabled/.test(item));

const logHint = (home: string) => (mac() ? `Its log is ${logFile(home)}.` : `Its log is in \`journalctl --user -u ${NAME}\`.`);

/** The agent's login service, and what the running agent says of its pairing. */
async function agentRow(home: string, said?: RoomStatus): Promise<Row> {
  const state = await serviceState();
  if (state === 'missing') return { level: 'todo', text: 'Agent: not installed. Setup installs it.' };
  if (state === 'stopped') {
    const off = mac() && turnedOff(await run('sfltool', ['dumpbtm']).catch(() => ''), plistFile(NAME));
    return { level: 'warn', text: 'Agent: installed, but not running.', fix: off ? `macOS turned it off: turn it on under System Settings > General > Login Items > Allow in the Background. ${logHint(home)}` : logHint(home) };
  }
  if (!said) return { level: 'warn', text: `Agent: running, but it does not answer on ${agentSocket(home)}.`, fix: logHint(home) };
  return said.paired ? ok('Agent: running, and paired') : { level: 'warn', text: 'Agent: running, and not paired.', fix: said.text };
}

/** The updater: installed, and what its last check found, from the state file it keeps. */
async function updaterRow(home: string): Promise<Row> {
  if (!existsSync(serviceFiles().at(-1)!)) return { level: 'todo', text: 'Updater: not installed. Setup installs it.' };
  const log = mac() ? `Its log is ${path.join(home, 'update.log')}.` : `Its log is in \`journalctl --user -u ${UPDATER}\`.`;
  const state = await readState(ownLayout(home));
  if (!state) return ok('Updater: installed, and has not checked yet');
  const now = Date.now();
  const { text, fix } = describeState(state, now);
  if (now - state.at > 24 * 60 * 60_000) return { level: 'warn', text: `Updater: no check for over a day. The last one: ${text}.`, fix: log };
  return fix ? { level: 'warn', text: `Updater: ${text}.`, fix } : ok(`Updater: ${text}, checked ${Math.round((now - state.at) / 60_000)} min ago`);
}

/** The read-only checks. The caller's PATH is already the login shell's. */
async function checks(home: string, layout: Layout, server?: string) {
  const said = await askAgent(home);
  const [system, service, git, gh, disk, network, { rows: harnesses, found }, agent, updater] = await Promise.all([systemRow(), serviceRow(), gitRow(), ghRow(), diskRow(), networkRow(server ?? said?.server), harnessRows(home, said), agentRow(home, said), updaterRow(home)]);
  const room: Row[] = roomThere(layout) ? [{ level: 'fail', text: 'Locked room: this laptop has the agent’s locked room from an earlier release.', fix: ROOM_GONE }] : [];
  return { found, rows: [...room, system, service, git, gh, disk, network, ...harnesses, agent, updater] };
}

function show(rows: Row[]) {
  for (const { level, text, fix } of rows) {
    console.log(`  ${level.padEnd(4)}  ${text}`);
    if (fix) console.log(fix.replace(/^/gm, '        '));
  }
}

/** One thing setup does for a harness, as the question says it, with the commands that do it. */
interface Step {
  say: string;
  commands: string[][];
}

/** A missing harness installs with its own installer, as its owner would install it: no sudo (D-166). */
export function installSteps(needs: Array<NonNullable<Row['needs']>>): Step[] {
  const steps: Step[] = [];
  if (needs.includes('claude')) steps.push({ say: `install Claude Code with its own installer: ${CLAUDE_INSTALL}`, commands: [['sh', '-c', CLAUDE_INSTALL]] });
  if (needs.includes('codex')) steps.push({ say: `install Codex with its own installer: ${CODEX_INSTALL}`, commands: [['sh', '-c', CODEX_INSTALL]] });
  return steps;
}

/** Runs a command with the terminal as its output, so an installer shows. */
const inherit = (cmd: string, args: string[]) =>
  new Promise<void>((resolve, reject) =>
    spawn(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] })
      .on('error', reject)
      .on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${[cmd, ...args].join(' ')} failed with code ${code}.`)))),
  );

/**
 * Asks on the terminal, not on stdin: the line runs under `curl … | sh`, where stdin is the script.
 * Returns the line typed.
 */
export async function askLine(question: string) {
  let fd: number;
  try {
    fd = openSync('/dev/tty', 'r');
  } catch {
    throw new Error('Setup asks a question, so run it in a terminal.');
  }
  // A file stream reads the terminal on a worker thread, and closing it leaves that read waiting, so
  // it took the next line typed and the next question never got it. A tty stream leaves none behind.
  const input = new tty.ReadStream(fd);
  // Not a terminal interface: the terminal keeps echoing and Ctrl+C still stops setup.
  const lines = readline.createInterface({ input, output: process.stdout, terminal: false });
  const answer = await lines.question(question);
  lines.close();
  input.destroy();
  return answer;
}

const yes = (answer: string) => /^y(es)?$/i.test(answer.trim());
const confirm = async (question: string) => yes(await askLine(question));

/**
 * The harnesses an answer to setup's question links: yes takes the ticked ones, those found and
 * signed in; names take exactly those; `none` takes none; anything else stops setup.
 */
export function linksFrom(answer: string, found: Found[]) {
  const text = answer.trim().toLowerCase();
  if (yes(text)) return found.filter((f) => f.program && f.signedIn);
  if (text === 'none') return [];
  const named = text.split(/[\s,]+/).map((word) => found.find((f) => f.id === supported(word)?.id));
  return text && named.every(Boolean) ? [...new Set(named as Found[])] : undefined;
}

/** Pairs this laptop's account with the owner who made the code, once they approve in WebChat. */
export async function pairInto(file: string, pasted: string, picks?: PairingPick[]) {
  const { server, code } = readPairing(pasted, '');
  console.log('Approve the agent in WebChat, in the window that shows the code.');
  const client = await AgentClient.pair(file, server, code, undefined, picks);
  await client.sync();
  console.log(`Paired with ${client.users.get(client.owner!)?.displayName}.`);
}

interface Options {
  home: string;
  /** The webchat-agent file this runs from, which setup copies into the agent's folder. Empty when this is not the single file. */
  program: string;
  /** Asks the one question and returns what was typed. */
  ask?: (question: string) => Promise<string>;
  /** Where the locked room of an earlier release would be. Tests give one of their own. */
  layout?: Layout;
}

const defaultLayout = () => layoutFor(mac() ? 'darwin' : 'linux');

/** Asks for the administrator password once, and keeps sudo's cache warm while uninstall removes the room. Returns what stops that. */
async function openSudo() {
  await inherit('sudo', ['-v']);
  const keep = setInterval(() => void run('sudo', ['-n', '-v']).catch(() => undefined), 60_000);
  return () => clearInterval(keep);
}

/** The program's bytes, read again now and checked against the hash taken when setup started, so a swap in between is caught. */
export async function verifiedProgram(program: string, hash: string) {
  const bytes = await fs.readFile(program);
  if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error(`${program} changed while setup ran, so setup did not install it. Run setup again.`);
  return bytes;
}

/**
 * The locked room's account and groups, folders, and root-owned program and `gh`, as setup built them
 * before D-166. No command reaches it: test/room.real.test.ts keeps it. `look` reads the system's lists.
 */
export async function buildRoom(
  root: Root,
  layout: Layout,
  { owner, program, hash, look = read, gh = () => pinnedArchive(ghAsset(process.platform, os.arch())!), browser = () => pinnedArchive(BROWSER_ASSET) }: { owner: string; program: string; hash: string; look?: Read; gh?: () => Promise<Buffer>; browser?: () => Promise<Buffer> },
) {
  const ids = layout.platform === 'darwin' ? freeIds([...idsOf((await look(['dscl', '.', '-list', '/Users', 'UniqueID'])) ?? ''), ...idsOf((await look(['dscl', '.', '-list', '/Groups', 'PrimaryGroupID'])) ?? '')], 2) : [];
  await runAll(root, [...createPlan(layout, owner, await inspectRoom(layout, look), ids), ...foldersPlan(layout), ...programPlan(layout, await verifiedProgram(program, hash))]);
  if ((await sha256(programOf(layout))) !== hash) throw new Error(`${programOf(layout)} is not the program you ran. Run setup again.`);
  await root(ghPlan(layout, await gh()));
  await root(browserPlan(layout, await browser()));
}

export async function setup(pasted: string | undefined, { home, program, ask = askLine, layout = defaultLayout() }: Options) {
  // Nothing is moved out of the room: it goes first, and the owner pairs again (D-166).
  if (roomThere(layout)) throw new Error(`${ROOM_GONE} Nothing was changed.`);
  if (!program) throw new Error('Setup installs the webchat-agent file that a release ships. Run the line in WebChat’s Connect dialog.');
  const server = pasted ? readPairing(pasted, '').server : (await readAccount(home))?.server;
  if (!server) throw new Error('Paste the whole code that WebChat shows: webchat-agent setup <code>.');
  const pathEnv = (process.env.PATH = servicePath(await loginPath(), os.homedir()));
  const { rows, found } = await checks(home, layout, server);
  console.log('This laptop:');
  show(rows);
  if (rows.some((row) => row.level === 'fail')) throw new Error('Fix what failed above, then run setup again. Nothing was changed.');

  // The owner picks what to link only with a new pairing, since the picks ride it (docs/decisions/harness-linking.md).
  const ticked = found.filter((f) => f.program && f.signedIn);
  const describe = (f: Found) => (f.program ? `${f.name}${f.version ? ` ${f.version}` : ''}, ${f.signedIn === undefined ? 'sign-in unknown' : f.signedIn ? 'signed in' : 'not signed in'}` : `${f.name}, not installed${f.id === 'codex' ? ': linking it installs it' : ''}`);
  const stepsFor = (picks: Found[]) => installSteps([...rows.flatMap((row) => row.needs ?? []), ...(picks.some((f) => f.id === 'codex' && !f.program) ? ['codex' as const] : [])]);
  const installed = programOf(ownLayout(home));
  const plan = [
    ...(pasted ? [`pair with ${server}: you approve the agent in WebChat`] : []),
    ...stepsFor(ticked).map((step) => step.say),
    `install the agent in ${path.dirname(installed)}, in a folder only you can open, and link it as ${linkFile()}`,
    `install a login service that runs it as you, and one that moves it to ${server}’s release every 15 minutes, forward only, while no card runs: ${mac() ? 'LaunchAgents' : 'systemd user units'} in ${path.dirname(serviceFiles()[0]!)}`,
  ];
  const warned = (f: Found) => (f.program && HARNESS_WARNING[f.name] ? `\n      Warning: ${HARNESS_WARNING[f.name]}` : '');
  const offer = pasted ? `\nCoding agents to link, which WebChat shows you before you approve:\n${found.map((f) => `  [${ticked.includes(f) ? 'x' : ' '}] ${describe(f)}${warned(f)}`).join('\n')}\n` : '';
  const answer = await ask(`${offer}\nSetup will:\n${plan.map((line) => `  - ${line}`).join('\n')}\nIt asks for no password and changes no security setting. Continue? [y/N]${pasted ? ', or type the coding agents to link, such as "claude codex", or "none"' : ''} `);
  const picks = pasted ? linksFrom(answer, found) : yes(answer) ? [] : undefined;
  if (!picks) throw new Error('Nothing was changed.');

  // Mode 700 keeps the laptop's other accounts out of the agent's keys; a session of the owner's can read them (D-166).
  await fs.mkdir(path.dirname(installed), { recursive: true, mode: 0o700 });
  await fs.chmod(home, 0o700);
  // First, while the owner is at WebChat: the code lapses after 10 minutes, and an installer can take longer.
  if (pasted) await pairInto(accountFile(home), pasted, picks.map((f) => ({ name: f.name, ...(f.version && { version: f.version }), ...(f.signedIn !== undefined && { signedIn: f.signedIn }) })));
  for (const step of stepsFor(picks)) for (const [cmd, ...args] of step.commands) await inherit(cmd, args);

  // By a rename, so a running agent's file is never written to.
  if (!existsSync(installed) || realpathSync(program) !== realpathSync(installed)) {
    await fs.copyFile(program, `${installed}.new`);
    await fs.chmod(`${installed}.new`, 0o755);
    await fs.rename(`${installed}.new`, installed);
  }
  await installServices(installed, pathEnv, home);
  await fs.mkdir(path.dirname(linkFile()), { recursive: true });
  await fs.rm(linkFile(), { force: true });
  await fs.symlink(installed, linkFile());
  for (let tries = 0; (await serviceState()) !== 'running'; tries++) {
    if (tries === 10) throw new Error(`The login service is installed but does not run. ${logHint(home)}`);
    await sleep(1000);
  }
  for (let tries = 0; !(await askAgent(home))?.paired; tries++) {
    if (tries === 20) throw new Error(`The agent does not take its account. ${logHint(home)}`);
    await sleep(2000);
  }
  console.log('The agent runs as you, from a login service, and shows as online in WebChat within a minute.');
  const left = (await checks(home, layout, server)).rows.filter((row) => row.level !== 'ok');
  if (left.length) {
    console.log('\nStill to do:');
    show(left);
  }
}

export async function doctor(home: string, layout = defaultLayout()) {
  process.env.PATH = servicePath(await loginPath(), os.homedir());
  const { rows } = await checks(home, layout, (await readAccount(home))?.server);
  show(rows);
  if (rows.some((row) => row.level === 'todo')) console.log('\nRun `webchat-agent setup` to install what is missing.');
  if (rows.some((row) => row.level !== 'ok')) process.exitCode = 1;
}

export async function status(home: string, layout = defaultLayout()) {
  if (roomThere(layout)) return void console.log(ROOM_GONE);
  const said = await askAgent(home);
  for (const { text, fix } of [await agentRow(home, said), await updaterRow(home)]) console.log(text + (fix ? `\n${fix.replace(/^/gm, '  ')}` : ''));
  if (said) console.log(said.text);
}

/**
 * `webchat-agent update`, which the updater's login service runs as the owner: one check of `tick`
 * on the owner's install, with the release address the program pins and the server it paired with.
 * It never restarts the agent while a card runs, however long that takes.
 */
export async function update(home: string, options: Partial<TickOptions> = {}) {
  const server = (await readAccount(home))?.server;
  return tick({ layout: ownLayout(home), root: selfRoot, config: { ...(server && { server }), releases: AGENT_RELEASES, suffix: '' }, restart: restartAgent(), waitMs: Infinity, ...options });
}

export async function uninstall(home: string, ask = confirm, { layout = defaultLayout(), root: given, read: look = read }: { layout?: Layout; root?: Root; read?: Read } = {}) {
  const found = await inspectRoom(layout, look);
  if ([found.user, found.group, found.ipc].includes('foreign')) throw new Error(`${layout.user} or ${layout.ipcGroup} is not an account setup made, so setup leaves it alone. Nothing was removed.`);
  const room = found.user !== 'none' || found.ipc !== 'none' || roomThere(layout);
  if (!(await ask(`This stops the agent on this laptop and deletes its keys${room ? `, the locked room with its account ${layout.user}, and the agent’s copies of your repositories there. The room needs your administrator password` : ''}. Continue? [y/N] `))) throw new Error('Nothing was removed.');
  if (room) {
    const stopSudo = given ? () => undefined : await openSudo();
    try {
      await runAll(given ?? realRoot, uninstallPlan(layout, found.user === 'ours'));
    } finally {
      stopSudo();
    }
  }
  await removeServices();
  // What the agent keeps in its folder, and what a laptop from before the room kept there.
  await Promise.all([...['bin', 'laptop', 'runner', 'agent.log', 'update.log', path.basename(agentSocket(home))].map((name) => path.join(home, name)), linkFile()].map((file) => fs.rm(file, { recursive: true, force: true })));
  console.log('Removed the agent’s services and its account on this laptop.');
  console.log('The agent stays in WebChat until you remove it under Coding agents. The repositories it cloned in ~/WebChat stay on this laptop.');
  if (room) console.log('The room’s own GitHub login is signed out here, but it stays valid on GitHub until you revoke it: github.com/settings/applications, under Authorized OAuth Apps. Revoking “GitHub CLI” there revokes every `gh` login of that account, your own included.');
}
