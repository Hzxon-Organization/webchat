import { randomBytes } from 'node:crypto';
import { ASK_WAIT_MS, LIMITS, mentions, type BotCardDTO, type BotDTO, type BotOrder, type BotReport, type BotTeamNote, type FriendBotDTO } from '../shared/types.ts';
import { fence, TEAMMATES } from './briefs.ts';
import type { AgentClient, OpenedMessage } from './client.ts';
import { saidIn } from './conversations.ts';
import { clip, line, parts } from './drafts.ts';
import { readState, writeState } from './pluginFiles.ts';
import { BOT, LINE } from './pluginSchemas.ts';
import { messageOf, REQUEST_TTL_MS } from './runs.ts';

const HOUR_MS = 60 * 60_000;
export const TALK_WAIT_MS = 30 * 60_000;
export const SETTLE_MS = 60_000;
const LOG = 40;

type Wire = Extract<BotTeamNote, { kind: 'wire' }>;

interface Talk {
  id: string;
  title: string;
  pair: [BotCardDTO, BotCardDTO];
  agent?: number;
  team?: number;
  guest?: true;
  lines: string[];
  said: number;
  last: number;
}

interface Wish {
  text: string;
  channel?: number;
  other?: BotCardDTO | FriendBotDTO;
  title?: string;
}

interface State {
  account: number;
  bots: BotDTO[];
  next: Record<string, number>;
  log: Record<string, string[]>;
  used: Record<string, { day: string; turns: number }>;
  asked: Record<string, string>;
  asks: Record<string, Wish & { bot: string; at: number }>;
  talks: Talk[];
  friends: FriendBotDTO[];
  shown: Record<number, string>;
  told: string;
}

export type BotTurn = (job: {
  input: string;
  schema: object;
  project: number | undefined;
  teammate: boolean;
  harness?: string;
  model?: string;
  effort?: string;
  talkOnly: boolean;
}) => Promise<Record<string, unknown>>;

export function canBotsPeer(a: Pick<BotDTO, 'team' | 'harness'>, b: Pick<BotDTO, 'team' | 'harness'>, canTalk: (harness?: string) => boolean) {
  if (a.team !== undefined && !canTalk(b.harness)) return false;
  if (b.team !== undefined && !canTalk(a.harness)) return false;
  return true;
}

const TONE: Record<BotDTO['tone'], string> = {
  warm: 'You sound warm and encouraging.',
  plain: 'You sound plain and matter-of-fact.',
  strict: 'You sound strict: say what is wrong first, and what is fine only when asked.',
};

const cardOf = ({ id, name, face, job }: BotCardDTO): BotCardDTO => ({ id, name, face, job });

