import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FILE_EXTENSIONS, FILE_TYPE_LIST, LIMITS, listsFiles, queuesReplies, resumesLater, switchesSetup, takesControls, takesFiles, WATCH_HANDED, type RunRequest, type SessionEventDTO, type UserDTO } from '../../../shared/types';
import { answerDrafts, asleep, blockedBy, canSendNow, ENDED, forkAt, isCancel, isStopping, laterLine, limitResets, NO_ANSWER, QUEUE_FULL, startAt, THREAD_STATE, threadProject, threadTitle, useAgentChat, useAgentThreads, type ForkPoint, type Seat, type Thread } from '../agents';
import { KIND_NAMES } from '../board';
import { answerPermit, askAgent, askClone, askFiles, askFix, cancelRun, discardMessage, loadDraft, loadSteps, retryMessage, saveDraft, sendNow, tellAgent, tooLong } from '../chat';
import type { ChatMessage } from '../e2ee/keyring';
import { useFileDrop } from '../drop';
import { showHidden } from '../hidden';
import { answerForRange, extractSelection, insertQuote } from '../quote';
import { actions, useAppState } from '../store';
import { isComposing, onComputer, sendsOnKey, useSlashFocus } from '../viewport';
import { Banner } from '../ui/Banner';
import { IconButton } from '../ui/IconButton';
import { JumpToNewest, useFollow } from '../ui/JumpToNewest';
import { List, ListItem } from '../ui/List';
import { Menu, MenuGroup, MenuItem } from '../ui/Menu';
import styles from './Agents.module.css';
import { AttachmentChip, FileBubble, useAutoGrow, useDraft } from './ChatView';
import { formatAgo, formatTime, formatUntil } from './format';
import { AlertIcon, FileIcon, PlusIcon, SendIcon, StopIcon } from './icons';
import { prepareFile, type Attachment } from '../files';
import { AddDrafts, AgentDraft } from './AgentDraft';
import { Markdown } from './Markdown';
import { OverlapWait } from './OverlapChoices';
import { DECISIONS, PaneFocus, QuestionCard, QuestionForm } from './AgentAsks';
import { RunAsk, RunPanel, RunStep } from './RunPanel';
import { useHarnessPick } from './HarnessPicker';
import { Controls, settingsOf, Summary, type Choice } from './SessionControls';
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

