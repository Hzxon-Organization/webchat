// A card a coding agent drafted in its answer (R-035, D-104). It stays in the conversation until
// its owner adds it. Their page then writes it to the board as them: a new card with the next free
// number of its kind, taken under its column's lock when they press the button (D-116), or the
// change to the card it replaces, but only while that card says what the agent saw. Above the
// button stand the cards, decisions and pull requests the agent's check found it repeats or goes
// against, and the card it writes carries the check's line (R-041). A proposal's draft can be
// dismissed instead, by a note in the same chat, so it waits on none of the owner's devices.
import { useEffect, useMemo, useState } from 'react';
import type { Card } from '../../../shared/board';
import { textHash } from '../../../shared/e2ee';
import { isCodePath, relatedWords, type CardDraftDTO } from '../../../shared/types';
import { draftsAhead, threadProject, type Thread } from '../agents';
import { boardDocs, columnOf, COLUMNS, contractOf, idOf, KIND_NAMES } from '../board';
import { noteAdded, noteDismissed, syncNow, tellAgent } from '../chat';
import { addDraft, boardCards, createBoard, sectionHistory } from '../docs';
import type { ChatMessage } from '../e2ee/keyring';
import { actions, senderName, useAppState } from '../store';
import { Banner } from '../ui/Banner';
import { Select } from '../ui/Select';
import { formatSince } from './format';
import { CheckSummary } from './CheckSummary';
import { Markdown } from './Markdown';

/** A text's paragraphs, split at blank lines outside code fences, so a block of code stays whole. */
function paragraphsOf(text: string) {
  const out: string[] = [];
  let current: string[] = [];
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && !line.trim()) {
      if (current.length) out.push(current.join('\n').trim());
      current = [];
    } else current.push(line);
  }
  if (current.length) out.push(current.join('\n').trim());
  return out.filter(Boolean);
}

/** Why a change cannot go on: its card changed or went since the agent drafted it. */
type Stale = { by: string; at: number } | 'deleted';

