// The text of a board card and of the repository files that copy the board (R-040, D-117). A card
// is Markdown in the form of this repository's docs: a "### K-12: Title" heading, a "Status:" line,
// then the body (D-082). It also holds how every page reads a card's owner, status and reviews from
// each member's word, so the agent's copy shows what the page shows. The module imports only types
// and shared/overlap.ts, which imports only types, so the page, the agent and the tests load it.
import type { DocContent } from './e2ee.js';
import { isCodePath, type CheckVerdict, type DocRevisionDTO, type UserDTO } from './types.js';
import { cardKey, CHOICE } from './overlap.js';

export type CardKind = 'D' | 'R' | 'K' | 'Q';

export interface CardText {
  kind: CardKind;
  number: number;
  /** The kind and number as written, since code and commits cite `R-005` with its zeros. */
  id: string;
  title: string;
  /** The status line without "Status:" and its final period, such as "Accepted 2026-11-04", in today's words (`newStatus`). */
  status: string;
  /** What is under the heading and the status line. */
  body: string;
}

type Column = 'decisions' | 'roadmap';

// No lazy group comes before \s*$: on a long run of spaces that ends in another character, that
// backtracks quadratically. STATUS reads lines parts() trimmed, and the s flag keeps a stray \r or
// line separator from failing a match, which would backtrack too.
const HEADING = /^###\s+([DRKQ])-(\d+):\s*((?:.*\S)?)\s*$/s;
const STATUS = /^Status:\s*(.*?)\.?$/s;

/** The words from before Ready and Running (the board-lanes decision), as each status reads them. */
const OLD_WORDS: Array<[RegExp, string]> = [
  [/^in progress\b/i, 'Running'],
  [/^(next|planned)\b/i, 'Ready'],
];

/** A status in today's words: an old leading word becomes Running or Ready, and the rest of the line stays. */
export const newStatus = (status: string) => OLD_WORDS.reduce((s, [word, now]) => s.replace(word, now), status);

/** The first non-empty line, the status line under it if there is one, and the rest as the body. */
function parts(text: string) {
  // A file checked out on Windows has \r\n.
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((l) => l.trim());
  if (first < 0) return null;
  let rest = lines.slice(first + 1);
  const next = rest.findIndex((l) => l.trim());
  // A status wraps over lines in a file, so it is the whole first paragraph.
  let end = rest.findIndex((l, i) => i > next && !l.trim());
  if (end < 0) end = rest.length;
  const status = STATUS.exec(next < 0 ? '' : rest.slice(next, end).map((l) => l.trim()).join(' '));
  if (status) rest = rest.slice(end);
  return { heading: lines[first], status: status?.[1] ?? '', body: rest.join('\n').trim() };
}

/** A card's parts, or null for a text with no "### K-12: Title" heading as its first line. */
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
  /** Its revision did not decrypt, or its signature did not check. */
  failed: boolean;
  /** Who wrote its newest revision, for the brief that marks teammates' text (D-105). */
  authorId?: number;
  /** Who wrote its first revision, when that revision says `addCard` opened it: the card's owner. */
  openedBy?: number;
  /** Each member's newest revision of it that opens and is no removal, newest first. */
  words?: Word[];
  /** Who removed it, when its newest revision is a removal; `cardOf` says whether that stands. */
  removedBy?: number;
  /** The author of its first revision removed it and wrote nothing since, whatever others wrote after. */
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
  /** The id as its heading writes it, such as "R-005", or '' without one. */
  cardId: string;
  title: string;
  /** The status line without "Status:" and its final period, such as "Accepted 2026-11-04". */
  status: string;
  /** What is under the heading and the status line. */
  body: string;
  /** What an agent's check left on its Checked line, or none for a card never checked (R-041, the check-binding decision). */
  check?: Check;
  /** The cards its "After:" line names, which must be Done or Fixed before it runs (R-048). */
  after: string[];
  /** From `cardsOf`, for a card whose `after` names one that is not Done or Fixed: those cards, the dropped ones among them, and a loop of After lines through it. */
  waits?: Waits;
  /** The member who opened it, while they are still in the project (the board-lanes decision). */
  owner?: number;
  /**
   * The text as its newest revision wrote it, which a brief hashes as the agent reads it (D-105).
   * `text` is the text that stands: on a refused card, with the status that stands.
   */
  written: string;
  /** For a card with an owner: who wrote the status that stands (`standing`). */
  setBy?: number;
  refused?: Refused;
  /** Its reviews as they stand (`reviewsOf`), one per reviewer, in the order the card lists them. */
  reviews: Review[];
}

