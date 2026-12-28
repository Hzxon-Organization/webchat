import { useMemo } from 'react';
import { AGENT_LEVEL, ASK_WAIT_MS, forksChats, isPlainReply, LIMITS, mentions, queuesReplies, RESUME_WITHIN_MS, SESSION_CODE, steersTurns, stopsLate, takesSetup, type AgentRepoDTO, type ForkDTO, type PermitDTO, type RunDTO, type ScheduledTaskDTO, type SessionAboutDTO, type SessionEventDTO, type UserDTO } from '../../shared/types';
import { formatSince, formatUntil } from './components/format';
import type { Tone } from './components/PullTags';
import { receiptState } from './components/receipts';
import type { CardKind } from '../../shared/board';
import type { ChatConversation, ChatMessage } from './e2ee/keyring';
import type { Task } from './schedules';
import { otherMemberId, useAppState, type State } from './store';

export const THREAD_TTL_MS = 24 * 60 * 60_000;

type Ask = { message: ChatMessage & { permit: Extract<PermitDTO, { kind: 'question' }> }; answered: boolean };

export interface Thread {
  kind: 'question' | 'card' | 'proposal';
  root: string;
  request?: number;
  conversationId: number;
  repo: string;
  workspace?: string;
  harness?: string;
  project?: number;
  messages: ChatMessage[];
  task?: Task;
  state: 'working' | 'answered' | 'failed' | 'unsent' | 'ended' | 'draft' | 'waiting' | 'unfinished' | 'done' | 'stale' | 'paused' | 'planned' | 'asking' | 'later';
  last: number;
  progress?: string;
  ask?: Ask;
  /** The requests that wait for an answer, the oldest first. */
  open?: Ask[];
  added: Record<string, string>;
  steps?: Array<{ id: number; at: number; events: SessionEventDTO[] }>;
  about?: SessionAboutDTO;
  code?: string;
  settle?: { on: boolean; at: number };
  mark?: Omit<NonNullable<ChatMessage['mark']>, 'to'>;
  queued?: ChatMessage[];
  /** Queued messages that their owner sent into the running turn, until the agent says more. */
  steered?: string[];
}

export const THREAD_STATE: Record<Thread['state'], { label: string; tone: Tone }> = {
  working: { label: 'Working…', tone: 'info' },
  answered: { label: 'Answered', tone: 'ok' },
  failed: { label: 'Couldn’t answer', tone: 'danger' },
  unsent: { label: 'Not sent', tone: 'danger' },
  ended: { label: 'Ended', tone: 'muted' },
  draft: { label: 'Draft ready', tone: 'ok' },
  waiting: { label: 'Waiting for you', tone: 'warn' },
  unfinished: { label: 'Couldn’t finish', tone: 'danger' },
  done: { label: 'Done', tone: 'muted' },
  stale: { label: 'No longer holds', tone: 'warn' },
  paused: { label: 'Paused', tone: 'warn' },
  planned: { label: 'Waiting for your word', tone: 'warn' },
  asking: { label: 'Asking you', tone: 'warn' },
  later: { label: 'Continues later', tone: 'info' },
};

export const startAt = ({ prompt }: ChatMessage) => (prompt?.kind === 'reply' ? prompt.startAt : undefined);

export const startsAt = ({ queued }: Thread, now = Date.now()) => queued?.map(startAt).find((at) => at && at > now);

export function limitResets({ state, about }: Pick<Thread, 'state' | 'about'>, now = Date.now()) {
  if (state !== 'failed') return;
  const usedUp = (['session', 'week', 'fable'] as const).filter((key) => about?.limits?.[key] === 100 && (key !== 'fable' || /fable/i.test(about.model ?? '')));
  const at = Math.max(...usedUp.map((key) => (about?.ends?.[key] ?? Infinity) * 1000));
  return at > now && at - now <= RESUME_WITHIN_MS ? at : undefined;
}

export const snoozedUntil = ({ mark }: Pick<Thread, 'mark'>, now = Date.now()) => (mark?.until && mark.until > now ? mark.until : undefined);

export function snoozeChoices(now = Date.now()) {
  const today = new Date(now);
  const at = (days: number, hour: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, hour).getTime();
  return [
    { label: 'Later today', until: Math.max(at(0, 18), now + 3 * 60 * 60_000) },
    { label: 'Tomorrow morning', until: at(1, 9) },
    { label: 'Next week', until: at(8 - (today.getDay() || 7), 9) },
  ];
}

export const pinnedFirst = (threads: Thread[]) => [...threads].sort((a, b) => +!!b.mark?.pinned - +!!a.mark?.pinned);

