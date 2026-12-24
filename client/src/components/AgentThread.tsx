import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { FILE_EXTENSIONS, FILE_TYPE_LIST, LIMITS, listsFiles, switchesSetup, takesControls, takesFiles, WATCH_HANDED, type RunRequest, type SessionEventDTO, type UserDTO } from '../../../shared/types';
import { answerDrafts, asleep, blockedBy, THREAD_STATE, threadProject, useAgentChat, WAKE, type Seat, type Thread } from '../agents';
import { KIND_NAMES } from '../board';
import { answerPermit, askClone, askFiles, askFix, cancelRun, discardMessage, loadSteps, retryMessage, saveDraft, tellAgent, tooLong } from '../chat';
import type { ChatMessage } from '../e2ee/keyring';
import { actions, useAppState } from '../store';
import { sendsOnKey, useSlashFocus, withSendHint } from '../viewport';
import { Banner } from '../ui/Banner';
import { IconButton } from '../ui/IconButton';
import { JumpToNewest, useFollow } from '../ui/JumpToNewest';
import { List, ListItem } from '../ui/List';
import { Menu, MenuGroup, MenuItem } from '../ui/Menu';
import styles from './Agents.module.css';
import { AttachmentChip, FileBubble, useAutoGrow, useDraft } from './ChatView';
import { formatAgo, formatTime } from './format';
import { AlertIcon, FileIcon, PlusIcon, SendIcon, StopIcon } from './icons';
import { prepareFile, type Attachment } from '../files';
import { AddDrafts, AgentDraft } from './AgentDraft';
import { Markdown } from './Markdown';
import { OverlapWait } from './OverlapChoices';
import { DECISIONS, PaneFocus, QuestionCard, QuestionForm } from './AgentAsks';
import { RunAsk, RunPanel, RunStep } from './RunPanel';
import { Controls, Summary, type Choice } from './SessionControls';
import { SessionSteps, WorkedFor } from './SessionSteps';

const fileAsks = new Map<string, { at: number; to: string[] }>();

