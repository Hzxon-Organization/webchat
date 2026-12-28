import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GROUPS, isPlainReply, LIMITS, RESUME_WITHIN_MS, type CardAskDTO, type CardDraftDTO, type ConversationDTO, type FileDTO, type ForkDTO, type MessageDTO, type PermissionMode } from '../shared/types.ts';
import type { MessageContent } from '../shared/e2ee.ts';
import { ApiError } from './api.ts';
import { fence, OWNER, retelling, type Said } from './briefs.ts';
import { clip, parts } from './drafts.ts';
import type { AgentClient, OpenedMessage } from './client.ts';
import { writeState } from './pluginFiles.ts';
import type { Place } from './pluginTypes.ts';
import { messageOf, REQUEST_TTL_MS } from './runs.ts';
import type { Task } from './schedules.ts';
import { loadState } from './pluginFiles.ts';

export const CONVERSATION_TTL_MS = 24 * 60 * 60_000;

interface Point {
  id: string;
  harness: string;
  own: boolean;
  session: string;
  at: string;
}

export interface Conversation {
  root: string;
  chat: number;
  repo?: string;
  workspace?: string;
  harness?: string;
  session: string;
  answered: boolean;
  begun?: true;
  prompt?: string;
  scratch?: string;
  fetched?: string;
  apart?: true;
  scheduled?: true;
  place?: Place & { repo?: string };
  retired?: Conversation['place'];
  closing?: string;
  working?: boolean;
  last: number;
  ended?: boolean;
  asks?: true;
  own?: true;
  events?: true;
  model?: string;
  effort?: string;
  mode?: PermissionMode;
  resumed?: true;
  ownSetup?: boolean;
  project?: number;
  skills?: string[];
  approver?: number;
  seen?: Record<string, { doc: string; section: string; hash: string }>;
  full?: true;
  pulls?: string;
  read?: number;
  attachments?: string;
  tasks?: true;
  queue?: string[];
  took?: string[];
  waits?: { id: string; at: number; sentAt: number; text: string };
  points?: Point[];
  fork?: ForkDTO & { point?: Point; told?: true; anew?: true };
  files?: FileDTO[];
  owed?: Array<{ id: string; at: number; content: MessageContent }>;
}

export type Answerer = (job: { conversation: Conversation; input: string; resume: boolean; signal: AbortSignal; card?: CardAskDTO; talk?: true; sent?: Promise<void>; publish?: string }) => Promise<{ reply: string; drafts?: CardDraftDTO[]; options?: string[]; pull?: { repo: string; number: number }; at?: string }>;

export const TALK_ONLY = '*A talk-only answer: I see only what this chat said and, in a channel, its team’s board. I cannot read files, run anything or reach GitHub.*';

const HOUR_MS = 60 * 60_000;
const POINTS = 200;
const OWED_MS = 7 * 24 * HOUR_MS;
const refuses = (error: unknown) => error instanceof ApiError && [400, 403, 404, 413].includes(error.status);

type Handover = { harness: string; own?: boolean };

interface TurnItem {
  stop: AbortController;
  id?: string;
  words?: string;
  deaf?: boolean;
  steering?: Promise<unknown>;
  dropped?: number;
  silent?: boolean;
  settled?: boolean;
}

const summaryAsk = ({ harness, own }: Handover) =>
  `Your owner hands this session over to ${own === undefined ? harness : `a new session of ${harness} ${own ? 'in their own setup' : 'in WebChat’s sandbox'}`}, which knows only what you write now and the files. In reply, write the summary it starts from: the goal, what is done, what is next, and anything it must not redo. Plain words, no drafts, in at most ${LIMITS.messageLength.toLocaleString('en')} characters: your owner sends it on in one message, and a longer one is cut.`;

const stopped = ({ tasks }: Conversation, dropped = 0) =>
  `I stopped, as you asked${dropped ? `, and dropped ${dropped === 1 ? 'the message' : `the ${dropped} messages`} that waited` : ''}.${tasks ? ' What runs in the background goes on. Press Stop again to end it.' : ''}`;

const handoverBrief = (summary: string) => `Your owner handed this session over to you from another session, with this summary of it. Go on from it.\n\n${summary.trim()}`;

