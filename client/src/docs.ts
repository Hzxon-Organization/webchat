// Shared Markdown docs in projects (R-020, D-081). A doc is a title and sections, each sealed with
// the key of the project's #general channel and signed by its author. One person edits a section at
// a time: editing locks it on the server, and every check-in of the editing tab keeps the lock.
import { newKeyId, randomBytes, textHash, toBase64Url, type DocContent } from '../../shared/e2ee';
import { cardsOf, cardSections, cardText, checkBlock, keepReviews, parseCard, sectionOf, usernamesOf, withReviews, type Card, type DocSection } from '../../shared/board';
import { cardStatus, type CardDraftDTO, type DocRevisionDTO } from '../../shared/types';
import { api, ApiError } from './api';
import { boardDocs, COLUMN_TITLES, contractOf, idOf, NEW_STATUS, takeable, withChecked, type BoardColumn, type CardKind } from './board';
import { currentLookup, loadDraft, openDocs, setEditing, syncNow, withChatKey } from './chat';
import { keystore } from './e2ee/keystore';
import { keyring, type ChatDoc } from './e2ee/keyring';
import { actions, generalOf, store } from './store';

export const newSectionId = () => toBase64Url(randomBytes(8));

/** The device's draft of a section someone is editing. */
export const draftName = (docId: string, section: string) => `doc:${docId}:${section}`;

/** Each revision with what it holds, or null when it does not open. */
export function openRevisions(doc: ChatDoc, revisions: DocRevisionDTO[]) {
  const chat = store.get().conversations[doc.conversationId]!;
  const keysOf = currentLookup();
  return Promise.all(revisions.map(async (revision) => ({ revision, content: await keyring.openDoc(revision, chat, keysOf) })));
}

/** Creates a doc in a project, with a title and the sections of a template, a column of the board or the context library. Returns its id. */
export async function createDoc(projectId: number, title: string, sections: string[], mark?: Pick<DocContent, 'board' | 'context'>): Promise<string> {
  const general = generalOf(store.get(), projectId);
  if (!general) throw new Error('Team not found.');
  const id = newKeyId();
  const dto = await withChatKey(general.id, async (key, keyId) => {
    const seal = (section: string, content: DocContent) => keyring.sealDoc(key, keyId, { conversationId: general.id, docId: id, section }, content);
    const revisions = [{ section: 'title', envelope: await seal('title', { text: title, ...mark }) }];
    for (const [i, text] of sections.entries()) {
      const section = newSectionId();
      revisions.push({ section, envelope: await seal(section, { text, pos: i + 1 }) });
    }
    return api.createDoc({ id, conversationId: general.id, revisions });
  });
  const [doc] = await openDocs([dto], [general], currentLookup());
  actions.upsertDoc(doc!);
  return id;
}

/**
 * Makes a doc its sealed title marks, empty, unless a teammate's page made it since this page last
 * checked in, which `pick` finds: the mark is sealed, so the server cannot refuse a second one (D-082).
 */
export async function createMarked(projectId: number, title: string, mark: Pick<DocContent, 'board' | 'context'>, pick: (docs: Record<string, ChatDoc>) => ChatDoc | undefined): Promise<ChatDoc> {
  const { conversations } = store.get();
  const inProject = (await api.bootstrap()).docs.filter((d) => conversations[d.conversationId]?.projectId === projectId);
  const listed = await openDocs(inProject, Object.values(conversations), currentLookup());
  const made = pick(Object.fromEntries(listed.map((d) => [d.id, d])));
  if (made) {
    actions.upsertDoc(made);
    return made;
  }
  const id = await createDoc(projectId, title, [], mark);
  return store.get().docs[id]!;
}

/** Makes the doc behind a board column; its first card is the section written right after. */
export const createBoard = (projectId: number, column: BoardColumn) =>
  createMarked(projectId, COLUMN_TITLES[column], { board: column }, (docs) => boardDocs(docs, store.get().conversations, projectId)[column]);

