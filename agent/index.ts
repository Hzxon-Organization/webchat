// The agent's command line (R-027, D-166). `setup` installs the agent as its owner: one process,
// `run`, that holds the agent's keys and runs the harnesses (agent/start.ts), started by a login
// service, and `update`, which another runs every 15 minutes. `doctor`, `status` and `uninstall` go
// with it. `connect`, `link`, `card`, `sleep` and `wake` ask the agent over its socket, and
// `connect`, `link` and `card` are requests the owner approves in WebChat. `dev` runs the same
// process over a socket of its own, for working on WebChat.
//
//   npm run agent -- dev [code]
//   npm run agent -- connect|sleep|wake
//   npm run agent -- link claude|codex
//
// Each release also ships it as one file per OS, webchat-agent, with Node inside (agent/sea.json),
// which takes the same commands, `setup [code]`, `doctor`, `status`, `uninstall`, `update`, `run`
// and `--version`.
//
// The code comes from Connect coding agent in WebChat (R-030). The agent's files live in
// WEBCHAT_AGENT_HOME, by default ~/.webchat, with mode 700.
import { realpathSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isSea } from 'node:sea';
import pkg from '../package.json' with { type: 'json' };
import { runAnswerServer } from './answer.ts';
import { supported, supportedList } from './harnesses.ts';
import { LocalBench } from './bench.ts';
import { runBrowser } from './browser.ts';
import { programOf } from './lockroom.ts';
import { NO_REPOSITORY } from './plugin.ts';
import { callRoom, Room } from './room.ts';
import { agentSocket, doctor, quickPath, ROOM_GONE, setup, status, uninstall, update } from './setup.ts';
import { answers, newPipe } from './socket.ts';
import { startAgent } from './start.ts';
import { ownLayout } from './update.ts';

const home = process.env.WEBCHAT_AGENT_HOME ?? path.join(os.homedir(), '.webchat');
const cli = isSea() ? 'webchat-agent' : 'npm run agent --';
/** Where the commands find the agent. The room's old keyholder service sets its own (D-166). */
const socketFile = () => process.env.WEBCHAT_SOCKET ?? agentSocket(home);
/**
 * Where the agent serves. On Windows a pipe of a new name, which no other account could make first,
 * unless an agent that proves itself holds the last one, which `listen` then refuses (K-98).
 */
async function serveOn() {
  const file = socketFile();
  if (process.env.WEBCHAT_SOCKET || process.platform !== 'win32' || (await answers(file))) return file;
  return newPipe(home);
}
const idle = () => void setInterval(() => {}, 2 ** 30);

/** What a command says to the agent, and the text it answers with. */
async function tell(method: string, params: object = {}) {
  console.log((await callRoom<{ text: string }>(socketFile(), method, params, pkg.version)).text);
}

/**
 * What the room's old services start once its root updater brought this program (D-166): nothing
 * signs in, so no restart in a loop uses up the sign-in limit a new pairing needs. The keyholder still
 * answers on the room's socket, so the room's updater keeps this program, and says how to remove it.
 */
async function retired(keyholder: boolean) {
  console.error(ROOM_GONE);
  const gone = () => Promise.reject(new Error(ROOM_GONE));
  if (keyholder) await new Room({ version: pkg.version }).listen(socketFile(), { working: async () => [], status: async () => ({ text: ROOM_GONE, paired: false, asleep: false }), goToSleep: gone, wake: gone, requestLink: gone, requestConnect: gone, requestCard: gone, deliver: async () => undefined });
  idle();
}