export async function saidIn(client: AgentClient, chat: number, { before, after = 0, own }: { before?: number; after?: number; own: boolean }) {
  const page = await client.request<MessageDTO[]>('GET', `/conversations/${chat}/messages${before ? `?before=${before}` : ''}`);
  const opened = await Promise.all(page.filter((m) => m.kind === 'message' && (own || m.senderId !== client.id) && m.id > after).map((m) => client.open(m)));
  return opened.flatMap(({ content, security, senderId }) => {
    if (security !== 'encrypted' || !content?.text) return [];
    const sender = client.users.get(senderId!);
    const name = sender?.displayName ?? 'Someone';
    return [`${sender?.agentOwner != null && content.bot?.kind === 'post' ? `${content.bot.name} (${name})` : name}: ${content.text}`];
  });
}

async function saidUpTo(client: AgentClient, chat: number, { from, at }: ForkDTO, starts: Set<string>, before?: number): Promise<Said[]> {
  const thread: OpenedMessage[] = [];
  while (thread[0]?.clientId !== from) {
    const page = await client.request<MessageDTO[]>('GET', `/conversations/${chat}/messages${before ? `?before=${before}` : ''}`);
    if (!page.length) break;
    before = page[0]!.id;
    const opened = await Promise.all(page.filter((m) => m.kind === 'message' || m.clientId === from).map((m) => client.open(m)));
    const mine = opened.filter(({ security, clientId, content }) => security === 'encrypted' && (clientId === from || (content?.prompt && 'to' in content.prompt && content.prompt.to === from)));
    thread.unshift(...mine.slice(Math.max(0, mine.findIndex((m) => m.clientId === from))));
  }
  let shown: OpenedMessage[] = [];
  for (const message of thread) {
    const prompt = message.content!.prompt!;
    const waits = (m: OpenedMessage) => 'queue' in prompt && !!prompt.queue?.includes(m.clientId!);
    shown = [...shown.filter((m) => !waits(m)), message, ...shown.filter(waits)];
  }
  shown = shown.filter(({ content }, i) => {
    const [prompt, next] = [content!.prompt!, shown[i + 1]?.content!.prompt!.kind];
    return prompt.kind !== 'reply' || !prompt.startAt || (next !== 'reply' && next !== 'cancel');
  });
  const last = shown.findIndex((m) => m.clientId === at);
  if (thread[0]?.clientId !== from || last < 0) throw new Error('I could not find the answer you forked from. Start a new chat.');
  const more = shown.slice(last + 1).findIndex((m) => m.content!.prompt!.kind !== 'answer' || starts.has(m.clientId!));
  const root = thread[0].content!.prompt!;
  const said = root.kind === 'prompt' && root.fork ? await saidUpTo(client, chat, root.fork, starts, thread[0].id) : [];
  let joins = false;
  for (const { clientId, content } of more < 0 ? shown : shown.slice(0, last + 1 + more)) {
    const prompt = content!.prompt!;
    const [answer, card] = prompt.kind === 'answer' ? [true, prompt.card] : [false];
    if (joins && answer && !card && !starts.has(clientId!)) said.at(-1)!.text += content!.text;
    else if (answer) said.push({ who: 'You', text: `${content!.text}${card ? `\n\n${card.body}` : ''}` });
    else if (prompt.kind === 'prompt' || prompt.kind === 'due' || (prompt.kind === 'reply' && !prompt.handover)) said.push({ who: 'Your owner', text: content!.text, files: 'files' in prompt ? prompt.files : undefined });
    joins = answer && !card;
  }
  return said;
}

export class Conversations {
  private list: Conversation[] = [];
  private readonly turns = new Map<string, { chain: Promise<void>; queue: TurnItem[] }>();
  private written: Promise<void> = Promise.resolve();
  private readonly asked = new Map<number, { at: number[]; told?: boolean }>();
  private readonly sending = new Map<Conversation, Promise<void>>();
  private readonly refused = new Map<string, unknown>();
  private talking = 0;

  constructor(
    private readonly client: AgentClient,
    private readonly file: string,
    private readonly answer: Answerer,
    private readonly onEnd: (conversation: Conversation) => void = () => undefined,
    private readonly drop: (scratch: string) => Promise<void> = (scratch) => fs.rm(scratch, { recursive: true, force: true }),
    private readonly talks: (owner: boolean) => Promise<boolean> = async () => false,
    private readonly full: () => boolean = () => false,
    private readonly onChange: () => void = () => undefined,
    private readonly retire: (place: Place) => Promise<'worktree' | 'branch' | undefined> = async () => undefined,
    private readonly steerTurn: (conversation: Conversation, words: string) => Promise<void> = () => Promise.reject(new Error('No turn takes a message.')),
  ) {}

  get busy() {
    return this.talking > 0 || [...this.turns.values()].some((t) => t.queue.length > 0);
  }