export function useFileList(agent: UserDTO | undefined, where: { repo?: string; workspace?: string }) {
  const chat = useAgentChat(agent);
  const key = agent && (where.repo || where.workspace) && listsFiles(agent.protocol) ? `${agent.id} ${where.repo ?? ''} ${where.workspace ?? ''}` : undefined;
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

function matchFiles(files: string[], query: string) {
  const q = query.toLowerCase();
  const name = (f: string) => f.replace(/\/$/, '').split('/').pop()!.toLowerCase();
  const rank = (f: string) => (name(f).startsWith(q) ? 0 : f.toLowerCase().startsWith(q) ? 1 : 2);
  return files.filter((f) => f.toLowerCase().includes(q)).sort((a, b) => rank(a) - rank(b)).slice(0, 8);
}

const ONE_LINE = 40;

export function Box(props: {
  name: string;
  placeholder: string;
  canSend: boolean;
  onSend: (text: string, attachments: Attachment[]) => Promise<unknown>;
  attach?: boolean;
  stop?: { stopping: boolean; onStop: () => void };
  commands?: string[];
  files?: string[];
  onWant?: () => void;
  model?: ReactNode;
  pill?: boolean;
  menu?: ReactNode;
  first?: string;
}) {
  const { name, placeholder, onSend, stop, commands, files, onWant, model, pill, attach, menu, first } = props;
  const [text, edit] = useDraft(name);
  useEffect(() => void (first && edit(first)), []);
  const long = tooLong(text);
  const canSend = props.canSend && !long;
  const input = useRef<HTMLTextAreaElement>(null);
  useSlashFocus(input, useContext(PaneFocus));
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
    onSend(text, sent).catch(() => {
      edit(text);
      setAttached(sent);
    });
  }
  const [caret, setCaret] = useState(0);
  useEffect(() => {
    const onCaret = () => document.activeElement === input.current && setCaret(input.current!.selectionStart);
    document.addEventListener('selectionchange', onCaret);
    return () => document.removeEventListener('selectionchange', onCaret);
  }, []);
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
    const start = caret - mention!.length - 1;
    const put = offer.endsWith('/') ? `@${offer}` : `@${offer} `;
    edit(text.slice(0, start) + put + text.slice(caret));
    const at = start + put.length;
    setCaret(at);
    requestAnimationFrame(() => input.current?.setSelectionRange(at, at));
  }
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
    if (sendsOnKey(event)) {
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
      {menu ? (
        <Menu placement="above" renderTrigger={(trigger) => <IconButton {...trigger} variant="ghost" size="sm" label="More" icon={<PlusIcon />} />}>
          {attach && <MenuItem label="Attach photos or files" icon={<FileIcon />} onClick={() => picker.current?.click()} />}
          {menu}
        </Menu>
      ) : (
        attach && <IconButton variant="ghost" size="sm" label="Attach photos or files" icon={<PlusIcon />} onClick={() => picker.current?.click()} />
      )}
      {attach && (
        <>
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
        placeholder={canSend ? withSendHint(placeholder) : placeholder}
        enterKeyHint="enter"
        onChange={(e) => {
          edit(e.target.value);
          setCaret(e.target.selectionStart);
          setActive(0);
        }}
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
}: {
  thread: Thread;
  seat: Seat | undefined;
  agentId: number;
  inForm?: (text: string, choice: Choice) => Promise<unknown>;
  filling?: string | null;
  rail?: ReactNode;
  panel?: boolean;
}) {
  const pending = useAppState((s) => s.pending);
  const meId = useAppState((s) => s.me?.id);
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const agent = useAppState((s) => s.users[agentId]);
  const fileList = useFileList(agent, { repo: thread.repo || undefined, workspace: thread.workspace });
  const list = useRef<HTMLDivElement>(null);
  const { stick, away, jump } = useFollow(list, `${thread.conversationId}:${thread.root}`);
  const [notNow, setNotNow] = useState(false);
  const working = thread.state === 'working';
  const asking = thread.state === 'asking';
  const paused = thread.state === 'paused';
  const planned = thread.state === 'planned';
  const last = thread.messages.at(-1)!;
  const tasks = thread.state === 'ended' ? undefined : thread.about?.tasks;
  const stopping =
    (working || asking || paused || planned || !!tasks?.length) && isCancel(last) && pending[last.clientId ?? ''] !== 'failed';
  const request = thread.kind === 'card' ? (thread.messages[0] as ChatMessage & { run: RunRequest }) : undefined;
  const review = thread.state === 'waiting' ? thread.messages.findLast((m) => m.run?.kind === 'review') : undefined;
  const nocopy =
    thread.state === 'waiting'
      ? thread.messages.findLast((m) => m.run?.kind === 'nocopy' || m.prompt?.kind === 'nocopy')
      : undefined;
  const decision =
    thread.state === 'waiting' ? thread.messages.findLast((m) => m.run?.kind === 'decision' && m.run.card) : undefined;
  const decided = decision && thread.added[decision.clientId ?? ''];
  const overlap = thread.state === 'waiting' && last.run?.kind === 'overlap' ? last.run : undefined;
  const overlapDoc = request && docs[request.run.docId];
  const waitingDrafts = inForm ? [] : answerDrafts(thread);
  const group = waitingDrafts.length > 1 ? waitingDrafts : undefined;
  const controls = thread.kind === 'question' && !!seat && takesControls(seat.protocol);
  const [choice, setChoice] = useState<Choice>({});
  const makeCard = (cardKind: 'R' | 'K' | 'D') => {
    const projectId = thread.project;
    if (projectId === undefined) return;
    actions.openNewCard({ projectId, kind: cardKind, session: thread.root });
    void tellAgent(thread.conversationId, thread.root, 'reply', 'Make a card of this.', { card: { kind: cardKind, title: '', body: '' } });
  };
  const stop = () =>
    void (request ? cancelRun(request) : tellAgent(thread.conversationId, thread.root, 'cancel', 'Stop'));
  const send = (text: string, attachments?: Attachment[]) =>
    request
      ? askFix(thread.conversationId, request.id, text, notNow ? undefined : review?.id)
      : inForm
        ? inForm(text, choice)
        : tellAgent(thread.conversationId, thread.root, 'reply', text, choice, attachments);
  const asked = thread.messages.findLast((m) => !(m.prompt?.kind === 'answer' && m.prompt.card));
  const offered = asked?.run && 'options' in asked.run ? asked.run.options : asked?.prompt?.kind === 'answer' ? asked.prompt.options : undefined;
  const options = useMemo(() => offered?.map((o) => [o, o] as const), [offered]);
  const offers = (planned || thread.state === 'answered') && (!thread.ask || thread.ask.answered) ? options : undefined;
  const question = asked?.text.trim().split(/\n\s*\n/).at(-1);
  const again = () => {
    const projectId = threadProject(thread, docs, conversations);
    if (projectId) actions.openBrief({ projectId, docId: request!.run.docId, section: request!.run.section });
  };
  const [now, setNow] = useState(Date.now);
  const askDays = thread.ask ? Math.max(1, Math.round((thread.ask.message.permit.expires - now) / 86_400_000)) : 0;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const steps = thread.steps ?? [];
  const live = useAppState((s) => s.live[`${thread.conversationId}:${thread.root}`]);
  const batched = useMemo(() => new Set(steps.flatMap((s) => s.events.map((e) => JSON.stringify(e)))), [steps]);
  const liveSteps = useMemo(() => (working && live ? live.events.filter((e) => !batched.has(JSON.stringify(e))) : []), [working, live, batched]);
  const liveText = working && live?.text ? withoutOpenMarks(live.text) : '';
  const pin = () => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  useEffect(() => {
    if (stick.current || last.senderId === meId) pin();
  }, [thread.messages.length]);
  useEffect(() => {
    if (stick.current) pin();
  }, [steps.length, liveSteps.length, liveText]);
  const since = thread.kind === 'question' || thread.kind === 'card' ? thread.messages[0]!.id : 0;
  useEffect(() => {
    if (since > 0) void loadSteps(thread.conversationId, since).catch(() => undefined);
  }, [thread.conversationId, since]);
  const buckets = useMemo(() => {
    const out: SessionEventDTO[][] = thread.messages.map(() => []).concat([[]]);
    let i = 0;
    for (const s of steps) {
      while (i < thread.messages.length && (thread.messages[i]!.id <= 0 ? Infinity : thread.messages[i]!.id) < s.id) i++;
      out[i]!.push(...s.events);
    }
    return out;
  }, [thread.messages, steps]);
  const stepsBefore = (i: number) => {
    const events = buckets[i]!;
    if (working && i === thread.messages.length) return events.length + liveSteps.length > 0 && <SessionSteps events={[...events, ...liveSteps]} running />;
    return events.length > 0 && <WorkedFor events={events} until={thread.messages[i]?.createdAt ?? events.at(-1)!.at} />;
  };
  const newest = steps.at(-1);
  const watch = thread.state === 'draft' || thread.state === 'waiting' ? thread.about?.watch : undefined;
  const watchDetail = seat?.online
    ? `${watch}\nI check it every minute.${watch === WATCH_HANDED ? '' : ' I fix failed checks and conflicts myself, three rounds at most. A review waits for your go.'}`
    : `${asleep(seat?.lastSeen ?? null)}, so nothing checks the draft.\nLast seen: ${watch}`;

  const blocked = blockedBy(seat);
  let waiting: string;
  if (stopping) waiting = 'Stopping…';
  else if (!seat?.online) {
    waiting = `Your machine isn’t answering, so no answer can come yet. ${WAKE} If this waits more than 10 minutes, your agent will ask you to send it again.`;
  } else {
    const minutes = Math.floor(
      (now - (thread.messages.findLast((m) => m.senderId === meId && !isCancel(m))?.createdAt ?? thread.last)) / 60_000,
    );
    const doing = live?.doing ?? thread.about?.doing ?? (newest ? undefined : thread.progress);
    waiting = `${live?.thinking ? 'Thinking…' : 'Working…'}${minutes > 0 ? ` ${minutes} min` : ''}${doing ? ` · ${doing}` : ''}`;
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
              <Fragment key={message.clientId ?? message.id}>
                {stepsBefore(i)}
                <p className={`${styles.muted} ${styles.status}`}>You asked it to stop.</p>
                {unsent}
              </Fragment>
            );
          }
          const mine = message.senderId === meId;
          const first = thread.messages[i - 1]?.senderId !== message.senderId;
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
              {!panel && overlap?.waits && overlapDoc && message === last && (
                <OverlapWait doc={overlapDoc} section={request!.run.section} waits={overlap.waits} projectId={threadProject(thread, docs, conversations)} />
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
        {liveText && !live!.thinking && <SessionSteps events={[{ kind: 'text', title: '', detail: liveText, at: 0 }]} />}
        {working && (
          <p className={`${styles.muted} ${styles.status}`}>
            <span className={styles.working} aria-hidden="true">✻ </span>
            {waiting}
          </p>
        )}
        {!!tasks?.length && <SessionSteps events={[{ kind: 'task', title: '', label: stopping ? 'Stopping…' : 'Running in the background', detail: tasks.join('\n'), at: 0 }]} />}
        {watch && <SessionSteps events={[{ kind: 'task', title: '', label: seat?.online ? 'Watching the draft' : 'Not watching the draft', detail: watchDetail, at: 0 }]} />}
    </>
  );
  const foot = (
    <>
        {offers && (
          <QuestionCard
            key={asked!.clientId ?? asked!.id}
            text={question?.endsWith('?') ? question : undefined}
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
              (thread.ask.message.permit.questions ? (
                <QuestionForm
                  key={thread.ask.message.clientId}
                  questions={thread.ask.message.permit.questions}
                  days={askDays}
                  answered={thread.ask.answered}
                  isDisabled={!!blocked}
                  onAnswer={(answers) => void answerPermit(thread.conversationId, thread.ask!.message, answers ? 'once' : 'deny', answers)}
                />
              ) : panel ? (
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
            <Box
              name={`agents:${thread.root}`}
              placeholder={
                panel
                  ? request
                    ? 'Ask for changes to the draft'
                    : 'Reply'
                  : asking
                    ? 'Answer above'
                    : working
                      ? 'Tell your agent'
                      : request
                        ? 'Ask for a change'
                        : 'Ask a follow-up'
              }
              canSend={!blocked && !working && !asking}
              onSend={send}
              attach={!request && !inForm && takesFiles(agent?.protocol ?? 0)}
              stop={working || asking || tasks?.length ? { stopping, onStop: stop } : undefined}
              commands={thread.about?.commands ?? (thread.harness ? fileList.commands?.[thread.harness] : undefined)}
              files={fileList.files}
              onWant={fileList.want}
              pill
              menu={
                thread.kind === 'question' && thread.project !== undefined && !inForm && !working && !asking && !blocked && (
                  <MenuGroup title="Make a card">
                    {CARD_KINDS.map(([kind, label]) => (
                      <MenuItem key={kind} label={label} icon={<CardPlusIcon />} onClick={() => makeCard(kind)} />
                    ))}
                  </MenuGroup>
                )
              }
              model={
                <>
                  {!panel && <Usage thread={thread} />}
                  {controls && (
                    <Controls
                      thread={thread}
                      agent={seat!.agent}
                      choice={choice}
                      onChoice={setChoice}
                      modes={switchesSetup(seat!.protocol)}
                      isDisabled={!!blocked || working || asking}
                    />
                  )}
                </>
              }
            />
          </>
        )}
    </>
  );
  if (panel)
    return (
      <RunPanel started={formatAgo(thread.messages[0]!.createdAt)} state={THREAD_STATE[thread.state]} listRef={list} footer={foot}>
        {rows}
        <JumpToNewest shown={away} onJump={jump} />
      </RunPanel>
    );
  return (
    <div className="agents-session">
      <div className="messages" ref={list}>
        {/* One block, so the rows keep their own flow while the box below takes the column's foot. */}
        <div>{rows}</div>
        {/* The box floats at the foot of the timeline, which scrolls under it. */}
        <footer className="composer">
          <JumpToNewest shown={away} onJump={jump} above />
          {foot}
        </footer>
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

function Usage({ thread }: { thread: Thread }) {
  const { session, week } = thread.about?.limits ?? {};
  const used = Math.max(session ?? 0, week ?? 0);
  if (used <= 80) return null;
  const limits = [session !== undefined && `${session}% of the 5-hour limit used`, week !== undefined && `${week}% of the weekly limit used`].filter(Boolean).join(', ');
  return (
    <span className="agents-ring" role="img" aria-label={limits} title={limits}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="8" stroke="var(--line)" strokeWidth="3" />
        <circle cx="12" cy="12" r="8" stroke="var(--warn)" strokeWidth="3" strokeLinecap="round" pathLength={100} strokeDasharray={`${used} 100`} transform="rotate(-90 12 12)" />
      </svg>
      {used}%
    </span>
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