/** The doc's sections in order, without the ones deleted. */
export async function loadSections(doc: ChatDoc): Promise<DocSection[]> {
  const opened = await openRevisions(doc, await api.docSections(doc.id));
  return opened
    .filter(({ revision, content }) => revision.section !== 'title' && !content?.removed)
    .map(sectionOf)
    .sort((a, b) => a.pos - b.pos);
}

/** A board doc's cards, with who opened each and every member's word, which take more than the newest revisions. */
export const loadCards = async (doc: ChatDoc) => cardSections(await openRevisions(doc, await api.docWords(doc.id)));

/**
 * A board doc's cards, as every page reads them. The Roadmap's have owners, among the project's
 * members now, and the status that stands; every page writes them through `rewriteCard` or `takeCard`.
 */
export async function boardCards(doc: ChatDoc): Promise<Card[]> {
  if (doc.board !== 'roadmap') return (await loadSections(doc)).map(parseCard);
  const { projects, conversations, users, me } = store.get();
  const members = projects[conversations[doc.conversationId]?.projectId ?? 0]?.memberIds ?? [];
  return cardsOf(await loadCards(doc), members, usernamesOf(members, users, me));
}

/** A section's revisions, newest first, each with what it held. */
export const sectionHistory = async (doc: ChatDoc, section: string) => openRevisions(doc, await api.sectionHistory(doc.id, section));

/** This tab's newest editing session, the one its check-ins renew. */
let newest: Editing['session'] | null = null;

/**
 * Locks a section for this tab's editor, which every check-in keeps. Throws, naming the editor, when
 * someone else holds it. The session is the newest before the lock is asked for, so an older one
 * that ends meanwhile, such as a closed editor's last save, leaves the lock alone.
 */
export async function startEditing(docId: string, section: string) {
  const session = { docId, section };
  newest = session;
  setEditing(session);
  await api.lockSection(docId, section).catch(async (err) => {
    await stopEditing(session).catch(() => undefined);
    throw err;
  });
  return session;
}

/** The section a page edits: one in the doc, or a new one that goes in at `pos`. */
export interface Editing {
  id: string;
  pos: number;
  /** What the server holds. */
  saved: string;
  /** What the editor starts with: the server's text, or a draft this device kept. */
  text: string;
  /** Just added, so the server has it only once the editor saves, and Cancel takes it back. */
  isNew: boolean;
  /** The editing session that holds the lock, which `stopEditing` ends. */
  session: { docId: string; section: string };
}

/**
 * Locks a section and reads it again under the lock, since a teammate may have saved it after the
 * page showed `shown`, and a save writes the whole section. A draft this device kept comes back,
 * unless it is only what the page showed. `card` is the section as the board reads it. When the
 * editor is no longer `open` by then, none shows to free the section, so this frees it instead.
 */
export async function beginEditing(
  doc: ChatDoc,
  section: string,
  shown: string,
  pos: number,
  isNew: boolean,
  open: () => boolean,
): Promise<(Editing & { card?: Card }) | undefined> {
  const session = await startEditing(doc.id, section);
  const card = isNew
    ? undefined
    : await boardCards(doc).then(
        (all) => all.find((c) => c.id === section),
        async (err) => {
          await stopEditing(session).catch(() => undefined);
          throw err;
        },
      );
  const saved = card?.text ?? shown;
  const draft = await loadDraft(draftName(doc.id, section));
  if (!open()) return void stopEditing(session).catch(() => undefined);
  return { id: section, pos, saved, isNew, session, card, text: draft && draft !== shown ? draft : saved };
}

/** Ends an editing session and frees its section, unless a newer session of this tab edits that section. */
export async function stopEditing(session: Editing['session']) {
  if (newest === session) {
    newest = null;
    setEditing(null);
  } else if (newest?.docId === session.docId && newest.section === session.section) return;
  await api.unlockSection(session.docId, session.section);
}

/** Saves a section this user holds the lock of. */
export const saveSection = (doc: ChatDoc, section: string, content: DocContent) =>
  withChatKey(doc.conversationId, async (key, keyId) =>
    api.saveSection(doc.id, section, await keyring.sealDoc(key, keyId, { conversationId: doc.conversationId, docId: doc.id, section }, content)),
  );