  get activeRoots() {
    return [...this.turns.entries()].filter(([, t]) => t.queue.length > 0).map(([root]) => root);
  }

  get activeScheduled() {
    return this.activeRoots.filter((root) => this.list.some((c) => c.root === root && c.scheduled));
  }

  get isTalking() {
    return this.talking > 0;
  }

  async load() {
    this.list = await loadState<Conversation[]>(this.file, []);
  }

  async dropWaits() {
    for (const conversation of this.list) delete conversation.waits;
    await this.save();
  }

  find(root: string, chat: number) {
    return this.list.find((c) => c.root === root && c.chat === chat);
  }

  async recover() {
    for (const conversation of this.list.filter((c) => c.working || c.queue?.length)) {
      const waiting = Math.max(0, (conversation.queue?.length ?? 0) - 1);
      const took = conversation.took ?? [];
      conversation.working = false;
      delete conversation.queue;
      delete conversation.took;
      if (!conversation.answered) {
        conversation.begun = true;
        conversation.prompt = [conversation.prompt, ...took].join('\n\n');
      }
      const dropped = waiting ? `, and dropped ${waiting === 1 ? 'the message' : `the ${waiting} messages`} that waited` : '';
      await this.say(conversation, 'failed', `I stopped${took.length ? ` work on ${took.length + 1} messages` : ''}, because ${conversation.harness ?? 'the coding agent'} closed on your machine${dropped}. Send ${waiting || took.length ? 'them' : 'it'} again.`, undefined, this.waiting(conversation)).catch(() => undefined);
    }
    for (const conversation of this.list.filter((c) => c.tasks)) {
      delete conversation.tasks;
      if (conversation.events) await this.client.send(conversation.chat, { text: 'What the session runs with', prompt: { kind: 'events', to: conversation.root, events: [], about: { tasks: [] } } }, { kind: 'events' }).catch(() => undefined);
    }
    await this.save();
  }

