// One conversation with the user's coding agent, as the Coding agents pane shows it and, for a card's
// run, the card's peek beside the card (the card-run-in-peek decision, proposed in #259).
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { FILE_EXTENSIONS, FILE_TYPE_LIST, LIMITS, listsFiles, switchesSetup, takesControls, takesFiles, type RunRequest, type SessionEventDTO, type UserDTO } from '../../../shared/types';
import { answerDrafts, blockedBy, folderName, THREAD_STATE, threadProject, useAgentChat, WAKE, type Seat, type Thread } from '../agents';
import { KIND_NAMES } from '../board';
import { answerPermit, askClone, askFiles, askFix, cancelRun, discardMessage, loadSteps, retryMessage, saveDraft, tellAgent, tooLong } from '../chat';
import type { ChatMessage } from '../e2ee/keyring';
import { actions, useAppState } from '../store';
import { Banner } from '../ui/Banner';
import { IconButton } from '../ui/IconButton';
import { List, ListItem } from '../ui/List';
import styles from './Agents.module.css';
import { AttachmentChip, FileBubble, useAutoGrow, useDraft } from './ChatView';
import { formatAgo, formatTime } from './format';
import { AlertIcon, BotIcon, FolderIcon, PlusIcon, SendIcon, StopIcon } from './icons';
import { prepareFile, type Attachment } from '../files';
import { AddDrafts, AgentDraft } from './AgentDraft';
import { Markdown } from './Markdown';
import { DECISIONS, QuestionCard } from './AgentAsks';
import { RunAsk, RunPanel, RunStep } from './RunPanel';
import { Controls, MODE_WORDS, ShieldIcon, Summary, ThreadSetup, type Choice } from './SessionControls';
import { SessionSteps, stepLine } from './SessionSteps';

/** This tab's asks for each folder's files, by agent and folder, so a box asks at most once a minute (D-195). */
const fileAsks = new Map<string, { at: number; to: string[] }>();

/**
 * A folder's files and the harnesses' commands, as the agent last listed them for this tab, and
 * `want`, which asks for them again when the last ask is a minute old (D-195).
 */
export function useFileList(agent: UserDTO | undefined, where: { repo?: string; workspace?: string }) {
  const chat = useAgentChat(agent);
  const key = agent && (where.repo || where.workspace) && listsFiles(agent.protocol) ? `${agent.id} ${where.repo ?? ''} ${where.workspace ?? ''}` : undefined;
  // The answer to this folder's newest ask, which the answer to the next one replaces when it comes.
  const list = useAppState((s) => {
    const asked = key ? fileAsks.get(key)?.to : undefined;
    return asked?.length && chat ? s.messages[chat.id]?.findLast((m) => m.senderId === agent!.id && asked.includes(m.fileList?.to ?? ''))?.fileList : undefined;
  });
  const want = () => {
    const asks = key ? (fileAsks.get(key) ?? { at: 0, to: [] }) : undefined;
    if (!asks || Date.now() - asks.at < 60_000) return;
    fileAsks.set(key!, { ...asks, at: Date.now() });
    void askFiles(agent!.id, where).then((to) => asks.to.push(to));
  };
  return { files: list?.files, commands: list?.commands, want };
}

/** Paths that hold `query`, those whose name starts with it first. */
function matchFiles(files: string[], query: string) {
  const q = query.toLowerCase();
  const name = (f: string) => f.replace(/\/$/, '').split('/').pop()!.toLowerCase();
  const rank = (f: string) => (name(f).startsWith(q) ? 0 : f.toLowerCase().startsWith(q) ? 1 : 2);
  return files.filter((f) => f.toLowerCase().includes(q)).sort((a, b) => rank(a) - rank(b)).slice(0, 8);
}

/**
 * A message box that sends on Enter, as the chat's does, and grows with its text. While the agent
 * works, Send turns into Stop, and the text waits.
 */
/** The pill box's text field holds one line within this height: 22px of line and 10px of padding. */
const ONE_LINE = 40;

