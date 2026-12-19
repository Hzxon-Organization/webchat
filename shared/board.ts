import type { DocContent } from './e2ee.js';
import { isCodePath, type CheckVerdict, type DocRevisionDTO, type UserDTO } from './types.js';
import { cardKey, CHOICE } from './overlap.js';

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

export const newStatus = (status: string) => OLD_WORDS.reduce((s, [word, now]) => s.replace(word, now), status);

function parts(text: string) {
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((l) => l.trim());
  if (first < 0) return null;
  let rest = lines.slice(first + 1);
  const next = rest.findIndex((l) => l.trim());
  let end = rest.findIndex((l, i) => i > next && !l.trim());
  if (end < 0) end = rest.length;
  const status = STATUS.exec(next < 0 ? '' : rest.slice(next, end).map((l) => l.trim()).join(' '));
  if (status) rest = rest.slice(end);
  return { heading: lines[first], status: status?.[1] ?? '', body: rest.join('\n').trim() };
}

export function readCard(text: string): CardText | null {
  const card = parts(text);
  const heading = card && HEADING.exec(card.heading);
  if (!card || !heading) return null;
  return { kind: heading[1] as CardKind, number: Number(heading[2]), id: `${heading[1]}-${heading[2]}`, title: heading[3], status: newStatus(card.status), body: card.body };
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
  check?: Check;
  after: string[];
  waits?: Waits;
  owner?: number;
  written: string;
  setBy?: number;
  refused?: Refused;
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

export interface Refused {
  status: string | null;
  by: number;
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
    check: card ? readCheck(card.title, body) : undefined,
    after: AFTER.exec(body)?.[1]?.match(/\b[RKQ]-\d+\b/g) ?? [],
    written: section.text,
    reviews: [],
  };
}

export const CHECKED = /^Checked:(.*)$/m;

export const ASKED = /^Asked: \d{4}-\d{2}-\d{2}\. @\S+ asks its owner to mark it ready\.$/gm;

export const SESSION = /^Session: ([\w-]{1,64})$/m;

export interface Check {
  verdict: CheckVerdict;
  related: string[];
  holds: boolean;
  day: string;
  detail: string;
}

