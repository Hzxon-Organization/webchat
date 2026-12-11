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
import { changeMarks } from '../diff';
import { addDraft, boardCards, createBoard, sectionHistory } from '../docs';
import type { ChatMessage } from '../e2ee/keyring';
import { actions, senderName, store, useAppState, type State } from '../store';
import { Banner } from '../ui/Banner';
import { Collapsible } from '../ui/Collapsible';
import { Select } from '../ui/Select';
import { formatSince } from './format';
import { CheckSummary } from './CheckSummary';
import { Markdown } from './Markdown';

/** Why a change cannot go on: its card changed or went since the agent drafted it. */
type Stale = { by: string; at: number } | 'deleted';

/** The teams the user and the agent are both in: a new card goes on one of their boards. */
const sharedTeams = (projects: State['projects'], meId: number | undefined, agentId: number) =>
  Object.values(projects).filter((p) => meId !== undefined && p.memberIds.includes(meId) && p.memberIds.includes(agentId));

/** The team whose board a draft goes on with no pick: its card's for a change, else the one the question was about, else the only one shared. */
function boardOf(draft: CardDraftDTO, thread: Thread, shared: Array<{ id: number }>, docs: State['docs'], conversations: State['conversations']) {
  if (draft.replaces) return conversations[docs[draft.replaces.doc]?.conversationId ?? 0]?.projectId ?? null;
  const named = threadProject(thread, docs, conversations);
  return named !== undefined && shared.some((p) => p.id === named) ? named : shared.length === 1 ? shared[0]!.id : null;
}

/** Puts a draft on its team's board as the user, and notes it in the conversation. One that cannot go on now keeps waiting. */
async function putOn(thread: Thread, message: ChatMessage, draft: CardDraftDTO, projectId: number) {
  const { docs, conversations } = store.get();
  const column = columnOf(draft.kind);
  const id = await addDraft(boardDocs(docs, conversations, projectId)[column] ?? (await createBoard(projectId, column)), draft);
  if (id !== null) await noteAdded(thread.conversationId, thread.root, message.clientId!, id);
}

/**
 * One press for an answer's waiting drafts, in the agent's order, so a split's contract card goes on
 * before the card that waits for it (R-111). One that cannot go on now keeps waiting, and its own
 * draft says why.
 */
export function AddDrafts({ thread, agentId, items }: { thread: Thread; agentId: number; items: Array<{ message: ChatMessage; draft: CardDraftDTO }> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function addAll() {
    setBusy(true);
    setError('');
    try {
      for (const { message, draft } of items) {
        const { projects, docs, conversations, me } = store.get();
        const projectId = boardOf(draft, thread, sharedTeams(projects, me?.id, agentId), docs, conversations);
        if (projectId !== null) await putOn(thread, message, draft, projectId);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      void syncNow();
    }
  }

  return (
    <div className="agents-draft-actions">
      <button type="button" className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => void addAll()}>
        {items.length === 2 ? 'Put both on the board' : `Put all ${items.length} on the board`}
      </button>
      {error && <Banner status="error" title={error} />}
    </div>
  );
}

export function AgentDraft({
  message,
  draft,
  thread,
  agentId,
  inForm,
  grouped,
}: {
  message: ChatMessage;
  draft: CardDraftDTO;
  thread: Thread;
  agentId: number;
  /** In the new card form, whose Done is the one way the draft goes on, or both would add it (R-071). */
  inForm?: boolean;
  /** One button under the answer puts this draft on with the others, so its own steps back (R-111). */
  grouped?: boolean;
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
  const shared = useMemo(() => sharedTeams(projects, meId, agentId), [projects, meId, agentId]);
  const [picked, setPicked] = useState<number | null>(null);
  const board = boardOf(draft, thread, shared, docs, conversations);
  const projectId = change ? board : (picked ?? board);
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
  // The new text once, with what the change adds, rewrites and removes marked sentence by sentence (R-108).
  const body = useMemo(() => (current ? changeMarks(current.body, draft.body) : draft.body), [current?.body, draft.body]);
  // A card or decision the board no longer has is left out; a pull request or a file the page cannot look up stays (R-041, D-208).
  const related = (draft.related ?? []).filter((r) => r.id.startsWith('#') || isCodePath(r.id) || cards?.some((c) => c.cardId === r.id));
  // A split's second card goes on only after its contract card, the newest of that title, whose number its After line names (R-048).
  const contract = draft.after && cards ? contractOf(cards, draft.after) : undefined;

  async function add() {
    if (projectId === null) return;
    setBusy(true);
    setError('');
    try {
      await putOn(thread, message, draft, projectId);
      // Added, or changed since the page last looked: the next load says how.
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
  const marked = (changed: boolean) => (current && changed ? 'agents-changed' : undefined);

  return (
    <div className="agents-draft">
      <p className="agents-draft-head">{change ? `A change to ${change.card}` : `A new ${kind} for the board`}</p>
      <strong className={marked(current?.title !== draft.title)}>
        {change ? `${change.card}: ${draft.title}` : draft.title}
      </strong>
      {/* The owner decides from the agent's words above; the text is for the run that builds it (R-111). */}
      <Collapsible trigger={change ? 'The new text, with its changes marked' : 'The text'} defaultIsOpen={inForm}>
        {draft.status && <p className={marked(current?.status !== draft.status)}>Status: {draft.status}.</p>}
        <Markdown text={body} />
        {change && current && (
          <Collapsible trigger={`${change.card} as it is now`}>
            <strong>
              {change.card}: {current.title}
            </strong>
            <Markdown text={current.body} />
          </Collapsible>
        )}
      </Collapsible>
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
            className={grouped ? 'btn btn-secondary' : 'btn btn-primary'}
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