export function Box(props: {
  name: string;
  placeholder: string;
  canSend: boolean;
  onSend: (text: string, attachments: Attachment[]) => Promise<unknown>;
  /** Offers to attach photos and files, which only an agent with `AGENT_LEVEL.attaches` saves (R-092). */
  attach?: boolean;
  stop?: { stopping: boolean; onStop: () => void };
  /** The harness's own commands and skills, offered after a slash (R-072). */
  commands?: string[];
  /** The folder's files, offered after `@`, and what asks for them and the commands when either offer opens (D-195). */
  files?: string[];
  onWant?: () => void;
  /** The model button, between the text and the round button, in the pane's pill box. */
  model?: ReactNode;
  pill?: boolean;
}) {
  const { name, placeholder, onSend, stop, commands, files, onWant, model, pill, attach } = props;
  const [text, edit] = useDraft(name);
  const long = tooLong(text);
  const canSend = props.canSend && !long;
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [attached, setAttached] = useState<Attachment[]>([]);
  const [problem, setProblem] = useState<string>();
  async function add(picked: File[]) {
    const room = LIMITS.promptFiles - attached.length;
    const results = await Promise.allSettled(picked.slice(0, room).map(prepareFile));
    const refused = results.find((r) => r.status === 'rejected');
    setProblem(refused ? (refused.reason as Error).message : picked.length > room ? `A message carries at most ${LIMITS.promptFiles} files.` : undefined);
    setAttached((a) => [...a, ...results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))]);
  }
  useAutoGrow(input, text);
  // A prompt that needs a second line stacks over the controls and takes the box's whole width. It
  // stays so until the box is empty, since the wider text would fit one line again and flip back.
  const [tall, setTall] = useState(false);
  useLayoutEffect(() => {
    if (!text) setTall(false);
    else if (pill && !tall && input.current && input.current.scrollHeight > ONE_LINE) setTall(true);
  }, [text, pill, tall]);
  function send() {
    if (!text.trim() || !canSend) return;
    const sent = attached;
    edit('');
    setAttached([]);
    // Text that could not even be kept as an unsent message comes back into the box, and so do files that did not upload.
    onSend(text, sent).catch(() => {
      edit(text);
      setAttached(sent);
    });
  }
  // A slash and a word offer the commands that start with it, and `@` before the caret the files
  // that hold what follows it; a space ends either offer, and so does Escape until the text changes.
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [closed, setClosed] = useState<string>();
  const typed = /^\/([\w:.-]*)$/.exec(text)?.[1];
  const mention = typed === undefined ? /(?:^|\s)@(\S*)$/.exec(text.slice(0, caret))?.[1] : undefined;
  const asking = typed !== undefined || mention !== undefined;
  useEffect(() => void (asking && onWant?.()), [asking]);
  const sign = typed !== undefined ? '/' : '@';
  const offered = closed === text ? [] : typed !== undefined ? (commands ?? []).filter((c) => c.startsWith(typed)).slice(0, 6) : mention !== undefined ? matchFiles(files ?? [], mention) : [];
  function pick(offer: string) {
    setActive(0);
    if (sign === '/') return edit(`/${offer} `);
    // A folder stays open, so its files come next.
    const start = caret - mention!.length - 1;
    const put = offer.endsWith('/') ? `@${offer}` : `@${offer} `;
    edit(text.slice(0, start) + put + text.slice(caret));
    const at = start + put.length;
    setCaret(at);
    requestAnimationFrame(() => input.current?.setSelectionRange(at, at));
  }
  // The row picked, which typing moves back to the first.
  const current = Math.min(active, offered.length - 1);
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (offered.length && !event.nativeEvent.isComposing) {
      const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (move) setActive((current + move + offered.length) % offered.length);
      else if (event.key === 'Escape') setClosed(text);
      else if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) pick(offered[current]!);
      else return;
      return event.preventDefault();
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  }
  return (
    <>
    {offered.length > 0 && (
      <List isFlush>
        {offered.map((o, i) => (
          <ListItem key={o} label={sign + o} isSelected={i === current} onClick={() => pick(o)} />
        ))}
      </List>
    )}
    {problem && <Banner status="warning" title={problem} />}
    {long && <Banner status="warning" title={long} />}
    {attached.map((a, i) => (
      <AttachmentChip key={i} attachment={a} onRemove={() => setAttached(attached.filter((x) => x !== a))} />
    ))}
    <div className={pill ? `composer-row agents-pill${tall ? ' is-tall' : ''}` : 'composer-row'}>
      {attach && (
        <>
          <IconButton variant="ghost" size="sm" label="Attach photos or files" icon={<PlusIcon />} onClick={() => picker.current?.click()} />
          <input
            ref={picker}
            type="file"
            hidden
            multiple
            accept={[...FILE_EXTENSIONS, ...FILE_TYPE_LIST].join(',')}
            onChange={(e) => {
              void add([...(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
        </>
      )}
      <textarea
        ref={input}
        rows={1}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          edit(e.target.value);
          setCaret(e.target.selectionStart);
          setActive(0);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        onPaste={(e) => {
          // Text copied from an office app comes with a picture of itself; the text is what was meant.
          if (!attach || !e.clipboardData.files.length || e.clipboardData.types.includes('text/plain')) return;
          e.preventDefault();
          void add([...e.clipboardData.files]);
        }}
      />
      {model}
      {/* One round button: it stops a running turn while the box is empty, and sends otherwise (R-072). */}
      {pill ? (
        // The pill box's round button, in the text color, as the design draws it.
        stop && !text.trim() ? (
          <button type="button" className="agents-send" aria-label="Stop" title="Stop" disabled={stop.stopping} onClick={stop.onStop}>
            <StopIcon width={14} height={14} />
          </button>
        ) : (
          <button type="button" className="agents-send" aria-label="Send" disabled={!text.trim() || !canSend} onClick={send}>
            <ArrowUpIcon />
          </button>
        )
      ) : stop && !text.trim() ? (
        <IconButton variant="primary" label="Stop" icon={<StopIcon />} disabled={stop.stopping} onClick={stop.onStop} />
      ) : (
        <IconButton variant="primary" label="Send" icon={<SendIcon />} onClick={send} disabled={!text.trim() || !canSend} />
      )}
    </div>
    </>
  );
}

/** Text still being written drops a ** or ` that is not closed yet, so the mark never shows raw before its pair comes. */
function withoutOpenMarks(text: string) {
  for (const [mark, run] of [[/\*\*/g, '**'], [/`+/g, '`']] as const) {
    const found = [...text.matchAll(mark)].filter((m) => m[0] === run);
    const last = found.at(-1);
    if (found.length % 2 && last) text = text.slice(0, last.index) + text.slice(last.index + last[0].length);
  }
  return text;
}

const isCancel = (m: ChatMessage) => m.prompt?.kind === 'cancel' || m.run?.kind === 'cancel';

export function AgentThread({
  thread,
  seat,
  agentId,
  inForm,
  filling,
  rail,
  panel,
  folder,
}: {
  thread: Thread;
  seat: Seat | undefined;
  /** The folder of the project it runs in, which only the agent's sealed list names (R-085). */
  folder?: string;
  agentId: number;
  /** In the new card form, its box asks for the draft with the form's fields as they stand (R-071). */
  inForm?: (text: string, choice: Choice) => Promise<unknown>;
  /** The draft the new card form's fields show, by client id, which the thread leaves out (R-071). */
  filling?: string | null;
  /** What the pane shows beside the timeline: what the session runs with (R-072), or its card (R-104). */
  rail?: ReactNode;
  /** Reads as a run's panel beside its card: a heading with where it stands, and each message as a step, not a bubble (R-047). */
  panel?: boolean;
}) {
  const pending = useAppState((s) => s.pending);
  const meId = useAppState((s) => s.me?.id);
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const agent = useAppState((s) => s.users[agentId]);
  const fileList = useFileList(agent, { repo: thread.repo || undefined, workspace: thread.workspace });
  const list = useRef<HTMLDivElement>(null);
  const [notNow, setNotNow] = useState(false);
  const working = thread.state === 'working';
  const asking = thread.state === 'asking';
  const paused = thread.state === 'paused';
  const planned = thread.state === 'planned';
  const last = thread.messages.at(-1)!;
  const stopping =
    (working || asking || paused || planned) && isCancel(last) && pending[last.clientId ?? ''] !== 'failed';
  // A card's conversation: its request, which a stop and the owner's go name (D-105).
  const request = thread.kind === 'card' ? (thread.messages[0] as ChatMessage & { run: RunRequest }) : undefined;
  const review = thread.state === 'waiting' ? thread.messages.findLast((m) => m.run?.kind === 'review') : undefined;
  // The laptop has no copy of the repository, and the run or turn waits for the owner's word (R-036).
  const nocopy =
    thread.state === 'waiting'
      ? thread.messages.findLast((m) => m.run?.kind === 'nocopy' || m.prompt?.kind === 'nocopy')
      : undefined;
  // A run that waits for a decision goes on once its owner added the decision and gave the go (R-042).
  const decision =
    thread.state === 'waiting' ? thread.messages.findLast((m) => m.run?.kind === 'decision' && m.run.card) : undefined;
  const decided = decision && thread.added[decision.clientId ?? ''];
  // One button under the newest answer's drafts puts them all on the board (R-111); the new card form has its own Done.
  const waitingDrafts = inForm ? [] : answerDrafts(thread);
  const group = waitingDrafts.length > 1 ? waitingDrafts : undefined;
  // The session's controls, for an agent that takes them: the model, effort and mode the next reply carries (R-072).
  const controls = thread.kind === 'question' && !!seat && takesControls(seat.protocol);
  const [choice, setChoice] = useState<Choice>({});
  // Make a card: the session drafts one of the kind picked, into the board's new card form (R-071).
  const [kinds, setKinds] = useState(false);
  const makeCard = (cardKind: 'R' | 'K' | 'D') => {
    setKinds(false);
    const projectId = thread.project;
    if (projectId === undefined) return;
    actions.openNewCard({ projectId, kind: cardKind, session: thread.root });
    void tellAgent(thread.conversationId, thread.root, 'reply', 'Make a card of this.', { card: { kind: cardKind, title: '', body: '' } });
  };
  const stop = () =>
    void (request ? cancelRun(request) : tellAgent(thread.conversationId, thread.root, 'cancel', 'Stop'));
  // While a review waits, a reply is the go for it too, unless the owner said Not now.
  const send = (text: string, attachments?: Attachment[]) =>
    request
      ? askFix(thread.conversationId, request.id, text, notNow ? undefined : review?.id)
      : inForm
        ? inForm(text, choice)
        : tellAgent(thread.conversationId, thread.root, 'reply', text, choice, attachments);
  // The answers the agent offers to the question it waits on, past any card drafts after it; a pick is the owner's reply (R-106).
  const asked = thread.messages.findLast((m) => !(m.prompt?.kind === 'answer' && m.prompt.card));
  const offered = asked?.run && 'options' in asked.run ? asked.run.options : asked?.prompt?.kind === 'answer' ? asked.prompt.options : undefined;
  // Not while a permit waits, whose card takes the number keys too.
  const options = useMemo(() => offered?.map((o) => [o, o] as const), [offered]);
  const offers = (planned || thread.state === 'answered') && (!thread.ask || thread.ask.answered) ? options : undefined;
  const again = () => {
    const projectId = threadProject(thread, docs, conversations);
    if (projectId) actions.openBrief({ projectId, docId: request!.run.docId, section: request!.run.section });
  };
  // A turn can take long, so the time it has taken shows, a minute at a time.
  const [now, setNow] = useState(Date.now);
  const askDays = thread.ask ? Math.max(1, Math.round((thread.ask.message.permit.expires - now) / 86_400_000)) : 0;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // The newest message stays in view as answers and steps come in.
  const steps = thread.steps ?? [];
  // In the desktop app, what the turn does and writes now, before its batch or its answer comes; display only (R-077, R-080).
  const live = useAppState((s) => s.live[`${thread.conversationId}:${thread.root}`]);
  const batched = useMemo(() => new Set(steps.flatMap((s) => s.events.map((e) => JSON.stringify(e)))), [steps]);
  const liveSteps = useMemo(() => (working && live ? live.events.filter((e) => !batched.has(JSON.stringify(e))) : []), [working, live, batched]);
  const liveText = working && live?.text ? withoutOpenMarks(live.text) : '';
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.messages.length, steps.length, liveSteps, liveText]);
  // A question's or a card run's steps page apart from the chat's history, back to its prompt or request (R-072, K-3).
  const since = thread.kind === 'question' || thread.kind === 'card' ? thread.messages[0]!.id : 0;
  useEffect(() => {
    if (since > 0) void loadSteps(thread.conversationId, since).catch(() => undefined);
  }, [thread.conversationId, since]);
  // Each message's steps, those after the message before it, in one pass, as both lists go by id; a message still sending has no id yet.
  const buckets = useMemo(() => {
    const out: SessionEventDTO[][] = thread.messages.map(() => []).concat([[]]);
    let i = 0;
    for (const s of steps) {
      while (i < thread.messages.length && (thread.messages[i]!.id <= 0 ? Infinity : thread.messages[i]!.id) < s.id) i++;
      out[i]!.push(...s.events);
    }
    return out;
  }, [thread.messages, steps]);
  const stepsBefore = (i: number) => buckets[i]!.length > 0 && <SessionSteps events={buckets[i]!} />;
  const newest = steps.at(-1);

  const blocked = blockedBy(seat);
  let waiting: string;
  if (stopping) waiting = 'Stopping…';
  else if (!seat?.online) {
    waiting = `Your machine isn’t answering, so no answer can come yet. ${WAKE} If this waits more than 10 minutes, your agent will ask you to send it again.`;
  } else {
    const minutes = Math.floor(
      (now - (thread.messages.findLast((m) => m.senderId === meId && !isCancel(m))?.createdAt ?? thread.last)) / 60_000,
    );
    // What it does now, from its newest step, and how old that is: steps come only with a check-in (R-072).
    const step = newest?.events.at(-1);
    const doing = step ? `${stepLine(step)} · ${formatAgo(newest!.at)}` : thread.progress;
    waiting = `${minutes > 0 ? `Working… ${minutes} min` : 'Working…'}${doing ? ` · ${doing}` : ''}`;
  }

  const rows = (
    <>
        {thread.messages.map((message, i) => {
          const status = message.clientId ? pending[message.clientId] : undefined;
          const unsent = status === 'failed' && (
            <div className="send-failed-row">
              <button className="send-failed" onClick={() => retryMessage(message)}>
                <AlertIcon width={14} height={14} /> Not sent. Retry
              </button>
              <button className="send-discard" onClick={() => discardMessage(message)}>
                Remove
              </button>
            </div>
          );
          if (filling && message.clientId === filling) {
            return <div key={message.clientId ?? message.id}>{stepsBefore(i)}</div>;
          }
          if (isCancel(message)) {
            return (
              <div key={message.clientId ?? message.id}>
                {stepsBefore(i)}
                <p className={styles.muted}>You asked it to stop.</p>
                {unsent}
              </div>
            );
          }
          const mine = message.senderId === meId;
          const first = thread.messages[i - 1]?.senderId !== message.senderId;
          // What a run asks of the board: its card's new status, a decision it waits for, or a change after its work (R-042).
          const draft =
            message.run?.kind === 'stale' || message.run?.kind === 'decision' || message.run?.kind === 'draft'
              ? message.run.card
              : undefined;
          const body = (
            <>
                  {/* A review is teammates' text that would run with the owner's login, so nothing of it hides in Markdown. */}
                  {mine || message.run?.kind === 'review' || message.permit?.kind === 'question' ? (
                    <>
                      {message.prompt && 'files' in message.prompt && message.prompt.files?.map((f) => <FileBubble key={f.id} file={f} sentAt={message.createdAt} />)}
                      <span className="bubble-text">{message.text}</span>
                    </>
                  ) : message.prompt?.kind === 'summary' ? (
                    <Summary thread={thread} message={message} />
                  ) : message.prompt?.kind === 'answer' && message.prompt.card ? (
                    <AgentDraft message={message} draft={message.prompt.card} thread={thread} agentId={agentId} inForm={!!inForm} grouped={!!group} />
                  ) : message.board?.kind === 'proposal' ? (
                    <AgentDraft message={message} draft={message.board.card} thread={thread} agentId={agentId} />
                  ) : draft ? (
                    <>
                      {message.run?.kind !== 'draft' && <Markdown text={message.text} />}
                      <AgentDraft message={message} draft={draft} thread={thread} agentId={agentId} />
                    </>
                  ) : message.file ? (
                    // A run's screenshot (R-046): its caption is the model's, so it shows as plain text.
                    <>
                      <FileBubble file={message.file} sentAt={message.createdAt} />
                      <span className="bubble-text">{message.text}</span>
                    </>
                  ) : (
                    <Markdown text={message.text} />
                  )}
                  {!mine && message.run && 'pull' in message.run && message.run.pull && message.run.kind === 'done' && (
                    <a
                      href={`https://github.com/${message.run.pull.repo}/pull/${message.run.pull.number}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open the draft on GitHub
                    </a>
                  )}
            </>
          );
          const time = status === 'sending' ? 'Sending…' : formatTime(message.createdAt);
          const failed = message.prompt?.kind === 'failed' || message.run?.kind === 'failed';
          const after = (
            <>
              {group && message === group.at(-1)!.message && <AddDrafts thread={thread} agentId={agentId} items={group} />}
              {message === review && !notNow && (
                <div className="agents-draft-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!!blocked}
                    onClick={() => void askFix(thread.conversationId, request!.id, '', review.id)}
                  >
                    Let the agent fix it
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setNotNow(true)}>
                    Not now
                  </button>
                </div>
              )}
              {message === decision && decided && (
                <div className="agents-draft-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!!blocked}
                    onClick={() =>
                      void askFix(
                        thread.conversationId,
                        request!.id,
                        `I added the decision as ${decided}. Go on with the work.`,
                      )
                    }
                  >
                    Go on with {decided}
                  </button>
                </div>
              )}
              {message === nocopy && (
                <div className="agents-draft-actions">
                  {([undefined, 'parent', 'checkout'] as const).map((pick) => (
                    <button
                      key={pick ?? 'root'}
                      type="button"
                      className={pick ? 'btn btn-secondary' : 'btn btn-primary'}
                      disabled={!!blocked}
                      onClick={() =>
                        void askClone(
                          thread.conversationId,
                          thread.repo,
                          request ? { request: request.id } : { to: thread.root },
                          pick,
                        )
                      }
                    >
                      {{ root: 'Clone it', parent: 'Choose where…', checkout: 'Use my folder…' }[pick ?? 'root']}
                    </button>
                  ))}
                </div>
              )}
              {unsent}
            </>
          );
          return (
            <Fragment key={message.clientId ?? message.id}>
              {stepsBefore(i)}
              {panel ? (
                <>
                  <RunStep time={time} isMine={mine} isFailed={failed}>
                    {body}
                  </RunStep>
                  {after}
                </>
              ) : (
                <div className={`bubble-row ${mine ? 'mine' : 'theirs'} ${first ? 'first' : ''}`}>
                  <div className="bubble-line">
                    <div className={`bubble ${failed ? 'agents-failed' : ''}`}>
                      {body}
                      <span className="bubble-meta">{time}</span>
                    </div>
                  </div>
                  {after}
                </div>
              )}
            </Fragment>
          );
        })}
        {stepsBefore(thread.messages.length)}
        {liveSteps.length > 0 && <SessionSteps events={liveSteps} />}
        {/* Reasoning is labelled, so it never reads as the answer being written. */}
        {liveText && live!.thinking && (
          <span className={styles.label}>Thinking</span>
        )}
        {liveText && <SessionSteps events={[{ kind: 'text', title: '', detail: liveText, at: 0 }]} />}
        {working && (
          <p className={styles.muted}>{waiting}</p>
        )}
    </>
  );
  const foot = (
    <>
        {offers && (
          <QuestionCard
            key={asked!.clientId ?? asked!.id}
            options={offers}
            isDisabled={!!blocked || stopping}
            onAnswer={(o) => void send(o)}
          />
        )}
        {/* A proposal is the repository's: it waits for Add or Update, and takes no reply (R-040). */}
        {thread.kind === 'proposal' ? null : thread.state === 'ended' ? (
          <div className="agents-ended">
            <Banner status="info" title="This conversation ended after a day with no reply." />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                saveDraft('agents:ask', thread.messages[0]!.text);
                actions.setAgentsOpen(true);
              }}
            >
              Ask again
            </button>
          </div>
        ) : paused || planned ? (
          // The owner's words resume the run's session; a second stop ends it, and Start again follows (D-136).
          // A run that asks first goes on with their go or answer too, and a stop ends it (D-138).
          <>
            <div className="agents-ended">
              <Banner
                status="info"
                title={
                  planned
                    ? 'It waits for your word before it starts. Answer it, or say go.'
                    : 'Stopped. Tell it what to change, or start over.'
                }
              />
              {planned && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!!blocked || stopping}
                  onClick={() => void askFix(thread.conversationId, request!.id, '')}
                >
                  Go
                </button>
              )}
              <button type="button" className="btn btn-secondary" disabled={stopping} onClick={stop}>
                {stopping ? 'Stopping…' : planned ? 'Stop' : 'Start over'}
              </button>
            </div>
            <Box
              name={`agents:${thread.root}`}
              placeholder={planned ? 'Answer it, or tell it what to change' : 'Tell it what to change'}
              canSend={!blocked && !stopping}
              onSend={(text) => askFix(thread.conversationId, request!.id, text)}
              pill
            />
          </>
        ) : thread.state === 'unfinished' ? (
          <div className="agents-ended">
            <Banner status="info" title="It stopped before a draft was ready." />
            <button type="button" className="btn btn-secondary" onClick={again}>
              Start again
            </button>
          </div>
        ) : thread.state === 'done' ||
          thread.state === 'stale' ||
          (request && (thread.state === 'unsent' || nocopy)) ? null : (
          <>
            {!working && blocked && <Banner status="warning" title={blocked} />}
            {/* The question docks above the box until it is answered; it stays in the timeline as plain text (R-072). */}
            {thread.ask &&
              (panel ? (
                <RunAsk
                  text={thread.ask.message.text}
                  days={askDays}
                  isDisabled={!!blocked || thread.ask.answered}
                  onAnswer={(decision) => void answerPermit(thread.conversationId, thread.ask!.message, decision)}
                />
              ) : (
                <QuestionCard
                  key={thread.ask.message.clientId}
                  text={thread.ask.message.text}
                  days={askDays}
                  answered={thread.ask.answered}
                  isDisabled={!!blocked}
                  options={DECISIONS}
                  onAnswer={(decision) => void answerPermit(thread.conversationId, thread.ask!.message, decision)}
                />
              ))}
            {/* A session with no card yet can become one, of the kind picked (R-071); in the new card form it already drafts one. */}
            {thread.kind === 'question' && thread.project !== undefined && !inForm && !working && !asking && !blocked && (
              <div className="agents-chip-row">
                <button type="button" className="agents-chip" aria-expanded={kinds} onClick={() => setKinds(!kinds)}>
                  <CardPlusIcon />
                  Make a card
                </button>
                {kinds &&
                  CARD_KINDS.map(([kind, label]) => (
                    <button key={kind} type="button" className="agents-chip" onClick={() => makeCard(kind)}>
                      {label}
                    </button>
                  ))}
              </div>
            )}
            <Box
              name={`agents:${thread.root}`}
              placeholder={
                panel
                  ? request
                    ? 'Ask for changes to the draft'
                    : 'Reply'
                  : // In the window, the box says what a reply does now, as the design words it. Beside the
                    // model button on a phone, the box has about 70 pixels, so the idle word stays short.
                    asking
                    ? 'Answer your agent'
                    : working
                      ? 'Tell your agent something'
                      : request
                        ? 'Ask for a change'
                        : 'Reply'
              }
              canSend={!blocked && !working && !asking}
              onSend={send}
              attach={!request && !inForm && takesFiles(agent?.protocol ?? 0)}
              stop={working || asking ? { stopping, onStop: stop } : undefined}
              commands={thread.about?.commands ?? (thread.harness ? fileList.commands?.[thread.harness] : undefined)}
              files={fileList.files}
              onWant={fileList.want}
              pill
              model={
                controls && (
                  <Controls
                    thread={thread}
                    agent={seat!.agent}
                    choice={choice}
                    onChoice={setChoice}
                    isDisabled={!!blocked || working || asking}
                  />
                )
              }
            />
            {!panel && (
              <WhereItRuns
                thread={thread}
                seat={seat}
                folder={folder}
                setup={
                  controls &&
                  switchesSetup(seat!.protocol) &&
                  thread.harness && <ThreadSetup thread={thread} choice={choice} onChoice={setChoice} isDisabled={!!blocked || working || asking} />
                }
              />
            )}
          </>
        )}
    </>
  );
  if (panel)
    return (
      <RunPanel started={formatAgo(thread.messages[0]!.createdAt)} state={THREAD_STATE[thread.state]} listRef={list} footer={foot}>
        {rows}
      </RunPanel>
    );
  return (
    <div className="agents-session">
      <div className="messages" ref={list}>
        {/* One block, so the rows keep their own flow while the box below takes the column's foot. */}
        <div>{rows}</div>
        {/* The box floats at the foot of the timeline, which scrolls under it. */}
        <footer className="composer">{foot}</footer>
      </div>
      {rail && (
        <aside className="agents-rail">{rail}</aside>
      )}
    </div>
  );
}

const CARD_KINDS = (['R', 'K', 'D'] as const).map((kind) => [kind, KIND_NAMES[kind][0]!.toUpperCase() + KIND_NAMES[kind].slice(1)] as const);

const ArrowUpIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="12" y1="19" x2="12" y2="5" />
    <polyline points="5 12 12 5 19 12" />
  </svg>
);

const CardPlusIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <line x1="12" y1="9" x2="12" y2="15" />
    <line x1="9" y1="12" x2="15" y2="12" />
  </svg>
);

/**
 * Where a session runs, under its box: its branch, its laptop, its permission mode by its harness's
 * name or that it runs restricted by WebChat, and how much of its plan's usage limits is used (R-072). A session's
 * setup is fixed when it starts (D-157), so the mode reads, it does not switch.
 */
function WhereItRuns({ thread, seat, folder, setup }: { thread: Thread; seat: Seat | undefined; folder?: string; setup?: ReactNode }) {
  const about = thread.about ?? {};
  // A card's branch is the one its run left, which its done report names.
  const done = thread.messages.findLast((m) => m.run && 'branch' in m.run && m.run.branch)?.run;
  const name = about.branch ?? (done && 'branch' in done ? done.branch : undefined);
  const own = about.own !== false;
  // Until the agent reports what it runs in, the mode the page asked for (K-127). Once it reports, its word replaces this.
  const asked = thread.messages.findLast((m) => (m.prompt?.kind === 'prompt' || m.prompt?.kind === 'reply') && m.prompt.mode)?.prompt;
  const mode = about.mode ?? (asked && 'mode' in asked && asked.mode ? MODE_WORDS[asked.mode][0] : undefined);
  const { session, week } = about.limits ?? {};
  const used = session ?? week;
  const limits = [session !== undefined && `${session}% of the 5-hour limit used`, week !== undefined && `${week}% of the weekly limit used`].filter(Boolean).join(', ');
  return (
    <div className="agents-where">
      {folder && (
        <span title={folder}>
          <FolderIcon />
          {folderName(folder)}
        </span>
      )}
      {name && (
        <span title="Its branch">
          <BranchIcon />
          {name}
        </span>
      )}
      {seat && (
        <span title="Its agent: one per machine, with its own account">
          <BotIcon />
          {seat.agent.displayName}
        </span>
      )}
      {/* Only what the agent says it ran in, or what the page asked until it says: a card run from an older page sends nothing, and since D-165 it runs in own setup. */}
      {setup ||
        ((!own || mode) && (
        <span
          className={own ? 'is-own' : undefined}
          title={
            own
              ? 'Runs in your folder with your own settings, hooks, plugins, MCP servers and permission rules, and no sandbox of WebChat’s.'
              : 'Runs in WebChat’s sandbox: it changes only its own branch, and never reads your settings or secrets.'
          }
        >
          <ShieldIcon own={own} />
          {own ? mode : 'Restricted by WebChat'}
        </span>
      ))}
      <span className="agents-where-gap" />
      {used !== undefined && (
        <span className="agents-ring" role="img" aria-label={limits} title={limits}>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="8" stroke="var(--line)" strokeWidth="3" />
            <circle cx="12" cy="12" r="8" stroke={used > 80 ? 'var(--warn)' : 'var(--muted)'} strokeWidth="3" strokeLinecap="round" pathLength={100} strokeDasharray={`${used} 100`} transform="rotate(-90 12 12)" />
          </svg>
          {used}%
        </span>
      )}
    </div>
  );
}

export const BranchIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="6" y1="3" x2="6" y2="15" />
    <circle cx="18" cy="6" r="3" />
    <circle cx="6" cy="18" r="3" />
    <path d="M18 9a9 9 0 0 1-9 9" />
  </svg>
);


