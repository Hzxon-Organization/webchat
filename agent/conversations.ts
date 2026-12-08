// The owner's conversations with their agent (R-035, D-102). The owner sends a prompt in their
// direct chat with the agent, and its sealed `prompt` field names the repository. The laptop's
// plugin answers it with a turn of its background Claude in that repository's folder (R-036), and
// each reply the owner sends resumes that Claude session. Only the owner's messages count (D-089):
// a prompt, reply or cancel from anyone else does nothing. Answers and failures are messages that
// name the conversation by its prompt's signed client id, as run reports name their request
// (D-086). In a group or a channel the agent is in, its owner's message that mentions it is a
// prompt too, and the chat's later mentions go on with it (R-078, D-169). A teammate's mention there
// gets a talk-only turn of its own, which keeps no conversation (R-079).
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GROUPS, LIMITS, type CardAskDTO, type CardDraftDTO, type ConversationDTO, type FileDTO, type MessageDTO, type PermissionMode } from '../shared/types.ts';
import { fence, OWNER } from './briefs.ts';
import type { AgentClient, OpenedMessage } from './client.ts';
import { messageOf, REQUEST_TTL_MS } from './runs.ts';

/** A conversation its owner leaves this long ends, and its scratch copy goes. */
export const CONVERSATION_TTL_MS = 24 * 60 * 60_000;

/** One conversation, kept on disk so a restart can still resume it. */
export interface Conversation {
  /** Its prompt's client id, which every later message names. */
  root: string;
  chat: number;
  /** The repository its prompt names, as "owner/name", or none for a question about the board alone (R-038). */
  repo?: string;
  /** The workspace its prompt names in place of a repository (R-085). */
  workspace?: string;
  /** The harness its prompt names, or none for the host's; the plugin writes the one that answered, which every reply resumes. */
  harness?: string;
  /** The background Claude session its turns share. A new one until a turn has answered. */
  session: string;
  answered: boolean;
  /** The prompt's words, until a turn has answered, so a turn that starts afresh still has them. */
  prompt?: string;
  /** The conversation's scratch copy of the repository, while it has one. The plugin makes it. */
  scratch?: string;
  /** The commit of origin's default branch that the scratch copy holds, under any commits Claude made there. */
  fetched?: string;
  /** Set while a turn runs, so a restart knows it was cut short. */
  working?: boolean;
  /** When it last moved. */
  last: number;
  ended?: boolean;
  /** The owner's page can show a question of the agent, so a turn may ask before an action (D-120). */
  asks?: true;
  /** Its owner typed the prompt, so it may run in their own setup; Check again and `webchat-agent card` never set it (D-157). */
  own?: true;
  /** Its owner's page shows the session's steps, so the turns send them (R-072). */
  events?: true;
  /** The model, effort and permission mode its owner's controls picked last (R-072). */
  model?: string;
  effort?: string;
  mode?: PermissionMode;
  /** It goes on with a session a terminal started, by that session's id (R-072). */
  resumed?: true;
  /** Whether its turns ran in the owner's own setup, which every reply keeps. */
  ownSetup?: boolean;
  /** The board its owner's page picked for the prompt, the only one its briefs hold (D-104). */
  project?: number;
  /** The skills of the team's context library its owner ticked, by section id; each turn loads those its owner approved (R-091). */
  skills?: string[];
  /** Each card and held decision in the brief, by its id, with its place and hash, so a draft names only what it saw (D-104, D-116). */
  seen?: Record<string, { doc: string; section: string; hash: string }>;
  /** Its first brief held the board in full, so its replies hold what changed in full too (D-206). */
  full?: true;
  /** The open pull requests as the last brief listed them, so a reply lists them again only when they changed (R-041). */
  pulls?: string;
  /** In a group or a channel, the newest message a turn has read of the chat, so the next reads only what came after (R-078). */
  read?: number;
  /** The folder that holds the photos and files its owner attached, which its turns may read and its end removes (R-092). */
  attachments?: string;
}

/** One turn: the owner's words in, the answer out, with drafts when they asked for them. Where the background Claude runs. */
export type Answerer = (job: { conversation: Conversation; input: string; resume: boolean; signal: AbortSignal; card?: CardAskDTO; talk?: true }) => Promise<{ reply: string; drafts?: CardDraftDTO[]; options?: string[] }>;