/** A review's verdict, in the words of the pull request tags (`PullTags.tsx`). */
export type Verdict = 'review_required' | 'approved' | 'changes_requested';

/** A reviewer's line on a card: `Review: @dan Changes requested 2026-11-13: the empty state is missing.` */
export interface Review {
  who: number;
  name: string;
  verdict: Verdict;
  /** What a requested change asks for. */
  note: string;
  /** The owner's answer to a requested change. */
  answer?: 'accepted' | 'declined';
  /** The line as it stands, with the owner's answer. */
  line: string;
}

/** What a member wrote on a card with an owner that only its owner may: a status, or the card's removal (`status` null). */
export interface Refused {
  status: string | null;
  by: number;
}

/** Reads a card's kind, number, title and status from its heading and the status line under it, as `readCard` does. */
export function parseCard(section: DocSection): Card {
  const card = readCard(section.text);
  const body = card ? card.body : section.text.trim();
  return {
    ...section,
    kind: card?.kind ?? null,
    number: card?.number ?? null,
    cardId: card?.id ?? '',
    // A section without a card heading is titled by its first line, bare of Markdown heading marks.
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

/** A member's ask that the owner mark the card ready, which marking it ready removes. */
export const ASKED = /^Asked: \d{4}-\d{2}-\d{2}\. @\S+ asks its owner to mark it ready\.$/gm;

/** The session a card was drafted in, which only its owner's pane opens (R-071). */
export const SESSION = /^Session: ([\w-]{1,64})$/m;

/** A card's Checked line: `Checked: 2026-12-02, conflict D-5 #12, text 1a2b3c4d. Read the board.` */
export interface Check {
  verdict: CheckVerdict;
  /** The cards, decisions, pull requests and files of the code the check found it repeats or goes against. */
  related: string[];
  /** Whether the card's text is still the text the check read: any edit clears a check. */
  holds: boolean;
  /** The day it was checked, as YYYY-MM-DD, and what the check read, in the agent's words. */
  day: string;
  detail: string;
}

const CHECK_LINE = /^(\d{4}-\d{2}-\d{2}), (clear|duplicate|conflict)((?: [\w@.\/#-]{1,120})*), text ([0-9a-f]{8})\.(.*)$/;
/**
 * Why a card may not go on the board, be taken or run, or undefined once a check that holds says
 * clear (R-089). Only a new check lifts it. The server cannot read a card, so the page and the agent
 * hold this, each for what it does.
 */
export function checkBlock({ check }: Pick<Card, 'check'>) {
  if (!check?.holds) return 'No agent’s check read this card as it is. Ask your agent to check it again.';
  // A card the code already does is one to mark Done, not to change (D-208).
  if (check.verdict === 'duplicate' && check.related.length && check.related.every(isCodePath))
    return `The check found the code already does it, in ${check.related.join(', ')}. Mark it Done, or change it to say what is missing and check it again.`;
  if (check.verdict !== 'clear')
    return `The check found it ${check.verdict === 'conflict' ? 'goes against' : 'repeats'} ${check.related.join(', ')}. Change it or ${check.related.every(isCodePath) ? 'the code' : 'the card it names'}, then check it again.`;
}

/**
 * The hash a Checked line names, of the title and the body's non-blank lines bar the marks. It
 * only tells an edited card from the one checked: anyone may rewrite a card (D-148), so it guards
 * against mistakes, not people, and FNV-1a keeps `parseCard` synchronous.
 */
export function checkHash(title: string, body: string) {
  // Lines a page writes without anyone changing what a card asks: the check's own, reviews, the session it came from,
  // an ask to mark it ready and an overlap choice, so neither blocks a card the check cleared (R-089).
  const marks = [CHECKED, REVIEW, SESSION, new RegExp(ASKED.source), CHOICE];
  const lines = body.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !marks.some((m) => m.test(l)));
  let hash = 0x811c9dc5;
  for (const c of [title.trim(), ...lines].join('\n')) hash = Math.imul(hash ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, '0');
}

/** The check a card's Checked line records, or none when it has no line in that form. */
function readCheck(title: string, body: string): Check | undefined {
  const m = CHECK_LINE.exec(CHECKED.exec(body)?.[1]?.trim() ?? '');
  if (!m) return;
  return { verdict: m[2] as CheckVerdict, related: m[3]!.trim().split(' ').filter(Boolean), holds: m[4] === checkHash(title, body), day: m[1]!, detail: m[5]!.trim() };
}
/** What a check read, by source, as the agent's answer gives it. */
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

/** The line of a check whose sources name nothing, which counts only when its brief held nothing to read (D-175). */
export const NOTHING_READ = 'Nothing to read: no other cards, decisions, code or open pull requests.';

/**
 * A check's sources as the one line its card keeps: "Code at bb6e0c3: a.ts, b.ts. Decisions: D-1."
 * Items lose commas and dots at their ends, so `readSources` splits them back. Past `max`, the
 * longest list gives up its last items for "N more".
 */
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
  return text().slice(0, max) || NOTHING_READ;
}

/** The groups of a line `sourcesLine` wrote, or none for the agent's own words from before it. */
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
  /** The cards of the loop from this one back to it, such as [K-1, K-2, K-1], or none. */
  loop: string[];
}

const finished = (card?: Card) => !!card && /^(Done|Fixed)\b/.test(card.status);

/**
 * Each card with the cards it waits for (R-048). The server cannot read a
 * card, so every page and the agent hold this gate from the board as it stands. A card named that
 * the board lacks waits too, so a typo shows on the face rather than letting the card run.
 */
function withWaits(cards: Card[]): Card[] {
  const byKey = new Map(cards.filter((c) => c.cardId).map((c) => [cardKey(c.cardId), c]));
  const open = (card: Card) => card.after.filter((id) => !finished(byKey.get(cardKey(id))));
  return cards.map((card) => {
    const on = card.cardId ? open(card) : [];
    if (!on.length) return card;
    const dropped = on.filter((id) => byKey.get(cardKey(id))?.status.startsWith('Dropped'));
    // A depth-first walk over the open After edges that returns the way back to this card, if there is one.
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

/** A revision with what it holds, or null when it does not open. */
export interface Opened {
  revision: DocRevisionDTO;
  content: DocContent | null;
}

/** A section as one of its revisions gives it. */
export const sectionOf = ({ revision, content }: Opened): DocSection => ({
  id: revision.section,
  text: content?.text ?? '',
  // A section that does not open keeps its place among the others by when it was written.
  pos: content?.pos ?? revision.createdAt,
  failed: !content,
  authorId: revision.authorId,
});

/**
 * A board doc's cards from the rows `GET /docs/:id/words` gives, in id order: each section's oldest
 * revision and each author's newest (the board-lanes decision). The newest gives the card, the
 * oldest its opener when it says `opened`, and each author's newest their word. A section whose
 * newest revision removes it keeps who removed it and shows its newest other revision, since only
 * `cardOf`, which knows the owner, can tell whether the removal stands (the card-owner decision).
 */
export function cardSections(rows: Opened[]): DocSection[] {
  const bySection = new Map<string, Opened[]>();
  for (const row of rows) if (row.revision.section !== 'title') (bySection.get(row.revision.section) ?? bySection.set(row.revision.section, []).get(row.revision.section)!).push(row);
  return [...bySection.values()]
    .map((list) => {
      const newest = list.at(-1)!;
      // Rows come in id order, so each author's last row is their word, not the oldest row the list also holds.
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

/**
 * A card with its owner, the member who opened it while they are still among `members`, the status
 * and reviews that stand, or null when it was removed by its owner, or by anyone when it has none.
 * `text` and `body` hold the status and reviews that stand, so every page writes from them.
 * `usernames` names the members who are people, whom review lines name.
 */
export function cardOf(section: DocSection, members: number[], usernames: Record<number, string>): Card | null {
  const owner = section.openedBy !== undefined && members.includes(section.openedBy) ? section.openedBy : undefined;
  // An owner's removal stands whatever anyone saved after it, or a changed client could bring the card back.
  if (owner === undefined ? section.removedBy !== undefined : section.openerRemoved) return null;
  const parsed = parseCard(section);
  const card = { ...parsed, owner, reviews: parsed.kind ? reviewsOf(section.text, section.words, owner, usernames) : [] };
  // Only the Roadmap's cards come with words.
  if (owner === undefined || !section.words) return card;
  // The statuses the words that hold a verdict say, which is what its reviewer saw.
  const seen = card.reviews.flatMap((r) => (r.verdict === 'review_required' ? [] : [readCard(section.words!.find((w) => w.authorId === r.who)!.text)?.status ?? '']));
  const stands = standing(section.words, owner, seen);
  const refused = section.removedBy !== undefined ? { status: null, by: section.removedBy } : stands.refused;
  const body = withReviews(card.body, card.reviews.map((r) => r.line));
  // Rewritten only when the review lines differ from those that stand, so a card nobody reviewed keeps its text as written.
  const text = body !== card.body ? cardText(card.cardId, card.title, stands.status, body) : refused ? withStatus(card.text, stands.status) : card.text;
  return { ...card, status: stands.status, setBy: stands.by, refused, body, text };
}

/** A board doc's cards from its sections, without the ones whose removal stands. */
export const cardsOf = (sections: DocSection[], members: number[], usernames: Record<number, string>) => withWaits(sections.flatMap((s) => cardOf(s, members, usernames) ?? []));

/** The usernames of a project's members who are people, by id: an agent reviews nothing. The store's `users` leave out `me`. */
export function usernamesOf(members: number[], users: Record<number, Pick<UserDTO, 'username' | 'agentOwner'>>, me: Pick<UserDTO, 'id' | 'username' | 'agentOwner'> | null) {
  const all = me ? { ...users, [me.id]: me } : users;
  return Object.fromEntries(members.flatMap((id) => (all[id] && all[id].agentOwner === null ? [[id, all[id].username]] : [])));
}

const VERDICTS: Record<string, Verdict> = { 'Review required': 'review_required', Approved: 'approved', 'Changes requested': 'changes_requested' };
// The owner's answer ends the line, so a reviewer's note never holds one that counts.
const REVIEW = /^Review: @(\S+) (Review required|Approved|Changes requested)\b(.*?)( (Accepted|Declined) \d{4}-\d{2}-\d{2}\.)?$/;

/** A review line as written: `base` without the answer, and the answer's word and `suffix`. */
interface Line {
  verdict: Verdict;
  base: string;
  note: string;
  answer?: string;
  suffix: string;
}

/** A text's review lines, the first per username. */
function reviewLines(text: string) {
  const found = new Map<string, Line>();
  for (const l of text.split('\n')) {
    const m = REVIEW.exec(l.trim());
    const note = (/: (.*?)\.?$/.exec(m?.[3] ?? '')?.[1] ?? '').trim();
    // A change counts only with what to change, which Run again sends the agent.
    if (m && !found.has(m[1]!) && (note || m[2] !== 'Changes requested')) found.set(m[1]!, { verdict: VERDICTS[m[2]!]!, base: `Review: @${m[1]} ${m[2]}${m[3]}`, note, answer: m[5], suffix: m[4] ?? '' });
  }
  return found;
}

/**
 * A card's text as typed, with these review lines under its status line in place of the typed ones:
 * only the buttons change a review, so a hand edit or an old draft neither drops nor revives one.
 */
export function keepReviews(text: string, lines: string[]) {
  const typed = text.split('\n');
  if (typed.filter((l) => REVIEW.test(l.trim())).map((l) => l.trim()).join('\n') === lines.join('\n')) return text;
  const rest = typed.filter((l) => !REVIEW.test(l.trim()));
  const at = rest.findIndex((l) => STATUS.test(l)) + 1;
  return (lines.length ? [...rest.slice(0, at), '', ...lines, '', ...rest.slice(at)] : rest).join('\n').replace(/\n{3,}/g, '\n\n');
}

/** A card body with these review lines on top, in place of the ones it had. */
export const withReviews = (body: string, lines: string[]) =>
  [lines.join('\n'), body.split('\n').filter((l) => !REVIEW.test(l.trim())).join('\n').trim()].filter(Boolean).join('\n\n');

/**
 * A card's reviews as every page reads them (the card-review decision). A request, `Review required`,
 * is read from the newest text and not checked. A verdict counts only when its reviewer's own word
 * holds it, and that word is newer than the owner's or the owner's word repeats the line: so nobody
 * writes a verdict for someone else, nobody deletes one, and an approval from before the owner ran
 * the card again, which drops it from the owner's word, stops counting. The owner's answer to a
 * requested change counts only from the owner's word. Only members who are people review. On a card
 * with no owner, everything is read from the newest text.
 */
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
    // With no word of the owner's, as when theirs does not open, nothing says which verdicts came after it.
    else if (own && word!.id > own.id) counted.set(name, review(name, r, false));
  }
  const names = [...new Set([...newest.keys(), ...counted.keys()])];
  return names.flatMap((name) => {
    const r = newest.get(name);
    return counted.get(name) ?? (ids.has(name) && r?.verdict === 'review_required' ? [review(name, r, false)] : []);
  });
}

/** A merge's status, which its run's page writes for any member (D-118); a page cannot check the merge. */
const MERGED = /^(Done|Fixed) in \S*#\d+/;

/** The Roadmap's lane a status puts a card in. */
export const laneOf = (status: string) => GROUPS.roadmap[groupOf('roadmap', status)]!.key!;

/**
 * The status a card shows, from each member's word on it, newest first (the card-owner decision).
 * The server cannot read a card, so every page holds the owner's gates: a card with an owner shows
 * the newest word whose author may set its status. Any member may set Open; Ready, Running and In
 * review stand once the owner's own word left Open; Done only from the owner, or as a merge once it
 * left Open. With no owner the newest word stands. Words are not history: a Ready the owner gave
 * stands until the owner takes it back. While a verdict stands, a word of anyone else's stands, but
 * for Open and a merge, only with an In review status that a verdict's word says: only the owner,
 * whose Run again or Mark ready drops the verdicts, moves the card on from the work its reviewers
 * saw (the card-review decision). `seen` holds the statuses of the words that hold a verdict.
 */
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
  // Only an owner's word that does not open, when no other stands, leaves none.
  const status = word ? statusOf(word) : 'Open';
  const newest = words[0];
  return { status, by: word?.authorId, ...(newest && statusOf(newest) !== status && { refused: { status: statusOf(newest), by: newest.authorId } }) };
}

/** The status of a card whose run waits for a decision nobody foresaw, so teammates see why it is held (R-042). */
export const WAITING = 'Waiting for a decision';
/** What every waiting status starts with: for a decision, or for another card whose files a run needs (R-049). */
export const WAITS = 'Waiting for ';

/** The groups a column shows, in order. A folded group opens on a click. */
/** A Roadmap group's fixed key, which code compares; its name is only what the board shows. */
export type Lane = 'ready' | 'running' | 'review' | 'open' | 'done';

export const GROUPS: Record<Column, Array<{ name: string; statuses: string[]; folded?: true; lane?: true; key?: Lane }>> = {
  decisions: [
    { name: 'Proposed', statuses: ['Proposed'] },
    { name: 'Accepted', statuses: ['Accepted'] },
    { name: 'Superseded', statuses: ['Superseded'], folded: true },
  ],
  // Ready, Running and In review are the lanes, side by side; Open stays fourth, where a status
  // outside the list goes.
  roadmap: [
    { key: 'ready', name: 'Ready', statuses: ['Ready'], lane: true },
    { key: 'running', name: 'Running', statuses: ['Running', WAITS], lane: true },
    // A run that ended in a draft pull request waits here for its owner to review and merge it.
    { key: 'review', name: 'In review', statuses: ['In review'], lane: true },
    { key: 'open', name: 'Open', statuses: ['Idea', 'Open'] },
    { key: 'done', name: 'Done', statuses: ['Done', 'Fixed', 'Dropped'], folded: true },
  ],
};

/** The group a status belongs to. A status outside the list goes with the open items. */
export function groupOf(column: Column, status: string): number {
  const found = GROUPS[column].findIndex((g) => g.statuses.some((s) => status.toLowerCase().startsWith(s.toLowerCase())));
  return found >= 0 ? found : column === 'decisions' ? 0 : 3;
}

/** The card's text with this status line under its heading, replacing the one it has. */
export function withStatus(text: string, status: string): string {
  const lines = text.split('\n');
  const heading = lines.findIndex((l) => l.trim() !== '');
  const next = lines.findIndex((l, i) => i > heading && l.trim() !== '');
  const line = `Status: ${status}.`;
  if (next >= 0 && STATUS.test(lines[next]!)) lines[next] = line;
  else lines.splice(heading + 1, 0, '', line);
  return lines.join('\n');
}

/**
 * A card's text: the heading with its id and title, the status line, then what is under them. A
 * status line the body starts with goes, as an agent's draft may write one: the card would show
 * both, and a run moves only the first (K-1 in #170).
 */
export const cardText = (id: string, title: string, status: string, body: string) =>
  `### ${id}: ${title}\n\nStatus: ${status}.\n\n${body.replace(/^\s*Status:[^\n]*\n*/, '')}`;

/** What every copy says after its title, so the agent and a check can tell a copy from a file written by hand. */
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
// A decision typed into the roadmap goes with the ideas, so the copy never drops a card.
const BY_KIND = { D: 'Ideas', R: 'Ideas', K: 'Known issues', Q: 'Open questions' };
const headingOf = (c: CardText) => BY_STATUS.find(([re]) => re.test(c.status))?.[1] ?? BY_KIND[c.kind];

/** Ids order by kind, as the roadmap lists them, then by number. */
const byId = (a: CardText, b: CardText) => 'DRKQ'.indexOf(a.kind) - 'DRKQ'.indexOf(b.kind) || a.number - b.number;

/** Done cards are one row each, as in this repository's roadmap: git history keeps the rest. */
function doneTable(cards: CardText[]): string {
  const rows = cards.map((c) => {
    const prs = c.status.match(/#\d+/g);
    return { c, first: prs ? Number(prs[0].slice(1)) : Infinity, where: prs ? prs.join(', ') : c.status };
  });
  rows.sort((a, b) => a.first - b.first || byId(a.c, b.c));
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  return ['| Work | Where |', '| --- | --- |', ...rows.map((r) => `| ${cell(`${r.c.id}: ${r.c.title}`)} | ${cell(r.where)} |`)].join('\n');
}

/**
 * The repository file for a column, rebuilt whole from the texts of its cards, since nobody edits
 * it by hand. A text that is no card is left out.
 */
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

/**
 * A pull request's file under docs/roadmap/ or docs/decisions/ as a card proposal. A heading with
 * an id, `### K-12: Title`, changes that card. One without, `### K: Title` or `### Title`, asks for
 * a new card, which the board numbers (D-116).
 */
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
