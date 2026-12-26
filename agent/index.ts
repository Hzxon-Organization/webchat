import type { SpawnOptions } from 'node:child_process';
import { subscribe } from 'node:diagnostics_channel';
import { realpathSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isSea } from 'node:sea';
import { text } from 'node:stream/consumers';
import pkg from '../package.json' with { type: 'json' };
import { gateFor } from './acp-agents.ts';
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
const socketFile = () => process.env.WEBCHAT_SOCKET ?? agentSocket(home);
async function serveOn() {
  const file = socketFile();
  if (process.env.WEBCHAT_SOCKET || process.platform !== 'win32' || (await answers(file))) return file;
  return newPipe(home);
}
const idle = () => void setInterval(() => {}, 2 ** 30);

async function tell(method: string, params: object = {}) {
  console.log((await callRoom<{ text: string }>(socketFile(), method, params, pkg.version)).text);
}

async function retired(keyholder: boolean) {
  console.error(ROOM_GONE);
  const gone = () => Promise.reject(new Error(ROOM_GONE));
  if (keyholder) await new Room({ version: pkg.version }).listen(socketFile(), { working: async () => [], status: async () => ({ text: ROOM_GONE, paired: false, asleep: false }), goToSleep: gone, wake: gone, requestLink: gone, requestConnect: gone, requestCard: gone, deliver: async () => undefined });
  idle();
}

async function main([command, ...args]: string[]) {
  switch (command) {
    case 'setup':
      process.title = 'webchat-agent setup';
      return setup(args[0], { home, program: isSea() ? process.execPath : '' });
    case 'doctor':
      return doctor(home);
    case 'status':
      return status(home);
    case 'uninstall':
      return uninstall(home);
    case 'update':
      if (process.getuid?.() === 0) return console.error(ROOM_GONE);
      if (!isSea() || realpathSync(process.execPath) !== realpathSync(programOf(ownLayout(home)))) throw new Error('The updater moves the installed program, and runs from it: `webchat-agent setup` installs it.');
      return void (await update(home));
    case 'run':
      for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
      return startAgent({ home, socket: await serveOn() });
    case 'desktop': {
      // Electron has no console, so Windows opens a window for a console program that inherits a stream of it.
      subscribe('tracing:child_process.spawn:start', (start) => {
        (start as { options: SpawnOptions }).options.windowsHide = true;
      });
      for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
      const code = process.env.WEBCHAT_PAIRING ?? '';
      delete process.env.WEBCHAT_PAIRING;
      delete process.env.ELECTRON_RUN_AS_NODE;
      if (process.platform !== 'win32') await quickPath(home);
      process.stdin.once('end', () => process.exit(0));
      return startAgent({ home, socket: await serveOn(), code, picks: process.stdin });
    }
    case 'dev': {
      if (isSea()) throw new Error('dev is for working on WebChat. Run `webchat-agent setup`, which installs the agent.');
      for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
      return startAgent({ home, socket: path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-dev-')), 'keyholder.sock'), code: args[0] });
    }
    case 'serve':
      console.error('This command is retired: run `webchat-agent setup`, which replaces this service.');
      return idle();
    case 'keyholder':
    case 'runner':
      return retired(command === 'keyholder');
    case 'connect': {
      const dir = process.env.INIT_CWD ?? process.cwd();
      const { repo } = await new LocalBench([]).checkout(dir);
      return tell('request', { kind: 'connect', ...(repo && { repo }), dir });
    }
    case 'card': {
      if (!args[0]) throw new Error('Name the proposal file, such as docs/roadmap/new-bark-banner.md.');
      const file = path.resolve(process.env.INIT_CWD ?? process.cwd(), args[0]);
      let root = path.dirname(file);
      while (!statSync(path.join(root, '.git'), { throwIfNoEntry: false }) && path.dirname(root) !== root) root = path.dirname(root);
      const { repo } = await new LocalBench([]).checkout(root);
      if (!repo) throw new Error(NO_REPOSITORY);
      console.error('Your agent checks the card, then sends it to your owner, and this waits until they add it.');
      const { text, card } = await callRoom<{ text: string; card?: string }>(socketFile(), 'request', { kind: 'card', repo, file: path.relative(root, file).split(path.sep).join('/'), text: await fs.readFile(file, 'utf8') }, pkg.version);
      console.error(text);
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
    case 'answer':
      return runAnswerServer();
    case 'gate':
      return console.log(gateFor(await text(process.stdin), args[0] === 'web'));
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