/** What a teammate reads above a talk-only answer, so they know what it could not do (R-079). */
export const TALK_ONLY = '*A talk-only answer: I see only what this chat said and, in a channel, its team’s board. I cannot read files, run anything or reach GitHub.*';

const HOUR_MS = 60 * 60_000;

type Handover = { harness: string; own?: boolean };

/** What the harness that ran a session writes before another session takes it over: another harness, or the same in the other setup (D-156). */
const summaryAsk = ({ harness, own }: Handover) =>
  `Your owner hands this session over to ${own === undefined ? harness : `a new session of ${harness} ${own ? 'in their own setup' : 'in WebChat’s sandbox'}`}, which knows only what you write now and the files. In reply, write the summary it starts from: the goal, what is done, what is next, and anything it must not redo. Plain words, no drafts.`;

/** How the next session starts: the summary, which its owner read and may have edited, as their words (D-156). */
const handoverBrief = (summary: string) => `Your owner handed this session over to you from another session, with this summary of it. Go on from it.\n\n${summary.trim()}`;

export class Conversations {
  private list: Conversation[] = [];
  /** Each conversation's turns, one after another, and how to stop them. Not on disk. */
  private readonly turns = new Map<string, { chain: Promise<void>; stops: Set<AbortController> }>();
  /** The file's last write, which the next one waits for, so two writes never interleave. */
  private written: Promise<void> = Promise.resolve();
  /** When each teammate's talk-only turns ran this hour, and whether they heard of the limit. Not on disk. */
  private readonly asked = new Map<number, { at: number[]; told?: boolean }>();
  /** The talk-only turns that run now, which count as work as a conversation's turns do. */
  private talking = 0;

  constructor(
    private readonly client: AgentClient,
    private readonly file: string,
    private readonly answer: Answerer,
    /** Called when a conversation ends, or a session it leaves, so its harness can end what it keeps for the session. */
    private readonly onEnd: (conversation: Conversation) => void = () => undefined,
    /** Removes an ended conversation's scratch copy, wherever it is kept. */
    private readonly drop: (scratch: string) => Promise<void> = (scratch) => fs.rm(scratch, { recursive: true, force: true }),
    /** Whether a mention may get a talk-only turn now: a linked harness offers it, and for a teammate's the owner left it on (R-079). */
    private readonly talks: (owner: boolean) => Promise<boolean> = async () => false,
    /** Whether the owner's own mention in a group or a channel runs with their tools, which their setup turns on (D-169). */
    private readonly full: () => boolean = () => false,
  ) {}

  /** Whether a turn runs or waits for one, which keeps an agent that goes to sleep awake (K-66). */
  get busy() {
    return this.talking > 0 || [...this.turns.values()].some((t) => t.stops.size > 0);
  }

  /** Reads the file. One that does not parse is a lost list, not a reason to stop the plugin. */
  async load() {
    try {
      this.list = JSON.parse(await fs.readFile(this.file, 'utf8')) as Conversation[];
    } catch {
      this.list = [];
    }
  }

  /** Reports the turns a restart cut short, so their owner is not left waiting. Called after the first check-in. */
  async recover() {
    for (const conversation of this.list.filter((c) => c.working)) {
      conversation.working = false;
      if (!conversation.answered) {
        this.onEnd(conversation);
        conversation.session = randomUUID();
      }
      await this.say(conversation, 'failed', 'I stopped, because Claude Code closed on your machine. Send it again.').catch(() => undefined);
    }
    await this.save();
  }