  async handle(message: OpenedMessage) {
    const prompt = message.content?.prompt;
    if (message.security !== 'encrypted' || !prompt || (prompt.kind !== 'prompt' && prompt.kind !== 'reply' && prompt.kind !== 'cancel' && prompt.kind !== 'steer' && prompt.kind !== 'publish')) return;
    const chat = this.client.conversations.get(message.conversationId);
    if (!chat || (chat.type !== 'direct' && !GROUPS.on)) return;
    if (message.senderId !== this.client.owner) return chat.type === 'direct' ? undefined : this.talk(message, chat);
    if (chat.type !== 'direct' && !this.full()) return this.talk(message, chat);
    const mention = chat.type === 'direct' ? undefined : message.id;
    if (mention && (prompt.kind !== 'prompt' || prompt.agent !== this.client.id)) return;
    const text = message.content!.text;
    const live = mention ? this.list.findLast((c) => c.chat === message.conversationId && !c.ended) : undefined;
    const fresh = !live && prompt.kind === 'prompt';
    const fork = fresh ? prompt.fork : undefined;
    const source = mention ? undefined : this.list.find((c) => c.root === fork?.from && c.chat === message.conversationId);
    const conversation =
      live ?? (prompt.kind === 'prompt'
        ? message.clientId
          ? { root: message.clientId, chat: message.conversationId, repo: prompt.repo, ...(prompt.workspace && { workspace: prompt.workspace }), ...(prompt.worktree && { apart: prompt.worktree }), harness: prompt.harness, session: randomUUID(), answered: false, prompt: text, last: Date.now(), project: prompt.project, ...(prompt.skills && { skills: prompt.skills, approver: prompt.approver }), asks: prompt.asks, ...(prompt.own && { own: prompt.own }), ...(prompt.events && { events: prompt.events }), ...(prompt.model && { model: prompt.model }), ...(prompt.effort && { effort: prompt.effort }), ...(prompt.mode && { mode: prompt.mode }), ...(prompt.resume && { session: prompt.resume, answered: true, resumed: true as const, ownSetup: true }), ...(fork && { fork: { ...fork, point: source?.points?.find((p) => p.id === fork.at) } }) }
          : undefined
        : this.list.find((c) => c.root === prompt.to && c.chat === message.conversationId));
    if (!this.client.remember(message.clientId ?? '', prompt.sentAt)) return;
    if (!conversation) {
      if (prompt.kind === 'reply' || prompt.kind === 'publish') await this.client.send(message.conversationId, { text: 'I no longer know this conversation. Start a new one.', prompt: { kind: 'failed', to: prompt.to } });
      return;
    }
    if (fork && !source) return void (await this.say(conversation, 'failed', 'I no longer know the chat you forked from, so I did not start. Start a new chat.'));
    if (fresh && conversation.resumed && this.list.some((c) => !c.ended && c.session === conversation.session))
      return this.say(conversation, 'failed', 'Another conversation here already goes on with that session, so reply in that one.');
    const late = Math.abs(Date.now() - prompt.sentAt) > REQUEST_TTL_MS;
    if (prompt.kind === 'steer') return this.steer(conversation, prompt.message, late);
    if (conversation.waits && (prompt.kind === 'reply' || prompt.kind === 'cancel') && (!late || prompt.sentAt > conversation.waits.sentAt)) {
      delete conversation.waits;
      conversation.last = Date.now();
      const saved = this.save();
      if (prompt.kind === 'cancel' && !this.turns.get(conversation.root)?.queue.length) {
        await saved;
        return this.say(conversation, 'failed', stopped(conversation, 1));
      }
    }
    if (late) {
      if (fresh) {
        this.list.push(conversation);
        await this.save();
      }
      return this.say(conversation, 'failed', `I got this more than 10 minutes after you sent it, so I skipped it. ${mention ? 'Mention me' : 'Reply'} to ask again.`, undefined, this.waiting(conversation));
    }
    if (conversation.ended) return this.say(conversation, 'failed', 'This conversation ended after a day with no reply. Start a new one.');
    if (prompt.kind === 'cancel') {
      const queue = this.turns.get(conversation.root)?.queue ?? [];
      const active = queue.filter((t) => !t.stop.signal.aborted && !t.settled);
      if (active.length) {
        const [first, ...rest] = active;
        const held = queue[0]!.settled && active.some((t) => t.steering);
        first!.dropped = held ? active.length : rest.length;
        for (const later of rest) later.silent = true;
        this.dequeue(conversation, active.map((t) => t.id).filter((id): id is string => !!id));
        for (const item of active) item.stop.abort();
        if (held) this.onEnd(conversation);
        await this.save();
      } else this.onEnd(conversation);
      return;
    }
    if (prompt.kind === 'publish') {
      const refused = this.turns.get(conversation.root)?.queue.length
        ? 'I am still at work in this chat, so I pushed nothing. Press it again once I have answered.'
        : !conversation.place || !conversation.answered
          ? 'Only a chat that works in its own copy, and has answered there, can open a pull request.'
          : conversation.place.repo
            ? undefined
            : `This chat’s copy is older than my pull requests, so I pushed nothing. Push its branch \`${conversation.place.branch}\` from your terminal.`;
      if (refused) return this.say(conversation, 'failed', refused, undefined, this.waiting(conversation));
      return this.turn(conversation, '', undefined, undefined, undefined, undefined, message.clientId ?? undefined, prompt.title);
    }
    const startAt = prompt.kind === 'reply' ? prompt.startAt : undefined;
    if (startAt && (startAt <= Date.now() || startAt > Date.now() + RESUME_WITHIN_MS)) return this.say(conversation, 'failed', 'That time has passed or is more than 8 days away, so I dropped this message. Reply to go on now.', undefined, this.waiting(conversation));
    if (fresh) this.list.push(conversation);
    if (prompt.model) conversation.model = prompt.model;
    if (prompt.effort) conversation.effort = prompt.effort;
    if (prompt.mode) conversation.mode = prompt.mode;
    if (startAt) {
      conversation.waits = { id: message.clientId!, at: startAt, sentAt: prompt.sentAt, text };
      return this.save();
    }
    const handover = prompt.kind === 'reply' ? prompt.handover : undefined;
    if (handover?.summary !== undefined) {
      this.onEnd(conversation);
      Object.assign(conversation, { harness: handover.harness, session: randomUUID(), answered: false, ownSetup: undefined, resumed: undefined });
      if (handover.own !== undefined) conversation.own = handover.own || undefined;
      conversation.prompt = handoverBrief(handover.summary);
      return this.turn(conversation, conversation.prompt, undefined, undefined, undefined, undefined, message.clientId ?? undefined);
    }
    return this.turn(conversation, text, prompt.card, handover, mention, 'files' in prompt ? prompt.files : undefined, message.clientId ?? undefined, undefined, isPlainReply(prompt) ? text : undefined);
  }

