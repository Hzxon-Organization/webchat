// A team's context library on the page (R-091, D-197): adding files, folders and skills, the owner's
// approval of a skill, and removing an entry. The entries live in a doc of #general, their files in
// one kept upload each, so the server sees only sizes and times.
import { libraryOf, oldestDoc, pack, readEntry, skillDescription, type ContextEntry, type LibraryItem } from '../../shared/context';
import { LIMITS } from '../../shared/types';
import { api } from './api';
import { uploadSealed } from './chat';
import { createMarked, newSectionId, openRevisions, replaceSection } from './docs';
import type { ChatDoc } from './e2ee/keyring';
import { store, type State } from './store';

/** A team's library: the oldest doc marked as one, the same pick as the agent's. */
export const libraryDoc = (docs: State['docs'], conversations: State['conversations'], projectId: number) =>
  oldestDoc(Object.values(docs).filter((d) => d.context && conversations[d.conversationId]?.projectId === projectId));

const ownerOf = (doc: ChatDoc) => {
  const { projects, conversations } = store.get();
  return projects[conversations[doc.conversationId]?.projectId ?? 0]?.ownerId ?? 0;
};

/** The library's entries, each with its newest version and a skill's approved one. */
export const loadLibrary = async (doc: ChatDoc) => libraryOf(await openRevisions(doc, await api.docWords(doc.id)), ownerOf(doc));

/** A file the person picked, with its path inside the folder they picked, or its name alone. */
export interface Picked {
  path: string;
  file: File;
}

/** Files a folder holds that no agent needs: git's own and the system's. */
const skipped = (path: string) => path.split('/').some((part) => part === '.git' || part === '.DS_Store' || part === 'node_modules');

/** The uploads of an entry's versions. */
const bundles = (...entries: Array<ContextEntry | undefined>) => [...new Set(entries.flatMap((e) => (e ? [e.bundle.id] : [])))];

/**
 * Adds a file, a folder or a skill to the team's library, or with `replace` puts a new version in
 * an entry's place. A skill a teammate adds or changes waits for the owner's approval; the owner's
 * own is approved as it goes in.
 */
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
  const { id, key } = await uploadSealed(doc.conversationId, data, true);
  const owner = ownerOf(doc) === me?.id;
  const description = skillFile && skillDescription(await skillFile.file.text());
  const entry = readEntry({
    name,
    ...(skillFile && { skill: true, ...(description && { description }), ...(owner && { approved: true }) }),
    bundle: { id, key, size: data.length },
    files: kept.map((p) => ({ path: p.path, size: p.file.size })),
  });
  // A teammate's change to a skill leaves its approved version standing; anything else replaces both.
  const dropped = !replace ? [] : owner || !entry?.skill ? bundles(replace.newest, replace.approved) : bundles(replace.newest).filter((b) => b !== replace.approved?.bundle.id);
  try {
    if (!entry) throw new Error(`A name or path in it is not allowed: at most ${LIMITS.contextPathLength} characters, with no backslash or colon.`);
    await save(doc, replace?.id ?? newSectionId(), entry, dropped);
  } catch (err) {
    // A kept upload that no entry names would take the team's space for good.
    await api.deleteFile(id).catch(() => undefined);
    throw err;
  }
}

/** The owner approves a skill's waiting version, which agents then load. */
export const approve = (doc: ChatDoc, item: LibraryItem) => save(doc, item.id, { ...item.newest, approved: true }, bundles(item.approved).filter((b) => b !== item.newest.bundle.id));

/** The owner turns a skill's waiting version down: the approved one stands again, and a skill never approved goes. */
export const reject = (doc: ChatDoc, item: LibraryItem) => (item.approved ? save(doc, item.id, item.approved, bundles(item.newest)) : remove(doc, item));

/** Takes an entry out of the library for everyone, and deletes its files. */
export const remove = (doc: ChatDoc, item: LibraryItem) => save(doc, item.id, null, bundles(item.newest, item.approved));

/**
 * Writes an entry's section, or removes it with null, then deletes the uploads no version names any
 * more. A deletion that fails, or a teammate's save in between, leaves a file that only takes space.
 */
async function save(doc: ChatDoc, section: string, entry: ContextEntry | null, dropped: string[]) {
  await replaceSection(doc, section, entry ? { text: entry.name, entry } : { text: '', removed: true });
  await Promise.all(dropped.map((id) => api.deleteFile(id).catch(() => undefined)));
}
