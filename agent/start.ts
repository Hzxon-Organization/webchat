// The agent as one process that runs as its owner (D-166): the Plugin, which holds the keys and
// serves the commands on a socket, and a runner beside it, which starts the harnesses in the owner's
// folders. The login service runs it as `webchat-agent run`, `dev` runs it for working on WebChat,
// and the desktop app starts it as `webchat-agent desktop` (R-077).
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { Readable } from 'node:stream';
import pkg from '../package.json' with { type: 'json' };
import { LocalBench } from './bench.ts';
import { harnessFinder } from './harnesses.ts';
import { Plugin } from './plugin.ts';
import { Room, runRunner } from './room.ts';

/**
 * Runs the agent for as long as the process lives: its account in `home`, the commands on `socket`,
 * and for `dev` a code to pair with. `picks` is the desktop app's pipe: one line per folder its owner
 * picked in the app's own folder window (R-082, D-177).
 */
export async function startAgent({ home, socket, code = '', picks }: { home: string; socket: string; code?: string; picks?: Readable }) {
  process.umask(0o077);
  const worktrees = path.join(home, 'worktrees');
  const room = new Room({ version: pkg.version, worktrees });
  const plugin = new Plugin({ code, dataDir: path.join(home, 'laptop'), cloneRoot: path.join(os.homedir(), 'WebChat'), bench: room.bench, runner: room, pages: room });
  await room.listen(socket, plugin);
  if (picks) readline.createInterface({ input: picks }).on('line', (dir) => void plugin.connectPicked(dir).catch((error: unknown) => console.error(error)));
  // The runner's own files, apart from the account's.
  const runnerDir = path.join(home, 'runner');
  const find = harnessFinder({ dataDir: runnerDir });
  void runRunner({ file: socket, bench: new LocalBench(await find(), find, runnerDir, worktrees), version: pkg.version, say: console.error });
  // A sleeping plugin waits on unref'd timers, and nothing else would keep this process.
  setInterval(() => {}, 2 ** 30);
  await plugin.serve();
  // It stays up to say why over the socket: each restart of a login service would use up, with a
  // refused sign-in, the rate limit the next pairing needs (D-068, K-87).
  console.error(plugin.problem);
}