  async due(root: string, chat: number, { text, repo, harness, model, effort, mode = 'default', asks, events }: Task, refused?: string) {
    if (this.list.some((c) => c.root === root)) return;
    const conversation: Conversation = { root, chat, repo, apart: true, scheduled: true, own: true, harness, model, effort, mode, asks, events, session: randomUUID(), answered: false, prompt: text, working: !refused, last: Date.now() };
    if (refused) await this.say(conversation, 'failed', refused);
    this.list.push(conversation);
    await this.save();
    if (!refused) void this.turn(conversation, text);
  }

  tick(now = Date.now()) {
    for (const conversation of this.list) if (conversation.owed && !this.sending.has(conversation)) void this.sendOwed(conversation);
    const due = this.list.filter((c) => c.waits && c.waits.at <= now && this.client.conversations.has(c.chat));
    for (const conversation of due.slice(0, LIMITS.scheduledRuns)) {
      const waits = conversation.waits!;
      delete conversation.waits;
      conversation.last = now;
      const say = () => this.sayTook(conversation, waits.id);
      void say().catch(say).catch(() => undefined);
      void this.turn(conversation, waits.text, undefined, undefined, undefined, undefined, waits.id);
    }
  }

  private turn(conversation: Conversation, input: string, card?: CardAskDTO, handover?: Handover, mention?: number, files?: FileDTO[], id?: string, publish?: string, words?: string) {
    const turns = this.turns.get(conversation.root) ?? { chain: Promise.resolve(), queue: [] };
    this.turns.set(conversation.root, turns);
    const entry: TurnItem = { stop: new AbortController(), id, deaf: !!(handover || publish), words };
    turns.queue.push(entry);
    if (id) {
      const list = (conversation.queue ??= []);
      if (!list.includes(id)) list.push(id);
      void this.save();
    }
    this.onChange();
    const sent: Promise<void> = turns.chain.then(async () => {
      if (entry.silent) {
        turns.queue = turns.queue.filter((t) => t !== entry);
        this.onChange();
        return;
      }
      const left = conversation.files;
      let attached = false;
      let words = conversation.answered || input === conversation.prompt ? input : `${conversation.prompt}\n\n${input}`;
      try {
        if (entry.stop.signal.aborted) throw new Error('Cancelled.');
        conversation.working = true;
        if (!conversation.answered && files?.length) conversation.files = [...(left ?? []), ...files];
        await this.save();
        if (conversation.fork && !conversation.attachments) {
          const earlier = (await this.saidBefore(conversation)).flatMap((s) => s.files ?? []);
          if (earlier.length) words += `\n\n${await this.attach(conversation, earlier, conversation.fork.from)}`;
        }
        if (left?.length) words += `\n\n${await this.attach(conversation, left, conversation.root)}`;
        if (files?.length) words += `\n\n${await this.attach(conversation, files)}`;
        attached = true;
        const where = this.client.conversations.get(conversation.chat)?.type === 'channel' ? 'a channel' : 'a group';
        const asked = handover ? summaryAsk(handover) : mention ? await this.inChat(conversation, mention, `Your owner mentions you in ${where} of their team, where every member reads your answer. Draft no cards there. Their words:`, words) : words;
        const { reply, drafts = [], options, pull, at } = await this.answer({ conversation, input: asked, resume: conversation.answered, signal: entry.stop.signal, card, sent, publish }).finally(() => {
          entry.settled = true;
          return entry.steering;
        });
        if (id) this.dequeue(conversation, [id]);
        conversation.answered = true;
        if (mention) conversation.read = mention;
        delete conversation.prompt;
        delete conversation.fork;
        delete conversation.files;
        delete conversation.took;
        conversation.working = false;
        if (handover) {
          await this.post(conversation, { text: clip(reply, LIMITS.messageLength), prompt: { kind: 'summary', to: conversation.root, harness: handover.harness, ...(handover.own !== undefined && { own: handover.own }) } });
          return;
        }
        const queue = this.waiting(conversation);
        await Promise.all([
          this.answerWith(conversation, reply, mention ? undefined : options, true, pull, at),
          ...(mention ? [] : drafts).map((draft) => this.post(conversation, { text: `${draft.kind === 'D' ? 'Decision' : 'Card'} draft: ${draft.title}`, prompt: { kind: 'answer', to: conversation.root, card: draft, ...(queue && { queue }) } })),
        ]);
      } catch (error) {
        entry.settled = true;
        if (id) this.dequeue(conversation, [id]);
        if (!conversation.answered) {
          conversation.begun = true;
          conversation.prompt = [words, ...(conversation.took ?? [])].join('\n\n');
          if (attached) delete conversation.files;
        }
        const queue = this.waiting(conversation);
        if (mention && !entry.stop.signal.aborted) await this.failMention(conversation, messageOf(error), queue).catch(() => undefined);
        else {
          await this.say(conversation, 'failed', entry.stop.signal.aborted ? stopped(conversation, entry.dropped) : `${publish ? 'I could not finish the pull request. This chat’s work stays in its copy.' : 'I could not answer.'} ${messageOf(error)}`, undefined, queue).catch(() => undefined);
        }
      } finally {
        turns.queue = turns.queue.filter((t) => t !== entry);
        this.onChange();
        delete conversation.took;
        conversation.working = turns.queue.some((t) => !t.silent);
        conversation.last = Date.now();
        await this.save();
      }
    });
    turns.chain = sent;
    return sent;
  }

