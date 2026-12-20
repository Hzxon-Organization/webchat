import { useEffect, useMemo, useState } from 'react';
import type { Card } from '../../../shared/board';
import { textHash } from '../../../shared/e2ee';
import { isCodePath, relatedWords, type CardDraftDTO } from '../../../shared/types';
import { agentTeams, draftsAhead, threadProject, type Thread } from '../agents';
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

type Stale = { by: string; at: number } | 'deleted';

function boardOf(draft: CardDraftDTO, thread: Thread, shared: Array<{ id: number }>, docs: State['docs'], conversations: State['conversations']) {
  if (draft.replaces) return conversations[docs[draft.replaces.doc]?.conversationId ?? 0]?.projectId ?? null;
  const named = threadProject(thread, docs, conversations);
  return named !== undefined && shared.some((p) => p.id === named) ? named : shared.length === 1 ? shared[0]!.id : null;
}

async function putOn(thread: Thread, message: ChatMessage, draft: CardDraftDTO, projectId: number) {
  const { docs, conversations } = store.get();
  const column = columnOf(draft.kind);
  const id = await addDraft(boardDocs(docs, conversations, projectId)[column] ?? (await createBoard(projectId, column)), draft);
  if (id !== null) await noteAdded(thread.conversationId, thread.root, message.clientId!, id);
}

export function AddDrafts({ thread, agentId, items }: { thread: Thread; agentId: number; items: Array<{ message: ChatMessage; draft: CardDraftDTO }> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function addAll() {
    setBusy(true);
    setError('');
    try {
      for (const { message, draft } of items) {
        const { projects, docs, conversations, me } = store.get();
        const projectId = boardOf(draft, thread, agentTeams(projects, me?.id, [agentId]), docs, conversations);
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
  inForm?: boolean;
  grouped?: boolean;
}) {
  const projects = useAppState((s) => s.projects);
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const boardOpen = useAppState((s) => s.boardOpen);
  const change = draft.replaces;
  const added = thread.added[message.clientId ?? ''];
  const shared = useMemo(() => agentTeams(projects, meId, [agentId]), [projects, meId, agentId]);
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

  const needed = COLUMNS.filter(
    (c) =>
      c === column ||
      draft.related?.some((r) => (r.id.startsWith('D-') ? 'decisions' : 'roadmap') === c && !r.id.startsWith('#') && !isCodePath(r.id)),
  );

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
  const body = useMemo(() => (current ? changeMarks(current.body, draft.body) : draft.body), [current?.body, draft.body]);
  const related = (draft.related ?? []).filter((r) => r.id.startsWith('#') || isCodePath(r.id) || cards?.some((c) => c.cardId === r.id));
  const contract = draft.after && cards ? contractOf(cards, draft.after) : undefined;

  async function add() {
    if (projectId === null) return;
    setBusy(true);
    setError('');
    try {
      await putOn(thread, message, draft, projectId);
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
  const request = thread.messages[0]!.run;
  const foundIn = message.run?.kind === 'draft' && request?.kind === 'request' ? request.card : undefined;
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
      <p className="agents-draft-head">
        {change ? `A change to ${change.card}` : foundIn ? `Found during ${foundIn}: a new ${kind} for the board` : `A new ${kind} for the board`}
      </p>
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