  /** Acts on one message of a conversation. Anything else is ignored. Nothing waits before a turn is queued. */
  async handle(message: OpenedMessage) {
    const prompt = message.content?.prompt;
    // Only the owner's prompts, replies and cancels; the plugin takes their clones (R-036).
    if (message.security !== 'encrypted' || !prompt || (prompt.kind !== 'prompt' && prompt.kind !== 'reply' && prompt.kind !== 'cancel')) return;
    // The owner, in a chat with this agent; the signature checked the sender against the pins (D-089).
    const chat = this.client.conversations.get(message.conversationId);
    if (!chat || (chat.type !== 'direct' && !GROUPS.on)) return;
    if (message.senderId !== this.client.owner) return chat.type === 'direct' ? undefined : this.talk(message, chat);
    // The owner's mention there is talk-only too, since its turn reads what teammates wrote, unless their setup gives it their tools (D-169).
    if (chat.type !== 'direct' && !this.full()) return this.talk(message, chat);
    // In a group or a channel, only a prompt that mentions this agent, which goes on with the chat's conversation (R-078, D-169).
    const mention = chat.type === 'direct' ? undefined : message.id;
    if (mention && (prompt.kind !== 'prompt' || prompt.agent !== this.client.id)) return;
    const text = message.content!.text;
    const live = mention ? this.list.findLast((c) => c.chat === message.conversationId && !c.ended) : undefined;
    // A new conversation, which goes on the list; a mention in a chat that has one goes on with it.
    const fresh = !live && prompt.kind === 'prompt';
    const conversation =
      live ?? (prompt.kind === 'prompt'
        ? message.clientId
          ? { root: message.clientId, chat: message.conversationId, repo: prompt.repo, ...(prompt.workspace && { workspace: prompt.workspace }), harness: prompt.harness, session: randomUUID(), answered: false, prompt: text, last: Date.now(), project: prompt.project, ...(prompt.skills && { skills: prompt.skills }), asks: prompt.asks, ...(prompt.own && { own: prompt.own }), ...(prompt.events && { events: prompt.events }), ...(prompt.model && { model: prompt.model }), ...(prompt.effort && { effort: prompt.effort }), ...(prompt.mode && { mode: prompt.mode }), ...(prompt.resume && { session: prompt.resume, answered: true, resumed: true as const, ownSetup: true }) }
          : undefined
        : this.list.find((c) => c.root === prompt.to && c.chat === message.conversationId));
    // A copy the server posted again under a new id does nothing (K-47).
    if (!this.client.remember(message.clientId ?? '', prompt.sentAt)) return;
    // One laptop answers every conversation, so a reply it cannot place hears so: one gone after a
    // week, or kept by a session from before R-036.
    if (!conversation) {
      if (prompt.kind === 'reply') await this.client.send(message.conversationId, { text: 'I no longer know this conversation. Start a new one.', prompt: { kind: 'failed', to: prompt.to } });
      return;
    }
    // The time the owner's page signed, not the server's, which could play an old message again (K-42).
    // A prompt skipped so stays, and nothing runs until a reply asks again.
    if (Math.abs(Date.now() - prompt.sentAt) > REQUEST_TTL_MS) {
      if (fresh) {
        this.list.push(conversation);
        await this.save();
      }
      return this.say(conversation, 'failed', `I got this more than 10 minutes after you sent it, so I skipped it. ${mention ? 'Mention me' : 'Reply'} to ask again.`);
    }
    if (conversation.ended) return this.say(conversation, 'failed', 'This conversation ended after a day with no reply. Start a new one.');
    if (prompt.kind === 'cancel') {
      for (const stop of this.turns.get(conversation.root)?.stops ?? []) stop.abort();
      return;
    }
    // Queued before anything waits, so a reply or cancel in the same check-in comes after it.
    if (fresh) this.list.push(conversation);
    // A reply's controls hold for the turns after it (R-072).
    if (prompt.model) conversation.model = prompt.model;
    if (prompt.effort) conversation.effort = prompt.effort;
    if (prompt.mode) conversation.mode = prompt.mode;
    const handover = prompt.kind === 'reply' ? prompt.handover : undefined;
    // The summary as its owner saw and edited it starts the other harness's own session, in the same
    // folder and thread; the harness that ran it ends (D-156).
    if (handover?.summary !== undefined) {
      this.onEnd(conversation);
      Object.assign(conversation, { harness: handover.harness, session: randomUUID(), answered: false, ownSetup: undefined, resumed: undefined });
      // The owner's signed word switches the setup, as their typed prompt chose it (D-162).
      if (handover.own !== undefined) conversation.own = handover.own || undefined;
      conversation.prompt = handoverBrief(handover.summary);
      return this.turn(conversation, conversation.prompt);
    }
    return this.turn(conversation, text, prompt.card, handover, mention, 'files' in prompt ? prompt.files : undefined);
  }

