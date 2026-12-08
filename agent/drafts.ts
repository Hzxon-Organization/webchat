import { isCodePath, LIMITS, verdictOf, type CardDraftDTO } from '../shared/types.ts';
import { type Conversation } from './conversations.ts';
import { sourcesLine } from '../shared/board.ts';

/** A value the model gave, as one line of at most `max` characters, or '' when it is no text. */
/** A value as one line of at most `max` characters, or '' when it is no string. */
export const line = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * What an answer's check read, as the one line a card keeps: its sources grouped as `sourcesLine`
 * writes them, else the words of a harness that answered in the older `checked` form.
 */
export function checkedOf(raw: Record<string, unknown> | undefined) {
  const s = raw?.sources as Record<string, unknown> | undefined;
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => line(x, 200)).filter(Boolean) : []);
  if (s && typeof s === 'object') return sourcesLine({ commit: line(s.commit, 40), files: list(s.files), decisions: list(s.decisions), cards: list(s.cards), pulls: list(s.pulls) }, LIMITS.checkedLength);
  return line(raw?.checked, LIMITS.checkedLength);
}

/** A value cut to at most `max` characters at the last line break that fits, else the last space, ending in "…" when cut, or '' when it is no string (K-5). */
export const clip = (value: unknown, max: number) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const at = head.lastIndexOf('\n') > 0 ? head.lastIndexOf('\n') : head.lastIndexOf(' ');
  return `${(at > 0 ? head.slice(0, at) : head.slice(0, max - 1)).trimEnd()}…`;
};

/** The strings in a value the model gave as a list, or none. */
export const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

/** The files of the code that drafts in a turn's answer name as related, for the agent to look up (D-208). */
export const codePaths = (raw: unknown) =>
  (Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : []).flatMap((d) => (Array.isArray(d?.related) ? d.related : []).map((r) => line(r?.id, 120)).filter(isCodePath)).slice(0, 20);

/** What the new card form takes of a turn's drafts: at most one new card of the kind it asked for (R-071). */
export const formDrafts = (drafts: CardDraftDTO[], kind: CardDraftDTO['kind']) => drafts.filter((d) => !d.replaces && d.kind === kind).slice(0, 1);

/** The drafts in a turn's answer that have the right shape, as `draftOf` reads each. */
export function draftsOf(raw: unknown, seen: NonNullable<Conversation['seen']>, held: Set<string>) {
  const drafts: CardDraftDTO[] = [];
  for (const r of Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : []) {
    const draft = draftOf(r, seen, held);
    if (!draft) continue;
    // A split's second card names a new card drafted before it, whose number it waits for (R-048).
    const after = line(r?.after, LIMITS.docTitleLength);
    drafts.push(!draft.replaces && after && drafts.some((d) => !d.replaces && d.kind !== 'D' && d.title === after) ? { ...draft, after } : draft);
  }
  return drafts;
}

/**
 * A draft in a turn's answer, if it has the right shape (D-104). A change names a card or decision
 * the brief held, with the hash of its text there; a draft naming another becomes a new one. It
 * keeps only related ids the brief held: cards, decisions and open pull requests (D-116), and files
 * the default branch holds (D-208).
 */
export function draftOf(raw: Record<string, unknown> | undefined, seen: NonNullable<Conversation['seen']>, held: Set<string>): CardDraftDTO | undefined {
  const title = line(raw?.title, LIMITS.docTitleLength);
  const asked = raw?.kind === 'idea' ? 'R' : raw?.kind === 'issue' ? 'K' : raw?.kind === 'decision' ? 'D' : undefined;
  if (!raw || !asked || !title || typeof raw.body !== 'string') return;
  const replaced = typeof raw.replaces === 'string' ? raw.replaces.trim() : '';
  const card = seen[replaced];
  // A change keeps its card's own kind.
  const kind = card ? (replaced[0] as CardDraftDTO['kind']) : asked;
  // A card's limit, not a message's: each draft is a message of its own, sized for a full card.
  const body = raw.body.trim().slice(0, LIMITS.docSectionLength);
  const checked = checkedOf(raw);
  const related = (Array.isArray(raw.related) ? raw.related : []).flatMap((r) => {
    const id = line(r?.id, 120);
    return held.has(id) && (r.kind === 'duplicate' || r.kind === 'conflict') ? [{ id, kind: r.kind as 'duplicate' | 'conflict', why: line(r.why, LIMITS.relatedWhyLength) }] : [];
  });
  const verdict = verdictOf(raw.verdict, related.length);
  return {
    kind,
    title,
    body,
    ...(card && { replaces: { card: replaced, doc: card.doc, section: card.section, seen: card.hash } }),
    ...(checked && { checked }),
    ...(verdict && { verdict }),
    ...(related.length && { related: related.slice(0, LIMITS.relatedPerDraft) }),
  };
}