async function main([command, ...args]: string[]) {
  switch (command) {
    case 'setup':
      // Off the process list, where another local account could read the pairing code and file its own pairing first.
      process.title = 'webchat-agent setup';
      return setup(args[0], { home, program: isSea() ? process.execPath : '' });
    case 'doctor':
      return doctor(home);
    case 'status':
      return status(home);
    case 'uninstall':
      return uninstall(home);
    // The updater's login service runs this as the owner, from the installed program.
    case 'update':
      // The room's root updater runs this program too, once it brought it: nothing runs as root (D-166).
      if (process.getuid?.() === 0) return console.error(ROOM_GONE);
      if (!isSea() || realpathSync(process.execPath) !== realpathSync(programOf(ownLayout(home)))) throw new Error('The updater moves the installed program, and runs from it: `webchat-agent setup` installs it.');
      return void (await update(home));
    // The login service.
    case 'run':
      for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
      return startAgent({ home, socket: await serveOn() });
    // The desktop app's own agent (R-077): `run` with the login shell's PATH, which an app opened from
    // the Dock lacks, and a pairing code the app hands over in the environment, off the process list.
    case 'desktop': {
      for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
      const code = process.env.WEBCHAT_PAIRING ?? '';
      // Not passed on to the harnesses this process starts.
      delete process.env.WEBCHAT_PAIRING;
      // The app runs this program on its own Electron, as Node (D-224). A harness must not inherit that: an Electron app it started would run as Node too.
      delete process.env.ELECTRON_RUN_AS_NODE;
      if (process.platform !== 'win32') await quickPath(home);
      // Only the app holds this process's stdin, so a line there is a folder its owner picked in the app (D-177).
      // Its end is the app gone, even killed, which stops nothing: an agent left running holds the
      // keyholder's socket, and the app's next agent could never start.
      process.stdin.once('end', () => process.exit(0));
      return startAgent({ home, socket: await serveOn(), code, picks: process.stdin });
    }
    case 'dev': {
      // Over a socket in a folder of its own, for working on WebChat beside an installed agent; never shipped.
      if (isSea()) throw new Error('dev is for working on WebChat. Run `webchat-agent setup`, which installs the agent.');
      for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
      return startAgent({ home, socket: path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-dev-')), 'keyholder.sock'), code: args[0] });
    }
    // The login service of a laptop from before the room still runs this: it says so and idles, rather than restart in a loop.
    case 'serve':
      console.error('This command is retired: run `webchat-agent setup`, which replaces this service.');
      return idle();
    // The locked room's services, on a laptop that still has it.
    case 'keyholder':
    case 'runner':
      return retired(command === 'keyholder');
    case 'connect': {
      const dir = process.env.INIT_CWD ?? process.cwd();
      const { repo } = await new LocalBench([]).checkout(dir);
      return tell('request', { kind: 'connect', ...(repo && { repo }), dir });
    }
    case 'card': {
      // The text goes with the request, as the socket carries it.
      if (!args[0]) throw new Error('Name the proposal file, such as docs/roadmap/new-bark-banner.md.');
      const file = path.resolve(process.env.INIT_CWD ?? process.cwd(), args[0]);
      let root = path.dirname(file);
      while (!statSync(path.join(root, '.git'), { throwIfNoEntry: false }) && path.dirname(root) !== root) root = path.dirname(root);
      const { repo } = await new LocalBench([]).checkout(root);
      if (!repo) throw new Error(NO_REPOSITORY);
      console.error('Your agent checks the card, then sends it to your owner, and this waits until they add it.');
      const { text, card } = await callRoom<{ text: string; card?: string }>(socketFile(), 'request', { kind: 'card', repo, file: path.relative(root, file).split(path.sep).join('/'), text: await fs.readFile(file, 'utf8') }, pkg.version);
      console.error(text);
      // The number alone on stdout, for a script.
      if (!card) process.exit(1);
      return console.log(card);
    }
    case 'sleep':
    case 'wake':
      return tell(command);
    case 'link': {
      const harness = supported(args[0] ?? '');
      if (!harness) throw new Error(`${args[0] ? `'${args[0]}' is not a harness WebChat supports` : 'Name the harness to link'}. Supported: ${supportedList()}.`);
      return tell('request', { kind: 'link', harness: harness.name });
    }
    // The submit_answer MCP server an ACP agent starts for each session (agent/answer.ts).
    case 'answer':
      return runAnswerServer();
    // The browser's MCP server, which a Claude Code turn starts for a run that browses (agent/browser.ts).
    case 'browser':
      return runBrowser(args);
    case '--version':
      return console.log(pkg.version);
    default:
      throw new Error(`usage: ${cli} setup|doctor|status|uninstall|update|run|desktop|dev|connect|card|sleep|wake|link ...`);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