  /**
   * Takes a turn after the conversation's last one, and posts its answer, or why there is none. With
   * `handover`, the turn writes the summary for that harness, which goes to the owner to read and edit first (D-156).
   * `mention` names the message that mentioned the agent in a group or a channel (R-078).
   */
  private turn(conversation: Conversation, input: string, card?: CardAskDTO, handover?: Handover, mention?: number, files?: FileDTO[]) {
    const turns = this.turns.get(conversation.root) ?? { chain: Promise.resolve(), stops: new Set<AbortController>() };
    this.turns.set(conversation.root, turns);
    const stop = new AbortController();
    turns.stops.add(stop);
    turns.chain = turns.chain.then(async () => {
      try {
        if (stop.signal.aborted) throw new Error('Cancelled.');
        conversation.working = true;
        await this.save();
        // Until a turn has answered, each turn starts afresh with the prompt and what came since.
        const said = conversation.answered || input === conversation.prompt ? input : `${conversation.prompt}\n\n${input}`;
        const words = files?.length ? `${said}\n\n${await this.attach(conversation, files)}` : said;
        const where = this.client.conversations.get(conversation.chat)?.type === 'channel' ? 'a channel' : 'a group';
        const asked = handover ? summaryAsk(handover) : mention ? await this.inChat(conversation, mention, `Your owner mentions you in ${where} of their team, where every member reads your answer. Draft no cards there. Their words:`, words) : words;
        const { reply, drafts = [], options } = await this.answer({ conversation, input: asked, resume: conversation.answered, signal: stop.signal, card });
        conversation.answered = true;
        if (mention) conversation.read = mention;
        delete conversation.prompt;
        if (handover) {
          await this.client.send(conversation.chat, { text: reply.slice(0, LIMITS.messageLength), prompt: { kind: 'summary', to: conversation.root, harness: handover.harness, ...(handover.own !== undefined && { own: handover.own }) } });
          return;
        }
        // The answers it offers to its question go with the last part, which ends with the question (R-106).
        const answered = parts(reply);
        for (const [i, part] of answered.entries()) await this.say(conversation, 'answer', part, i === answered.length - 1 && !mention ? options : undefined);
        // Each a message of its own, so the answer's parts and every draft fit in one (D-104). Only the
        // owner's direct chat shows a draft's button, so a group or a channel gets none.
        for (const card of mention ? [] : drafts) {
          await this.client.send(conversation.chat, { text: `${card.kind === 'D' ? 'Decision' : 'Card'} draft: ${card.title}`, prompt: { kind: 'answer', to: conversation.root, card } });
        }
      } catch (error) {
        // Claude may have kept the session it started, so a turn that starts afresh takes a new one,
        // and what the old one kept, such as its process and lab, ends.
        if (!conversation.answered) {
          this.onEnd(conversation);
          conversation.session = randomUUID();
        }
        if (!conversation.answered && input !== conversation.prompt) conversation.prompt = `${conversation.prompt}\n\n${input}`;
        // In a group or a channel, what went wrong on the owner's laptop is theirs to read, not every member's.
        const direct = mention ? [...this.client.conversations.values()].find((c) => c.type === 'direct' && c.members.some((m) => m.userId === this.client.owner))?.id : undefined;
        if (direct !== undefined && !stop.signal.aborted) await this.client.send(direct, { text: `I could not answer your mention. ${messageOf(error)}` }).catch(() => undefined);
        await this.say(conversation, 'failed', stop.signal.aborted ? 'I stopped, as you asked.' : mention ? 'I could not answer this time.' : `I could not answer. ${messageOf(error)}`).catch(() => undefined);
      } finally {
        turns.stops.delete(stop);
        conversation.working = false;
        conversation.last = Date.now();
        await this.save();
      }
    });
    return turns.chain;
  }