  private async steer(conversation: Conversation, id: string, late: boolean) {
    const turns = this.turns.get(conversation.root);
    const [running, ...waiting] = turns?.queue ?? [];
    const item = waiting.find((t) => t.id === id);
    if (item?.steering) return;
    const say = (took?: string) => this.sayTook(conversation, took);
    if (late || !turns || !running || !item?.words || running.deaf || running.settled || running.stop.signal.aborted) return void (await say());
    const take = async (words: string) => {
      const took = await this.steerTurn(conversation, words).then(() => true, () => false);
      if (item.stop.signal.aborted) return;
      delete item.steering;
      if (!took) return say();
      item.silent = true;
      turns.queue = turns.queue.filter((t) => t !== item);
      (conversation.took ??= []).push(words);
      this.dequeue(conversation, [id]);
      await this.save();
      return say(id).catch(() => say(id));
    };
    item.steering = take(item.words).catch(() => undefined);
    running.steering = Promise.all([running.steering, item.steering]);
    await item.steering;
  }

  private sayTook(conversation: Conversation, took?: string) {
    return this.client.send(conversation.chat, { text: took ? 'A turn took a message that waited' : 'No turn took the queued message', prompt: { kind: 'events', to: conversation.root, events: [], ...(took && { took }) } }, { kind: 'events' });
  }

  private async failMention(conversation: Conversation, why: string, queue?: string[]) {
    const direct = [...this.client.conversations.values()].find((c) => c.type === 'direct' && c.members.some((m) => m.userId === this.client.owner))?.id;
    if (direct !== undefined) await this.client.send(direct, { text: `I could not answer your mention. ${why}` }).catch(() => undefined);
    await this.say(conversation, 'failed', 'I could not answer this time.', undefined, queue);
  }

  private async talk(message: OpenedMessage, chat: ConversationDTO) {
    const prompt = message.content!.prompt!;
    const sender = message.senderId!;
    const member = (id: number) => chat.members.some((m) => m.userId === id);
    if (prompt.kind !== 'prompt' || prompt.agent !== this.client.id || !message.clientId || !member(sender) || !member(this.client.owner!)) return;
    if (!this.client.remember(message.clientId, prompt.sentAt) || Math.abs(Date.now() - prompt.sentAt) > REQUEST_TTL_MS) return;
    const owner = sender === this.client.owner;
    const now = Date.now();
    const conversation: Conversation = { root: message.clientId, chat: chat.id, session: randomUUID(), answered: false, last: now, ...(chat.projectId !== null && { project: chat.projectId }) };
    if (!(await this.talks(owner))) {
      if (owner) await this.say(conversation, 'failed', 'In a group I answer without tools, and none of my linked coding agents can run that way. Link Claude Code, or turn on “Full setup in groups” in my settings.');
      return;
    }
    const asked = this.asked.get(sender) ?? { at: [] };
    asked.at = asked.at.filter((at) => now - at < HOUR_MS);
    this.asked.set(sender, asked);
    const name = this.client.users.get(sender)?.displayName ?? 'A teammate';
    if (!owner && asked.at.length >= LIMITS.teammateAsksPerHour) {
      if (!asked.told) await this.say(conversation, 'failed', `${name}, a teammate may ask me ${LIMITS.teammateAsksPerHour} times an hour, since each answer costs my owner. Ask me again later.`);
      asked.told = true;
      return;
    }
    asked.at.push(now);
    asked.told = false;
    const where = chat.type === 'channel' ? 'a channel' : 'a group';
    const header = [
      `${owner ? 'Your owner' : `${name}, a teammate of your owner,`} mentions you in ${where} of their team, where every member reads your answer.`,
      'This is a talk-only turn: you have no tools, so you cannot read files, run commands, browse the web or reach',
      'GitHub. Answer from what the chat said and the board alone. When they ask for something that needs a tool, say',
      'you cannot do it here, and that your owner can ask you for it in their direct chat with you. Share nothing about',
      'your owner but what the chat shows.',
    ].join('\n');
    this.talking++;
    this.onChange();
    try {
      const input = await this.inChat(conversation, message.id, header, owner ? fence('What your owner asks', [message.content!.text], [OWNER, "OWNER'S WORDS"]) : fence(`What ${name} asks`, [message.content!.text]), true);
      const { reply } = await this.answer({ conversation, input, resume: false, signal: new AbortController().signal, talk: true });
      await this.answerWith(conversation, `${TALK_ONLY}\n\n${reply.trim()}`);
    } catch {
      await this.say(conversation, 'failed', 'I could not answer this time.').catch(() => undefined);
    } finally {
      this.talking--;
      this.onChange();
    }
  }

