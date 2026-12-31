import type { DocContent } from './e2ee.js';
import { type DocRevisionDTO, type UserDTO } from './types.js';

export type CardKind = 'D' | 'R' | 'K' | 'Q';

export interface CardText {
  kind: CardKind;
  number: number;
  id: string;
  title: string;
  status: string;
  body: string;
}

type Column = 'decisions' | 'roadmap';

const HEADING = /^###\s+([DRKQ])-(\d+):\s*((?:.*\S)?)\s*$/s;
const STATUS = /^Status:\s*(.*?)\.?$/s;

const OLD_WORDS: Array<[RegExp, string]> = [
  [/^in progress\b/i, 'Running'],
  [/^(next|planned)\b/i, 'Ready'],
];

export const dateOf = (day: Date) => `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;

const newStatus = (status: string) => OLD_WORDS.reduce((s, [word, now]) => s.replace(word, now), status);

export function readCard(text: string): CardText | null {
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((l) => l.trim());
  const heading = HEADING.exec(lines[first] ?? '');
  if (!heading) return null;
  const rest = lines.slice(first + 1);
  const next = rest.findIndex((l) => l.trim());
  const status = STATUS.exec(rest[next]?.trim() ?? '');
  return {
    kind: heading[1] as CardKind,
    number: Number(heading[2]),
    id: `${heading[1]}-${heading[2]}`,
    title: heading[3]!,
    status: newStatus(status?.[1] ?? ''),
    body: rest.slice(status ? next + 1 : 0).join('\n').trim(),
  };
}

export interface DocSection {
  id: string;
  text: string;
  pos: number;
  failed: boolean;
  authorId?: number;
  openedBy?: number;
  words?: Word[];
  removedBy?: number;
  openerRemoved?: true;
}

export interface Word {
  id: number;
  authorId: number;
  text: string;
}

export interface Card extends DocSection {
  kind: CardKind | null;
  number: number | null;
  cardId: string;
  title: string;
  status: string;
  body: string;
  after: string[];
  waits?: Waits;
  owner?: number;
  assignee?: number;
  reviews: Review[];
}

export type Verdict = 'review_required' | 'approved' | 'changes_requested';

export interface Review {
  who: number;
  name: string;
  verdict: Verdict;
  note: string;
  answer?: 'accepted' | 'declined';
  line: string;
}

export function parseCard(section: DocSection): Card {
  const card = readCard(section.text);
  const body = card ? card.body : section.text.trim();
  return {
    ...section,
    kind: card?.kind ?? null,
    number: card?.number ?? null,
    cardId: card?.id ?? '',
    title: card ? card.title : (section.text.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '') ?? ''),
    status: card?.status ?? '',
    body,
    after: AFTER.exec(body)?.[1]?.match(/\b[RKQ]-\d+\b/g) ?? [],
    reviews: [],
  };
}

/** Lines that coding agents left in cards, which nothing reads any more (D-426). */
const AGENT_LINE = /^(Checked: (\d{4}-\d{2}-\d{2}, (clear|duplicate|conflict)( \S+)*, text [\da-f]{8}\.|2026-1[12]-\d{2}\. (2026-11-\d{2}: )?[Rr]ead\b)|Session: ([\da-f-]{36}|[\w-]{43})$|Overlap with ([RKQ]-\d+|#\d+): (wait|stack|fold)$)/;

function withoutLines(body: string, line: RegExp) {
  const kept: string[] = [];
  let closing = false;
  for (const l of body.split('\n')) {
    if (line.test(l.trim())) closing = true;
    else if (!closing || l.trim() || kept.at(-1)?.trim()) {
      kept.push(l);
      closing = false;
    }
  }
  return kept.join('\n').trim();
}

export const withoutAgentLines = (body: string) => withoutLines(body, AGENT_LINE);

/** Lines from when only a card's opener could mark it ready (D-427). */
const ASKED = /^Asked: \d{4}-\d{2}-\d{2}\. @\S+ asks its owner to mark it ready\.$/;

export const withoutAsks = (body: string) => withoutLines(body, ASKED);

const ASSIGNEE = /^Assignee: @(\S+)$/;

export const withAssignee = (body: string, username: string | null) =>
  [username === null ? '' : `Assignee: @${username}`, withoutLines(body, ASSIGNEE)].filter(Boolean).join('\n\n');

function assigneeOf(body: string, ids: Map<string, number>) {
  for (const line of body.split('\n')) {
    const name = ASSIGNEE.exec(line.trim())?.[1];
    if (name) return ids.get(name) ?? ids.get(name.replace(/\.$/, ''));
  }
}

export const cardKey = (id: string) => id.replace(/-0+(?=\d)/, '-');

export const AFTER = /^After:(.*)$/m;

export interface Waits {
  on: string[];
  dropped: string[];
  loop: string[];
}

const finished = (card?: Card) => !!card && /^(Done|Fixed)\b/.test(card.status);

function withWaits(cards: Card[]): Card[] {
  const byKey = new Map(cards.filter((c) => c.cardId).map((c) => [cardKey(c.cardId), c]));
  const open = (card: Card) => card.after.filter((id) => !finished(byKey.get(cardKey(id))));
  return cards.map((card) => {
    const on = card.cardId ? open(card) : [];
    if (!on.length) return card;
    const dropped = on.filter((id) => byKey.get(cardKey(id))?.status.startsWith('Dropped'));
    const self = cardKey(card.cardId);
    const seen = new Set<string>();
    const walk = (key: string, path: string[]): string[] | undefined => {
      if (key === self && path.length) return [...path, key];
      if (seen.has(key) || !byKey.has(key)) return;
      seen.add(key);
      for (const next of open(byKey.get(key)!)) {
        const found = walk(cardKey(next), [...path, key]);
        if (found) return found;
      }
    };
    const loop = walk(self, []) ?? [];
    return { ...card, waits: { on, dropped, loop: loop.map((k) => byKey.get(k)?.cardId ?? k) } };
  });
}

export interface Opened {
  revision: DocRevisionDTO;
  content: DocContent | null;
}

export const sectionOf = ({ revision, content }: Opened): DocSection => ({
  id: revision.section,
  text: content?.text ?? '',
  pos: content?.pos ?? revision.createdAt,
  failed: !content,
  authorId: revision.authorId,
});

export function cardSections(rows: Opened[]): DocSection[] {
  const bySection = new Map<string, Opened[]>();
  for (const row of rows) if (row.revision.section !== 'title') (bySection.get(row.revision.section) ?? bySection.set(row.revision.section, []).get(row.revision.section)!).push(row);
  return [...bySection.values()]
    .map((list) => {
      const newest = list.at(-1)!;
      const wordOf = new Map(list.map((row) => [row.revision.authorId, row]));
      return {
        ...sectionOf([...list].reverse().find((row) => !row.content?.removed) ?? newest),
        openedBy: list[0]!.content?.opened ? list[0]!.revision.authorId : undefined,
        words: [...wordOf.values()]
          .sort((a, b) => b.revision.id - a.revision.id)
          .flatMap(({ revision, content }) => (content && !content.removed ? [{ id: revision.id, authorId: revision.authorId, text: content.text }] : [])),
        ...(newest.content?.removed && { removedBy: newest.revision.authorId }),
        ...(wordOf.get(list[0]!.revision.authorId)?.content?.removed && { openerRemoved: true as const }),
      };
    })
    .sort((a, b) => a.pos - b.pos);
}

export function cardOf(section: DocSection, members: number[], usernames: Record<number, string>): Card | null {
  const owner = section.openedBy !== undefined && members.includes(section.openedBy) ? section.openedBy : undefined;
  if (owner === undefined ? section.removedBy !== undefined : section.openerRemoved) return null;
  const card = parseCard(section);
  if (!card.kind) return { ...card, owner };
  const ids = new Map(Object.entries(usernames).map(([id, name]) => [name, Number(id)]));
  const reviews = reviewsOf(section.text, section.words, ids);
  const body = withReviews(card.body, reviews.map((r) => r.line));
  const text = body === card.body ? card.text : cardText(card.cardId, card.title, card.status, body);
  return { ...card, owner, assignee: assigneeOf(body, ids), reviews, body, text };
}

export function savedBy(section: DocSection, text: string, authorId: number): DocSection {
  const words = section.words && [{ id: (section.words[0]?.id ?? 0) + 1, authorId, text }, ...section.words.filter((w) => w.authorId !== authorId)];
  return { ...section, text, authorId, words };
}

export const cardsOf = (sections: DocSection[], members: number[], usernames: Record<number, string>) => withWaits(sections.flatMap((s) => cardOf(s, members, usernames) ?? []));

export function usernamesOf(members: number[], users: Record<number, Pick<UserDTO, 'username'>>, me: Pick<UserDTO, 'id' | 'username'> | null) {
  const all = me ? { ...users, [me.id]: me } : users;
  return Object.fromEntries(members.flatMap((id) => (all[id] ? [[id, all[id].username]] : [])));
}

const VERDICTS: Record<string, Verdict> = { 'Review required': 'review_required', Approved: 'approved', 'Changes requested': 'changes_requested' };
export const REVIEW = /^Review: @(\S+) (Review required|Approved|Changes requested)\b(.*?)( (Accepted|Declined) \d{4}-\d{2}-\d{2}\.)?$/;

interface Line {
  verdict: Verdict;
  base: string;
  note: string;
  answer?: string;
  suffix: string;
}

function reviewLines(text: string) {
  const found = new Map<string, Line>();
  for (const l of text.split('\n')) {
    const m = REVIEW.exec(l.trim());
    const note = (/: (.*?)\.?$/.exec(m?.[3] ?? '')?.[1] ?? '').trim();
    if (m && !found.has(m[1]!) && (note || m[2] !== 'Changes requested')) found.set(m[1]!, { verdict: VERDICTS[m[2]!]!, base: `Review: @${m[1]} ${m[2]}${m[3]}`, note, answer: m[5], suffix: m[4] ?? '' });
  }
  return found;
}

export function keepReviews(text: string, lines: string[]) {
  const typed = text.split('\n');
  if (typed.filter((l) => REVIEW.test(l.trim())).map((l) => l.trim()).join('\n') === lines.join('\n')) return text;
  const rest = typed.filter((l) => !REVIEW.test(l.trim()));
  const at = rest.findIndex((l) => STATUS.test(l)) + 1;
  return (lines.length ? [...rest.slice(0, at), '', ...lines, '', ...rest.slice(at)] : rest).join('\n').replace(/\n{3,}/g, '\n\n');
}

export const withReviews = (body: string, lines: string[]) =>
  [lines.join('\n'), body.split('\n').filter((l) => !REVIEW.test(l.trim())).join('\n').trim()].filter(Boolean).join('\n\n');

function reviewsOf(text: string, words: Word[] | undefined, ids: Map<string, number>): Review[] {
  return [...reviewLines(text)].flatMap(([name, line]): Review[] => {
    const who = ids.get(name);
    if (who === undefined) return [];
    const { verdict, base, note, suffix } = line;
    if (verdict === 'review_required') return [{ who, name, verdict, note, line: base }];
    const own = words && reviewLines(words.find((w) => w.authorId === who)?.text ?? '').get(name);
    if (words && own?.base !== base) return [];
    const answer = verdict === 'changes_requested' ? (line.answer?.toLowerCase() as Review['answer']) : undefined;
    return [{ who, name, verdict, note, ...(answer && { answer }), line: answer ? base + suffix : base }];
  });
}

export const laneOf = (status: string) => GROUPS.roadmap[groupOf('roadmap', status)]!.key!;

export const WAITING = 'Waiting for a decision';
export const WAITS = 'Waiting for ';

export type Lane = 'ready' | 'running' | 'review' | 'open' | 'done';

const GROUPS: Record<Column, Array<{ statuses: string[]; key?: Lane }>> = {
  decisions: [
    { statuses: ['Proposed'] },
    { statuses: ['Accepted'] },
    { statuses: ['Superseded'] },
  ],
  roadmap: [
    { key: 'ready', statuses: ['Ready'] },
    { key: 'running', statuses: ['Running', WAITS] },
    { key: 'review', statuses: ['In review'] },
    { key: 'open', statuses: ['Idea', 'Open'] },
    { key: 'done', statuses: ['Done', 'Fixed', 'Dropped'] },
  ],
};

export function groupOf(column: Column, status: string): number {
  const found = GROUPS[column].findIndex((g) => g.statuses.some((s) => status.toLowerCase().startsWith(s.toLowerCase())));
  return found >= 0 ? found : column === 'decisions' ? 0 : 3;
}

export const cardText = (id: string, title: string, status: string, body: string) =>
  `### ${id}: ${title}\n\nStatus: ${status}.\n\n${body.replace(/^\s*Status:[^\n]*\n*/, '')}`;