export function nextAt(daily: string, now = Date.now()) {
  const at = new Date(now);
  const [hours, minutes] = daily.split(':').map(Number);
  at.setHours(hours!, minutes, 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}

export class Bots {
  private state: State;
  private readonly chains = new Map<string, Promise<void>>();
  private readonly due = new Map<string, { at: number; words: { teammate: boolean; text: string }[] }>();
  private readonly asking = new Map<number, number[]>();
  private kept = '';
  private working = 0;
  private ticking = false;

  constructor(
    private readonly client: AgentClient,
    private readonly file: string,
    private readonly turn: BotTurn,
    private readonly answersTeammates: (harness?: string) => boolean,
    private readonly ownerChat: () => number | undefined,
    private readonly fromOwner: (message: OpenedMessage, sentAt: number) => boolean,
    private readonly canTalk: (harness?: string) => boolean = () => true,
  ) {
    this.state = this.empty();
  }

  private empty(): State {
    return { account: this.client.id, bots: [], next: {}, log: {}, used: {}, asked: {}, asks: {}, talks: [], friends: [], shown: {}, told: '' };
  }

  get busy() {
    return this.working > 0;
  }

  async load() {
    this.state = await readState(this.file, this.state);
  }

  async recover() {
    if (this.state.account !== this.client.id) {
      const { bots, next, log } = this.state;
      this.state = { ...this.empty(), bots, next, log };
      for (const bot of bots) await this.tell({ kind: 'saved', bot }, `${bot.name} moved here.`);
    }
    for (const [to, id] of Object.entries(this.state.asked)) {
      const bot = this.bot(id);
      if (bot) await this.tell({ kind: 'said', bot: id, name: bot.name, to, failed: true }, 'I stopped, because the agent closed on your machine. Send it again.');
    }
    this.state.asked = {};
    for (const talk of this.state.talks) await this.end(talk, 'The agent closed on your machine during this talk.', { words: 'I have to stop here.' });
    await this.keep();
  }

  async handle(message: OpenedMessage) {
    const note = message.content!.bot!;
    if (note.kind === 'team') return this.meet(message, note.bots);
    if (note.kind === 'wire') return this.receive(message, note);
    if ('sentAt' in note && this.fromOwner(message, note.sentAt)) await this.obey(note, message.content!.text, message.clientId!);
    await this.keep();
  }

  private async obey(order: BotOrder, text: string, clientId: string) {
    if (order.kind === 'save') return this.save(order.bot);
    if (order.kind === 'remove') return this.remove(order.bot);
    if (order.kind === 'say') return this.hear(order.bot, text, clientId);
    if (order.kind === 'settle') return this.settle(order.ask, order.yes);
    const talk = this.state.talks.find((t) => t.id === order.talk);
    if (!talk) return;
    if (order.kind === 'end') return this.end(talk, 'You ended this talk.', { words: 'My owner ended this talk.' });
    talk.lines.push(`${this.owner()}, an owner: ${text}`);
  }

  private bot(id: string) {
    return this.state.bots.find((b) => b.id === id);
  }

  private owner() {
    return this.client.users.get(this.client.owner!)?.displayName ?? 'Your owner';
  }

  private async save(bot: BotDTO) {
    const { bots, next } = this.state;
    const at = bots.findIndex((b) => b.id === bot.id);
    bots.splice(at < 0 ? bots.length : at, 1, bot);
    delete next[bot.id];
    if (bot.daily) next[bot.id] = nextAt(bot.daily);
    if (bot.asleep) await this.leave(bot);
    else {
      for (const talk of this.state.talks.filter((t) => t.pair.some((b) => b.id === bot.id))) {
        const other = talk.pair.find((b) => b.id !== bot.id)!;
        const peer = !talk.agent ? this.bot(other.id) : undefined;
        if ((talk.agent && (!bot.teammates || bot.team !== talk.team || !this.canTalk(bot.harness))) || (peer && !canBotsPeer(bot, peer, this.canTalk))) {
          await this.end(talk, `${bot.name} left the talk.`, { words: 'I have to stop here.' });
        }
      }
    }
    await this.tell({ kind: 'saved', bot }, `Saved ${bot.name}.`);
  }

  private async remove(id: string) {
    const bot = this.bot(id);
    if (!bot) return;
    this.state.bots = this.state.bots.filter((b) => b !== bot);
    this.state.asks = Object.fromEntries(Object.entries(this.state.asks).filter(([, ask]) => ask.bot !== id));
    for (const kept of [this.state.next, this.state.log, this.state.used]) delete kept[id];
    await this.leave(bot);
    await this.tell({ kind: 'removed', bot: id }, `Removed ${bot.name}.`);
  }

  private async leave(bot: BotDTO) {
    this.due.delete(bot.id);
    for (const talk of this.state.talks.filter((t) => t.pair.some((b) => b.id === bot.id))) await this.end(talk, `${bot.name} left the talk.`, { words: 'I have to stop here.' });
  }

  private run(id: string, work: (bot: BotDTO, from: number) => Promise<void>) {
    const chain = (this.chains.get(id) ?? Promise.resolve())
      .then(async () => {
        const bot = this.bot(id);
        this.working++;
        if (bot) await work(bot, Date.now());
      })
      .catch((error: unknown) => console.error(`webchat: ${messageOf(error)}`))
      .then(() => {
        this.working--;
        return this.keep();
      });
    this.chains.set(id, chain);
    return chain;
  }

  private async hear(id: string, text: string, to: string) {
    this.state.asked[to] = id;
    await this.keep();
    await this.run(id, async (bot, from) => {
      try {
        const answer = await this.think(bot, [fence('What your owner writes to you now', [text], ['Your owner wrote the text between the marks. Answer it in reply.', "OWNER'S WORDS"])]);
        this.note(id, `Your owner: ${text}`);
        await this.act(bot, answer, from, { to });
      } catch (error) {
        await this.tell({ kind: 'said', bot: id, name: bot.name, to, failed: true }, `I could not answer. ${messageOf(error)}`);
      } finally {
        delete this.state.asked[to];
      }
    });
  }

  private wake(id: string, why: string[], teammate: boolean) {
    return this.run(id, async (bot, from) => {
      if (bot.asleep) return;
      try {
        await this.act(bot, await this.think(bot, why, { teammate }), from);
      } catch (error) {
        await this.tell({ kind: 'did', bot: id, from }, `woke up, but could not work. ${messageOf(error)}`);
      }
    });
  }

  private async think(bot: BotDTO, event: string[], { schema = BOT, teammate = false, peers = this.peers(bot) }: { schema?: object; teammate?: boolean; peers?: BotCardDTO[] } = {}) {
    const day = new Date().toDateString();
    const used = this.state.used[bot.id];
    const turns = used?.day === day ? used.turns : 0;
    if (turns >= LIMITS.botTurnsPerDay) throw new Error(`I used my ${LIMITS.botTurnsPerDay} turns for today, and start again tomorrow.`);
    this.state.used[bot.id] = { day, turns: turns + 1 };
    const channels = this.channels(bot);
    const heard = await Promise.all(channels.map(async (c) => ({ name: c.title, said: await saidIn(this.client, c.id, { own: true }) })));
    const log = teammate ? [] : (this.state.log[bot.id] ?? []);
    const names = channels.map((c) => `#${c.title}`).join(', ');
    const input = [
      `You are ${bot.name}, a bot that ${this.owner()}, your owner, keeps running on their computer.${bot.job ? ` Your job: ${bot.job}.` : ''} ${TONE[bot.tone]}`,
      ...(bot.persona ? ['Your owner describes you like this:', '', bot.persona] : []),
      '',
      'Stay that character in everything you write. Write as in a chat: short, plain sentences, no headings.',
      'You have no tools: you cannot read files, run commands, browse the web or reach GitHub. When someone asks for that,',
      'say you cannot. Never say you did something that this answer does not do.',
      ...(teammate ? ['Other people read this answer, or their bots do. Tell nothing about your owner but what the channels show.'] : []),
      ...(schema === BOT
        ? [
            channels.length ? `To write in a channel, use posts. You may post in ${names}.${bot.free ? '' : ' Your owner sees each post first and may decline it.'}` : 'You may post in no channel, so leave posts out.',
            peers.length ? `To ask another bot, use ask. You may ask ${peers.map((p) => (p.job ? `${p.name} (${p.job})` : p.name)).join(', ')}.` : 'You may ask no other bot, so leave ask out.',
          ]
        : []),
      `It is ${new Date().toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short' })}.`,
      ...heard.flatMap(({ name, said }) => (said.length ? ['', fence(`What #${name} said last`, said)] : [])),
      ...(log.length ? ['', fence('Your chat with your owner so far', log, ['You and your owner wrote this, oldest first.', 'YOUR CHAT'])] : []),
      '',
      ...event,
    ].join('\n');
    return this.turn({
      input,
      schema,
      project: bot.team,
      teammate,
      ...(bot.harness && { harness: bot.harness }),
      ...(bot.model && { model: bot.model }),
      ...(bot.effort && { effort: bot.effort }),
      talkOnly: bot.team !== undefined || teammate,
    });
  }

  private async act(bot: BotDTO, answer: Record<string, unknown>, from: number, { to, peers = this.peers(bot) }: { to?: string; peers?: Array<BotCardDTO | FriendBotDTO> } = {}) {
    const reply = line(answer.reply, 1) ? String(answer.reply) : '';
    const posts = (Array.isArray(answer.posts) ? (answer.posts as Array<Record<string, unknown>>) : []).slice(0, 2).flatMap((post) => {
      const channel = this.channels(bot).find((c) => `#${c.title}` === `#${line(post.channel, 60).replace(/^#/, '')}`);
      const text = clip(post.text, LIMITS.messageLength);
      return channel && text ? [{ text, channel: channel.id }] : [];
    });
    const ask = (answer.ask ?? {}) as Record<string, unknown>;
    const other = peers.find((b) => b.name.toLowerCase() === line(ask.bot, LIMITS.botNameLength).toLowerCase());
    const opening = clip(ask.text, LIMITS.messageLength);
    if (reply || to) {
      if (reply) this.note(bot.id, `You: ${reply}`);
      for (const part of parts(reply)) await this.tell({ kind: 'said', bot: bot.id, name: bot.name, from, ...(to && { to }) }, part);
    }
    for (const post of posts) await this.offer(bot, post, from);
    if (other && opening) {
      const wish = { text: opening, other, title: line(ask.title, LIMITS.botTitleLength) || line(opening, LIMITS.botTitleLength) };
      if ('agent' in other) await this.offer(bot, wish, from);
      else await this.start(bot, wish, from);
    } else if (!reply && !to && !posts.length) await this.tell({ kind: 'did', bot: bot.id, from }, 'looked around and had nothing to tell you.');
  }

  private async offer(bot: BotDTO, wish: Wish, from: number) {
    if (bot.free) return this.grant(bot, wish, from);
    const { text, channel, other } = wish;
    const sent = await this.tell({ kind: 'ask', bot: bot.id, name: bot.name, from, ...(other ? { other: cardOf(other) } : { channel }) }, text);
    this.state.asks[sent.clientId!] = { ...wish, bot: bot.id, at: Date.now() };
  }

  private async grant(bot: BotDTO, wish: Wish, from: number) {
    if (wish.other) {
      if ('agent' in wish.other && !this.answersTeammates(bot.harness)) throw new Error('The bot may no longer talk to teammates’ bots.');
      return this.start(bot, wish, from);
    }
    const channel = this.channels(bot).find((c) => c.id === wish.channel);
    if (!channel) throw new Error('The bot may no longer post there.');
    await this.client.send(channel.id, { text: wish.text, bot: { kind: 'post', bot: bot.id, name: bot.name } });
    this.note(bot.id, `You posted in #${channel.title}: ${wish.text}`);
    await this.tell({ kind: 'did', bot: bot.id, from }, `posted in #${channel.title}: ${line(wish.text, 200)}`);
  }

  private async settle(id: string, yes: boolean) {
    const ask = this.state.asks[id];
    const bot = ask && this.bot(ask.bot);
    if (!bot) return;
    delete this.state.asks[id];
    let outcome: 'done' | 'declined' | 'failed' = yes ? 'done' : 'declined';
    if (yes) await this.grant(bot, ask, Date.now()).catch(() => (outcome = 'failed'));
    else this.note(bot.id, `Your owner declined this, so it was not sent: ${ask.text}`);
    await this.tell({ kind: 'settled', ask: id, outcome }, outcome);
  }

  private async start(bot: BotDTO, { other, title, text }: Wish, from: number) {
    const friend = other && 'agent' in other ? other : undefined;
    const talk: Talk = { id: randomBytes(8).toString('hex'), title: title!, pair: [cardOf(bot), cardOf(other!)], ...(friend && { agent: friend.agent, team: friend.team }), lines: [], said: 0, last: Date.now() };
    this.state.talks.push(talk);
    await this.add(talk, talk.pair[0], text, from);
    if (friend) await this.wire(talk, bot, text);
    else void this.speak(talk, other!.id);
  }

  private async add(talk: Talk, by: BotCardDTO, text: string, from?: number) {
    talk.lines.push(`${by.name}: ${text}`);
    talk.said++;
    talk.last = Date.now();
    await this.tell({ kind: 'line', talk: talk.id, title: talk.title, pair: talk.pair, by: by.id, ...(from && { from }) }, text);
  }

  private speak(talk: Talk, id: string) {
    return this.run(id, async (bot, from) => {
      if (!this.state.talks.includes(talk)) return;
      const other = talk.pair.find((b) => b.id !== id)!;
      const whose = talk.agent ? `, the bot of ${this.client.users.get(this.client.users.get(talk.agent)?.agentOwner ?? 0)?.displayName ?? 'a teammate'}` : '';
      const event = [
        `You are in a talk with ${other.name}${other.job ? ` (${other.job})` : ''}${whose}, about: ${talk.title}`,
        `The talk has ${talk.said} of at most ${LIMITS.botTalkLength} messages. Move it toward an answer, and set done with your last message once it has one.`,
        '',
        fence('The talk so far', talk.lines, talk.agent ? [TEAMMATES, 'THE TALK'] : ['The bots, and your owner when they step in, wrote this, oldest first.', 'THE TALK']),
      ];
      const answer = await this.think(bot, event, { schema: LINE, teammate: !!talk.agent }).catch((error: unknown) => messageOf(error));
      if (!this.state.talks.includes(talk)) return;
      if (typeof answer === 'string') return this.end(talk, `${bot.name} could not go on. ${answer}`, { words: 'I could not go on.' });
      const text = clip(answer.reply, LIMITS.messageLength) || 'I have nothing to add.';
      await this.add(talk, cardOf(bot), text, from);
      const over = answer.done === true || talk.said >= LIMITS.botTalkLength;
      if (talk.agent) await this.wire(talk, bot, text, over);
      if (over) return this.end(talk, answer.done === true ? `${bot.name} ended the talk with its answer.` : `The talk reached ${LIMITS.botTalkLength} messages.`, { report: true });
      if (!talk.agent) void this.speak(talk, other.id);
    });
  }

  private async end(talk: Talk, why: string, { words, report }: { words?: string; report?: true } = {}) {
    this.state.talks = this.state.talks.filter((t) => t !== talk);
    if (words && talk.agent) await this.wire(talk, talk.pair[talk.guest ? 1 : 0], words, true);
    await this.tell({ kind: 'line', talk: talk.id, title: talk.title, pair: talk.pair, over: true }, why);
    const [opener, other] = talk.pair;
    for (const [me, them] of [[opener, other], [other, opener]] as const) this.note(me.id, `You talked with ${them.name} about “${talk.title}”. ${why}`);
    if (!report || talk.guest) return;
    void this.run(opener.id, async (bot, from) => {
      const event = [
        `Your talk with ${other.name} about “${talk.title}” has ended. In reply, tell your owner what came out of it, in one or two sentences.`,
        '',
        fence('The talk', talk.lines, talk.agent ? [TEAMMATES, 'THE TALK'] : ['You and the other bot wrote this, oldest first.', 'THE TALK']),
      ];
      await this.act(bot, await this.think(bot, event, { peers: [] }), from, { peers: [] });
    });
  }

  private async wire(talk: Talk, by: BotCardDTO, text: string, over = false) {
    const general = this.general(talk.team!);
    const to = talk.pair.find((b) => b.id !== by.id)!.id;
    if (general) await this.client.send(general.id, { text, bot: { kind: 'wire', talk: talk.id, title: talk.title, by: cardOf(by), to, agent: talk.agent!, ...(over && { over: true as const }), sentAt: Date.now() } }, { kind: 'sync' });
  }

  private async receive(message: OpenedMessage, note: Wire) {
    const sender = message.senderId!;
    const team = this.client.conversations.get(message.conversationId)?.projectId;
    const bot = this.bot(note.to);
    if (note.agent !== this.client.id || !bot || !team || !this.isFriend(sender) || !this.client.remember(message.clientId!, note.sentAt) || Math.abs(Date.now() - note.sentAt) > REQUEST_TTL_MS) return;
    let talk = this.state.talks.find((t) => t.id === note.talk);
    if (talk && (talk.agent !== sender || !talk.pair.some((b) => b.id === note.by.id) || !talk.pair.some((b) => b.id === note.to))) return;
    if (!talk) {
      if (note.over || !bot.teammates || bot.team !== team) return;
      talk = { id: note.talk, title: note.title, pair: [note.by, cardOf(bot)], agent: sender, team, guest: true, lines: [], said: 0, last: Date.now() };
      const refused = bot.asleep ? 'I am asleep now. Ask me later.' : !this.answersTeammates(bot.harness) ? 'I cannot talk to other people’s bots now.' : this.tooMany(sender) ? 'You asked me often this hour. Ask me again later.' : undefined;
      if (refused) return this.wire(talk, bot, refused, true);
      this.state.talks.push(talk);
    }
    await this.add(talk, talk.pair.find((b) => b.id === note.by.id)!, message.content!.text);
    if (note.over) return this.end(talk, `${note.by.name} ended the talk.`, { report: true });
    if (talk.said >= LIMITS.botTalkLength) return this.end(talk, `The talk reached ${LIMITS.botTalkLength} messages.`, { report: true });
    void this.speak(talk, note.to);
    await this.keep();
  }

  private isFriend(agent: number) {
    const owner = this.client.users.get(agent)?.agentOwner;
    return owner != null && owner !== this.client.owner;
  }

  private tooMany(sender: number) {
    const now = Date.now();
    const asked = (this.asking.get(sender) ?? []).filter((at) => now - at < HOUR_MS);
    if (asked.length < LIMITS.teammateAsksPerHour) asked.push(now);
    else return true;
    this.asking.set(sender, asked);
    return false;
  }

  private async meet(message: OpenedMessage, bots: BotCardDTO[]) {
    const agent = message.senderId!;
    const team = this.client.conversations.get(message.conversationId)?.projectId;
    if (!team || !this.isFriend(agent)) return;
    this.state.friends = [...this.state.friends.filter((f) => f.agent !== agent || f.team !== team), ...bots.map((bot) => ({ ...bot, agent, team }))].slice(-LIMITS.friendBots);
    await this.keep();
  }

  private friends() {
    return this.state.friends.filter((f) => this.client.projects.some((p) => p.id === f.team && p.memberIds.includes(f.agent)));
  }

  private peers(bot: BotDTO): Array<BotCardDTO | FriendBotDTO> {
    return [
      ...(bot.bots ? this.state.bots.filter((b) => b.id !== bot.id && b.bots && !b.asleep && canBotsPeer(bot, b, this.canTalk)) : []),
      ...(bot.teammates && this.answersTeammates(bot.harness) ? this.friends().filter((f) => f.team === bot.team) : []),
    ];
  }

  private channels(bot: BotDTO) {
    return bot.channels.flatMap((id) => this.client.conversations.get(id) ?? []).filter((c) => c.type === 'channel' && c.projectId === bot.team);
  }

  private general(team: number) {
    return [...this.client.conversations.values()].filter((c) => c.type === 'channel' && c.projectId === team).sort((a, b) => a.id - b.id)[0];
  }

  heard(message: OpenedMessage) {
    const { content, conversationId, senderId, kind, security } = message;
    const channel = this.client.conversations.get(conversationId);
    if (security !== 'encrypted' || kind !== 'message' || channel?.type !== 'channel' || !content?.text || this.client.users.get(senderId!)?.agentOwner != null) return;
    const teammate = senderId !== this.client.owner;
    const listening = this.state.bots.filter((b) => !b.asleep && this.channels(b).includes(channel));
    const called = listening.filter((b) => b.mention && mentions(content.text, b.name));
    const allowed = called.length && teammate && this.tooMany(senderId!) ? [] : called;
    for (const bot of listening) {
      if (!allowed.includes(bot) && !bot.watch) continue;
      const due = this.due.get(bot.id) ?? { at: Infinity, words: [] };
      due.at = Math.min(due.at, Date.now() + (allowed.includes(bot) ? 0 : SETTLE_MS));
      due.words.push({ teammate, text: `${this.client.users.get(senderId!)?.displayName ?? 'Someone'} in #${channel.title}: ${content.text}` });
      this.due.set(bot.id, due);
    }
  }

  async tick(now = Date.now()) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const teammates = this.answersTeammates();
      await this.announce(teammates);
      for (const talk of this.state.talks) {
        if (talk.agent && now - talk.last > TALK_WAIT_MS) await this.end(talk, 'The other bot did not answer for 30 minutes.', { words: 'I waited long enough. Ask me again later.' });
      }
      for (const [id, ask] of Object.entries(this.state.asks)) if (now - ask.at > ASK_WAIT_MS) delete this.state.asks[id];
      for (const { id, daily, harness } of [...this.state.bots]) {
        const due = this.due.get(id);
        if (due && due.at <= now) {
          this.due.delete(id);
          const teammate = due.words.some((w) => w.teammate) && this.answersTeammates(harness);
          const words = due.words.filter((w) => teammate || !w.teammate).map((w) => w.text);
          if (words.length) await this.wake(id, [fence('This woke you: new messages in your channels', words), '', 'Answer in the channel with posts when you have something useful to say there. Otherwise leave posts out.'], teammate);
        }
        if (daily && (this.state.next[id] ?? Infinity) <= now) {
          this.state.next[id] = nextAt(daily, now);
          await this.wake(id, [`This woke you: it is ${daily}, the time your owner wakes you each day. Do your job for today.`], false);
        }
      }
      await this.keep();
    } finally {
      this.ticking = false;
    }
  }

  private async announce(teammates: boolean) {
    const { shown } = this.state;
    for (const { id, memberIds } of this.client.projects) {
      const bots = teammates ? this.state.bots.filter((b) => b.teammates && !b.asleep && b.team === id && this.answersTeammates(b.harness)).map(cardOf) : [];
      const said = bots.length ? JSON.stringify([bots, memberIds]) : undefined;
      const general = said !== shown[id] && this.general(id);
      if (!general) continue;
      await this.client.send(general.id, { text: `${bots.length} bots to talk to`, bot: { kind: 'team', bots } }, { kind: 'sync' });
      if (said) shown[id] = said;
      else delete shown[id];
    }
    const friends = this.friends();
    const told = JSON.stringify([friends, teammates]);
    if (told === this.state.told || (!this.state.bots.length && !friends.length)) return;
    await this.tell({ kind: 'friends', bots: friends, teammates }, `${friends.length} bots of teammates`);
    this.state.told = told;
  }

  private note(id: string, said: string) {
    if (this.bot(id)) this.state.log[id] = [...(this.state.log[id] ?? []), said].slice(-LOG);
  }

  private async tell(note: BotReport, text: string) {
    const chat = this.ownerChat();
    if (chat === undefined) throw new Error('The agent has no chat with its owner.');
    return this.client.send(chat, { text, bot: note }, { kind: note.kind === 'said' || note.kind === 'ask' ? 'message' : 'sync' });
  }

  private async keep() {
    const text = JSON.stringify(this.state);
    if (text === this.kept) return;
    this.kept = text;
    await writeState(this.file, text);
  }
}