export function threadGroup(thread: Pick<Thread, 'state' | 'last' | 'settle' | 'mark'>, merged: boolean, now = Date.now()): 'waiting' | 'working' | 'done' | 'settled' {
  const { state, mark } = thread;
  const kept = mark?.pinned || mark?.until !== undefined ? false : undefined;
  const settled = thread.settle && thread.settle.at >= thread.last ? thread.settle.on : kept;
  if (settled || snoozedUntil(thread, now)) return 'settled';
  if (state === 'asking' || state === 'waiting' || state === 'planned' || state === 'paused') return 'waiting';
  if (settled === undefined && (merged || state === 'ended' || state === 'done' || state === 'stale')) return 'settled';
  return state === 'working' || state === 'later' ? 'working' : 'done';
}

const RUN_STATE: Partial<Record<RunDTO['kind'], Thread['state']>> = {
  claimed: 'working',
  fixing: 'working',
  fix: 'working',
  done: 'draft',
  review: 'waiting',
  failed: 'unfinished',
  ended: 'done',
  nocopy: 'waiting',
  clone: 'working',
  stale: 'stale',
  decision: 'waiting',
  overlap: 'waiting',
  merged: 'done',
  closed: 'done',
  paused: 'paused',
  planned: 'planned',
};

const LEAVES_SNOOZE = new Set<Thread['state'] | undefined>([undefined, 'working', 'done', 'stale']);

export interface Seat extends AgentRepoDTO {
  agent: UserDTO;
  noFolder?: boolean;
}

export function seatFor(agent: UserDTO, repo: string): Seat | undefined {
  const seat = agent.agentRepos.find((s) => s.repo.toLowerCase() === repo.toLowerCase());
  if (seat?.online || !agent.protocol) return seat && { ...seat, agent };
  return { repo, online: agent.online, lastSeen: agent.lastSeen ?? 0, protocol: agent.protocol, agent, noFolder: !seat || agent.online };
}

export const UPDATE = 'Your agent is too old for this. Run webchat-agent setup in a terminal on your machine to update it.';

export const WAKE = 'Your machine must be awake and logged in, with the webchat-agent services running. If you put your agent to sleep, run webchat-agent wake in a terminal there.';

const LATE = 'If this waits more than 10 minutes, your agent will ask you to send it again.';
export const NO_ANSWER = `Your machine isn’t answering, so no answer can come yet. ${WAKE} ${LATE}`;

export function laterLine({ queued }: Thread, chat: ChatConversation, online: boolean, now: number) {
  const message = queued!.find(startAt)!;
  const at = startAt(message)!;
  if (message.id <= 0 || receiptState(chat, message.id, message.senderId!) === 'sent') return online ? `Waiting for your machine to take this. ${LATE}` : NO_ANSWER;
  if (now < at) return `Waits until ${formatUntil(at)}. If your machine sleeps then, this starts once it wakes.`;
  return online ? 'Starting…' : 'Your machine isn’t answering, so this starts once it does.';
}

export const asleep = (lastSeen: number | null) => `Your agent is asleep${lastSeen ? ` since ${formatSince(lastSeen)}` : ''}`;

export const STARTING = 'Your agent is starting…';

const APP_AGENT_KEY = 'webchat.appAgent';

export const appAgentId = () => Number(localStorage.getItem(APP_AGENT_KEY)) || undefined;
export const rememberAppAgent = (id: number) => localStorage.setItem(APP_AGENT_KEY, String(id));

export function blockedBy(seat: { protocol: number; online: boolean; lastSeen: number | null } | undefined, setup = false) {
  if (!seat || seat.protocol < AGENT_LEVEL.answers || (setup && !takesSetup(seat.protocol))) return UPDATE;
  if (!seat.online) return `${asleep(seat.lastSeen)}. ${WAKE}`;
  return '';
}

export const awaySince = (seat: { protocol: number; online: boolean; lastSeen: number | null } | undefined) =>
  seat && !seat.online && stopsLate(seat.protocol) ? (seat.lastSeen ?? 0) : undefined;

export const isCancel = (m: ChatMessage) => m.prompt?.kind === 'cancel' || m.run?.kind === 'cancel';

export function isStopping({ state, about, messages }: Thread, pending: State['pending']) {
  const last = messages.at(-1)!;
  const busy = state === 'working' || state === 'asking' || state === 'later' || state === 'paused' || state === 'planned' || (state !== 'ended' && !!about?.tasks?.length);
  return busy && isCancel(last) && pending[last.clientId ?? ''] !== 'failed';
}

export const ENDED = 'This conversation ended after a day with no reply.';
export const QUEUE_FULL = `The queue is full (${LIMITS.queuedReplies} messages waiting). Wait for an answer before sending another.`;
const FINISHED = 'This run has finished, so it takes no more replies.';

const NO_REPLY: Partial<Record<Thread['state'], string>> = {
  ended: ENDED,
  done: FINISHED,
  stale: FINISHED,
  unfinished: 'This run stopped before a draft was ready. Start it again in the chat.',
  asking: 'Your agent asks you something. Answer it in the chat first.',
};