const CHECK_LINE = /^(\d{4}-\d{2}-\d{2}), (clear|duplicate|conflict)((?: [\w@.\/#-]{1,120})*), text ([0-9a-f]{8})\.(.*)$/;
export function checkBlock({ check }: Pick<Card, 'check'>) {
  if (!check?.holds) return 'No agent’s check read this card as it is. Ask your agent to check it again.';
  if (check.verdict === 'duplicate' && check.related.length && check.related.every(isCodePath))
    return `The check found the code already does it, in ${check.related.join(', ')}. Mark it Done, or change it to say what is missing and check it again.`;
  if (check.verdict !== 'clear')
    return check.verdict === 'conflict'
      ? `The check found it goes against ${check.related.join(', ')}. Change it, or have your agent write into it what it changes, then check it again.`
      : `The check found it repeats ${check.related.join(', ')}. Change it or the card it names, then check it again.`;
}

export function checkHash(title: string, body: string) {
  const marks = [CHECKED, REVIEW, SESSION, new RegExp(ASKED.source), CHOICE];
  const lines = body.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !marks.some((m) => m.test(l)));
  let hash = 0x811c9dc5;
  for (const c of [title.trim(), ...lines].join('\n')) hash = Math.imul(hash ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, '0');
}

function readCheck(title: string, body: string): Check | undefined {
  const m = CHECK_LINE.exec(CHECKED.exec(body)?.[1]?.trim() ?? '');
  if (!m) return;
  return { verdict: m[2] as CheckVerdict, related: m[3]!.trim().split(' ').filter(Boolean), holds: m[4] === checkHash(title, body), day: m[1]!, detail: m[5]!.trim() };
}
export interface CheckSources {
  commit?: string;
  files: string[];
  decisions: string[];
  cards: string[];
  pulls: string[];
}

const SOURCES = [
  ['files', 'Code'],
  ['decisions', 'Decisions'],
  ['cards', 'Cards'],
  ['pulls', 'Pull requests'],
] as const;
const LABELS = SOURCES.map(([, label]) => label).join('|');
const SEGMENT = new RegExp(`(Code at ([0-9a-f]{7,40})|${LABELS}): (.*?)\\.(?= (?:${LABELS})\\b|$)`, 'y');

export function sourcesLine(sources: CheckSources, max: number) {
  const lists = SOURCES.map(([key]) => sources[key].map((s) => s.replace(/[\s,]+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '')).filter(Boolean));
  const cut = lists.map(() => 0);
  const commit = /^[0-9a-f]{7,40}$/.test(sources.commit ?? '') ? ` at ${sources.commit!.slice(0, 7)}` : '';
  const text = () =>
    SOURCES.flatMap(([, label], i) => {
      const items = cut[i] ? [...lists[i]!, `${cut[i]} more`] : lists[i]!;
      return items.length ? [`${label}${i === 0 ? commit : ''}: ${items.join(', ')}.`] : [];
    }).join(' ');
  while (text().length > max) {
    const i = lists.reduce((longest, list, j) => (list.length > lists[longest]!.length ? j : longest), 0);
    if (!lists[i]!.length) break;
    lists[i]!.pop();
    cut[i]!++;
  }
  return text().slice(0, max) || 'Nothing to read: no other cards, decisions, code or open pull requests.';
}

export function readSources(text: string) {
  const groups: { label: string; items: string[] }[] = [];
  SEGMENT.lastIndex = 0;
  for (let m; (m = SEGMENT.exec(text)); SEGMENT.lastIndex += 1) {
    groups.push({ label: m[2] ? `Code at ${m[2]}` : m[1]!, items: m[3]!.split(', ') });
    if (SEGMENT.lastIndex === text.length) return groups;
  }
}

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
  const parsed = parseCard(section);
  const card = { ...parsed, owner, reviews: parsed.kind ? reviewsOf(section.text, section.words, owner, usernames) : [] };
  if (owner === undefined || !section.words) return card;
  const seen = card.reviews.flatMap((r) => (r.verdict === 'review_required' ? [] : [readCard(section.words!.find((w) => w.authorId === r.who)!.text)?.status ?? '']));
  const stands = standing(section.words, owner, seen);
  const refused = section.removedBy !== undefined ? { status: null, by: section.removedBy } : stands.refused;
  const body = withReviews(card.body, card.reviews.map((r) => r.line));
  const text = body !== card.body ? cardText(card.cardId, card.title, stands.status, body) : refused ? withStatus(card.text, stands.status) : card.text;
  return { ...card, status: stands.status, setBy: stands.by, refused, body, text };
}

export const cardsOf = (sections: DocSection[], members: number[], usernames: Record<number, string>) => withWaits(sections.flatMap((s) => cardOf(s, members, usernames) ?? []));

export function usernamesOf(members: number[], users: Record<number, Pick<UserDTO, 'username' | 'agentOwner'>>, me: Pick<UserDTO, 'id' | 'username' | 'agentOwner'> | null) {
  const all = me ? { ...users, [me.id]: me } : users;
  return Object.fromEntries(members.flatMap((id) => (all[id] && all[id].agentOwner === null ? [[id, all[id].username]] : [])));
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

export function reviewsOf(text: string, words: Word[] | undefined, owner: number | undefined, usernames: Record<number, string>): Review[] {
  const ids = new Map(Object.entries(usernames).map(([id, name]) => [name, Number(id)]));
  const review = (name: string, r: Line, answered: boolean): Review => ({
    who: ids.get(name)!,
    name,
    verdict: r.verdict,
    note: r.note,
    ...(answered && r.answer && { answer: r.answer.toLowerCase() as Review['answer'] }),
    line: answered ? r.base + r.suffix : r.base,
  });
  const newest = reviewLines(text);
  if (owner === undefined || !words) return [...newest].flatMap(([name, r]) => (ids.has(name) ? [review(name, r, true)] : []));
  const own = words.find((w) => w.authorId === owner);
  const owners = reviewLines(own?.text ?? '');
  const counted = new Map<string, Review>();
  for (const [name, id] of ids) {
    const word = words.find((w) => w.authorId === id);
    const r = word && reviewLines(word.text).get(name);
    const repeated = owners.get(name);
    if (!r || r.verdict === 'review_required') continue;
    if (repeated?.base === r.base) counted.set(name, review(name, { ...r, answer: repeated.answer, suffix: repeated.suffix }, r.verdict === 'changes_requested'));
    else if (own && word!.id > own.id) counted.set(name, review(name, r, false));
  }
  const names = [...new Set([...newest.keys(), ...counted.keys()])];
  return names.flatMap((name) => {
    const r = newest.get(name);
    return counted.get(name) ?? (ids.has(name) && r?.verdict === 'review_required' ? [review(name, r, false)] : []);
  });
}

const MERGED = /^(Done|Fixed) in \S*#\d+/;

export const laneOf = (status: string) => GROUPS.roadmap[groupOf('roadmap', status)]!.key!;

export function standing(words: Word[], owner?: number, seen: string[] = []): { status: string; by?: number; refused?: Refused } {
  const statusOf = (word: Word) => readCard(word.text)?.status ?? '';
  const own = words.find((w) => w.authorId === owner);
  const passed = !!own && laneOf(statusOf(own)) !== 'open';
  const stands = (word: Word) => {
    const status = statusOf(word);
    const lane = laneOf(status);
    if (owner === undefined || lane === 'open') return true;
    if (lane === 'done') return word.authorId === owner || (passed && MERGED.test(status));
    if (seen.length && word.authorId !== owner) return passed && lane === 'review' && seen.includes(status);
    return passed;
  };
  const word = words.find(stands);
  const status = word ? statusOf(word) : 'Open';
  const newest = words[0];
  return { status, by: word?.authorId, ...(newest && statusOf(newest) !== status && { refused: { status: statusOf(newest), by: newest.authorId } }) };
}

export const WAITING = 'Waiting for a decision';
export const WAITS = 'Waiting for ';

export type Lane = 'ready' | 'running' | 'review' | 'open' | 'done';

export const GROUPS: Record<Column, Array<{ name: string; statuses: string[]; folded?: true; lane?: true; key?: Lane }>> = {
  decisions: [
    { name: 'Proposed', statuses: ['Proposed'] },
    { name: 'Accepted', statuses: ['Accepted'] },
    { name: 'Superseded', statuses: ['Superseded'], folded: true },
  ],
  roadmap: [
    { key: 'ready', name: 'Ready', statuses: ['Ready'], lane: true },
    { key: 'running', name: 'Running', statuses: ['Running', WAITS], lane: true },
    { key: 'review', name: 'In review', statuses: ['In review'], lane: true },
    { key: 'open', name: 'Open', statuses: ['Idea', 'Open'] },
    { key: 'done', name: 'Done', statuses: ['Done', 'Fixed', 'Dropped'], folded: true },
  ],
};

export function groupOf(column: Column, status: string): number {
  const found = GROUPS[column].findIndex((g) => g.statuses.some((s) => status.toLowerCase().startsWith(s.toLowerCase())));
  return found >= 0 ? found : column === 'decisions' ? 0 : 3;
}

export function withStatus(text: string, status: string): string {
  const lines = text.split('\n');
  const heading = lines.findIndex((l) => l.trim() !== '');
  const next = lines.findIndex((l, i) => i > heading && l.trim() !== '');
  const line = `Status: ${status}.`;
  if (next >= 0 && STATUS.test(lines[next]!)) lines[next] = line;
  else lines.splice(heading + 1, 0, '', line);
  return lines.join('\n');
}

export const cardText = (id: string, title: string, status: string, body: string) =>
  `### ${id}: ${title}\n\nStatus: ${status}.\n\n${body.replace(/^\s*Status:[^\n]*\n*/, '')}`;

export const COPY_MARK = 'This file is a copy of the';

const COPIES = {
  decisions: {
    name: 'Decisions',
    how: 'a new decision as a file under `docs/decisions/`, or a change to one as `docs/decisions/D-12.md`. Find an entry by its number, such as D-021.',
  },
  roadmap: {
    name: 'Roadmap',
    how: 'a new entry as a file under `docs/roadmap/`, named by a short name such as `new-bark-banner.md`, or a change to one as `docs/roadmap/K-12.md`.',
  },
};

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
  const { name, how } = COPIES[column];
  const blocks = [`# ${name}`, `${COPY_MARK} ${name} column of the project's board in WebChat. The board in WebChat is the real one: change an entry there, and the owner's agent rewrites this file to match. Nobody edits this file by hand. To suggest a change from the code, a pull request proposes ${how}`];
  for (const [heading, list] of sections) {
    if (!list.length) continue;
    if (heading) blocks.push(`## ${heading}`);
    blocks.push(...(heading === 'Done' ? [doneTable(list)] : list.map((c) => c.text)));
  }
  return blocks.join('\n\n') + '\n';
}

export function proposalOf(path: string, markdown: string): { kind: CardKind; id?: string; title: string; status?: string; body: string } | null {
  const card = /(^|\/)README\.md$/i.test(path) ? null : parts(markdown);
  const heading = card && /^###\s+(?:([DRKQ])(?:-(\d+))?:\s*)?(.*?)\s*$/.exec(card.heading);
  if (!card || !heading) return null;
  const [, kind, digits, title] = heading;
  return {
    kind: (kind ?? (path.startsWith('docs/decisions/') ? 'D' : 'R')) as CardKind,
    ...(digits && { id: `${kind}-${digits}` }),
    title,
    ...(card.status && { status: newStatus(card.status) }),
    body: card.body,
  };
}