  private async inChat(conversation: Conversation, mention: number, header: string, words: string, own = false) {
    const said = await saidIn(this.client, conversation.chat, { before: mention, after: conversation.read, own });
    return [...(said.length ? [fence('What the chat said before', said), ''] : []), header, '', words].join('\n');
  }

  async later(root: string, said: { reply: string; options?: string[]; at?: string } | { failed: string }) {
    const conversation = this.list.find((c) => c.root === root);
    if (!conversation || conversation.ended) return;
    conversation.last = Date.now();
    const queue = this.waiting(conversation);
    if (!('failed' in said)) await this.answerWith(conversation, said.reply, said.options, true, undefined, said.at);
    else if (this.client.conversations.get(conversation.chat)?.type === 'direct') await this.say(conversation, 'failed', said.failed, undefined, queue);
    else await this.failMention(conversation, said.failed, queue);
    await this.save();
  }

  async running(root: string, on: boolean) {
    const conversation = this.list.find((c) => c.root === root);
    if (!conversation || !!conversation.tasks === on) return;
    conversation.tasks = on || undefined;
    await this.save();
  }

  private waiting({ waits, queue = [] }: Conversation) {
    const list = [...(waits ? [waits.id] : []), ...queue].slice(0, LIMITS.queuedReplies);
    return list.length ? list : undefined;
  }

  private dequeue(conversation: Conversation, ids: string[]) {
    if (!conversation.queue?.length || !ids.length) return;
    const drop = new Set(ids);
    const left = conversation.queue.filter((id) => !drop.has(id));
    if (left.length) conversation.queue = left;
    else delete conversation.queue;
  }

  private async answerWith(conversation: Conversation, reply: string, options?: string[], withQueue = false, pull?: { repo: string; number: number }, at?: string) {
    const [id] = await Promise.all(
      parts(reply).map((part, i, { length }) => {
        const last = i === length - 1;
        return this.say(conversation, 'answer', part, last ? options : undefined, last && withQueue ? this.waiting(conversation) : undefined, last ? pull : undefined);
      }),
    );
    if (at) conversation.points = [...(conversation.points ?? []), { id: id!, harness: conversation.harness!, own: !!conversation.ownSetup, session: conversation.session, at }].slice(-POINTS);
  }

  placeOf(root: string) {
    const conversation = this.list.find((c) => c.root === root);
    return conversation?.place ?? conversation?.retired;
  }

  private saidBefore({ chat, fork }: Conversation) {
    return saidUpTo(this.client, chat, fork!, new Set(this.list.flatMap((c) => c.points ?? []).map((p) => p.id)));
  }

  async retell(conversation: Conversation) {
    const fork = conversation.fork!;
    const { text, left } = retelling(await this.saidBefore(conversation), fork.anew);
    if (!fork.told) {
      const out = left && ` I left out the ${left === 1 ? 'oldest message, which' : `${left} oldest messages, which`} did not fit.`;
      await this.client.send(conversation.chat, { text: `I could not copy the session of the chat you forked, so I know what we said there and not the steps I took.${out || ''}`, prompt: { kind: 'note', to: conversation.root } });
      fork.told = true;
    }
    return text;
  }

  private say(conversation: Conversation, kind: 'answer' | 'failed', text: string, options?: string[], queue?: string[], pull?: { repo: string; number: number }) {
    const prompt =
      kind === 'answer'
        ? { kind, to: conversation.root, ...(options && { options }), ...(pull && { pull }), ...(queue?.length && { queue }) }
        : { kind, to: conversation.root, ...(queue?.length && { queue }) };
    return this.post(conversation, { text, prompt });
  }

