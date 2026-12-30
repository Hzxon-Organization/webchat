import { cardText, dateOf, laneOf, WAITS, withAssignee, withoutAsks, withReviews, type Card, type CardKind, type Lane, type Review, type Waits } from '../../shared/board';
import type { DocContent } from '../../shared/e2ee';
import type { UserDTO } from '../../shared/types';
import type { ChatConversation, ChatDoc } from './e2ee/keyring';

export type BoardColumn = NonNullable<DocContent['board']>;
export type { CardKind };

export const COLUMNS: BoardColumn[] = ['decisions', 'roadmap'];
export const COLUMN_TITLES: Record<BoardColumn, string> = {
  decisions: 'Decisions',
  roadmap: 'Roadmap',
};
export const KIND_NAMES: Record<CardKind, string> = {
  D: 'decision',
  R: 'task',
  K: 'bug',
  Q: 'question',
};

export const openChange = (reviews: Review[]) => reviews.some((r) => r.verdict === 'changes_requested' && r.answer !== 'declined');

export const LANE_ORDER: Lane[] = ['open', 'ready', 'running', 'review', 'done'];

type Named = Pick<UserDTO, 'id' | 'username'>;
export type Move = 'pick' | 'approve' | { to: Lane } | { assign: Named | null } | { request: Named } | { changes: string } | { accept: number } | { decline: number };

export function moved(card: Card, move: Move, me: Named, today = new Date()): string | null {
  if (!card.kind) return null;
  const { kind, reviews } = card;
  const lane = laneOf(card.status);
  const date = dateOf(today);
  const write = (body: string, status = card.status) => cardText(card.cardId, card.title, status, body);
  const asked = (name: string) => `Review: @${name} Review required. Asked by @${me.username} ${date}.`;
  const reviewed = (who: number, line: string) => write(withReviews(card.body, [...reviews.filter((r) => r.who !== who).map((r) => r.line), line]));
  const reviewer = lane === 'review' && reviews.some((r) => r.who === me.id);

  if (move === 'pick') {
    const free = card.assignee === undefined || card.assignee === me.id;
    return lane === 'ready' && free && !card.waits ? moved(card, { to: 'running' }, me, today) : null;
  }
  if (move === 'approve') return reviewer ? reviewed(me.id, `Review: @${me.username} Approved ${date}.`) : null;
  if ('assign' in move) return card.assignee === move.assign?.id ? null : write(withAssignee(card.body, move.assign?.username ?? null));
  if ('request' in move) return lane !== 'review' || reviews.some((r) => r.who === move.request.id) ? null : reviewed(move.request.id, asked(move.request.username));
  if ('changes' in move) {
    const note = move.changes.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
    return reviewer && note ? reviewed(me.id, `Review: @${me.username} Changes requested ${date}: ${note}.`) : null;
  }
  if ('to' in move) {
    if (move.to === lane) return null;
    const pull = /^\S*#\d+$/.exec(runnerOf(card.status))?.[0];
    const body = withoutAsks(card.body);
    switch (move.to) {
      case 'open':
        return write(withReviews(body, []), NEW_STATUS[kind]);
      case 'ready':
        return write(withReviews(body, []), 'Ready');
      case 'running':
        return write(card.assignee === undefined ? withAssignee(body, me.username) : body, pull ? `Running: ${pull}` : 'Running');
      case 'review':
        return write(withReviews(body, reviews.map((r) => (openChange([r]) ? asked(r.name) : r.line))), pull ? `In review: ${pull}` : 'In review');
      case 'done':
        return write(body, `${kind === 'K' ? 'Fixed' : 'Done'} ${pull ? `in ${pull}` : `on ${date}`}`);
    }
  }
  const [who, answer] = 'accept' in move ? [move.accept, 'Accepted'] : [move.decline, 'Declined'];
  const change = reviews.find((r) => r.who === who && r.verdict === 'changes_requested' && !r.answer);
  return lane === 'review' && change && [card.owner, card.assignee].includes(me.id) ? reviewed(who, `${change.line} ${answer} ${date}.`) : null;
}

export const waitingFace = (waits: Waits) => `${WAITS}${waits.on.join(', ')}`;

export function afterWarnings({ loop, dropped }: Waits) {
  const [first, ...rest] = loop;
  return [
    ...(first ? [`${first}${rest.map((id, i) => `${i ? ', which waits for' : ' waits for'} ${id}`).join('')}. None of them can start until one After line goes.`] : []),
    ...dropped.map((id) => `${id} was dropped. Remove it from the After line, or drop this card.`),
  ];
}

export const runnerOf = (status: string) => /^(?:Running|In review):\s*(.*)$/.exec(status)?.[1] ?? '';

export function idOf(ids: string[], kind: CardKind, ahead = 0) {
  const own = ids.filter((id) => id.startsWith(`${kind}-`));
  const next = Math.max(0, ...own.map((id) => Number(id.slice(2)))) + 1 + ahead;
  return `${kind}-${String(next).padStart(Math.max(1, ...own.map((id) => id.length - 2)), '0')}`;
}

export function duplicates(cards: Card[]): Set<string> {
  const count = new Map<string, number>();
  for (const c of cards) if (c.kind) count.set(`${c.kind}-${c.number}`, (count.get(`${c.kind}-${c.number}`) ?? 0) + 1);
  return new Set(cards.filter((c) => c.kind && count.get(`${c.kind}-${c.number}`)! > 1).map((c) => c.id));
}

export const NEW_STATUS: Record<CardKind, string> = { D: 'Proposed', R: 'Idea', K: 'Open', Q: 'Open' };

export function cardTemplate(kind: CardKind, id: string): string {
  const body = {
    D: 'What was decided, in one or two sentences.\n\nWhy: the reason, and what else was considered.\n\nCost: what this makes harder or rules out.',
    R: 'Why: who needs this, and what they do today instead.\n\nScope:\n\n- \n\nDone when: ',
    K: 'Seen: where and when, and how to make it happen again.\n\nCause: \n\nFix: ',
    Q: 'What is open, and what would settle it.',
  }[kind];
  return cardText(id, 'Title', NEW_STATUS[kind], body);
}

export function boardDocs(docs: Record<string, ChatDoc>, conversations: Record<number, ChatConversation>, projectId: number) {
  const found: Partial<Record<BoardColumn, ChatDoc>> = {};
  for (const d of Object.values(docs)) {
    if (!d.board || conversations[d.conversationId]?.projectId !== projectId) continue;
    const have = found[d.board];
    if (!have || d.createdAt < have.createdAt || (d.createdAt === have.createdAt && d.id < have.id)) found[d.board] = d;
  }
  return found;
}

export const asksReview = (card: Card, meId: number | undefined) =>
  laneOf(card.status) === 'review' && card.reviews.some((r) => r.who === meId && r.verdict === 'review_required');