/** Saves a section in an editing session of its own, as for a new title or an earlier version brought back. */
export async function replaceSection(doc: ChatDoc, section: string, content: DocContent) {
  await api.lockSection(doc.id, section);
  try {
    await saveSection(doc, section, content);
  } finally {
    await api.unlockSection(doc.id, section);
  }
}

/**
 * Rewrites a board card from the card as it stands under its lock, then syncs. `make` gives its new
 * text, or null to leave it. The card's `text` is the text that stands (the card-owner decision), so
 * a status or a removal its author could not make goes with the next write, which also brings back a
 * section whose newest revision is a removal that does not stand.
 */
export async function rewriteCard(doc: ChatDoc, section: string, make: (card: Card) => string | null | Promise<string | null>) {
  await api.lockSection(doc.id, section);
  let text: string | null = null;
  try {
    const card = (await boardCards(doc)).find((c) => c.id === section);
    text = card && !card.failed ? await make(card) : null;
    if (text !== null) await saveSection(doc, section, { text, pos: card!.pos });
  } finally {
    await api.unlockSection(doc.id, section);
  }
  if (text !== null) void syncNow();
  return text !== null;
}

/**
 * Brings back an earlier version of a section. A Roadmap card keeps the review lines that stand
 * under its lock, as a hand edit does, since only the buttons change a review (the card-review
 * decision).
 */
export async function restoreSection(doc: ChatDoc, section: DocSection, text: string) {
  if (doc.board === 'roadmap') await rewriteCard(doc, section.id, (card) => keepReviews(text, card.reviews.map((r) => r.line)));
  else await replaceSection(doc, section.id, { text, pos: section.pos });
}

/**
 * Makes the user the owner of a card that has none (the card-owner decision): its text goes into a
 * new section that says `opened`, so the user wrote its oldest revision, and the old section is
 * removed, all under the old one's lock. It is the only way a card changes owner.
 */
export async function takeCard(doc: ChatDoc, section: string) {
  await api.lockSection(doc.id, section);
  try {
    const card = (await boardCards(doc)).find((c) => c.id === section);
    if (!card || !takeable(card, store.get().me?.displayName ?? '')) throw new Error('This card changed. Look at it again.');
    await replaceSection(doc, newSectionId(), { text: card.text, pos: card.pos, opened: true });
    await saveSection(doc, section, { text: card.text, pos: card.pos, removed: true });
  } finally {
    await api.unlockSection(doc.id, section);
  }
  void syncNow();
}

/**
 * Saves a new card with the next free number of its kind, under the lock of its column doc's title
 * (D-116): it takes the lock, reads the numbers, saves the card, then lets the lock go, so two pages
 * never give one number. Nobody edits a board's title, so the lock blocks nothing else, and a tab
 * that dies holding it loses it after 2 minutes. A page that finds it held tries again for 5 seconds.
 * Only a card a check cleared goes on (R-089).
 */
export async function addCard(doc: ChatDoc, section: string, kind: CardKind, text: (id: string) => string) {
  for (let tries = 1; ; tries++) {
    try {
      await api.lockSection(doc.id, 'title');
      break;
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'locked')) throw err;
      if (tries === 10) throw new Error('Someone is adding a card to this column. Try again in a moment.');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  try {
    // A card whose removal does not stand keeps its number.
    const cards = await boardCards(doc);
    const id = idOf(cards.map((c) => c.cardId), kind);
    const content = { text: text(id), pos: Math.max(0, ...cards.map((c) => c.pos)) + 1 };
    const blocked = checkBlock(parseCard({ id: section, ...content, failed: false }));
    if (blocked) throw new Error(blocked);
    await replaceSection(doc, section, { ...content, opened: true });
    return { id, ...content };
  } finally {
    await api.unlockSection(doc.id, 'title').catch(() => undefined);
  }
}

