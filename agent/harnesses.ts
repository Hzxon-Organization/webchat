import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isSea } from 'node:sea';
import { acpHarness } from './acp.ts';
import { ACP_AGENTS, type AcpAgent } from './acp-agents.ts';
import { claudeHarness, onPath, pathDirs } from './claude.ts';
import { codexHarness } from './codex.ts';
import type { Harness } from './harness.ts';

interface Host {
  dataDir: string;
  self?: string[];
}

const selfArgv = () => (isSea() ? [process.execPath] : [process.execPath, ...process.execArgv, process.argv[1] ?? '']);

interface Supported {
  id: string;
  name: string;
  command: string;
  build(program: string, host: Required<Host>): Harness;
}

export const acpRow = (agent: AcpAgent): Supported => ({
  id: agent.id,
  name: agent.name,
  command: agent.program,
  build: (program, { dataDir, self }) => acpHarness({ agent, program, self, dataDir }),
});

export const SUPPORTED: Supported[] = [
  { id: 'claude', name: 'Claude Code', command: 'claude', build: (program, { dataDir }) => claudeHarness(program, dataDir) },
  { id: 'codex', name: 'Codex', command: 'codex', build: (program, { dataDir }) => codexHarness(program, dataDir) },
  ...ACP_AGENTS.map(acpRow),
];

export const supported = (arg: string, kinds = SUPPORTED) => {
  const wanted = arg.toLowerCase().replace(/\s+/g, '-');
  return kinds.find((s) => wanted === s.id || wanted === s.name.toLowerCase().replace(/\s+/g, '-'));
};

export const supportedList = (kinds = SUPPORTED) => kinds.map((s) => `${s.id} (${s.name})`).join(', ');

async function usualFolders(home: string) {
  const nvm = path.join(home, '.nvm', 'versions', 'node');
  const newest = (await fs.readdir(nvm).catch(() => [] as string[])).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
  return [
    path.join(home, '.local', 'bin'),
    path.join(home, '.claude', 'local'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.bun', 'bin'),
    ...(newest ? [path.join(nvm, newest, 'bin')] : []),
  ];
}

export async function searchDirs(home = os.homedir()) {
  return [...new Set([...pathDirs(), ...(await usualFolders(home))])];
}

export function harnessFinder(host: Host, kinds = SUPPORTED) {
  const full = { self: selfArgv(), ...host };
  const built = new Map<string, { key: string; harness: Harness }>();
  return () =>
    Promise.all(
      kinds.map(async (kind) => {
        const program = await onPath(kind.command, await searchDirs());
        const key = `${program}:${program ? await fs.stat(program).then((s) => s.mtimeMs, () => 0) : ''}`;
        const old = built.get(kind.id);
        if (old?.key === key) return old.harness;
        const harness = kind.build(program, full);
        built.set(kind.id, { key, harness });
        return harness;
      }),
    );
}
