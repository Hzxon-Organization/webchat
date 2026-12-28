import { ASKED, cardText, CHECKED, checkBlock, checkHash, dateOf, groupOf, parseCard, SESSION, laneOf, WAITING, WAITS, withReviews, type Card, type CardKind, type Lane, type Review, type Waits } from '../../shared/board';
import type { DocContent } from '../../shared/e2ee';
import { isCodePath, LIMITS, relatedWords, RUN_PICKUP_MS, type CardAskDTO, type CardDraftDTO, type RunReport, type UserDTO } from '../../shared/types';
import type { Thread } from './agents';
import type { Chip } from './components/BoardParts';
import type { ChatConversation, ChatDoc, ChatMessage } from './e2ee/keyring';
import type { PendingStatus } from './store';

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

const pickedBy = (status: string) => (status.startsWith('Running:') && !/['’]s agent$|#\d+$/.test(status) ? runnerOf(status) : '');

export function moved(card: Card, move: Move, me: Pick<UserDTO, 'id' | 'username' | 'displayName'>, today = new Date()): string | null {
  if (!card.kind || !(typeof move === 'string' ? MOVE_FROM[move] : ['review']).includes(laneOf(card.status))) return null;
  if (move === 'pick' && (card.waits || checkBlock(card))) return null;
  const mine = card.owner === me.id;
  const asks = `@${me.username} asks its owner to mark it ready.`;
  const write = (status: string, body = card.body) => cardText(card.cardId, card.title, status, body);
  const date = dateOf(today);
  const asked = (name: string) => `Review: @${name} Review required. Asked by @${me.username} ${date}.`;
  const review = (who: number, line: string) => write(card.status, withReviews(card.body, [...card.reviews.filter((r) => r.who !== who).map((r) => r.line), line]));
  const reviewer = card.reviews.find((r) => r.who === me.id);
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
      return pickedBy(card.status) ? write('In review') : null;
    case 'close': {
      const pull = runnerOf(card.status);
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

export function closeBlock(card: Card, status: string, me: Parameters<typeof moved>[2], owner: string) {
  if (laneOf(status) !== 'done' || card.owner === undefined) return;
  if (card.owner !== me.id) return `Only ${owner}, who opened ${card.cardId}, can mark it done or drop it.`;
  if (!status.startsWith('Dropped') && laneOf(card.status) === 'review' && moved(card, 'close', me) === null)
    return `${card.cardId} is in review. Close it once it is approved and no requested change is open.`;
}

export function startable(card: Card, name: string) {
  const lane = laneOf(card.status);
  return !!card.kind && !card.waits && !checkBlock(card) && (lane === 'ready' || (lane === 'open' && card.owner === undefined) || card.status === `Running: ${name}`);
}

export const offersRun = (card: Pick<Card, 'status' | 'owner'>) => !(laneOf(card.status) === 'open' && card.owner !== undefined);

export const waitingFace = (waits: Waits) => `${WAITS}${waits.on.join(', ')}`;

export function afterWarnings({ loop, dropped }: Waits) {
  const [first, ...rest] = loop;
  return [
    ...(first ? [`${first}${rest.map((id, i) => `${i ? ', which waits for' : ' waits for'} ${id}`).join('')}. None of them can run until one After line goes.`] : []),
    ...dropped.map((id) => `${id} was dropped. Remove it from the After line, or drop this card.`),
  ];
}

export const takeable = (card: Card, name: string) => card.owner === undefined && startable(card, name);

export function withChecked(title: string, body: string, draft: Pick<CardDraftDTO, 'verdict' | 'checked' | 'related'>, today = new Date()) {
  if (!draft.verdict || !draft.checked) return body;
  const rest = body.replace(new RegExp(CHECKED.source, 'gm'), '').trim();
  const ids = (draft.related ?? []).map((r) => ` ${r.id}`).join('');
  return [`Checked: ${dateOf(today)}, ${draft.verdict}${ids}, text ${checkHash(title, rest)}. ${draft.checked}`, rest].filter(Boolean).join('\n\n');
}

export function newCardBlock(kind: CardKind, title: string, body: string, draft?: CardDraftDTO, replied = false) {
  const [t, b] = [title.trim(), body.trim()];
  const read = draft && draft.title.trim() === t && draft.body.trim() === b;
  const block = checkBlock(parseCard({ id: '', text: cardText(`${kind}-1`, t, NEW_STATUS[kind], read ? withChecked(t, b, draft) : b), pos: 0, failed: false }));
  return block && replied && !draft?.verdict
    ? 'Your agent has not cleared this card yet. Its last reply says what stands in the way: answer it there, or change the card.'
    : block;
}

export const withSession = (body: string, session: string) => `${body}\n\nSession: ${session}`;

export const sessionOf = (body: string) => SESSION.exec(body)?.[1];

export function unchecked(card: Card) {
  const open = card.kind === 'D' ? groupOf('decisions', card.status) === 0 : (card.kind === 'R' || card.kind === 'K') && laneOf(card.status) !== 'done';
  return open && !card.check?.holds;
}

export function checkChip(card: Card): Chip | undefined {
  if (unchecked(card)) return { tone: 'muted', label: 'Not checked by an agent yet' };
  const check = card.check;
  if (!check?.holds || check.verdict === 'clear') return;
  const words = check.related.length && check.related.every(isCodePath) ? relatedWords(check.verdict, check.related[0]!) : check.verdict === 'conflict' ? 'Conflicts with' : 'Repeats';
  return { tone: 'warn', label: `${words} ${check.related.join(', ')}` };
}
export const workingStatus = (name: string) => `Running: ${name}’s agent`;

export const runnerOf = (status: string) => /^(?:Running|In review):\s*(.*)$/.exec(status)?.[1] ?? '';

export const otherRun = (status: string, name: string) =>
  status.startsWith('In review') ||
  status.startsWith(WAITS) ||
  (status.startsWith('Running:') && status !== workingStatus(name) && status !== `Running: ${name}`);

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

export const columnOf = (kind: CardKind): BoardColumn => (kind === 'D' ? 'decisions' : 'roadmap');

export const draftGroup = (draft: CardDraftDTO, cards: Card[]) =>
  groupOf(columnOf(draft.kind), cards.find((c) => c.id === draft.replaces?.section)?.status ?? NEW_STATUS[draft.kind]);

export const contractOf = (cards: Card[], after: string) =>
  cards.filter((c) => c.kind !== 'D' && c.title === after).sort((a, b) => (b.number ?? 0) - (a.number ?? 0))[0];

export function cardTemplate(kind: CardKind, id: string): string {
  const body = {
    D: 'What was decided, in one or two sentences.\n\nWhy: the reason, and what else was considered.\n\nCost: what this makes harder or rules out.',
    R: 'Why: who needs this, and what they do today instead.\n\nScope:\n\n- \n\nDone when: ',
    K: 'Seen: where and when, and how to make it happen again.\n\nCause: \n\nFix: ',
    Q: 'What is open, and what would settle it.',
  }[kind];
  return cardText(id, 'Title', NEW_STATUS[kind], body);
}

export const fitsPrompt = (text: string, card: CardAskDTO) =>
  card.body.length <= LIMITS.docSectionLength && new TextEncoder().encode(JSON.stringify({ text, card })).length <= 31 * 1024;

export function boardDocs(docs: Record<string, ChatDoc>, conversations: Record<number, ChatConversation>, projectId: number) {
  const found: Partial<Record<BoardColumn, ChatDoc>> = {};
  for (const d of Object.values(docs)) {
    if (!d.board || conversations[d.conversationId]?.projectId !== projectId) continue;
    const have = found[d.board];
    if (!have || d.createdAt < have.createdAt || (d.createdAt === have.createdAt && d.id < have.id)) found[d.board] = d;
  }
  return found;
}

export interface CardRun {
  request: number;
  runtime: number;
  repo?: string;
  harness?: string;
  state: 'sending' | 'waiting' | 'unanswered' | 'cancelled' | RunReport['kind'];
  note?: string;
  pull?: RunReport['pull'];
  at?: number;
  decisions?: string[];
  by?: number;
  waits?: string;
  stopping?: boolean;
}

export function statusMove(run: CardRun, card: string, was: string, working: string): [string[], string] {
  const pull = run.pull ? `${run.pull.repo}#${run.pull.number}` : '';
  const review = pull ? `In review: ${pull}` : 'In review';
  const done = `${card.startsWith('K-') ? 'Fixed' : 'Done'} in ${pull}`;
  const moves: Partial<Record<CardRun['state'], [string[], string]>> = {
    claimed: [[was], working],
    decision: [[was, working], WAITING],
    overlap: [[was, working, WAITING], `${WAITS}${run.waits}`],
    fixing: [[WAITING], working],
    done: [[was, working, WAITING], review],
    failed: [[working, WAITING], was],
    stale: [[working], was],
    merged: [[was, working, WAITING, review], pull && done],
    closed: [[review], was],
    reverted: [[was, working, WAITING, review, done], pull && run.by ? `Open: reverted by ${run.pull!.repo}#${run.by}` : ''],
  };
  return moves[run.state] ?? [[], ''];
}

export const standsAt = (from: string[], status: string, to: string) => status !== to && (from.includes(status) || (from.includes(WAITING) && status.startsWith(WAITS)));

export const waitsFor = (to: string, names: string[]) => `${to}: ${names.join(' and ')} ${names.length > 1 ? 'choose' : 'chooses'}`;

export const chooserNames = (owners: number[], me: UserDTO, users: Record<number, UserDTO>) =>
  owners.map((id) => (id === me.id ? me.displayName : (users[id]?.displayName ?? 'someone')));

export const GOING = new Set<CardRun['state']>(['sending', 'waiting', 'claimed', 'fixing', 'nocopy', 'decision', 'paused', 'planned']);

export function cardRuns(messages: ChatMessage[], meId: number, docId: string, pending: Record<string, PendingStatus>, now: number) {
  const runs = new Map<string, CardRun>();
  const sections = new Map<number, string>();
  const latest = (request: number) => {
    const run = runs.get(sections.get(request) ?? '');
    return run?.request === request ? run : undefined;
  };
  for (const m of messages) {
    const run = m.run;
    const status = m.clientId ? pending[m.clientId] : undefined;
    if (!run || status === 'failed') continue;
    if (run.kind === 'request') {
      if (m.senderId !== meId || run.docId !== docId) continue;
      sections.set(m.id, run.section);
      const state = status === 'sending' ? 'sending' : now - (run.sentAt ?? 0) <= RUN_PICKUP_MS ? 'waiting' : 'unanswered';
      runs.set(run.section, { request: m.id, runtime: run.runtime, repo: run.repo, harness: run.harness, state });
    } else if (run.kind === 'cancel') {
      const target = m.senderId === meId ? latest(run.request) : undefined;
      if (target?.state === 'waiting' || target?.state === 'unanswered') target.state = 'cancelled';
      else if (target) target.stopping = true;
    } else if (run.kind === 'progress') {
      const target = latest(run.request);
      if (target && m.senderId === target.runtime) target.note = run.note;
    } else if (run.kind === 'fix') {
      const target = m.senderId === meId ? latest(run.request) : undefined;
      if (target?.state === 'done') Object.assign(target, { state: 'fixing', at: m.id });
    } else if (run.kind !== 'clone' && run.kind !== 'draft' && run.kind !== 'note') {
      const target = latest(run.request);
      if (target && m.senderId === target.runtime) Object.assign(target, { state: run.kind, note: run.note, pull: run.pull, decisions: run.decisions, waits: run.waits, by: run.by, at: m.id, stopping: false });
    }
  }
  return runs;
}

export function nextNoAnswer(messages: ChatMessage[], now: number) {
  const ends = messages.flatMap(({ run }) => (run?.kind === 'request' ? [(run.sentAt ?? 0) + RUN_PICKUP_MS] : [])).filter((end) => end >= now);
  return ends.length ? Math.min(...ends) : 0;
}

export const threadOf = (run: CardRun | undefined, threads: Thread[]) => run && threads.find((t) => t.request === run.request);

export const NEEDS = {
  asking: 'Asking you',
  planned: 'Waiting for your word',
  decision: 'Waiting for a decision',
  paused: 'Paused',
  review: 'Asks for your review',
  ready: 'Asks you to mark it ready',
  proposal: 'Proposal to add',
} as const;
export type Need = keyof typeof NEEDS;
const ORDER = Object.keys(NEEDS);

export function needsYou(cards: Card[], meId: number, runs: Map<string, CardRun>, threads: Thread[]) {
  const needOf = (card: Card): Need | undefined => {
    const run = runs.get(card.id);
    const thread = run && !run.stopping ? threadOf(run, threads) : undefined;
    if (thread?.state === 'asking' && !thread.ask?.answered) return 'asking';
    if (thread?.state === 'planned' || thread?.state === 'paused') return thread.state;
    if (thread?.state === 'waiting' && run!.state === 'decision') return 'decision';
    const lane = laneOf(card.status);
    if (lane === 'review' && card.reviews.some((r) => r.who === meId && r.verdict === 'review_required')) return 'review';
    if (lane === 'open' && card.owner === meId && card.body.match(ASKED)) return 'ready';
  };
  return cards
    .flatMap((card) => {
      const need = needOf(card);
      return need ? [{ card, need }] : [];
    })
    .sort((a, b) => ORDER.indexOf(a.need) - ORDER.indexOf(b.need));
}
