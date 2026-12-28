import { newKeyId, randomBytes, textHash, toBase64Url, type DocContent } from '../../shared/e2ee';
import { cardsOf, cardSections, cardText, checkBlock, keepReviews, parseCard, sectionOf, usernamesOf, withReviews, type Card, type DocSection } from '../../shared/board';
import { cardStatus, type CardDraftDTO, type DocRevisionDTO } from '../../shared/types';
import { api, ApiError } from './api';
import { diff } from './diff';
import { boardDocs, closeBlock, COLUMN_TITLES, contractOf, idOf, NEW_STATUS, takeable, withChecked, type BoardColumn, type CardKind } from './board';
import { currentLookup, keptDraft, openDocs, saveDraft, setEditing, syncNow, withChatKey } from './chat';
import { keystore } from './e2ee/keystore';
import { keyring, type ChatDoc } from './e2ee/keyring';
import { actions, generalOf, senderName, store } from './store';

export const newSectionId = () => toBase64Url(randomBytes(8));

export const NEW_SECTION = 'new';
export const draftName = (docId: string, section: string) => `doc:${docId}:${section}`;
export const lostName = (draft: string) => `${draft}:lost`;

export function openRevisions(doc: ChatDoc, revisions: DocRevisionDTO[]) {
  const chat = store.get().conversations[doc.conversationId]!;
  const keysOf = currentLookup();
  return Promise.all(revisions.map(async (revision) => ({ revision, content: await keyring.openDoc(revision, chat, keysOf) })));
}

