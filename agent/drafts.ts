import { isCodePath, LIMITS, verdictOf, type CardDraftDTO } from '../shared/types.ts';
import { type Conversation } from './conversations.ts';
import { dateOf, sourcesLine } from '../shared/board.ts';

export const line = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function checkedOf(raw: Record<string, unknown> | undefined) {
  const s = (raw?.sources ?? {}) as Record<string, unknown>;
  const commit = typeof s.commit === 'string' ? s.commit : undefined;
  return sourcesLine({ commit, files: strings(s.files), decisions: strings(s.decisions), cards: strings(s.cards), pulls: strings(s.pulls) }, LIMITS.checkedLength);
}

export const clip = (value: unknown, max: number) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const at = head.lastIndexOf('\n') > 0 ? head.lastIndexOf('\n') : head.lastIndexOf(' ');
  return `${(at > 0 ? head.slice(0, at) : head.slice(0, max - 1)).trimEnd()}…`;
};

export function parts(text: string, max: number = LIMITS.messageLength) {
  const out: string[] = [];
  let rest = text.trim() || '(No answer.)';
  while (rest.length > max) {
    const cut = rest.lastIndexOf('\n', max - 1) + 1;
    if (cut > max / 2) {
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
      continue;
    }
    const code = rest.charCodeAt(max - 1);
    const at = code >= 0xd800 && code <= 0xdbff ? max - 1 : max;
    out.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  return [...out, rest];
}

export const MAX_DRAFTS = 20;

export const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

export const codePaths = (raw: unknown) =>
  (Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [])
    .flatMap((d) => (Array.isArray(d?.related) ? d.related : []).map((r) => line(r?.id, 120)).filter(isCodePath))
    .slice(0, MAX_DRAFTS * LIMITS.relatedPerDraft);

export const formDrafts = (drafts: CardDraftDTO[], kind: CardDraftDTO['kind']) => drafts.filter((d) => !d.replaces && d.kind === kind).slice(0, 1);

export function draftsOf(raw: unknown, seen: NonNullable<Conversation['seen']>, held: Set<string>) {
  const drafts: CardDraftDTO[] = [];
  for (const r of Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : []) {
    const draft = draftOf(r, seen, held);
    if (!draft) continue;
    const after = line(r?.after, LIMITS.docTitleLength);
    drafts.push(!draft.replaces && after && drafts.some((d) => !d.replaces && d.kind !== 'D' && d.title === after) ? { ...draft, after } : draft);
  }
  return drafts;
}

const statusOf = (kind: CardDraftDTO['kind'], asked: unknown) =>
  asked === 'Done' || asked === 'Dropped' ? `${asked} on ${dateOf(new Date())}` : asked === 'Open' ? (kind === 'R' ? 'Idea' : 'Open') : undefined;

export function draftOf(raw: Record<string, unknown> | undefined, seen: NonNullable<Conversation['seen']>, held: Set<string>): CardDraftDTO | undefined {
  const title = line(raw?.title, LIMITS.docTitleLength);
  const asked = raw?.kind === 'idea' ? 'R' : raw?.kind === 'issue' ? 'K' : raw?.kind === 'decision' ? 'D' : undefined;
  if (!raw || !asked || !title || typeof raw.body !== 'string') return;
  const replaced = typeof raw.replaces === 'string' ? raw.replaces.trim() : '';
  const card = Object.hasOwn(seen, replaced) ? seen[replaced] : undefined;
  const kind = card ? (replaced[0] as CardDraftDTO['kind']) : asked;
  const body = clip(raw.body, LIMITS.docSectionLength);
  const status = card && kind !== 'D' ? statusOf(kind, raw.status) : undefined;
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
    ...(status && { status }),
    ...(checked && { checked }),
    ...(verdict && { verdict }),
    ...(related.length && { related: related.slice(0, LIMITS.relatedPerDraft) }),
  };
}