export function replyBlock(thread: Thread, agent: Parameters<typeof blockedBy>[0], pending: State['pending']) {
  const { state, kind, queued } = thread;
  const never = NO_REPLY[state] || blockedBy(agent);
  if (never) return never;
  if (kind === 'card' && state === 'unsent') return 'Your last message to this run was not sent. Retry it in the chat first.';
  if (isStopping(thread, pending)) return 'Your agent is stopping. Wait until it has.';
  if (state !== 'working') return '';
  if (kind === 'card' || !queuesReplies(agent!.protocol)) return 'Your agent still works. Wait until its turn has ended.';
  return (queued?.length ?? 0) < LIMITS.queuedReplies ? '' : QUEUE_FULL;
}

export const short = (repo: string) => repo.slice(repo.indexOf('/') + 1);

export const ownAgents = (users: State['users'], meId: number | undefined) => Object.values(users).filter((u) => u.agentOwner === meId && !u.deleted);

export function mentioned(text: string, agents: UserDTO[]) {
  return [...agents].sort((a, b) => b.displayName.length - a.displayName.length).find((a) => mentions(text, a.displayName));
}

const unsent = (m: ChatMessage, pending: State['pending']) => pending[m.clientId ?? ''] === 'failed';

export const ready = (seat: AgentRepoDTO) => seat.online && seat.protocol >= AGENT_LEVEL.answers;

export function agentOf(state: Pick<State, 'users' | 'me'>, conversation: ChatConversation): UserDTO | undefined {
  const otherId = otherMemberId(conversation, state.me?.id);
  const other = otherId === undefined ? undefined : state.users[otherId];
  return other && other.agentOwner === state.me?.id && !other.deleted ? other : undefined;
}

export const agentChats = (state: Pick<State, 'users' | 'me' | 'conversations'>) => Object.values(state.conversations).filter((c) => agentOf(state, c));

export const isNote = (m: ChatMessage) => !!(m.added || m.dismissed || m.mark || m.link || m.use);

export const unsentNotes = (state: Pick<State, 'messages' | 'pending'>, chats: ChatConversation[]) =>
  chats.flatMap((c) => (state.messages[c.id] ?? []).filter((m) => isNote(m) && unsent(m, state.pending)));

export function tickedSkills(state: Pick<State, 'users' | 'me' | 'conversations' | 'messages' | 'pending'>, team: number, owner: number) {
  const ticks = new Map<string, boolean>();
  const notes = agentChats(state).flatMap((c) => state.messages[c.id] ?? []);
  for (const m of inOrder(notes)) if (m.use?.team === team && m.senderId === state.me?.id && !unsent(m, state.pending)) ticks.set(m.use.skill, m.use.on && m.use.approver === owner);
  return [...ticks].filter(([, on]) => on).map(([skill]) => skill);
}

