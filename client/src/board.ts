import { ASKED, cardText, dateOf, laneOf, WAITS, withReviews, type Card, type CardKind, type Lane, type Review, type Waits } from '../../shared/board';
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

export type Move = keyof typeof MOVE_FROM | { request: Pick<UserDTO, 'id' | 'username'> } | { changes: string } | { accept: number } | { decline: number };
export const MOVE_FROM: Record<'ask' | 'ready' | 'pick' | 'review' | 'close' | 'approve' | 'again', Lane[]> = {
  ask: ['open'],
  ready: ['open', 'review'],
  pick: ['ready'],
  review: ['running'],
  close: ['review'],
  approve: ['review'],
  again: ['review'],
};

export function moved(card: Card, move: Move, me: Pick<UserDTO, 'id' | 'username' | 'displayName'>, today = new Date()): string | null {
  if (!card.kind || !(typeof move === 'string' ? MOVE_FROM[move] : ['review']).includes(laneOf(card.status))) return null;
  if (move === 'pick' && card.waits) return null;
  const mine = card.owner === me.id;
  const asks = `@${me.username} asks its owner to mark it ready.`;
  const write = (status: string, body = card.body) => cardText(card.cardId, card.title, status, body);
  const date = dateOf(today);
  const asked = (name: string) => `Review: @${name} Review required. Asked by @${me.username} ${date}.`;
  const review = (who: number, line: string) => write(card.status, withReviews(card.body, [...card.reviews.filter((r) => r.who !== who).map((r) => r.line), line]));
  const reviewer = card.reviews.find((r) => r.who === me.id);
  const pull = pullIn(card.status);
  if (typeof move === 'object') {
    if ('request' in move) return card.reviews.some((r) => r.who === move.request.id) ? null : review(move.request.id, asked(move.request.username));
    if ('changes' in move) {
      const note = move.changes.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
      return reviewer && note ? review(me.id, `Review: @${me.username} Changes requested ${date}: ${note}.`) : null;
    }
    const [who, answer] = 'accept' in move ? [move.accept, 'Accepted'] : [move.decline, 'Declined'];
    const change = card.reviews.find((r) => r.who === who && r.verdict === 'changes_requested' && !r.answer);
    return mine && change ? review(who, `${change.line} ${answer} ${date}.`) : null;
  }
  switch (move) {
    case 'ask':
      return card.owner === undefined || mine || card.body.includes(asks) ? null : write(card.status, `Asked: ${date}. ${asks}\n\n${card.body}`);
    case 'ready':
      return mine ? write('Ready', withReviews(card.body.replace(ASKED, '').trim(), [])) : null;
    case 'pick':
      return write(`Running: ${me.displayName}`);
    case 'review':
      return write(pull ? `In review: ${pull}` : 'In review');
    case 'close': {
      const approved = card.reviews.some((r) => r.verdict === 'approved');
      return mine && approved && !openChange(card.reviews) ? write(`${card.kind === 'K' ? 'Fixed' : 'Done'} ${pull ? `in ${pull}` : `on ${date}`}`) : null;
    }
    case 'approve':
      return reviewer ? review(me.id, `Review: @${me.username} Approved ${date}.`) : null;
    case 'again':
      if (!mine || !card.reviews.some((r) => r.answer === 'accepted') || card.reviews.some((r) => r.verdict === 'changes_requested' && !r.answer)) return null;
      return write(
        `Running: ${me.displayName}`,
        withReviews(card.body, card.reviews.flatMap((r) => (r.answer === 'accepted' ? [asked(r.name)] : r.verdict === 'review_required' ? [r.line] : []))),
      );
  }
}

export const takeable = (card: Card) => card.owner === undefined && !!card.kind && laneOf(card.status) !== 'done';

export const waitingFace = (waits: Waits) => `${WAITS}${waits.on.join(', ')}`;

export function afterWarnings({ loop, dropped }: Waits) {
  const [first, ...rest] = loop;
  return [
    ...(first ? [`${first}${rest.map((id, i) => `${i ? ', which waits for' : ' waits for'} ${id}`).join('')}. None of them can start until one After line goes.`] : []),
    ...dropped.map((id) => `${id} was dropped. Remove it from the After line, or drop this card.`),
  ];
}

export const runnerOf = (status: string) => /^(?:Running|In review):\s*(.*)$/.exec(status)?.[1] ?? '';

const pullIn = (status: string) => /^\S*#\d+$/.exec(runnerOf(status))?.[0];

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

export const NEEDS = {
  review: 'Asks for your review',
  ready: 'Asks you to mark it ready',
} as const;

export function needOf(card: Card, meId: number | undefined): keyof typeof NEEDS | undefined {
  const lane = laneOf(card.status);
  if (lane === 'review' && card.reviews.some((r) => r.who === meId && r.verdict === 'review_required')) return 'review';
  if (lane === 'open' && card.owner === meId && card.body.match(ASKED)) return 'ready';
}