/**
 * Writes an agent's card draft to its column as this user (D-104): a new card through `addCard`
 * (D-116), or the change to the card it replaces, but only while that card says what the agent saw.
 * A split's second card goes on only after its contract card, whose number its After line names.
 * Returns the card's id, or null when the draft cannot go on now.
 */
export async function addDraft(doc: ChatDoc, draft: CardDraftDTO) {
  const contract = draft.after ? contractOf(await boardCards(doc), draft.after) : undefined;
  if (draft.after && !contract) return null;
  // The check's line goes on top, so the board shows the card checked (R-041).
  const typed = contract ? `After: ${contract.cardId}\n\n${draft.body.trim()}` : draft.body.trim();
  const body = withChecked(draft.title, typed, draft);
  const change = draft.replaces;
  // A new card the check did not clear keeps waiting: only a new check lifts it (R-089).
  if (!change && draft.verdict !== 'clear') return null;
  if (!change) return (await addCard(doc, newSectionId(), draft.kind, (id) => cardText(id, draft.title, NEW_STATUS[draft.kind], body))).id;
  // Read and written under the card's lock, so nobody's save lands in between.
  // The agent saw the text as written; the change starts from the text that stands.
  const written = await rewriteCard(doc, change.section, async (card) => {
    if ((await textHash(card.written.trim())) !== change.seen) return null;
    // A proposal's file may set a new status, as one that finishes its card does (R-040). Without one
    // the status stays as written: `card.status` reads an older word as the new one.
    // Reviews keep the lines that stand, so the owner's page never signs one a draft copied (the card-review decision).
    return cardText(
      card.cardId,
      draft.title,
      draft.status ?? cardStatus(card.text),
      withReviews(
        body,
        card.reviews.map((r) => r.line),
      ),
    );
  });
  return written ? change.card : null;
}

/**
 * Adds a column's waiting drafts in one go, in the order given, each through `addDraft`: so each new
 * card takes its number under the column's lock from the cards saved before it (D-116), and a split's
 * first card goes on before the one that waits for it. `added` hears each as it goes on. A draft that
 * cannot go on now keeps waiting.
 */
export async function addDrafts<T extends { draft: CardDraftDTO }>(doc: ChatDoc, items: T[], added: (item: T, id: string) => Promise<unknown>) {
  for (const item of items) {
    const id = await addDraft(doc, item.draft);
    if (id === null) continue;
    await added(item, id);
  }
}

export async function deleteDoc(docId: string) {
  await api.deleteDoc(docId);
  actions.dropDoc(docId);
}

/** Notes that this device showed a doc at its current version, which clears its "Updated" dot. */
export function markSeen(doc: ChatDoc) {
  const seen = store.get().docsSeen;
  if (seen[doc.id] === doc.version) return;
  const next = { ...seen, [doc.id]: doc.version };
  actions.setDocsSeen(next);
  keystore.setDocsSeen(next).catch(() => undefined);
}

/** Words as a word processor counts them: runs of letters and digits, with apostrophes inside. */
export const wordCount = (texts: string[]) => texts.reduce((n, t) => n + (t.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0), 0);

interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/** The lines one text adds to and removes from another, from their longest common subsequence. */
export function lineDiff(before: string, after: string): DiffLine[] {
  let a = before ? before.split('\n') : [];
  let b = after ? after.split('\n') : [];
  // An edit usually touches a few lines, so the table below only spans the lines between the ones
  // both texts share at their start and end.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const same = (lines: string[]) => lines.map((text): DiffLine => ({ kind: 'same', text }));
  const start = same(a.slice(0, head));
  const end = same(a.slice(a.length - tail));
  a = a.slice(head, a.length - tail);
  b = b.slice(head, b.length - tail);
  // common[i][j] is the length of the longest common subsequence of a[i..] and b[j..].
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const lines = start;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i++]! });
      j++;
    } else if (j < b.length && (i === a.length || common[i]![j + 1]! >= common[i + 1]![j]!)) {
      lines.push({ kind: 'added', text: b[j++]! });
    } else {
      lines.push({ kind: 'removed', text: a[i++]! });
    }
  }
  return lines.concat(end);
}