export function threadsOf(messages: ChatMessage[], meId: number, agentId: number, pending: State['pending'] = {}, now = Date.now()): Thread[] {
  const threads = new Map<string, Thread>();
  const requests = new Map<number, Thread>();
  const drafted = new Set<Thread>();
  const asked = new Map<string, Thread>();
  const open = new Map<Thread, Map<string, Ask>>();
  const waiting = new Map<Thread, ChatMessage[]>();
  const nextQueue = new Map<Thread, string[]>();
  const tasks: Task[] = [];
  let held: ScheduledTaskDTO[] = [];
  const advance = (thread: Thread) => {
    const q = nextQueue.get(thread);
    if (!q) return;
    nextQueue.delete(thread);
    const list = waiting.get(thread);
    if (!list?.length) return;
    const at = list.findIndex((m) => m.clientId === q[0]);
    if (at === -1) return;
    const keep = new Set(q);
    const left: ChatMessage[] = [];
    for (let i = 0; i < at; i++) {
      const m = list[i]!;
      const status = m.clientId ? pending[m.clientId] : undefined;
      if (keep.has(m.clientId ?? '') || status === 'sending' || status === 'failed') left.push(m);
      else thread.messages.push(m);
    }
    thread.messages.push(list[at]!);
    left.push(...list.slice(at + 1));
    if (left.length) waiting.set(thread, left);
    else waiting.delete(thread);
  };
  const wake = (thread: Thread) => delete thread.mark?.until;
  const flush = (thread: Thread) => {
    const list = waiting.get(thread);
    if (!list?.length) return;
    waiting.delete(thread);
    const [first] = list as [ChatMessage];
    const goesAfter = ({ createdAt, prompt }: ChatMessage) =>
      createdAt > first.createdAt && (prompt?.kind === 'cancel' || ((prompt?.kind === 'failed' || (prompt?.kind === 'answer' && startAt(first))) && !prompt.queue?.includes(first.clientId!)));
    let at = thread.messages.length;
    while (at > 0 && goesAfter(thread.messages[at - 1]!)) at--;
    thread.messages.splice(at, 0, ...list);
  };
  for (const message of messages) {
    const prompt = message.prompt;
    if (message.security !== 'encrypted' || (isNote(message) && !message.added && unsent(message, pending))) continue;
    const permit = message.permit;
    if (permit) {
      if (permit.kind === 'question') {
        const thread = permit.request !== undefined ? requests.get(permit.request) : threads.get(permit.to ?? '');
        if (!thread || message.senderId !== agentId || !message.clientId) continue;
        advance(thread);
        asked.set(message.clientId, thread);
        thread.messages.push(message);
        if (thread.state !== 'asking') open.set(thread, new Map());
        open.get(thread)!.set(message.clientId, { message: message as ChatMessage & { permit: typeof permit }, answered: false });
        thread.state = 'asking';
        wake(thread);
        thread.last = Math.max(thread.last, message.createdAt);
        delete thread.progress;
        continue;
      }
      const thread = asked.get(permit.to);
      const asks = thread && open.get(thread);
      const ask = asks?.get(permit.to);
      if (!ask) continue;
      if (permit.kind === 'answer' && message.senderId === meId) {
        ask.answered = !unsent(message, pending);
        wake(thread!);
        if (ask.message.permit.questions) thread!.messages.push(message);
      } else if (permit.kind === 'settled' && message.senderId === agentId) {
        if (permit.outcome === 'stale') ask.answered = false;
        else if (asks!.delete(permit.to) && !asks!.size && thread!.state === 'asking') thread!.state = 'working';
      }
      continue;
    }
    if (message.added && message.senderId === meId) {
      const thread = threads.get(message.added.to);
      if (thread) thread.added[message.added.draft] = message.added.card;
      if (thread?.kind === 'proposal') thread.state = 'done';
      continue;
    }
    if (message.dismissed && message.senderId === meId) {
      const thread = threads.get(message.dismissed.to);
      if (thread) {
        thread.settle = { on: !message.dismissed.undo, at: message.createdAt };
        wake(thread);
      }
      if (thread?.kind === 'proposal' && thread.state === 'draft' && !message.dismissed.undo) thread.state = 'ended';
      continue;
    }
    if (message.mark && message.senderId === meId) {
      const { to, ...fields } = message.mark;
      const thread = threads.get(to);
      if (thread) thread.mark = { ...thread.mark, ...fields };
      if (fields.until !== undefined) delete thread?.settle;
      continue;
    }
    if (message.schedule && !('remove' in message.schedule) && message.senderId === meId) {
      tasks.push(message.schedule);
      continue;
    }
    if (message.scheduleState && message.senderId === agentId) {
      held = message.scheduleState;
      continue;
    }
    if (message.board?.kind === 'proposal') {
      const { project, repo } = message.board;
      if (message.senderId === agentId && message.clientId) {
        threads.set(message.clientId, { kind: 'proposal', root: message.clientId, conversationId: message.conversationId, repo, project, messages: [message], state: 'draft', last: message.createdAt, added: {} });
      }
      continue;
    }
    const run = message.run;
    if (run?.kind === 'request') {
      if (message.senderId === meId && message.clientId) {
        const state = pending[message.clientId] === 'failed' ? 'unsent' : 'working';
        const thread: Thread = { kind: 'card', root: message.clientId, request: message.id, conversationId: message.conversationId, repo: run.repo ?? '', harness: run.harness, messages: [message], state, last: message.createdAt, added: {}, ...(run.code && { code: run.code }) };
        threads.set(message.clientId, thread);
        requests.set(message.id, thread);
      }
      continue;
    }
    if (run) {
      const thread = requests.get(run.request);
      const fromMe = run.kind === 'cancel' || run.kind === 'fix' || run.kind === 'clone';
      if (!thread || message.senderId !== (fromMe ? meId : agentId)) continue;
      thread.last = Math.max(thread.last, message.createdAt);
      if (run.kind === 'progress') {
        thread.progress = run.note;
        continue;
      }
      delete thread.progress;
      const ahead = thread.messages.at(-1)!;
      if (ahead.run?.kind === 'note' && ahead.run.more) thread.messages[thread.messages.length - 1] = { ...message, text: ahead.text + message.text };
      else thread.messages.push(message);
      if (run.kind === 'done') drafted.add(thread);
      if (run.kind === 'fixing') delete thread.about?.watch;
      let state = RUN_STATE[run.kind];
      if (fromMe || !LEAVES_SNOOZE.has(state)) wake(thread);
      if (run.kind === 'failed' && drafted.has(thread)) state = 'draft';
      if (fromMe && pending[message.clientId ?? ''] === 'failed') state = 'unsent';
      thread.state = state ?? thread.state;
      continue;
    }
    if (!prompt) continue;
    if (prompt.kind === 'prompt') {
      if (message.senderId === meId && message.clientId) {
        const state = pending[message.clientId] === 'failed' ? 'unsent' : 'working';
        threads.set(message.clientId, { kind: 'question', root: message.clientId, conversationId: message.conversationId, repo: prompt.repo ?? '', ...(prompt.workspace && { workspace: prompt.workspace }), harness: prompt.harness, project: prompt.project, messages: [message], state, last: message.createdAt, added: {}, ...(prompt.code && { code: prompt.code }) });
      }
      continue;
    }
    if (prompt.kind === 'due') {
      const sent = tasks.filter((t) => t.id === prompt.schedule);
      const task = sent.find((t) => held.some((h) => h.id === t.id && h.sentAt === t.sentAt)) ?? sent.at(-1);
      if (task && message.senderId === agentId && message.clientId) {
        threads.set(message.clientId, { kind: 'question', root: message.clientId, conversationId: message.conversationId, repo: task.repo, harness: task.harness, project: task.project, messages: [message], task, state: 'working', last: message.createdAt, added: {} });
      }
      continue;
    }
    if (prompt.kind === 'events') {
      const thread = threads.get(prompt.to);
      if (thread && message.senderId === agentId) {
        if (prompt.events.length || prompt.took) advance(thread);
        delete thread.steered;
        const taken = prompt.took && waiting.get(thread)?.find((m) => m.clientId === prompt.took);
        if (taken) {
          waiting.set(thread, waiting.get(thread)!.filter((m) => m !== taken));
          thread.messages.push({ ...taken, id: message.id, createdAt: message.createdAt });
          if (thread.state === 'later') Object.assign(thread, { state: 'working', last: message.createdAt });
        }
        (thread.steps ??= []).push({ id: message.id, at: message.createdAt, events: prompt.events });
        if (prompt.about) thread.about = { ...thread.about, ...prompt.about };
        if (prompt.events.length && thread.kind === 'question' && (thread.state === 'answered' || thread.state === 'failed')) thread.state = 'working';
      }
      continue;
    }
    const thread = threads.get(prompt.to);
    const fromMe = prompt.kind === 'reply' || prompt.kind === 'cancel' || prompt.kind === 'clone' || prompt.kind === 'publish' || prompt.kind === 'steer';
    if (!thread || message.senderId !== (fromMe ? meId : agentId)) continue;
    if (prompt.kind === 'steer') {
      if (pending[message.clientId ?? ''] !== 'failed') (thread.steered ??= []).push(prompt.message);
      continue;
    }
    if (!fromMe) delete thread.steered;
    if (prompt.kind !== 'note') wake(thread);
    if (startAt(message)) {
      flush(thread);
      waiting.set(thread, [message]);
      thread.state = pending[message.clientId ?? ''] === 'failed' ? 'unsent' : 'later';
      thread.last = Math.max(thread.last, message.createdAt);
      continue;
    }
    if (prompt.kind === 'reply' && !prompt.handover && (thread.state === 'working' || thread.state === 'asking')) {
      const list = waiting.get(thread) ?? [];
      list.push(message);
      waiting.set(thread, list);
      thread.last = Math.max(thread.last, message.createdAt);
      continue;
    }
    if (prompt.kind === 'reply' || (prompt.kind === 'publish' && thread.state !== 'later')) flush(thread);
    else if (!(prompt.kind === 'answer' && prompt.card)) advance(thread);
    const previous = thread.messages.at(-1)!;
    const part = (m: ChatMessage) => m.prompt?.kind === 'answer' && !m.prompt.card && !m.prompt.pull;
    if (part(message) && part(previous) && thread.state !== 'working') thread.messages[thread.messages.length - 1] = { ...previous, text: previous.text + message.text, prompt: message.prompt };
    else thread.messages.push(message);
    if (prompt.kind !== 'note') thread.last = Math.max(thread.last, message.createdAt);
    if (prompt.kind === 'reply' && prompt.handover?.summary !== undefined) {
      thread.harness = prompt.handover.harness;
      thread.about = prompt.handover.own === undefined ? undefined : { own: prompt.handover.own };
    }
    if (prompt.kind === 'reply' || prompt.kind === 'clone' || prompt.kind === 'publish') thread.state = pending[message.clientId ?? ''] === 'failed' ? 'unsent' : 'working';
    else if (prompt.kind === 'answer' || prompt.kind === 'failed') {
      const later = waiting.get(thread)?.find(startAt)?.clientId;
      const queue = prompt.queue?.filter((id) => id !== later);
      if (queue?.length) {
        thread.state = 'working';
        nextQueue.set(thread, queue);
      } else if (queue && later) thread.state = 'later';
      else thread.state = prompt.kind === 'answer' ? 'answered' : 'failed';
    } else if (prompt.kind === 'nocopy') thread.state = 'waiting';
    else if (prompt.kind === 'summary') thread.state = 'answered';
  }
  for (const t of threads.values()) {
    advance(t);
    if (t.state !== 'working' && t.state !== 'asking' && t.state !== 'later') flush(t);
    const queued = waiting.get(t);
    if (queued?.length) t.queued = queued;
    if (t.state === 'asking') {
      const asks = [...open.get(t)!.values()];
      t.open = asks.filter((a) => !a.answered);
      t.ask = t.open[0] ?? asks[0];
    }
  }
  return [...threads.values()].map((t) => (t.kind === 'question' && t.state !== 'later' && now - t.last > (t.state === 'asking' ? ASK_WAIT_MS : THREAD_TTL_MS) ? { ...t, state: 'ended' as const } : t)).sort((a, b) => b.last - a.last);
}

