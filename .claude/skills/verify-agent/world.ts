import { execFileSync, execSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { onPath } from '../../../agent/claude.ts';
import { searchDirs, SUPPORTED } from '../../../agent/harnesses.ts';
import { alive } from '../../../agent/pluginFiles.ts';
import { quickPath } from '../../../agent/setup.ts';
import { fakeLaptop, git, serveGh, setEnv } from '../../../test/agentHelpers.ts';
import { freshDatabase } from '../../../test/database.ts';
import { FAKE_ACP } from '../../../test/fakes.ts';

interface World {
  page: string;
  server: string;
  env: Record<string, string>;
}

const USAGE = 'usage: world.ts up | agent <folder> desktop [code] | agent <folder> connect|status | doctor <folder> | say <folder> FAKE_NAME=value';
const root = path.resolve(import.meta.dirname, '../../..');
const [command, folder = '', ...args] = process.argv.slice(2);
const worldFile = (dir: string) => path.join(dir, 'world.json');
const run = (...line: string[]) => [process.execPath, '--import', import.meta.resolve('tsx'), ...line] as [string, ...string[]];
const build = () => execSync('echo "$(git rev-parse --short HEAD) $(git diff HEAD -- agent client server shared | git hash-object --stdin | cut -c1-7)"', { cwd: root, encoding: 'utf8' }).trim();
const pidFile = (dir: string) => path.join(dir, 'agent.pid');
function agentOf(dir: string) {
  const [pid, ...ran] = fs.existsSync(pidFile(dir)) ? fs.readFileSync(pidFile(dir), 'utf8').split(' ') : [];
  return pid && alive(Number(pid)) ? { pid: Number(pid), build: ran.join(' ') } : undefined;
}

function useOnly(env: Record<string, string>) {
  for (const name of Object.keys(process.env)) delete process.env[name];
  Object.assign(process.env, env);
}

async function freePort() {
  const server = http.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  return String(port);
}

async function makeLaptop(dir: string) {
  process.env.FAKE_ENV_FILE = path.join(dir, 'first.json');
  const { bin, laptopHome, agentHome } = await fakeLaptop(dir);
  fs.rmSync(path.join(bin, 'git'));
  const program = (file: string, body: string) => fs.writeFileSync(file, body, { mode: 0o755 });

  // Seatbelt lets a bot's program write only its own folder and the keychain's.
  const shared = path.join(laptopHome, 'Library', 'Keychains');
  const checkout = path.join(laptopHome, '.hermes', 'hermes-agent');
  const install = path.join(laptopHome, '.hermes', 'installs', createHash('sha256').update(checkout).digest('hex').slice(0, 16));
  const venv = path.join(install, 'venv');
  for (const made of [shared, checkout, path.join(dir, 'tmp'), path.join(venv, 'bin')]) fs.mkdirSync(made, { recursive: true });
  fs.writeFileSync(path.join(install, 'facts.json'), JSON.stringify({ packages: { venv: { environment: venv } } }));
  const live = `const env = Object.assign(process.env, JSON.parse(fs.readFileSync(process.env.FAKE_ENV_FILE, 'utf8')));
for (const file of JSON.parse(env.FAKE_ACP_READ ?? '[]')) {
  let read = 'read it';
  try { fs.readFileSync(file); } catch (error) { read = error.code; }
  fs.appendFileSync(env.FAKE_ACP_LOG, JSON.stringify({ file, read }) + '\\n');
}`;
  program(path.join(bin, 'agy'), FAKE_ACP.replace('const env = process.env;', live));
  program(path.join(venv, 'bin', 'hermes'), FAKE_ACP.replace('const env = process.env;', `${live}\nif (process.argv[2] === 'config') { console.log('null'); process.exit(); }`));
  fs.symlinkSync(path.join(venv, 'bin', 'hermes'), path.join(bin, 'hermes'));

  const origin = path.join(dir, 'origin.git');
  const app = path.join(dir, 'app');
  for (const asks of ['osascript', 'zenity']) program(path.join(bin, asks), `#!/bin/sh\necho "${app}/"\n`);
  fs.writeFileSync(path.join(laptopHome, '.gitconfig'), `[user]\n\tname = Alice\n\temail = alice@example.com\n[init]\n\tdefaultBranch = main\n[url "${origin}"]\n\tinsteadOf = https://github.com/acme/app.git\n`);
  fs.writeFileSync(path.join(dir, 'gh.json'), JSON.stringify({ origin, pulls: [] }));
  await serveGh(path.join(dir, 'gh.json'));
  setEnv({
    TMPDIR: path.join(dir, 'tmp'),
    WEBCHAT_AGENT_HOME: agentHome,
    INIT_CWD: app,
    FAKE_ENV_FILE: path.join(shared, 'stand-ins.json'),
    FAKE_CLAUDE_LOG: path.join(shared, 'claude.log'),
    FAKE_CLAUDE_ASKED: path.join(shared, 'claude-asked.log'),
    FAKE_CODEX_LOG: path.join(shared, 'codex.log'),
    FAKE_ACP_LOG: path.join(shared, 'acp.log'),
    FAKE_ACP_VERSION: '1.6.4',
    FAKE_ACP_CONFIG: 'by-model',
  });
  execFileSync('git', ['init', '-q', '--bare', origin]);
  execFileSync('git', ['clone', '-q', 'https://github.com/acme/app.git', app], { stdio: 'ignore' });
  fs.writeFileSync(path.join(app, 'README.md'), '# App\n');
  await git(app, 'add', '.');
  await git(app, 'commit', '-q', '-m', 'Start');
  await git(app, 'push', '-q', '-u', 'origin', 'main');
}

async function up() {
  const database = await freshDatabase();
  const id = randomBytes(3).toString('hex');
  fs.mkdirSync(`/tmp/wca.${id}`, { mode: 0o700 });
  const dir = fs.realpathSync(`/tmp/wca.${id}`);
  useOnly({ USER: os.userInfo().username, LANG: 'en_US.UTF-8' });
  await makeLaptop(dir);
  const [port, pagePort] = [await freePort(), await freePort()];
  const server = `http://127.0.0.1:${port}`;
  const world: World = { server, page: `http://127.0.0.1:${pagePort}`, env: { ...process.env } as Record<string, string> };
  fs.writeFileSync(worldFile(dir), JSON.stringify(world, null, 2));

  const log = fs.openSync(path.join(dir, 'server.log'), 'a');
  const start = ([program, ...line]: [string, ...string[]], env = {}) => spawn(program, line, { cwd: root, env: { ...process.env, PORT: port, ...env }, stdio: ['ignore', log, log] });
  const parts = [
    start(run('server/index.ts'), {
      HOST: '127.0.0.1',
      INVITE_CODE: 'friends-only',
      SERVE_CLIENT: 'false',
      GITHUB_POLL_SECONDS: '0',
      WEBCHAT_BUILD: build(),
      ...(database ? { DATABASE_URL: database.url } : { PGLITE_DIR: ':memory:' }),
    }),
    start([process.execPath, 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', pagePort, '--strictPort']),
  ];

  async function down() {
    const agent = agentOf(dir);
    if (agent) process.kill(agent.pid);
    while (agentOf(dir)) await sleep(100);
    for (const part of parts) {
      part.removeAllListeners('exit');
      if (part.exitCode === null && part.kill()) await once(part, 'exit');
    }
    await database?.drop();
    fs.rmSync(dir, { recursive: true, maxRetries: 5 });
    // `e` adds each process's environment. A shell that only names the folder has another home there.
    const all = execFileSync('/bin/ps', ['axwwe', '-o', 'pid=,command='], { env: {}, encoding: 'utf8', maxBuffer: Infinity });
    const left = all.split('\n').filter((line) => line.includes(` HOME=${dir}/`)).map((line) => parseInt(line));
    console.log(left.length ? `Still running: process ${left.join(', ')}.` : 'Stopped. No process, database or folder is left.');
    process.exit(left.length ? 1 : 0);
  }
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void down());
  for (const part of parts) {
    part.once('exit', () => {
      console.error(fs.readFileSync(path.join(dir, 'server.log'), 'utf8').slice(-2000));
      void down();
    });
  }
  while (!(await fetch(`${world.page}/api/me`).then((r) => r.headers.has('x-webchat-build'), () => false))) await sleep(200);
  console.log(`${dir}\npid ${process.pid}, page http://alice.localhost:${pagePort}, invite code friends-only, browser session ${id}`);
}

async function guard(dir: string) {
  if (!/^\/(private\/)?tmp\/wca\.[0-9a-f]{6}$/.test(dir)) throw new Error('Name the folder that `up` printed.');
  const world = JSON.parse(fs.readFileSync(worldFile(dir), 'utf8')) as World;
  useOnly(world.env);
  const home = path.resolve(process.env.WEBCHAT_AGENT_HOME ?? '');
  const inside = (file: string) => file.startsWith(`${dir}/`);
  if (!inside(home) || !inside(os.homedir())) throw new Error('Refused: the agent would use a home outside the test folder.');
  if (new URL(world.server).hostname !== '127.0.0.1') throw new Error('Refused: the server is not on this laptop.');
  // `desktop` starts on the PATH kept here, so it gets the one checked below.
  fs.rmSync(path.join(home, 'path'), { force: true });
  await quickPath(home);
  for (const { command: name } of SUPPORTED) {
    const file = await onPath(name, await searchDirs());
    if (file && !inside(fs.realpathSync(file))) throw new Error(`Refused: the agent would start the real ${name}.`);
  }
  return world;
}

async function say(dir: string) {
  const file = (await guard(dir)).env.FAKE_ENV_FILE!;
  const said = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>;
  for (const [, name, value] of args.map((pair) => /^(FAKE_\w+)=(.*)$/s.exec(pair) ?? [])) {
    if (value) said[name!] = value;
    else delete said[name!];
  }
  fs.writeFileSync(file, JSON.stringify(said));
}

async function agent(dir: string) {
  if (!args[0] || !['desktop', 'connect', 'status'].includes(args[0])) throw new Error(USAGE);
  const world = await guard(dir);
  const old = args[0] === 'desktop' && agentOf(dir);
  if (old) throw new Error(`An agent runs already, as process ${old.pid}. Stop it first.`);
  const code = args[0] === 'desktop' && args[1]?.split('#').at(-1);
  const [program, ...line] = run(path.join(root, 'agent/index.ts'), args[0]);
  // `desktop` ends when its stdin does.
  const child = spawn(program, line, { cwd: dir, env: { ...process.env, ...(code && { WEBCHAT_PAIRING: `${world.server}#${code}` }) }, stdio: ['pipe', 'inherit', 'inherit'] });
  if (args[0] === 'desktop') fs.writeFileSync(pidFile(dir), `${child.pid} ${build()}`);
  child.once('exit', (status) => process.exit(status ?? 1));
}

async function doctor(dir: string) {
  const world = await guard(dir);
  console.log('ok: every coding agent is a stand-in or missing');
  const now = build();
  const served = (await fetch(`${world.page}/api/me`)).headers.get('x-webchat-build');
  if (served !== now) throw new Error(`The server runs ${served}, and the code is ${now}. Start the world again.`);
  console.log(`ok: page and server run ${now}`);
  const running = agentOf(dir);
  if (!running) return console.log('no agent runs');
  if (running.build !== now) throw new Error(`The agent runs ${running.build}, and the code is ${now}. Start the agent again.`);
  console.log(`ok: the agent runs it too, as process ${running.pid}`);
}

const commands: Record<string, (dir: string) => Promise<void>> = { up, agent, doctor, say };
if (!commands[command ?? '']) throw new Error(USAGE);
await commands[command!]!(folder && fs.realpathSync(folder)).catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