export const COPY_MARK = 'This file is a copy of the';

const SECTIONS = ['Running', 'Ready', 'Ideas', 'Known issues', 'Open questions', 'Dropped', 'Done'];
const BY_STATUS: Array<[RegExp, string]> = [
  [/^(running|in review|waiting)/i, 'Running'],
  [/^ready/i, 'Ready'],
  [/^dropped/i, 'Dropped'],
  [/^(done|fixed)/i, 'Done'],
];
const BY_KIND = { D: 'Ideas', R: 'Ideas', K: 'Known issues', Q: 'Open questions' };
const headingOf = (c: CardText) => BY_STATUS.find(([re]) => re.test(c.status))?.[1] ?? BY_KIND[c.kind];

const byId = (a: CardText, b: CardText) => 'DRKQ'.indexOf(a.kind) - 'DRKQ'.indexOf(b.kind) || a.number - b.number;

function doneTable(cards: CardText[]): string {
  const rows = cards.map((c) => {
    const prs = c.status.match(/#\d+/g);
    return { c, first: prs ? Number(prs[0].slice(1)) : Infinity, where: prs ? prs.join(', ') : c.status };
  });
  rows.sort((a, b) => a.first - b.first || byId(a.c, b.c));
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  return ['| Work | Where |', '| --- | --- |', ...rows.map((r) => `| ${cell(`${r.c.id}: ${r.c.title}`)} | ${cell(r.where)} |`)].join('\n');
}

export function copyOf(column: Column, texts: string[]): string {
  const cards = texts
    .flatMap((t) => {
      const card = readCard(t);
      return card ? [{ ...card, text: t.trim() }] : [];
    })
    .sort(byId);
  const superseded = (c: CardText) => /^superseded/i.test(c.status);
  const sections: Array<[string, typeof cards]> =
    column === 'decisions'
      ? [['', cards.filter((c) => !superseded(c))], ['Superseded', cards.filter(superseded)]]
      : SECTIONS.map((name) => [name, cards.filter((c) => headingOf(c) === name)]);
  const name = column === 'decisions' ? 'Decisions' : 'Roadmap';
  const blocks = [`# ${name}`, `${COPY_MARK} ${name} column of the project's board in WebChat. The board is the real one: change an entry there, since nothing updates this file.`];
  for (const [heading, list] of sections) {
    if (!list.length) continue;
    if (heading) blocks.push(`## ${heading}`);
    blocks.push(...(heading === 'Done' ? [doneTable(list)] : list.map((c) => c.text)));
  }
  return blocks.join('\n\n') + '\n';
}
