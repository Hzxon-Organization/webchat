import { libraryOf, oldestDoc, pack, readEntry, skillDescription, unpack, type ContextEntry, type LibraryItem } from '../../shared/context';
import { TamperedMessageError } from '../../shared/e2ee';
import { LIMITS } from '../../shared/types';
import { api } from './api';
import { syncNow, uploadSealed } from './chat';
import { createMarked, newSectionId, openRevisions, replaceSection, saveSection } from './docs';
import type { ChatDoc } from './e2ee/keyring';
import { fileBytes } from './files';
import { store, type State } from './store';

export const libraryDoc = (docs: State['docs'], conversations: State['conversations'], projectId: number) =>
  oldestDoc(Object.values(docs).filter((d) => d.context && conversations[d.conversationId]?.projectId === projectId));

const ownerOf = (doc: ChatDoc) => {
  const { projects, conversations } = store.get();
  return projects[conversations[doc.conversationId]?.projectId ?? 0]?.ownerId ?? 0;
};

export const loadLibrary = async (doc: ChatDoc) => libraryOf(await openRevisions(doc, await api.docWords(doc.id)), ownerOf(doc));

export interface Picked {
  path: string;
  file: File;
}

const skipped = (path: string) => path.split('/').some((part) => part === '.git' || part === '.DS_Store' || part === 'node_modules');

const bundles = (...entries: Array<ContextEntry | undefined>) => [...new Set(entries.flatMap((e) => (e ? [e.bundle.id] : [])))];

export async function addEntry(projectId: number, picked: Picked[], replace?: LibraryItem) {
  const inFolder = picked[0]!.path.includes('/');
  const name = picked[0]!.path.split('/')[0]!;
  const kept = picked
    .filter((p) => !skipped(p.path))
    .map((p) => ({ path: inFolder ? p.path.slice(p.path.indexOf('/') + 1) : p.path, file: p.file }));
  if (kept.length === 0) throw new Error('That folder holds no files.');
  if (kept.length > LIMITS.contextFiles) throw new Error(`An entry holds at most ${LIMITS.contextFiles} files.`);
  if (kept.reduce((sum, p) => sum + p.file.size, 0) > LIMITS.fileBytes) throw new Error(`An entry holds at most ${LIMITS.fileBytes / 1024 / 1024} MB.`);
  const skillFile = inFolder ? kept.find((p) => p.path === 'SKILL.md') : undefined;
  const { docs, conversations, me } = store.get();
  const doc = libraryDoc(docs, conversations, projectId) ?? (await createMarked(projectId, 'Context', { context: true }, (made) => libraryDoc(made, conversations, projectId)));
  const data = pack(await Promise.all(kept.map(async (p) => ({ data: new Uint8Array(await p.file.arrayBuffer()) }))));
  const { id, key, hash } = await uploadSealed(doc.conversationId, data, true);
  const owner = ownerOf(doc) === me?.id;
  const description = skillFile && skillDescription(await skillFile.file.text());
  const entry = readEntry({
    name,
    ...(skillFile && { skill: true, ...(description && { description }), ...(owner && { approved: true }) }),
    bundle: { id, key, hash, size: data.length },
    files: kept.map((p) => ({ path: p.path, size: p.file.size })),
  });
  const dropped = !replace ? [] : owner || !entry?.skill ? bundles(replace.newest, replace.approved) : bundles(replace.newest).filter((b) => b !== replace.approved?.bundle.id);
  try {
    if (!entry) throw new Error(`A name or path in it is not allowed: at most ${LIMITS.contextPathLength} characters, with no backslash or colon.`);
    await save(doc, replace?.id ?? newSectionId(), entry, dropped);
  } catch (err) {
    await api.deleteFile(id).catch(() => undefined);
    throw err;
  }
}

async function filesOf(entry: ContextEntry) {
  if (!entry.bundle.hash) throw new TamperedMessageError('no hash');
  return new Map(unpack(entry, await fileBytes(entry.bundle)).map((f) => [f.path, f.data]));
}

const SHOWN_BYTES = 256 * 1024;

// Characters that draw nothing or turn the reading direction. An emoji needs some of them, so a whole one stays.
const HIDDEN = /([#*\d]\uFE0F\u20E3|\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?(?:\u200D\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)*)|(?![\t\n]|\r\n)[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

export const showHidden = (text: string) =>
  text.replace(HIDDEN, (char, emoji?: string) => emoji ?? `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`);

function textOf(data: Uint8Array) {
  try {
    return data.length > SHOWN_BYTES ? null : showHidden(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data));
  } catch {
    return null;
  }
}

export interface ReviewFile {
  path: string;
  size: number;
  text: string | null;
  before?: string | null;
  state?: 'New' | 'Changed' | 'Removed' | 'Unchanged';
  isOpen: boolean;
}

export async function filesToReview({ newest, approved }: LibraryItem): Promise<ReviewFile[]> {
  // Any member can delete the older upload. Every file then shows whole.
  const [now, old] = await Promise.all([filesOf(newest), approved && filesOf(approved).catch(() => undefined)]);
  let room = SHOWN_BYTES;
  return [...new Set([...now.keys(), ...(old?.keys() ?? [])])]
    .sort((a, b) => Number(b === 'SKILL.md') - Number(a === 'SKILL.md') || a.localeCompare(b))
    .map((path) => {
      const [data, was] = [now.get(path), old?.get(path)];
      const same = data && was && data.length === was.length && data.every((byte, i) => byte === was[i]);
      const state = old && (!was ? 'New' : !data ? 'Removed' : same ? 'Unchanged' : 'Changed');
      const shown = (data ?? was)!;
      const text = textOf(shown);
      return { path, size: shown.length, text, ...(state === 'Changed' && { before: textOf(was!) }), state, isOpen: !same && (text === null || (room -= shown.length) >= 0) };
    });
}

async function decide(doc: ChatDoc, read: LibraryItem, entry: ContextEntry | null, dropped: string[]) {
  await api.lockSection(doc.id, read.id);
  try {
    const now = (await loadLibrary(doc)).find((item) => item.id === read.id);
    if (now?.newest.bundle.id !== read.newest.bundle.id || now.approved?.bundle.id !== read.approved?.bundle.id) throw new Error('This skill changed while you read it. Close this and review it again.');
    await save(doc, read.id, entry, dropped, saveSection);
  } finally {
    await api.unlockSection(doc.id, read.id);
    void syncNow();
  }
}

export const approve = (doc: ChatDoc, item: LibraryItem) => decide(doc, item, { ...item.newest, approved: true }, bundles(item.approved));

export const reject = (doc: ChatDoc, item: LibraryItem) => decide(doc, item, item.approved ?? null, bundles(item.newest));

export const remove = (doc: ChatDoc, item: LibraryItem) => save(doc, item.id, null, bundles(item.newest, item.approved));

async function save(doc: ChatDoc, section: string, entry: ContextEntry | null, dropped: string[], write: typeof saveSection | typeof replaceSection = replaceSection) {
  await write(doc, section, entry ? { text: entry.name, entry } : { text: '', removed: true });
  await Promise.all(dropped.filter((id) => id !== entry?.bundle.id).map((id) => api.deleteFile(id).catch(() => undefined)));
}