export async function createDoc(projectId: number, title: string, sections: string[], mark?: Pick<DocContent, 'board' | 'context'>): Promise<string> {
  const general = generalOf(store.get(), projectId);
  if (!general) throw new Error('Team not found.');
  const id = newKeyId();
  await keyring.chatOfDoc(id, general.id);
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

export const createBoard = (projectId: number, column: BoardColumn) =>
  createMarked(projectId, COLUMN_TITLES[column], { board: column }, (docs) => boardDocs(docs, store.get().conversations, projectId)[column]);

export async function loadSections(doc: ChatDoc): Promise<DocSection[]> {
  const opened = await openRevisions(doc, await api.docSections(doc.id));
  return opened
    .filter(({ revision, content }) => revision.section !== 'title' && !content?.removed)
    .map(sectionOf)
    .sort((a, b) => a.pos - b.pos);
}

export const loadCards = async (doc: ChatDoc) => cardSections(await openRevisions(doc, await api.docWords(doc.id)));

export async function boardCards(doc: ChatDoc): Promise<Card[]> {
  if (doc.board !== 'roadmap') return (await loadSections(doc)).map(parseCard);
  const { projects, conversations, users, me } = store.get();
  const members = projects[conversations[doc.conversationId]?.projectId ?? 0]?.memberIds ?? [];
  return cardsOf(await loadCards(doc), members, usernamesOf(members, users, me));
}

export const sectionHistory = async (doc: ChatDoc, section: string) => openRevisions(doc, await api.sectionHistory(doc.id, section));

let newest: Editing['session'] | null = null;

export async function startEditing(docId: string, section: string, take = false) {
  const session = { docId, section };
  newest = session;
  setEditing(session);
  await api.lockSection(docId, section, take).catch(async (err) => {
    await stopEditing(session).catch(() => undefined);
    throw err;
  });
  return session;
}

export interface Editing {
  id: string;
  pos: number;
  saved: string;
  text: string;
  isNew: boolean;
  changed: boolean;
  session: { docId: string; section: string };
}

async function takeDraft(name: string) {
  const [kept, lost] = await Promise.all([keptDraft(name), keptDraft(lostName(name))]);
  if (!lost || (kept && kept.text !== lost.text)) return kept;
  if (!kept) saveDraft(name, lost.text, lost.base);
  saveDraft(lostName(name), '');
  return kept ?? lost;
}

export async function beginEditing(
  doc: ChatDoc,
  section: string,
  shown: string,
  pos: number,
  isNew: boolean,
  open: () => boolean,
  take = false,
): Promise<(Editing & { card?: Card }) | undefined> {
  const session = await startEditing(doc.id, section, take);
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
  const draft = await takeDraft(draftName(doc.id, isNew ? NEW_SECTION : section));
  if (!open()) return void stopEditing(session).catch(() => undefined);
  const text = draft && draft.text !== shown ? draft.text : saved;
  const typed = (words: string) => (doc.board === 'roadmap' ? keepReviews(words, []) : words);
  const changed = !isNew && text !== saved && (draft?.base === undefined || typed(draft.base) !== typed(saved));
  return { id: section, pos, saved, isNew, changed, session, card, text };
}

export async function stopEditing(session: Editing['session']) {
  if (newest === session) {
    newest = null;
    setEditing(null);
  } else if (newest?.docId === session.docId && newest.section === session.section) return;
  await api.unlockSection(session.docId, session.section);
}

export const saveSection = (doc: ChatDoc, section: string, content: DocContent) =>
  withChatKey(doc.conversationId, async (key, keyId) =>
    api.saveSection(doc.id, section, await keyring.sealDoc(key, keyId, { conversationId: doc.conversationId, docId: doc.id, section }, content)),
  );

export async function replaceSection(doc: ChatDoc, section: string, content: DocContent) {
  await api.lockSection(doc.id, section);
  try {
    await saveSection(doc, section, content);
  } finally {
    await api.unlockSection(doc.id, section);
  }
}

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

export async function restoreSection(doc: ChatDoc, section: DocSection, text: string) {
  if (doc.board === 'roadmap') await rewriteCard(doc, section.id, (card) => keepReviews(text, card.reviews.map((r) => r.line)));
  else await replaceSection(doc, section.id, { text, pos: section.pos });
}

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

export async function addCard(doc: ChatDoc, section: string, kind: CardKind, text: (id: string) => string) {
  for (let tries = 1; ; tries++) {
    try {
      await api.lockSection(doc.id, 'title');
      break;
    } catch (err) {
      if (!(err instanceof ApiError && (err.code === 'locked' || err.code === 'own_lock'))) throw err;
      if (tries === 10) throw new Error('Someone is adding a card to this column. Try again in a moment.');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  try {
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

export async function addDraft(doc: ChatDoc, draft: CardDraftDTO) {
  const change = draft.replaces;
  const cards = draft.after || change ? await boardCards(doc) : [];
  if (change && !cards.some((c) => c.id === change.section)) return null;
  const contract = draft.after ? contractOf(cards, draft.after) : undefined;
  if (draft.after && !contract) return null;
  const typed = contract ? `After: ${contract.cardId}\n\n${draft.body.trim()}` : draft.body.trim();
  const body = withChecked(draft.title, typed, draft);
  if (!change && draft.verdict !== 'clear') return null;
  if (!change) return (await addCard(doc, newSectionId(), draft.kind, (id) => cardText(id, draft.title, NEW_STATUS[draft.kind], body))).id;
  const written = await rewriteCard(doc, change.section, async (card) => {
    if ((await textHash(card.written.trim())) !== change.seen) return null;
    const { me, users } = store.get();
    const blocked = draft.status && closeBlock(card, draft.status, me!, senderName(users, card.owner ?? 0));
    if (blocked) throw new Error(blocked);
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

export function markSeen(doc: Pick<ChatDoc, 'id' | 'version'>) {
  const seen = store.get().docsSeen;
  if ((seen[doc.id] ?? 0) >= doc.version) return;
  const add = (kept: Record<string, number>) => ({ ...kept, [doc.id]: Math.max(kept[doc.id] ?? 0, doc.version) });
  actions.setDocsSeen(add(seen));
  keystore.changeShared('docs-seen', store.get().me?.id, add).catch(() => undefined);
}

export const wordCount = (texts: string[]) => texts.reduce((n, t) => n + (t.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0), 0);

const SIGN = { same: ' ', added: '+', removed: '-' };
export const lineDiff = (before: string, after: string) =>
  diff(before ? before.split('\n') : [], after ? after.split('\n') : [])
    .map(({ kind, text }) => SIGN[kind] + text)
    .join('\n');
