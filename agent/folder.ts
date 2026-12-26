import fs from 'node:fs/promises';
import path from 'node:path';
import { judge, real } from './rulebook.ts';

const NAMES = 1000;
const PART = 100_000;

const readOnly = { readOnlyHint: true };
export const FOLDER_TOOLS = [
  {
    name: 'list_files',
    description: 'Lists the names in the folder your owner gave you, or in a folder inside it. The name of a folder ends in /.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'A folder inside it. Leave it out for the whole folder.' } } },
    annotations: readOnly,
  },
  {
    name: 'read_file',
    description: 'Reads a text file in the folder your owner gave you, a part at a time.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'The file.' }, offset: { type: 'integer', description: 'The byte to start from, as the part before it said.' } }, required: ['path'] },
    annotations: readOnly,
  },
];

export type FolderCall = (name: unknown, given: unknown) => Promise<string>;

const WHY: Record<string, string> = { ENOENT: 'There is nothing at that path.', ENOTDIR: 'That is no folder.', EACCES: 'This computer does not let me read that.', EPERM: 'This computer does not let me read that.' };

async function names(dir: string) {
  const found = await fs.readdir(dir, { withFileTypes: true });
  const shown = found.map((entry) => entry.name + (entry.isDirectory() ? '/' : '')).sort();
  return [...shown.slice(0, NAMES), ...(shown.length > NAMES ? [`… and ${shown.length - NAMES} more`] : [])].join('\n') || 'The folder is empty.';
}

async function part(file: string, offset: number) {
  const stat = await fs.stat(file);
  if (!stat.isFile()) return 'That is no file.';
  const handle = await fs.open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(PART), 0, PART, offset);
    const read = buffer.subarray(0, bytesRead);
    if (read.includes(0)) return 'That is no text file, so I cannot read it to you.';
    const more = offset + bytesRead < stat.size;
    const end = (more && read.lastIndexOf('\n') + 1) || bytesRead;
    return read.toString('utf8', 0, end) + (more ? `\n[The file goes on. Read it from offset ${offset + end}.]` : '') || 'The file is empty.';
  } finally {
    await handle.close();
  }
}

/** A refusal is an ordinary result: Hermes 1.1.1 pauses a server for a minute after three calls that fail. */
export function openFolder(root: string, secrets: string[]): FolderCall {
  return async (name, given) => {
    const { path: asked, offset } = Object(given) as { path?: unknown; offset?: unknown };
    const file = real(path.resolve(root, typeof asked === 'string' ? asked : ''));
    const verdict = judge({ kind: 'read', paths: [file] }, { folders: [root], secrets, tools: [] });
    if (!verdict.allow) return verdict.why;
    const from = Number.isSafeInteger(offset) && (offset as number) > 0 ? (offset as number) : 0;
    const read = name === 'list_files' ? names(file) : name === 'read_file' ? part(file, from) : Promise.resolve('You have no such tool.');
    return read.catch((error: NodeJS.ErrnoException) => WHY[error.code ?? ''] ?? 'That could not be read.');
  };
}
