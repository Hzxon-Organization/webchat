import { FILE_ID, FILE_KEY, isFileHash, isSize, LIMITS } from './types.js';

export interface ContextEntry {
  name: string;
  skill?: true;
  description?: string;
  bundle: { id: string; key: string; hash?: string; size: number };
  files: Array<{ path: string; size: number }>;
  approved?: true;
}

const safePath = (value: unknown, parts = Infinity): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= LIMITS.contextPathLength &&
  !/[\\:\x00-\x1f]/.test(value) &&
  value.split('/').length <= parts &&
  value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

export function readEntry(raw: unknown): ContextEntry | undefined {
  const entry = raw as { name?: unknown; skill?: unknown; description?: unknown; bundle?: { id?: unknown; key?: unknown; hash?: unknown; size?: unknown }; files?: unknown; approved?: unknown } | undefined;
  const bundle = entry?.bundle;
  if (!entry || !safePath(entry.name, 1) || typeof bundle?.id !== 'string' || !FILE_ID.test(bundle.id) || typeof bundle.key !== 'string' || !FILE_KEY.test(bundle.key) || !isFileHash(bundle.hash)) return;
  if (!isSize(bundle.size) || bundle.size > LIMITS.fileBytes || !Array.isArray(entry.files) || entry.files.length === 0 || entry.files.length > LIMITS.contextFiles) return;
  const files = entry.files.map((f: { path?: unknown; size?: unknown }) => ({ path: f?.path, size: f?.size }));
  if (!files.every((f): f is { path: string; size: number } => safePath(f.path) && isSize(f.size))) return;
  if (new Set(files.map((f) => f.path)).size !== files.length || files.reduce((sum, f) => sum + f.size, 0) !== bundle.size) return;
  const skill = entry.skill === true;
  if (skill && !files.some((f) => f.path === 'SKILL.md')) return;
  const description = typeof entry.description === 'string' && entry.description.length <= LIMITS.skillDescriptionLength ? entry.description : undefined;
  return { name: entry.name, ...(skill && { skill: true as const }), ...(description && { description }), bundle: { id: bundle.id, key: bundle.key, ...(bundle.hash && { hash: bundle.hash }), size: bundle.size }, files, ...(entry.approved === true && { approved: true as const }) };
}

export function skillDescription(text: string) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  const value = /^description:[ \t]*(?:[>|][+-]?[ \t]*$)?(.*(?:\r?\n[ \t]+.*)*)/m.exec(front)?.[1] ?? '';
  const line = value.replace(/\s+/g, ' ').trim().replace(/^(["'])(.*)\1$/, '$2');
  const max = LIMITS.skillDescriptionLength;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export const oldestDoc = <T extends { createdAt: number; id: string }>(docs: T[]) =>
  docs.reduce<T | undefined>((have, d) => (!have || d.createdAt < have.createdAt || (d.createdAt === have.createdAt && d.id < have.id) ? d : have), undefined);

export function pack(files: Array<{ data: Uint8Array }>): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(files.reduce((sum, f) => sum + f.data.length, 0));
  let at = 0;
  for (const { data } of files) {
    out.set(data, at);
    at += data.length;
  }
  return out;
}

export function unpack(entry: ContextEntry, data: Uint8Array): Array<{ path: string; data: Uint8Array }> {
  if (data.length !== entry.bundle.size) throw new Error(`${entry.name} did not download whole.`);
  let at = 0;
  return entry.files.map(({ path, size }) => ({ path, data: data.subarray(at, (at += size)) }));
}

export interface LibraryItem {
  id: string;
  newest: ContextEntry;
  by: number;
  approved?: ContextEntry;
}

export function libraryOf(revisions: Array<{ revision: { id: number; section: string; authorId: number }; content: { removed?: boolean; entry?: ContextEntry } | null }>, ownerId: number): LibraryItem[] {
  const newest = new Map<string, (typeof revisions)[number]>();
  const owners = new Map<string, (typeof revisions)[number]>();
  for (const r of revisions) {
    if (r.revision.section === 'title' || !r.content) continue;
    const at = r.revision.section;
    if ((newest.get(at)?.revision.id ?? 0) < r.revision.id) newest.set(at, r);
    if (r.revision.authorId === ownerId && (owners.get(at)?.revision.id ?? 0) < r.revision.id) owners.set(at, r);
  }
  return [...newest].flatMap(([id, { revision, content }]) => {
    if (content!.removed || !content!.entry) return [];
    const own = owners.get(id)?.content;
    const approved = content!.entry.skill && own?.entry?.skill && own.entry.approved && !own.removed ? own.entry : undefined;
    return [{ id, newest: content!.entry, by: revision.authorId, ...(approved && { approved }) }];
  });
}
