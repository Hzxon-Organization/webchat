import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { repoHome } from './keep.ts';

export const markOf = (dataDir: string, repo: string) => path.join(repoHome(dataDir, repo), 'connected');

export const spaceMarkOf = (dataDir: string, id: string) => path.join(dataDir, 'workspaces', id, 'connected');

export const projectOf = (dataDir: string, id: string) => path.join(dataDir, 'workspaces', id, 'project.json');

export const noCopy = (repo: string) => `I have no copy of ${repo} on this machine.`;

export const shown = (dir: string) => (dir.startsWith(os.homedir() + path.sep) ? `~${dir.slice(os.homedir().length)}` : dir);

export const folderTaken = (dir: string) => `${shown(dir)} holds something else. Move it away, then ask again.`;

const writes = new Map<string, Promise<void>>();

// Windows refuses to replace a file while another program, such as a virus scanner, has it open.
const heldOpen = (error: unknown) => ['EACCES', 'EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code!);

export function writeState(file: string, text: string | Uint8Array) {
  const write = (writes.get(file) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      await fs.writeFile(`${file}.tmp`, text, { flush: true, mode: 0o600 });
      for (let tries = 1; ; tries++) {
        try {
          return await fs.rename(`${file}.tmp`, file);
        } catch (error) {
          if (tries === 100 || !heldOpen(error)) throw error;
          await sleep(100);
        }
      }
    });
  writes.set(file, write);
  return write;
}

export function writeStateSync(file: string, text: string) {
  writeFileSync(`${file}.tmp`, text, { flush: true, mode: 0o600 });
  for (let tries = 1; ; tries++) {
    try {
      return renameSync(`${file}.tmp`, file);
    } catch (error) {
      if (tries === 100 || !heldOpen(error)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

export function readStateSync<T>(file: string, missing: T, torn = missing): T {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return missing;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    return torn;
  }
}

export async function readState<T>(file: string, missing: T, torn = missing): Promise<T> {
  const text = await fs.readFile(file, 'utf8').catch(() => undefined);
  if (text === undefined) return missing;
  try {
    return JSON.parse(text) as T;
  } catch {
    return torn;
  }
}

export async function loadState<T>(file: string, missing: T, torn = missing): Promise<T> {
  const text = await fs.readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (text === undefined) return missing;
  try {
    return JSON.parse(text) as T;
  } catch {
    await fs.rename(file, `${file}.broken`);
    console.error(`${shown(file)} is broken, so your agent starts without what it held. The file is now ${shown(`${file}.broken`)}.`);
    return torn;
  }
}

export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const held = new Set<string>();
process.on('exit', () => held.forEach(freeLock));

export function freeLock(file: string) {
  held.delete(file);
  try {
    if (readFileSync(file, 'utf8') === String(process.pid)) unlinkSync(file);
  } catch {
  }
}

export async function takeLock(file: string) {
  for (let tries = 0; tries < 2; tries++) {
    try {
      await fs.writeFile(file, String(process.pid), { flag: 'wx' });
      held.add(file);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const pid = Number(await fs.readFile(file, 'utf8').catch(() => ''));
      const { mtimeMs } = await fs.stat(file).catch(() => ({ mtimeMs: 0 }));
      const thisBoot = mtimeMs > Date.now() - os.uptime() * 1000;
      if (pid > 0 && (pid === process.pid ? held.has(file) : thisBoot && alive(pid))) return false;
      await fs.rm(file, { force: true });
    }
  }
  return false;
}