export function AgentDraft({
  message,
  draft,
  thread,
  agentId,
  inForm,
}: {
  message: ChatMessage;
  draft: CardDraftDTO;
  thread: Thread;
  agentId: number;
  /** In the new card form, whose Done is the one way the draft goes on, or both would add it (R-071). */
  inForm?: boolean;
}) {
  const projects = useAppState((s) => s.projects);
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  // On the board's peek the board is open already (R-047).
  const boardOpen = useAppState((s) => s.boardOpen);
  const change = draft.replaces;
  const added = thread.added[message.clientId ?? ''];
  // A new card goes to the board the question was about, else one the agent shares with the user;
  // a change, to its card's board.
  const shared = useMemo(
    () =>
      Object.values(projects).filter(
        (p) => meId !== undefined && p.memberIds.includes(meId) && p.memberIds.includes(agentId),
      ),
    [projects, meId, agentId],
  );
  const [picked, setPicked] = useState<number | null>(null);
  const named = threadProject(thread, docs, conversations);
  const board =
    named !== undefined && shared.some((p) => p.id === named) ? named : shared.length === 1 ? shared[0]!.id : null;
  const projectId = change
    ? (conversations[docs[change.doc]?.conversationId ?? 0]?.projectId ?? null)
    : (picked ?? board);
  const [redone, setRedone] = useState(false);
  const column = columnOf(draft.kind);
  const columns = projectId === null ? {} : boardDocs(docs, conversations, projectId);
  const target = columns[column];
  const [cards, setCards] = useState<Card[] | null>(null);
  const [stale, setStale] = useState<Stale | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // The draft's column, and the other one only when a related id is there, so most drafts load one doc.
  const needed = COLUMNS.filter(
    (c) =>
      c === column ||
      draft.related?.some((r) => (r.id.startsWith('D-') ? 'decisions' : 'roadmap') === c && !r.id.startsWith('#') && !isCodePath(r.id)),
  );

  // The board as it is now, again whenever a column it reads changes, and whether a change's card
  // still says what the agent saw. A draft already added needs neither.
  useEffect(() => {
    if (added) return;
    let live = true;
    void (async () => {
      const fresh = (await Promise.all(needed.map(async (c) => (columns[c] ? boardCards(columns[c]!) : [])))).flat();
      const card = change && fresh.find((c) => c.id === change.section);
      let gone: Stale | null = null;
      if (change && !card) gone = 'deleted';
      else if (change && card && (await textHash(card.written.trim())) !== change.seen) {
        const [newest] = await sectionHistory(target!, card.id);
        const author = newest?.revision.authorId ?? null;
        gone = {
          by: author === meId ? 'You' : senderName(users, author, 'Someone'),
          at: newest?.revision.createdAt ?? Date.now(),
        };
      }
      if (!live) return;
      setCards(fresh);
      setStale(gone);
    })().catch(() => live && setCards([]));
    return () => {
      live = false;
    };
  }, [...needed.flatMap((c) => [columns[c]?.id, columns[c]?.version]), added]);

  const current = change ? cards?.find((c) => c.id === change.section) : undefined;
  // A card or decision the board no longer has is left out; a pull request or a file the page cannot look up stays (R-041, D-208).
  const related = (draft.related ?? []).filter((r) => r.id.startsWith('#') || isCodePath(r.id) || cards?.some((c) => c.cardId === r.id));
  // A split's second card goes on only after its contract card, the newest of that title, whose number its After line names (R-048).
  const contract = draft.after && cards ? contractOf(cards, draft.after) : undefined;

  async function add() {
    if (projectId === null) return;
    setBusy(true);
    setError('');
    try {
      const id = await addDraft(target ?? (await createBoard(projectId, column)), draft);
      // Changed since the page last looked: the next load says how.
      if (id === null) return void syncNow();
      await noteAdded(thread.conversationId, thread.root, message.clientId!, id);
      void syncNow();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function dismiss() {
    setBusy(true);
    setError('');
    try {
      await noteDismissed(thread.conversationId, thread.root, draft.title);
      void syncNow();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const kind = KIND_NAMES[draft.kind];
  // A number only once the board is known; drafts before it in the answer, for the same board, take the ones before it (K-1).
  const label = change
    ? `Update ${change.card}`
    : projectId === null || cards === null
      ? `Add as ${kind}`
      : `Add as ${kind} ${idOf(cards.map((c) => c.cardId), draft.kind, projectId === board ? draftsAhead(thread, message, draft.kind) : 0)}`;
  const dismissButton = thread.kind === 'proposal' && (
    <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void dismiss()}>
      Dismiss
    </button>
  );
  // What the change adds or rewrites, marked so a small edit shows.
  const now = new Set(paragraphsOf(current?.body ?? ''));
  const marked = (changed: boolean) => (change && changed ? 'agents-changed' : undefined);

  return (
    <div className="agents-draft">
      <p className="agents-draft-head">{change ? `A change to ${change.card}` : `A new ${kind} for the board`}</p>
      {change && current && (
        <>
          <p className="agents-draft-label">Now</p>
          <strong>
            {change.card}: {current.title}
          </strong>
          <Markdown text={current.body} />
          <p className="agents-draft-label">After</p>
        </>
      )}
      <strong className={marked(current?.title !== draft.title)}>
        {change ? `${change.card}: ${draft.title}` : draft.title}
      </strong>
      {draft.status && <p className={marked(current?.status !== draft.status)}>Status: {draft.status}.</p>}
      {paragraphsOf(draft.body).map((p, i) => (
        <div key={i} className={marked(!now.has(p))}>
          <Markdown text={p} />
        </div>
      ))}
      <CheckSummary verdict={draft.verdict} read={draft.checked} />
      {/* Nothing is blocked: the owner weighs what the check found (R-041). */}
      {!added && related.length > 0 && (
        <ul className="agents-related">
          {related.map((r) => (
            <li key={r.id} className={r.kind === 'conflict' ? 'agents-related-conflict' : undefined}>
              <strong>
                {relatedWords(r.kind, r.id)}{' '}
                {r.id.startsWith('#') && thread.repo ? (
                  <a
                    href={`https://github.com/${thread.repo}/pull/${r.id.slice(1)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {r.id}
                  </a>
                ) : (
                  r.id
                )}
              </strong>
              {r.why && `: ${r.why}`}
            </li>
          ))}
        </ul>
      )}
      {added ? (
        <p className="agents-draft-done">
          {change ? `Updated ${added}` : `Added as ${kind} ${added}`}.{' '}
          {projectId !== null && projectId !== boardOpen && (
            <button type="button" className="btn btn-ghost sm" onClick={() => actions.setBoardOpen(projectId)}>
              Open the board
            </button>
          )}
        </p>
      ) : thread.kind === 'proposal' && thread.state === 'ended' ? (
        <p className="agents-draft-done">Dismissed.</p>
      ) : change && stale ? (
        <>
          <Banner
            status="warning"
            title={
              stale === 'deleted'
                ? `${change.card} was deleted from the board after this draft.`
                : `${stale.by} changed ${change.card} after this draft, at ${formatSince(stale.at)}.`
            }
          />
          {thread.kind === 'question' && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={redone || thread.state === 'working' || thread.state === 'ended'}
              onClick={() => {
                setRedone(true);
                void tellAgent(
                  thread.conversationId,
                  thread.root,
                  'reply',
                  `${change.card} changed on the board since your draft. Draft the change again from what it says now.`,
                );
              }}
            >
              Ask it to redo this
            </button>
          )}
          {dismissButton && <div className="agents-draft-actions">{dismissButton}</div>}
        </>
      ) : inForm ? null : (
        <div className="agents-draft-actions">
          {!change && shared.length > 1 && (
            <Select
              label="Board"
              isLabelHidden
              placeholder="Pick a board"
              value={picked === null ? undefined : String(picked)}
              onChange={(v) => setPicked(Number(v))}
              options={shared.map((p) => ({ value: String(p.id), label: p.name }))}
            />
          )}
          {draft.after && !contract && (
            <Banner status="info" title={`This card waits for “${draft.after}”. Add that card first, so its number goes on this card’s After line.`} />
          )}
          {!change && draft.verdict !== 'clear' && (
            <Banner status="warning" title="Only a card the check cleared goes on the board. Change the draft with your agent until its check says clear." />
          )}
          {!change && shared.length === 0 && (
            <Banner status="warning" title="Add your agent to a team first, under the team’s people." />
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || cards === null || projectId === null || (!!change && !current) || (!!draft.after && !contract) || (!change && draft.verdict !== 'clear')}
            onClick={() => void add()}
          >
            {label}
          </button>
          {dismissButton}
        </div>
      )}
      {error && <Banner status="error" title={error} />}
    </div>
  );
}