export function canSendNow(thread: Thread, { prompt }: ChatMessage, protocol: number, harnesses: { name: string; knobs?: string[] }[] | undefined) {
  return isPlainReply(prompt) && thread.state === 'working' && steersTurns(protocol) && !!harnesses?.find((h) => h.name === thread.harness)?.knobs?.includes('steers');
}

export function threadProject(thread: Thread, docs: State['docs'], conversations: State['conversations']) {
  const run = thread.messages[0]!.run;
  if (thread.kind !== 'card') return thread.project;
  return run?.kind === 'request' ? conversations[docs[run.docId]?.conversationId ?? 0]?.projectId : undefined;
}

export const codeTitle = (code: string | undefined, t: Thread) => (code ? `${code} ` : '') + threadTitle(t);

export type ForkPoint = { fork?: ForkDTO; edits?: string; files?: true };

export function forkAt(thread: Thread, i: number, level: number): ForkPoint | undefined {
  const { id, prompt, clientId, text } = thread.messages[i]!;
  if (thread.kind !== 'question' || !forksChats(level) || id <= 0) return undefined;
  const answers = (m: ChatMessage) => m.prompt?.kind === 'answer' && !m.prompt.card;
  if (answers(thread.messages[i]!)) return { fork: { from: thread.root, at: clientId! } };
  if ((prompt?.kind !== 'prompt' && (prompt?.kind !== 'reply' || prompt.handover)) || prompt.card) return undefined;
  const before = thread.messages.slice(0, i).findLast(answers);
  if (!before && (prompt.kind !== 'prompt' || prompt.resume)) return undefined;
  return { edits: text, fork: before ? { from: thread.root, at: before.clientId! } : prompt.kind === 'prompt' ? prompt.fork : undefined, ...(prompt.files?.length && { files: true }) };
}