  private async post(conversation: Conversation, content: MessageContent) {
    const id = randomUUID();
    (conversation.owed ??= []).push({ id, at: Date.now(), content });
    if (this.list.includes(conversation)) await this.save();
    await this.sendOwed(conversation);
    if (conversation.owed && !this.list.includes(conversation)) {
      this.list.push(Object.assign(conversation, { ended: true, last: Date.now() }));
      await this.save();
    }
    const refused = this.refused.get(id);
    if (!this.refused.delete(id)) return id;
    throw refused;
  }

  private sendOwed(conversation: Conversation) {
    const sent = (this.sending.get(conversation) ?? Promise.resolve())
      .then(() => this.sendEach(conversation))
      .finally(() => this.sending.get(conversation) === sent && this.sending.delete(conversation));
    this.sending.set(conversation, sent);
    return sent;
  }

  private async sendEach(conversation: Conversation) {
    for (let next; (next = conversation.owed?.[0]); ) {
      const { id, at, content } = next;
      const error = await this.client.send(conversation.chat, content, { clientId: id }).then(() => undefined, (reason: unknown) => reason);
      if (error && refuses(error)) this.refused.set(id, error);
      else if (error && Date.now() - at < OWED_MS) break;
      conversation.owed = conversation.owed!.slice(1);
      if (!conversation.owed.length) delete conversation.owed;
      if (this.list.includes(conversation)) await this.save();
    }
  }

  private async attach(conversation: Conversation, files: FileDTO[], from?: string) {
    const all = path.join(path.dirname(this.file), 'attachments');
    const dir = (conversation.attachments ??= path.join(all, conversation.root));
    await fs.mkdir(dir, { recursive: true });
    const saved = await Promise.all(
      files.map(async (file) => {
        const name = `${file.id.slice(0, 8)}-${path.basename(file.name).replace(/^\.+/, '')}`;
        const where = path.join(dir, name);
        try {
          await writeState(where, (from && (await fs.readFile(path.join(all, from, name)).catch(() => undefined))) || (await this.client.downloadFile(file)));
        } catch (error) {
          if (!from) throw error;
          return `- ${file.name}, which I could not get again`;
        }
        return `- ${where}`;
      }),
    );
    return [from && from !== conversation.root ? 'The files your owner attached in the earlier chat, saved again for this one:' : 'Your owner attached these files, saved for you to read:', ...saved].join('\n');
  }

  async sweep(now = Date.now()) {
    let changed = false;
    for (const conversation of this.list) {
      if (!conversation.ended && !conversation.waits && !this.turns.get(conversation.root)?.queue.length && now - conversation.last > CONVERSATION_TTL_MS) {
        conversation.ended = changed = true;
        this.onEnd(conversation);
        this.turns.delete(conversation.root);
      }
      if (conversation.ended && conversation.attachments) {
        await fs.rm(conversation.attachments, { recursive: true, force: true });
        delete conversation.attachments;
        changed = true;
      }
      if (conversation.ended && conversation.scratch) {
        await this.drop(conversation.scratch);
        delete conversation.scratch;
        changed = true;
      }
      if (conversation.ended && conversation.place) {
        const { worktree, branch } = conversation.place;
        const left = await this.retire(conversation.place).catch(() => 'unchecked' as const);
        if (left) conversation.retired = conversation.place;
        delete conversation.place;
        changed = true;
        const said = {
          worktree: `I kept its copy, which holds changes that are not committed or has left the branch \`${branch}\`: \`${worktree}\`.`,
          unchecked: `I could not check its copy for work, so I kept it: \`${worktree}\`, on the branch \`${branch}\`.`,
          branch: `I removed its copy, and kept its commits on the branch \`${branch}\`.`,
        };
        if (left) conversation.closing = `This chat ended. ${said[left]}`;
      }
      if (conversation.closing && (await this.client.send(conversation.chat, { text: conversation.closing, prompt: { kind: 'note', to: conversation.root } }).then(() => true, () => false))) {
        delete conversation.closing;
        changed = true;
      }
    }
    const kept = this.list.filter((c) => !c.ended || now - c.last < 7 * CONVERSATION_TTL_MS);
    if (changed || kept.length < this.list.length) {
      this.list = kept;
      await this.save();
    }
  }

  save() {
    this.written = this.written
      .catch(() => undefined)
      .then(() => writeState(this.file, JSON.stringify(this.list, null, 2)));
    return this.written.catch(() => undefined);
  }
}
