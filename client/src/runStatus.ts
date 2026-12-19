import { newStatus, WAITING, withStatus, type Card } from '../../shared/board';
import { cardKey, choosers } from '../../shared/overlap';
import type { RunRequest } from '../../shared/types';
import { agentChats, inOrder } from './agents';
import { boardDocs, cardRuns, dateOf, standsAt, statusMove, waitsFor, workingStatus } from './board';
import { sendCardNote, startDirectChat } from './chat';
import { boardCards, rewriteCard } from './docs';
import type { ChatDoc } from './e2ee/keyring';
import { store } from './store';

const tried = new Set<string>();

type Cards = (doc: ChatDoc) => Promise<Card[]>;

export async function followRuns() {
  const state = store.get();
  const me = state.me;
  if (!me) return;
  const messages = inOrder(agentChats(state).flatMap((c) => state.messages[c.id] ?? []));
  const requests = new Map<number, RunRequest>(messages.flatMap((m) => (m.run?.kind === 'request' && m.senderId === me.id ? [[m.id, m.run] as const] : [])));
  const working = workingStatus(me.displayName);
  const read = new Map<string, Promise<Card[]>>();
  const cardsOf: Cards = (doc) => read.get(doc.id) ?? read.set(doc.id, boardCards(doc)).get(doc.id)!;
  for (const docId of new Set([...requests.values()].map((r) => r.docId))) {
    const doc = state.docs[docId];
    if (!doc) continue;
    for (const [section, run] of cardRuns(messages, me.id, docId, state.pending, Date.now())) {
      const request = requests.get(run.request)!;
      const was = newStatus(request.was ?? '');
      const key = `${run.request}:${run.at}`;
      if (run.state === 'merged' && run.pull) await accept(doc, run.decisions ?? [], `Accepted ${dateOf(new Date())} in ${run.pull.repo}#${run.pull.number} (${request.card})`, key, cardsOf);
      const [from, target] = statusMove(run, request.card, was, working);
      if (!target || tried.has(key) || doc.locks.some((l) => l.section === section)) continue;
      tried.add(key);
      const cards = await cardsOf(doc);
      const card = cards.find((c) => c.id === section);
      if (!card) continue;
      const owners = run.state === 'overlap' ? choosers(card.owner, cards.find((c) => cardKey(c.cardId) === run.waits)?.owner, me.id) : [];
      const to = owners.length ? waitsFor(target, owners.map((id) => (id === me.id ? me.displayName : (state.users[id]?.displayName ?? 'someone')))) : target;
      if (!standsAt(from, card.status, to) || !(await move(doc, section, (status) => standsAt(from, status, to), to))) continue;
      for (const owner of owners.filter((id) => id !== me.id))
        await startDirectChat(owner)
          .then((chat) => sendCardNote(chat, { kind: 'waiting', card: card.cardId, docId, section }, `${card.cardId} waits for ${run.waits}: both change the same files. Open ${card.cardId} to choose: wait, stack or fold.`))
          .catch(() => undefined);
      if (to === WAITING && card.owner !== undefined && card.owner !== me.id && card.reviews.every((r) => r.verdict === 'review_required'))
        await startDirectChat(card.owner)
          .then((chat) => sendCardNote(chat, { kind: 'waiting', card: card.cardId, docId, section }, `${card.cardId} waits for your decision: ${card.title}`))
          .catch(() => undefined);
    }
  }
}

const move = (doc: ChatDoc, section: string, from: (status: string) => boolean, to: string) =>
  rewriteCard(doc, section, (card) => (from(card.status) ? withStatus(card.text, to) : null)).catch(() => false);

const PROPOSED = /^Proposed\b/i;

async function accept(card: ChatDoc, ids: string[], status: string, key: string, cardsOf: Cards) {
  const state = store.get();
  const doc = boardDocs(state.docs, state.conversations, state.conversations[card.conversationId]?.projectId ?? 0).decisions;
  if (!doc) return;
  for (const id of ids) {
    if (tried.has(`${key}:${id}`)) continue;
    const decision = (await cardsOf(doc)).find((d) => d.cardId === id);
    if (decision && doc.locks.some((l) => l.section === decision.id)) continue;
    tried.add(`${key}:${id}`);
    if (decision && PROPOSED.test(decision.status)) await move(doc, decision.id, (status) => PROPOSED.test(status), status);
  }
}
