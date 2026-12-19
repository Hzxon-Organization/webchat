import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { Readable } from 'node:stream';
import pkg from '../package.json' with { type: 'json' };
import { LocalBench } from './bench.ts';
import { harnessFinder } from './harnesses.ts';
import { Plugin } from './plugin.ts';
import { Room, runRunner } from './room.ts';

export async function startAgent({ home, socket, code = '', picks }: { home: string; socket: string; code?: string; picks?: Readable }) {
  process.umask(0o077);
  const worktrees = path.join(home, 'worktrees');
  const room = new Room({ version: pkg.version, worktrees });
  const plugin = new Plugin({ code, dataDir: path.join(home, 'laptop'), cloneRoot: path.join(os.homedir(), 'WebChat'), bench: room.bench, runner: room, pages: room });
  await room.listen(socket, plugin);
  if (picks) readline.createInterface({ input: picks }).on('line', (dir) => void plugin.connectPicked(dir).catch((error: unknown) => console.error(error)));
  const runnerDir = path.join(home, 'runner');
  const find = harnessFinder({ dataDir: runnerDir });
  void runRunner({ file: socket, bench: new LocalBench(await find(), find, runnerDir, worktrees), version: pkg.version, say: console.error });
  setInterval(() => {}, 2 ** 30);
  await plugin.serve();
  console.error(plugin.problem);
}