  /**
   * A mention in a group or a channel, as a talk-only turn with no tool, which keeps nothing (R-079,
   * D-169): a teammate's, and the owner's own unless their setup gives it their tools. It counts only
   * as signed by a member of a chat that the owner is in too, so the owner reads every question and
   * answer, within 10 minutes, once per client id, and for a teammate within their hourly limit.
   * Anything else gets no answer.
   */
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
      // A teammate hears nothing; the owner hears what to change.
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
    try {
      const input = await this.inChat(conversation, message.id, header, owner ? fence('What your owner asks', [message.content!.text], [OWNER, "OWNER'S WORDS"]) : fence(`What ${name} asks`, [message.content!.text]), true);
      const { reply } = await this.answer({ conversation, input, resume: false, signal: new AbortController().signal, talk: true });
      for (const part of parts(`${TALK_ONLY}\n\n${reply.trim()}`)) await this.say(conversation, 'answer', part);
    } catch {
      // What went wrong on the owner's laptop is theirs to read, not a teammate's.
      await this.say(conversation, 'failed', 'I could not answer this time.').catch(() => undefined);
    } finally {
      this.talking--;
    }
  }

  /**
   * Words in a group or a channel, with what the chat said before them since the last turn read it:
   * at most one page, LIMITS.pageSize messages, fenced as teammates' text (R-078, D-104). A talk-only
   * turn keeps no session, so it reads its own earlier answers there too (R-079).
   */
  private async inChat(conversation: Conversation, mention: number, header: string, words: string, own = false) {
    const page = await this.client.request<MessageDTO[]>('GET', `/conversations/${conversation.chat}/messages?before=${mention}`);
    // Its own answers are in its harness's session already.
    const opened = await Promise.all(page.filter((m) => m.kind === 'message' && (own || m.senderId !== this.client.id) && m.id > (conversation.read ?? 0)).map((m) => this.client.open(m)));
    const said = opened.flatMap(({ content, security, senderId }) => (security === 'encrypted' && content?.text ? [`${this.client.users.get(senderId!)?.displayName ?? 'Someone'}: ${content.text}`] : []));
    // The chat first, so the words this turn answers come last, after everything a teammate wrote.
    return [...(said.length ? [fence('What the chat said before', said), ''] : []), header, '', words].join('\n');
  }

  private say(conversation: Conversation, kind: 'answer' | 'failed', text: string, options?: string[]) {
    return this.client.send(conversation.chat, { text, prompt: kind === 'answer' && options ? { kind, to: conversation.root, options } : { kind, to: conversation.root } });
  }

  /**
   * Saves the files a message carries in the conversation's own folder under the agent's, never the
   * owner's checkout, and says where they are, in words the turn reads (R-092).
   */
  private async attach(conversation: Conversation, files: FileDTO[]) {
    conversation.attachments ??= path.join(path.dirname(this.file), 'attachments', conversation.root);
    await fs.mkdir(conversation.attachments, { recursive: true });
    const dir = conversation.attachments;
    const saved = await Promise.all(
      files.map(async (file) => {
        // The id keeps two files of one name apart; the name is the owner's, so only its last part counts.
        const where = path.join(dir, `${file.id.slice(0, 8)}-${path.basename(file.name).replace(/^\.+/, '')}`);
        await fs.writeFile(where, await this.client.downloadFile(file));
        return `- ${where}`;
      }),
    );
    return ['Your owner attached these files, saved for you to read:', ...saved].join('\n');
  }

  /**
   * Ends the conversations their owner left for a day, and removes their scratch copies, again on a
   * later sweep if a removal failed. An ended one stays on disk for a week, so a late reply hears
   * that it ended.
   */
  async sweep(now = Date.now()) {
    let changed = false;
    for (const conversation of this.list) {
      if (!conversation.ended && !this.turns.get(conversation.root)?.stops.size && now - conversation.last > CONVERSATION_TTL_MS) {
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
    }
    const kept = this.list.filter((c) => !c.ended || now - c.last < 7 * CONVERSATION_TTL_MS);
    if (changed || kept.length < this.list.length) {
      this.list = kept;
      await this.save();
    }
  }

  private save() {
    this.written = this.written
      .catch(() => undefined)
      .then(() => fs.writeFile(this.file, JSON.stringify(this.list, null, 2)));
    return this.written.catch(() => undefined);
  }
}

/**
 * An answer as messages no longer than a message may be, cut after a line break where one is near,
 * and never inside a surrogate pair. Joined, they are the answer again, which the pane shows whole.
 */
export function parts(text: string) {
  const out: string[] = [];
  let rest = text.trim() || '(No answer.)';
  while (rest.length > LIMITS.messageLength) {
    const cut = rest.lastIndexOf('\n', LIMITS.messageLength - 1) + 1;
    if (cut > LIMITS.messageLength / 2) {
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
      continue;
    }
    const code = rest.charCodeAt(LIMITS.messageLength - 1);
    const at = code >= 0xd800 && code <= 0xdbff ? LIMITS.messageLength - 1 : LIMITS.messageLength;
    out.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  return [...out, rest];
}