// A send can fail after its box closed and another one with the name opened.
const restorers = new Map<string, (failed: string, files: Attachment[]) => void>();
const before = (failed: string, typed: string) => [failed, typed].filter((text) => text.trim()).join('\n\n');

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
  insertRef?: MutableRefObject<((selected: string) => void) | null>;
}) {
  const { name, placeholder, onSend, stop, commands, files, onWant, model, pill, attach, menu, first, insertRef } = props;
  const [text, edit] = useDraft(name);
  const textRef = useRef(text);
  textRef.current = text;
  const editRef = useRef(edit);
  editRef.current = edit;
  useEffect(() => void (first && edit(first)), []);
  const long = tooLong(text);
  const [attached, setAttached] = useState<Attachment[]>([]);
  const tooMany = attached.length > LIMITS.promptFiles;
  const canSend = props.canSend && !long && !tooMany;
  const input = useRef<HTMLTextAreaElement>(null);
  useSlashFocus(input, useContext(PaneFocus));
  const picker = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string>();
  async function add(picked: File[]) {
    const room = LIMITS.promptFiles - attached.length;
    const results = await Promise.allSettled(picked.slice(0, Math.max(0, room)).map(prepareFile));
    const refused = results.find((r) => r.status === 'rejected');
    setProblem(refused ? (refused.reason as Error).message : picked.length > room ? `A message carries at most ${LIMITS.promptFiles} files.` : undefined);
    setAttached((a) => [...a, ...results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))]);
  }
  const dropArea = useFileDrop(input, `.${styles.pane}, .agents-main`, attach ? add : undefined);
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
    onSend(text, sent).catch(async () => {
      const restore = restorers.get(name);
      if (restore) restore(text, sent);
      else saveDraft(name, before(text, await loadDraft(name)));
    });
  }
  useEffect(() => {
    const restore = (failed: string, files: Attachment[]) => {
      editRef.current(before(failed, textRef.current));
      setAttached((now) => [...files, ...now]);
    };
    restorers.set(name, restore);
    return () => void (restorers.get(name) === restore && restorers.delete(name));
  }, [name]);
  const [caret, setCaret] = useState(0);
  useEffect(() => {
    const onCaret = () => document.activeElement === input.current && setCaret(input.current!.selectionStart);
    document.addEventListener('selectionchange', onCaret);
    return () => document.removeEventListener('selectionchange', onCaret);
  }, []);
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (!insertRef) return;
    insertRef.current = (selected: string) => {
      const next = insertQuote(textRef.current, selected);
      if (next.text === textRef.current) return;
      editRef.current(next.text);
      setCaret(next.caret);
      setActive(0);
      const el = input.current;
      if (el) {
        el.focus();
        requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(next.caret, next.caret);
          el.scrollTop = el.scrollHeight;
        });
      }
    };
    return () => {
      insertRef.current = null;
    };
  }, [insertRef]);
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
    if (offered.length && !isComposing(event)) {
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
    {dropArea && createPortal(<p className={styles.drop}>Drop files to attach them</p>, dropArea)}
    {offered.length > 0 && (
      <List isFlush>
        {offered.map((o, i) => (
          <ListItem key={o} label={sign + o} isSelected={i === current} onClick={() => pick(o)} />
        ))}
      </List>
    )}
    {(problem || tooMany) && <Banner status="warning" title={problem ?? `A message carries at most ${LIMITS.promptFiles} files.`} />}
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
        placeholder={placeholder}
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

export function AgentThread({
  thread,
  seat,
  agentId,
  inForm,
  filling,
  rail,
  panel,
  found,
}: {
  thread: Thread;
  seat: Seat | undefined;
  agentId: number;
  inForm?: (text: string, choice: Choice) => Promise<unknown>;
  filling?: string | null;
  rail?: false | ((send: (text: string) => unknown) => ReactNode);
  panel?: boolean;
  found?: { message: number };
}) {
  const pending = useAppState((s) => s.pending);
  const meId = useAppState((s) => s.me?.id);
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const agent = useAppState((s) => s.users[agentId]);
  const fileList = useFileList(agent, { repo: thread.repo || undefined, workspace: thread.workspace });
  const list = useRef<HTMLDivElement>(null);
  const insertBox = useRef<((selected: string) => void) | null>(null);
  const quoteBtn = useRef<HTMLButtonElement>(null);
  const pressingQuote = useRef(false);
  const [quote, setQuote] = useState<{ text: string; top: number; left: number } | null>(null);
  const updateQuote = useRef<() => void>(() => undefined);
  updateQuote.current = () => {
    if (pressingQuote.current || document.activeElement === quoteBtn.current) return;
    const container = list.current;
    if (!container || !insertBox.current) {
      setQuote(null);
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setQuote(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!answerForRange(range, container)) {
      setQuote(null);
      return;
    }
    const text = extractSelection(range);
    if (!text.trim()) {
      setQuote(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setQuote(null);
      return;
    }
    const bounds = container.getBoundingClientRect();
    if (rect.bottom < bounds.top || rect.top > bounds.bottom) {
      setQuote(null);
      return;
    }
    const BTN_H = 34;
    const BTN_W = 84;
    const GAP = 8;
    const EDGE = 8;
    const coarse = !onComputer();
    const roomAbove = rect.top - Math.max(EDGE, bounds.top) >= BTN_H + GAP;
    const roomBelow = Math.min(window.innerHeight - EDGE, bounds.bottom) - rect.bottom >= BTN_H + GAP + (coarse ? 4 : 0);
    // On touch screens the native selection callout sits above the selection, so prefer below.
    const below = coarse ? roomBelow || !roomAbove : !roomAbove && roomBelow;
    const rawTop = below ? rect.bottom + GAP + (coarse ? 4 : 0) : rect.top - BTN_H - GAP;
    const top = Math.max(EDGE, Math.min(rawTop, window.innerHeight - BTN_H - EDGE));
    const center = rect.left + rect.width / 2;
    const minLeft = Math.max(EDGE, bounds.left + EDGE);
    const maxLeft = Math.min(window.innerWidth - BTN_W - EDGE, bounds.right - BTN_W - EDGE);
    const left = Math.max(minLeft, Math.min(center - BTN_W / 2, Math.max(minLeft, maxLeft)));
    setQuote({ text, top, left });
  };
  const applyQuote = (selected: string) => {
    pressingQuote.current = false;
    setQuote(null);
    window.getSelection()?.removeAllRanges();
    insertBox.current?.(selected);
  };
  useEffect(() => {
    const sync = () => updateQuote.current();
    const container = list.current;
    document.addEventListener('selectionchange', sync);
    container?.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    window.visualViewport?.addEventListener('resize', sync);
    return () => {
      document.removeEventListener('selectionchange', sync);
      container?.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      window.visualViewport?.removeEventListener('resize', sync);
    };
  }, [thread.conversationId, thread.root, panel]);
  useEffect(() => {
    if (!quote) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.target as HTMLElement | null)?.closest('textarea, input, [contenteditable]')) return;
      const dlg = list.current?.closest('dialog') ?? null;
      if (document.querySelector('dialog[open]') !== dlg) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setQuote(null);
        window.getSelection()?.removeAllRanges();
      } else if (event.key === '>' || event.key === 'q') {
        event.preventDefault();
        applyQuote(quote.text);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [quote]);
  const { stick, away, jump } = useFollow(list, `${thread.conversationId}:${thread.root}`);
  const [notNow, setNotNow] = useState(false);
  const working = thread.state === 'working';
  const asking = thread.state === 'asking';
  const later = thread.state === 'later';
  const paused = thread.state === 'paused';
  const planned = thread.state === 'planned';
  const last = thread.messages.at(-1)!;
  const tasks = thread.state === 'ended' ? undefined : thread.about?.tasks;
  const stopping = isStopping(thread, pending);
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
  const canQueue = thread.kind === 'question' && !inForm && !!seat && queuesReplies(seat.protocol);
  const queued = thread.queued ?? [];
  const { list: harnesses } = useHarnessPick(canQueue || request ? agent : undefined, true);
  const queueFull = working && canQueue && queued.length >= LIMITS.queuedReplies;
  const [choice, setChoice] = useState<Choice>({});
  const makeCard = (cardKind: 'R' | 'K' | 'D') => {
    const projectId = thread.project;
    if (projectId === undefined) return;
    actions.openNewCard({ projectId, kind: cardKind, session: thread.root });
    void tellAgent(thread.conversationId, thread.root, 'reply', 'Make a card of this.', { card: { kind: cardKind, title: '', body: '' } });
  };
  const stop = () =>
    void (request ? cancelRun(request) : tellAgent(thread.conversationId, thread.root, 'cancel', 'Stop'));
  const notSent = (error: unknown) => {
    actions.addToast({ conversationId: null, title: 'Message not sent', body: (error as Error).message });
    throw error;
  };
  const send = (text: string, attachments?: Attachment[]) =>
    request
      ? askFix(thread.conversationId, request.id, text, notNow ? undefined : review?.id)
      : inForm
        ? inForm(text, choice)
        : tellAgent(thread.conversationId, thread.root, 'reply', text, working ? {} : choice, attachments).catch(notSent);
  const asked = thread.messages.findLast((m) => !(m.prompt?.kind === 'answer' && m.prompt.card));
  const offered = asked?.run && 'options' in asked.run ? asked.run.options : asked?.prompt?.kind === 'answer' ? asked.prompt.options : undefined;
  const options = useMemo(() => offered?.map((o) => [o, o] as const), [offered]);
  const offers = (planned || thread.state === 'answered') && (!thread.ask || thread.ask.answered) ? options : undefined;
  const [forking, setForking] = useState<ForkPoint & { box: string }>();
  useEffect(() => {
    if (forking && onComputer()) list.current?.querySelector<HTMLElement>('.composer textarea')?.focus();
  }, [forking]);
  const begun = thread.messages[0]!.prompt;
  const startFork = async (text: string, attachments: Attachment[]) => {
    const { harness, workspace } = thread;
    actions.openSession(await askAgent(agentId, thread.project, thread.repo, text, { harness, own: true, ...settingsOf(thread, choice), workspace, worktree: thread.task || (begun?.kind === 'prompt' && begun.worktree) ? true : undefined, fork: forking!.fork, attachments }).catch(notSent));
  };
  const question = asked?.text.trim().split(/\n\s*\n/).at(-1);
  const again = () => {
    const projectId = threadProject(thread, docs, conversations);
    if (projectId) actions.openBrief({ projectId, docId: request!.run.docId, section: request!.run.section });
  };
  const [now, setNow] = useState(Date.now);
  const [skipped, setSkipped] = useState<number[]>([]);
  const waits = thread.open?.filter((a) => !skipped.includes(a.message.id));
  const ask = waits?.length || !thread.open?.length ? (waits?.[0] ?? thread.ask) : undefined;
  const askDays = ask ? Math.max(1, Math.round((ask.message.permit.expires - now) / 86_400_000)) : 0;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const resets = !inForm && seat && resumesLater(seat.protocol) ? limitResets(thread, now) : undefined;
  const steps = thread.steps ?? [];
  const live = useAppState((s) => s.live[`${thread.conversationId}:${thread.root}`]);
  const batched = useMemo(() => new Set(steps.flatMap((s) => s.events.map((e) => JSON.stringify(e)))), [steps]);
  const liveSteps = useMemo(() => (working && live ? live.events.filter((e) => !batched.has(JSON.stringify(e))) : []), [working, live, batched]);
  const liveText = working && live?.text ? withoutOpenMarks(live.text) : '';
  const pin = () => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  const lastKey = useRef<string | number>(undefined);
  useEffect(() => {
    const key = last.clientId ?? last.id;
    if (stick.current || (last.senderId === meId && key !== lastKey.current)) pin();
    lastKey.current = key;
  }, [thread.messages.length]);
  const queuedCount = useRef(queued.length);
  useEffect(() => {
    if (stick.current || queued.length > queuedCount.current) pin();
    queuedCount.current = queued.length;
  }, [queued.length]);
  const shown = useRef<{ found?: typeof found; top?: number }>({});
  useEffect(() => {
    const el = list.current;
    const row = found && el?.querySelector<HTMLElement>(`[data-message="${found.message}"]`);
    if (el && row && (shown.current.found !== found || el.scrollTop === shown.current.top)) {
      stick.current = false;
      row.scrollIntoView({ block: row.offsetHeight > el.clientHeight ? 'start' : 'center' });
      shown.current = { found, top: el.scrollTop };
    } else if (stick.current) pin();
  }, [found, steps.length, liveSteps.length, liveText]);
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
  const attended = harnesses?.find((h) => h.name === thread.harness)?.knobs?.includes('attended');
  const watchDetail = seat?.online
    ? `${watch}\nI check it every minute.${watch === WATCH_HANDED ? '' : attended ? ' Failed checks, conflicts and reviews wait for your go.' : ' I fix failed checks and conflicts myself, three rounds at most. A review waits for your go.'}`
    : `${asleep(seat?.lastSeen ?? null)}, so nothing checks the draft.\nLast seen: ${watch}`;

  const blocked = blockedBy(seat);
  let waiting: string;
  if (stopping) waiting = 'Stopping…';
  else if (later) waiting = laterLine(thread, conversations[thread.conversationId]!, !!seat?.online, now);
  else if (!seat?.online) waiting = NO_ANSWER;
  else {
    const minutes = Math.floor(
      (now - (thread.messages.findLast((m) => m.senderId === meId && !isCancel(m))?.createdAt ?? thread.last)) / 60_000,
    );
    const doing = live?.doing ?? thread.about?.doing ?? (newest ? undefined : thread.progress);
    waiting = `${live?.thinking ? 'Thinking…' : 'Working…'}${minutes > 0 ? ` ${minutes} min` : ''}${doing ? ` · ${doing}` : ''}`;
  }

  const rows = (
    <>
        {begun?.kind === 'prompt' && begun.fork && <ForkedFrom root={begun.fork.from} />}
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
                <p data-message={message.id} className={`${styles.muted} ${styles.status}`}>You asked it to stop.</p>
                {unsent}
              </Fragment>
            );
          }
          const mine = message.senderId === meId;
          const asPlainText = mine || message.prompt?.kind === 'due' || message.run?.kind === 'review' || message.permit?.kind === 'question';
          const first = thread.messages[i - 1]?.senderId !== message.senderId;
          const draft =
            message.run?.kind === 'stale' || message.run?.kind === 'decision' || message.run?.kind === 'draft'
              ? message.run.card
              : undefined;
          const pull = message.run?.kind === 'done' ? message.run.pull : message.prompt?.kind === 'answer' ? message.prompt.pull : undefined;
          const body = (
            <>
                  {asPlainText ? (
                    <>
                      {message.prompt?.kind === 'due' && <p className={styles.muted}>Your scheduled task for {formatTime(message.prompt.at)}</p>}
                      {message.prompt && 'files' in message.prompt && message.prompt.files?.map((f) => <FileBubble key={f.id} file={f} sentAt={message.createdAt} />)}
                      <span className="bubble-text">{message.permit ? showHidden(message.text) : message.text}</span>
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
                  {!mine && pull && (
                    <a
                      href={`https://github.com/${pull.repo}/pull/${pull.number}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {message.run ? 'Open the draft on GitHub' : 'Open the pull request on GitHub'}
                    </a>
                  )}
            </>
          );
          const time = status === 'sending' ? 'Sending…' : formatTime(message.createdAt);
          const point = inForm ? undefined : forkAt(thread, i, agent?.protocol ?? 0);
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
              {message === last && resets && (
                <div className="agents-draft-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!!blocked}
                    onClick={() => void tellAgent(thread.conversationId, thread.root, 'reply', 'Continue where you stopped.', { ...choice, ...(resets > Date.now() && { startAt: resets }) })}
                  >
                    Continue at {formatUntil(resets)}
                  </button>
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
                    {mine ? body : <div data-agent-answer="">{body}</div>}
                  </RunStep>
                  {after}
                </>
              ) : (
                <div data-message={message.id} className={`bubble-row ${mine ? 'mine' : 'theirs'} ${first ? 'first' : ''} ${found?.message === message.id ? 'is-flash' : ''}`}>
                  <div className="bubble-line">
                    <div className={`bubble ${failed ? 'agents-failed' : ''}`}>
                      {mine ? body : <div data-agent-answer="">{body}</div>}
                      <span className="bubble-meta">
                        {time}
                        {point && (
                          <button type="button" className={styles.fork} onClick={() => setForking({ ...point, box: `agents:${thread.root}:${message.clientId}` })}>
                            {point.edits === undefined ? 'Fork from here' : 'Edit'}
                          </button>
                        )}
                      </span>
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
        {(working || later) && (
          <p className={`${styles.muted} ${styles.status}`}>
            {working && <span className={styles.working} aria-hidden="true">✻ </span>}
            {waiting}
          </p>
        )}
        {queued.map((message, i) => {
          const status = message.clientId ? pending[message.clientId] : undefined;
          const steered = thread.steered?.includes(message.clientId ?? '');
          const time = status === 'sending' || steered ? 'Sending…' : status === 'failed' ? 'Not sent' : (startAt(message) ?? 0) > now ? `Starts ${formatUntil(startAt(message)!)}` : 'Queued';
          return (
            <div key={message.clientId ?? message.id} data-message={message.id} className={`bubble-row mine${i === 0 ? ' first' : ''} ${styles.queued}`}>
              <div className="bubble-line">
                <div className="bubble">
                  {message.prompt && 'files' in message.prompt && message.prompt.files?.map((f) => <FileBubble key={f.id} file={f} sentAt={message.createdAt} />)}
                  <span className="bubble-text">{message.text}</span>
                  <span className="bubble-meta">{time}</span>
                </div>
              </div>
              {!status && !steered && !stopping && canQueue && canSendNow(thread, message, seat.protocol, harnesses) && (
                <div className="agents-draft-actions">
                  <button
                    type="button"
                    className="btn btn-secondary sm"
                    title="Your agent takes it into the work it does now"
                    disabled={!!blocked}
                    onClick={() => void sendNow(thread.conversationId, thread.root, message.clientId!)}
                  >
                    Send now
                  </button>
                </div>
              )}
              {status === 'failed' && (
                <div className="send-failed-row">
                  <button className="send-failed" onClick={() => retryMessage(message)}>
                    <AlertIcon width={14} height={14} /> Not sent. Retry
                  </button>
                  <button className="send-discard" onClick={() => discardMessage(message)}>
                    Remove
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {!!tasks?.length && <SessionSteps events={[{ kind: 'task', title: '', label: stopping ? 'Stopping…' : 'Running in the background', detail: tasks.join('\n'), at: 0 }]} />}
        {watch && <SessionSteps events={[{ kind: 'task', title: '', label: seat?.online ? 'Watching the draft' : 'Not watching the draft', detail: watchDetail, at: 0 }]} />}
    </>
  );
  const foot = (
    <>
      {forking && (
        <>
          <Banner
            status="info"
            title={
              forking.edits === undefined
                ? 'Your message starts a new chat that knows everything up to that answer, and nothing after it.'
                : `Your changed message starts a new chat${forking.fork ? ' that knows everything up to the answer before it, and nothing after that' : ''}.`
            }
            description={`${forking.files ? 'Attach its files again: your changed message does not carry them. ' : ''}This chat stays as it is, and files on the agent’s machine stay as they are now.`}
            endContent={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  saveDraft(forking.box, '');
                  setForking(undefined);
                }}
              >
                Cancel
              </button>
            }
          />
          {blocked && <Banner status="warning" title={blocked} />}
          <Box key={forking.box} name={forking.box} first={forking.edits} placeholder="Start a new chat from here" canSend={!blocked} onSend={startFork} attach={takesFiles(agent?.protocol ?? 0)} pill />
        </>
      )}
      <div style={{ display: forking ? 'none' : 'contents' }}>
        {offers && (
          <QuestionCard
            key={asked!.clientId ?? asked!.id}
            text={question?.endsWith('?') ? question : undefined}
            options={offers}
            isDisabled={!!blocked || stopping}
            onAnswer={(o) => void send(o)}
          />
        )}
        {thread.kind === 'proposal' ? null : thread.state === 'ended' ? (
          <div className="agents-ended">
            <Banner status="info" title={ENDED} />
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
                    : 'Paused. Tell it what to change, or start over.'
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
              insertRef={insertBox}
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
            {queueFull && (
              <Banner status="warning" title={QUEUE_FULL} />
            )}
            {ask &&
              (ask.message.permit.questions ? (
                <QuestionForm
                  key={ask.message.clientId}
                  questions={ask.message.permit.questions}
                  days={askDays}
                  answered={ask.answered}
                  isDisabled={!!blocked}
                  onAnswer={(answers) => void answerPermit(thread.conversationId, ask.message, answers ? 'once' : 'deny', answers)}
                />
              ) : panel ? (
                <RunAsk
                  key={ask.message.clientId}
                  text={showHidden(ask.message.text)}
                  days={askDays}
                  isDisabled={!!blocked || ask.answered}
                  onAnswer={(decision) => void answerPermit(thread.conversationId, ask.message, decision)}
                />
              ) : (
                <QuestionCard
                  key={ask.message.clientId}
                  text={showHidden(ask.message.text)}
                  days={askDays}
                  answered={ask.answered}
                  isDisabled={!!blocked}
                  options={DECISIONS}
                  onSkip={() => setSkipped((all) => [...all, ask.message.id])}
                  onAnswer={(decision) => void answerPermit(thread.conversationId, ask.message, decision)}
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
                      ? canQueue
                        ? 'Queue a message'
                        : 'Tell your agent'
                      : request
                        ? 'Ask for a change'
                        : later
                          ? 'Send this instead'
                          : 'Ask a follow-up'
              }
              canSend={!blocked && !asking && (!working || (canQueue && !queueFull && !stopping))}
              onSend={send}
              insertRef={forking ? undefined : insertBox}
              attach={!request && !inForm && !forking && takesFiles(agent?.protocol ?? 0)}
              stop={working || asking || later || tasks?.length ? { stopping, onStop: stop } : undefined}
              commands={thread.about?.commands ?? (thread.harness ? fileList.commands?.[thread.harness] : undefined)}
              files={fileList.files}
              onWant={fileList.want}
              pill
              menu={
                thread.kind === 'question' && thread.project !== undefined && !inForm && !working && !asking && !later && !blocked && (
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
      </div>
    </>
  );
  const quoteBar =
    quote &&
    createPortal(
      <button
        ref={quoteBtn}
        type="button"
        className={styles.quoteButton}
        style={{ top: `${quote.top}px`, left: `${quote.left}px` }}
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={() => {
          pressingQuote.current = true;
        }}
        onPointerUp={() => {
          requestAnimationFrame(() => {
            pressingQuote.current = false;
          });
        }}
        onPointerCancel={() => {
          pressingQuote.current = false;
        }}
        onBlur={() => {
          pressingQuote.current = false;
          requestAnimationFrame(() => updateQuote.current());
        }}
        onClick={() => applyQuote(quote.text)}
      >
        <QuoteIcon />
        Quote
      </button>,
      list.current?.closest('dialog') ?? document.body,
    );
  if (panel)
    return (
      <>
        <RunPanel started={formatAgo(thread.messages[0]!.createdAt)} state={THREAD_STATE[thread.state]} listRef={list} footer={foot}>
          {rows}
          <JumpToNewest shown={away} onJump={jump} />
        </RunPanel>
        {quoteBar}
      </>
    );
  return (
    <div className="agents-session">
      {/* Scroll anchoring holds the top of the list, not the message found, when steps arrive between them. */}
      <div className="messages" ref={list} style={found && { overflowAnchor: 'none' }}>
        <div>{rows}</div>
        <footer className="composer">
          <JumpToNewest shown={away} onJump={jump} above />
          {foot}
        </footer>
      </div>
      {rail && (
        <aside className="agents-rail">{rail(send)}</aside>
      )}
      {quoteBar}
    </div>
  );
}

function ForkedFrom({ root }: { root: string }) {
  const source = useAgentThreads().threads.find((t) => t.root === root);
  return (
    <p className={`${styles.muted} ${styles.status} ${styles.forked}`}>
      <BranchIcon />
      <span>
        Forked from{' '}
        {source ? (
          <button type="button" onClick={() => actions.openSession(root)}>
            {threadTitle(source)}
          </button>
        ) : (
          'an earlier chat'
        )}
        {' · Files stay as they are now'}
      </span>
    </p>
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

const QuoteIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z" />
    <path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z" />
  </svg>
);

export const BranchIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="6" y1="3" x2="6" y2="15" />
    <circle cx="18" cy="6" r="3" />
    <circle cx="6" cy="18" r="3" />
    <path d="M18 9a9 9 0 0 1-9 9" />
  </svg>
);