export const threadTitle = (t: Thread) => (t.kind === 'card' ? t.messages[0]!.text.replace(/^Run /, '') : t.mark?.title || t.messages[0]!.text);

const pullIn = (m: ChatMessage) => (m.run && 'pull' in m.run ? m.run.pull : m.prompt?.kind === 'answer' ? m.prompt.pull : undefined);

export function threadPull(t: Thread) {
  const last = t.messages.findLast(pullIn);
  return last && pullIn(last);
}

const TITLE_SHOWN = 50;
const [LINE_BEFORE, LINE_AFTER] = [18, 120];

export function searchThreads(threads: Thread[], query: string, codes: Map<string, string> | undefined) {
  const words = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'i');
  const [titled, said]: [Thread[], Thread[]] = [[], []];
  const lines = new Map<string, { message: number; before: string; match: string; after: string }>();
  for (const t of threads) {
    if (words.test(codeTitle(codes?.get(t.root), t).slice(0, TITLE_SHOWN))) {
      titled.push(t);
      continue;
    }
    const message = [...t.messages, ...(t.queued ?? [])].findLast((m) => words.test(m.text));
    if (!message) continue;
    const { 0: match, index } = words.exec(message.text)!;
    const from = index - LINE_BEFORE;
    const end = index + match.length;
    const before = from > 0 ? `…${message.text.slice(from, index).replace(/^\S*\s+/, '')}` : message.text.slice(0, index);
    lines.set(t.root, { message: message.id, before, match, after: message.text.slice(end, end + LINE_AFTER) });
    said.push(t);
  }
  return { threads: [...titled, ...said], lines };
}

export function threadCard(thread: Thread, docs: State['docs'], conversations: State['conversations']) {
  const run = thread.messages[0]!.run;
  const projectId = threadProject(thread, docs, conversations);
  return run?.kind === 'request' && projectId ? { projectId, docId: run.docId, section: run.section } : undefined;
}

export function answerDrafts(thread: Thread) {
  const drafted = (m: ChatMessage) => (m.prompt?.kind === 'answer' ? m.prompt.card : undefined);
  const last = thread.messages.findLastIndex(drafted);
  const from = thread.messages.findLastIndex((m, i) => i < last && !drafted(m)) + 1;
  return thread.messages.slice(from, last + 1).flatMap((message) => (thread.added[message.clientId ?? ''] ? [] : [{ message, draft: drafted(message)! }]));
}

export function draftsAhead(thread: Thread, message: ChatMessage, kind: CardKind) {
  let ahead = 0;
  for (let i = thread.messages.findIndex((m) => m.clientId === message.clientId) - 1; i >= 0; i--) {
    const m = thread.messages[i]!;
    const draft = m.prompt?.kind === 'answer' ? m.prompt.card : m.run?.kind === 'draft' || m.run?.kind === 'stale' || m.run?.kind === 'decision' ? m.run.card : undefined;
    if (!draft) break;
    if (draft.kind === kind && !draft.replaces && !thread.added[m.clientId ?? '']) ahead++;
  }
  return ahead;
}

