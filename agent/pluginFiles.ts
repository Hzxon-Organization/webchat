import { readFileSync, unlinkSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { repoHome } from './keep.ts';

/** The mark that names a repository's folder on this laptop, which only the owner's connect or clone writes (D-101, D-108). */
export const markOf = (dataDir: string, repo: string) => path.join(repoHome(dataDir, repo), 'connected');

/** The mark that names a workspace's folder, which only the owner's approval or pick in the desktop app writes (R-085, D-185). */
export const spaceMarkOf = (dataDir: string, id: string) => path.join(dataDir, 'workspaces', id, 'connected');

/** A project's name and its other workspaces, beside its main workspace's mark; only the owner's signed `project` writes it (R-088). */
export const projectOf = (dataDir: string, id: string) => path.join(dataDir, 'workspaces', id, 'project.json');

/** What the agent says when the laptop has no folder of a repository (R-036). */
export const noCopy = (repo: string) => `I have no copy of ${repo} on this machine.`;

/** A folder as the owner reads it, with their home as ~. */
export const shown = (dir: string) => (dir.startsWith(os.homedir() + path.sep) ? `~${dir.slice(os.homedir().length)}` : dir);

/** Each state file's last write, which its next write waits for. */
const writes = new Map<string, Promise<void>>();

/**
 * Writes one of the agent's state files whole: one write at a time per file, each to a temp file
 * that a rename puts in its place. Two writes at once leave the tail of the longer behind the
 * shorter, and a crash, a power cut or a full disk mid-write leaves half a file, which no start
 * could parse.
 */
export function writeState(file: string, text: string) {
  const write = (writes.get(file) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      await fs.writeFile(`${file}.tmp`, text, { flush: true });
      await fs.rename(`${file}.tmp`, file);
    });
  writes.set(file, write);
  return write;
}

/** One of the agent's state files as JSON: `missing` when there is none, and `torn` when it does not parse, so one torn file never stops a start. */
export async function readState<T>(file: string, missing: T, torn = missing): Promise<T> {
  const text = await fs.readFile(file, 'utf8').catch(() => undefined);
  if (text === undefined) return missing;
  try {
    return JSON.parse(text) as T;
  } catch {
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

/** The lock files this process holds, freed at exit. A set, since an agent that sleeps and wakes takes its lock again. */
export const held = new Set<string>();
process.on('exit', () => held.forEach(freeLock));

/** Frees a lock file if this process holds it. */
export function freeLock(file: string) {
  held.delete(file);
  try {
    if (readFileSync(file, 'utf8') === String(process.pid)) unlinkSync(file);
  } catch {
    // Someone removed it already.
  }
}

/** Takes a lock file for this process unless a live process holds it, and frees it at exit. */
export async function takeLock(file: string) {
  for (let tries = 0; tries < 2; tries++) {
    try {
      await fs.writeFile(file, String(process.pid), { flag: 'wx' });
      held.add(file);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const pid = Number(await fs.readFile(file, 'utf8').catch(() => ''));
      // A process that died with no exit handlers, as at a power cut, leaves its lock, and after the restart this process can have its pid.
      if (pid > 0 && (pid === process.pid ? held.has(file) : alive(pid))) return false;
      await fs.rm(file, { force: true });
    }
  }
  return false;
}