function openProposals(threads: Thread[]) {
  const seen = new Set<string>();
  return [...threads]
    .sort((a, b) => b.last - a.last)
    .flatMap((thread) => {
      const message = thread.messages[0]!;
      if (thread.kind !== 'proposal' || message.board?.kind !== 'proposal') return [];
      const draft = message.board.card;
      const key = `${thread.project}:${thread.repo.toLowerCase()}:${draft.replaces?.card ?? `${draft.kind}:${draft.title.trim().toLowerCase()}`}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return thread.state === 'draft' ? [{ thread, message, draft }] : [];
    });
}

export const waitingProposals = (threads: Thread[], projectId: number) => openProposals(threads).filter(({ thread }) => thread.project === projectId);

export function useAgentChat(agent: UserDTO | undefined) {
  return useAgentChats().find((c) => agent && c.members.some((m) => m.userId === agent.id));
}

export function useAgentChats() {
  const conversations = useAppState((s) => s.conversations);
  const users = useAppState((s) => s.users);
  const me = useAppState((s) => s.me);
  return useMemo(() => agentChats({ users, me, conversations }), [users, me, conversations]);
}

export const proposalsWaiting = (threads: Thread[]) => openProposals(threads).length;

const THREADS_KEPT_MS = 60_000;
const threadCache = new WeakMap<ChatMessage[], { from: unknown[]; at: number; threads: Thread[] }>();

function chatThreads(s: Pick<State, 'users' | 'me' | 'messages' | 'pending'>, chats: ChatConversation[]) {
  const me = s.me;
  if (!me) return [];
  return chats.flatMap((chat) => {
    const agentId = agentOf(s, chat)!.id;
    const messages = s.messages[chat.id];
    if (!messages) return [];
    const from = [me.id, agentId, s.pending];
    const known = threadCache.get(messages);
    if (known && Date.now() - known.at < THREADS_KEPT_MS && from.every((v, i) => v === known.from[i])) return known.threads;
    const threads = threadsOf(messages, me.id, agentId, s.pending);
    threadCache.set(messages, { from, at: Date.now(), threads });
    return threads;
  });
}

export function useAgentThreads() {
  const chats = useAgentChats();
  const users = useAppState((s) => s.users);
  const me = useAppState((s) => s.me);
  const messages = useAppState((s) => s.messages);
  const pending = useAppState((s) => s.pending);
  return useMemo(() => {
    const threads = chatThreads({ users, me, messages, pending }, chats);
    return { chats, threads: threads.sort((a, b) => b.last - a.last) };
  }, [chats, users, me, messages, pending]);
}

let runs: { from: unknown[]; signature: string } | undefined;

export function runSignature(state: State) {
  const from = [state.users, state.me, state.conversations, state.messages];
  if (!runs || from.some((v, i) => v !== runs!.from[i])) {
    const signature = agentChats(state)
      .flatMap((c) => (state.messages[c.id] ?? []).filter((m) => m.run).map((m) => `${m.id}:${m.run!.kind}`))
      .join();
    runs = { from, signature };
  }
  return runs.signature;
}

export const folderName = (folder: string) => folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;

export function workspacesOf(s: Pick<State, 'users' | 'me' | 'conversations' | 'messages' | 'pending'>, agents: UserDTO[]) {
  const chats = agentChats(s);
  return agents.flatMap((agent) => {
    const chat = chats.find((c) => c.members.some((m) => m.userId === agent.id));
    const list = chat && s.messages[chat.id]?.findLast((m) => m.senderId === agent.id && m.workspaces)?.workspaces;
    const links = new Map<string, boolean>();
    for (const m of (chat && s.messages[chat.id]) ?? []) if (m.link && m.senderId === s.me?.id && !unsent(m, s.pending)) links.set(`${m.link.workspace} ${m.link.team}`, m.link.on);
    const teamsOf = (id: string) => [...links].filter(([key, on]) => on && key.startsWith(`${id} `)).map(([key]) => Number(key.split(' ')[1]));
    return (list ?? []).map((w) => ({ agent, ...w, teams: teamsOf(w.id) }));
  });
}

export function useWorkspaces(agents: UserDTO[]) {
  const users = useAppState((s) => s.users);
  const me = useAppState((s) => s.me);
  const conversations = useAppState((s) => s.conversations);
  const messages = useAppState((s) => s.messages);
  const pending = useAppState((s) => s.pending);
  return useMemo(() => workspacesOf({ users, me, conversations, messages, pending }, agents), [agents, users, me, conversations, messages, pending]);
}

export function projectsOf(spaces: Workspace[]) {
  const byKey = new Map(spaces.map((s) => [`${s.agent.id} ${s.id}`, s]));
  const inner = new Set(spaces.flatMap((w) => (w.also ?? []).map((id) => byKey.get(`${w.agent.id} ${id}`))));
  return spaces.filter((w) => !inner.has(w)).map((w) => ({ ...w, title: w.name ?? folderName(w.folder), folders: [w.folder, ...(w.also ?? []).flatMap((id) => byKey.get(`${w.agent.id} ${id}`)?.folder ?? [])] }));
}

export type Workspace = ReturnType<typeof useWorkspaces>[number];

export const folderOf = <T extends { id: string; also?: string[] }>(folders: T[], workspace: string | undefined) =>
  workspace ? folders.find((p) => p.id === workspace || p.also?.includes(workspace)) : undefined;

export function homeOf(project: number | null | undefined, workspace: string | undefined, teams: number[], folders: Array<{ id: string; also?: string[] }>) {
  if (project != null && teams.includes(project)) return `t:${project}`;
  const folder = folderOf(folders, workspace);
  return folder ? `f:${folder.id}` : 'none';
}

export const agentTeams = (projects: State['projects'], meId: number | undefined, agentIds: number[]) =>
  Object.values(projects).filter((p) => meId !== undefined && p.memberIds.includes(meId) && agentIds.some((id) => p.memberIds.includes(id)));

export function freePrefix(name: string, taken: Set<string>) {
  const words = name.normalize('NFD').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const letters = words.join('') || 'P';
  const base = words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 4) : letters.slice(0, 3);
  for (let length = base.length; length <= 8; length++) {
    const prefix = length === base.length ? base : letters.slice(0, length);
    if (!taken.has(prefix)) return prefix;
  }
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

type CodeState = Pick<State, 'users' | 'me' | 'conversations' | 'messages' | 'pending' | 'projects' | 'docs' | 'historyComplete'>;

function codesOf(s: CodeState) {
  const me = s.me;
  const chats = agentChats(s);
  if (!me || chats.some((c) => !s.historyComplete[c.id])) return undefined;
  const agents = ownAgents(s.users, me.id);
  const teams = agentTeams(s.projects, me.id, agents.map((a) => a.id)).map((p) => p.id);
  const folders = projectsOf(workspacesOf(s, agents));
  const nameOf = (home: string) => (home.startsWith('t:') ? s.projects[Number(home.slice(2))]!.name : folders.find((p) => `f:${p.id}` === home)!.title);
  const prefixes = new Map([['none', 'S']]);
  const used = new Map<string, Set<number>>();
  const top = new Map<string, number>();
  const prefixOf = (home: string) => {
    if (!prefixes.has(home)) prefixes.set(home, freePrefix(nameOf(home), new Set(prefixes.values())));
    return prefixes.get(home)!;
  };
  const rank = (t: Thread) => (t.messages[0]!.id > 0 ? t.messages[0]!.id : Infinity);
  const threads = chatThreads(s, chats)
    .filter((t) => t.kind !== 'proposal')
    .sort((a, b) => rank(a) - rank(b) || a.messages[0]!.createdAt - b.messages[0]!.createdAt);
  const homes = threads.map((t) => homeOf(threadProject(t, s.docs, s.conversations), t.workspace, teams, folders));
  const sealed = threads.map((t) => SESSION_CODE.exec(t.code ?? ''));
  homes.forEach((home, i) => {
    const prefix = sealed[i]?.[1];
    if (prefix && !prefixes.has(home) && ![...prefixes.values()].includes(prefix)) prefixes.set(home, prefix);
  });
  const codes = new Map(
    threads.map((t, i) => {
      const home = homes[i]!;
      const numbers = used.get(home) ?? new Set<number>();
      const asked = Number(sealed[i]?.[2]);
      const n = asked && !numbers.has(asked) ? asked : (top.get(home) ?? 0) + 1;
      used.set(home, numbers.add(n));
      top.set(home, Math.max(n, top.get(home) ?? 0));
      return [t.root, `${prefixOf(home)}-${n}`];
    }),
  );
  const next = (project: number | null | undefined, workspace?: string) => {
    const home = homeOf(project, workspace, teams, folders);
    return `${prefixOf(home)}-${(top.get(home) ?? 0) + 1}`;
  };
  return { codes, next };
}

let cached: { from: unknown[]; codes: ReturnType<typeof codesOf> } | undefined;

// useSyncExternalStore loops when its snapshot is a new object on each call, so the answer is kept until an input changes.
export function sessionCodes(s: CodeState) {
  const from = [s.users, s.me, s.conversations, s.messages, s.pending, s.projects, s.docs, s.historyComplete];
  if (!cached || from.some((v, i) => v !== cached!.from[i])) cached = { from, codes: codesOf(s) };
  return cached.codes;
}

export const seatKey = (seat: Seat) => `${seat.agent.id}:${seat.repo}`;

export const inOrder = (messages: ChatMessage[]) => [...messages.filter((m) => m.id > 0).sort((a, b) => a.id - b.id), ...messages.filter((m) => m.id < 0)];
