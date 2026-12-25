import { useMemo } from 'react';
import { ASK_WAIT_MS, runsBots, type BotCardDTO, type BotDTO, type BotReport, type FriendBotDTO } from '../../shared/types';
import { agentOf, ownAgents, useAgentChats } from './agents';
import type { HarnessChoice } from './components/HarnessPicker';
import type { ChatConversation, ChatMessage } from './e2ee/keyring';
import { useAppState, type State } from './store';

export const TEAM_HARNESS_REASON = 'Only a talk-only coding agent can join a team';

export const hasTalkHarness = (list: HarnessChoice[] | undefined) => !!list?.some((h) => !h.reason && h.knobs?.includes('talk'));

export function botHarnesses(list: HarnessChoice[] | undefined, inTeam: boolean): HarnessChoice[] | undefined {
  return list?.map((h) => (inTeam && !h.reason && !h.knobs?.includes('talk') ? { ...h, reason: TEAM_HARNESS_REASON } : h));
}

type Offer = (list: HarnessChoice[] | undefined, harness: string | undefined, model?: string, effort?: string) => { model?: string; effort?: string };

export function botPick(list: HarnessChoice[] | undefined, form: Pick<BotDTO, 'team' | 'harness' | 'model' | 'effort'>, offer: Offer) {
  const choices = botHarnesses(list, form.team !== undefined);
  const usable = choices?.filter((h) => !h.reason) ?? [];
  const hasTalk = hasTalkHarness(list);
  if (!choices) {
    return { choices, harness: form.harness, model: form.model, effort: form.effort, hasTalk, canRun: true };
  }
  const kept = form.harness && usable.some((h) => h.name === form.harness);
  const harness = kept ? form.harness : (usable[0]?.name ?? form.harness ?? choices[0]?.name);
  const { model, effort } = harness ? (harness === form.harness ? offer(choices, harness, form.model, form.effort) : offer(choices, harness)) : { model: undefined, effort: undefined };
  return { choices, harness, model, effort, hasTalk, canRun: usable.length > 0 };
}

export function botCanTalk(bot: Pick<BotDTO, 'harness'>, list: HarnessChoice[] | undefined) {
  if (!list) return true;
  if (bot.harness) return !!list.find((h) => h.name === bot.harness)?.knobs?.includes('talk');
  return hasTalkHarness(list);
}

export function canBotPeer(a: Pick<BotDTO, 'team' | 'harness'>, b: Pick<BotDTO, 'team' | 'harness'>, listA: HarnessChoice[] | undefined, listB: HarnessChoice[] | undefined = listA) {
  if (a.team !== undefined && !botCanTalk(b, listB)) return false;
  if (b.team !== undefined && !botCanTalk(a, listA)) return false;
  return true;
}

const ORDER_MS = 10 * 60_000;
export const DAY_MS = 24 * 60 * 60_000;

export interface Bot extends BotDTO {
  agent: number;
  state?: 'saving' | 'lost' | 'removing';
  messages: ChatMessage[];
  busySince?: number;
  unread: number;
}

export interface Ask {
  message: ChatMessage;
  note: Extract<BotReport, { kind: 'ask' }>;
  state: 'open' | 'sent' | 'late' | 'done' | 'declined' | 'failed';
}

export interface Talk {
  id: string;
  title: string;
  pair: [BotCardDTO, BotCardDTO];
  agent: number;
  lines: ChatMessage[];
  start: number;
  last: number;
  ending?: true;
  over?: string;
}

export interface Fold {
  bots: Bot[];
  asks: Ask[];
  talks: Talk[];
  friends: FriendBotDTO[];
  /** The agents that answer teammates' bots. */
  open: number[];
  work: Array<{ bot: string; from: number; to: number }>;
  deeds: Array<{ message: ChatMessage; bot: string; text: string; talk?: string }>;
  unsent: ChatMessage[];
}

export function foldBots(messages: ChatMessage[], meId: number, agent: number, pending: State['pending'] = {}, now = Date.now()): Fold {
  const bots = new Map<string, Omit<Bot, 'messages' | 'unread'>>();
  const chats = new Map<string, ChatMessage[]>();
  const asks = new Map<string, Ask>();
  const talks = new Map<string, Talk>();
  const asked = new Map<string, { bot: string; at: number }>();
  const fold: Fold = { bots: [], asks: [], talks: [], friends: [], open: [], work: [], deeds: [], unsent: [] };
  const put = (bot: string, m: ChatMessage) => void (chats.get(bot)?.push(m) ?? chats.set(bot, [m]));
  for (const m of messages) {
    const note = m.bot;
    if (!note || m.security !== 'encrypted' || m.senderId !== ('sentAt' in note ? meId : agent)) continue;
    const failed = pending[m.clientId ?? ''] === 'failed';
    const fresh = !failed && now - m.createdAt < ORDER_MS;
    if (failed) fold.unsent.push(m);
    if ('from' in note && note.from) fold.work.push({ bot: note.kind === 'line' ? note.by! : note.bot, from: note.from, to: m.createdAt });
    if (note.kind === 'save') {
      if (fresh || !bots.has(note.bot.id)) bots.set(note.bot.id, { ...note.bot, agent, state: fresh ? 'saving' : 'lost' });
    } else if (note.kind === 'saved') bots.set(note.bot.id, { ...note.bot, agent });
    else if (note.kind === 'remove') {
      const bot = bots.get(note.bot);
      if (bot && fresh) bot.state = 'removing';
    } else if (note.kind === 'removed') bots.delete(note.bot);
    else if (note.kind === 'say') {
      put(note.bot, m);
      if (fresh && m.clientId) asked.set(m.clientId, { bot: note.bot, at: m.createdAt });
    } else if (note.kind === 'said') {
      put(note.bot, m);
      if (note.to) asked.delete(note.to);
      else fold.deeds.push({ message: m, bot: note.bot, text: `wrote to you: ${m.text}` });
    } else if (note.kind === 'did') fold.deeds.push({ message: m, bot: note.bot, text: m.text });
    else if (note.kind === 'ask' && m.clientId) {
      put(note.bot, m);
      asks.set(m.clientId, { message: m, note, state: now - m.createdAt > ASK_WAIT_MS ? 'late' : 'open' });
    } else if (note.kind === 'settle') {
      const ask = asks.get(note.ask);
      if (ask?.state === 'open' && fresh) ask.state = 'sent';
    } else if (note.kind === 'settled') {
      const ask = asks.get(note.ask);
      if (ask) ask.state = note.outcome;
    } else if (note.kind === 'line') {
      let talk = talks.get(note.talk);
      if (!talk) {
        talk = { id: note.talk, title: note.title, pair: note.pair, agent, lines: [], start: m.createdAt, last: m.createdAt };
        talks.set(note.talk, talk);
        for (const { id } of note.pair) put(id, m);
        fold.deeds.push({ message: m, bot: note.pair[0].id, text: `asked ${note.pair[1].name}: ${note.title}`, talk: note.talk });
      }
      if (note.by) talk.lines.push(m);
      if (note.over) talk.over = m.text;
      talk.last = m.createdAt;
    } else if (note.kind === 'step') talks.get(note.talk)?.lines.push(m);
    else if (note.kind === 'end') {
      const talk = talks.get(note.talk);
      if (talk && fresh) talk.ending = true;
    } else if (note.kind === 'friends') {
      fold.friends = note.bots;
      fold.open = note.teammates ? [agent] : [];
    }
  }
  for (const [id, bot] of bots) {
    if (bot.state === 'removing') continue;
    const waits = [...asked.values()].filter((a) => a.bot === id).map((a) => a.at);
    fold.bots.push({ ...bot, messages: chats.get(id) ?? [], unread: 0, ...(waits.length && { busySince: Math.min(...waits) }) });
  }
  fold.asks = [...asks.values()].filter((ask) => bots.has(ask.note.bot));
  fold.talks = [...talks.values()].sort((a, b) => b.last - a.last);
  return fold;
}

const unreadBots = (messages: ChatMessage[], meId: number, since: number) => messages.filter((m) => m.id > since && m.bot && m.kind === 'message' && m.senderId !== meId).length;

/** The unread messages of an agent's chat that belong to its sessions, not to its bots. */
export const sessionUnread = (s: Pick<State, 'me' | 'messages'>, chat: ChatConversation) =>
  chat.unread && chat.unread - unreadBots(s.messages[chat.id] ?? [], s.me!.id, chat.members.find((m) => m.userId === s.me!.id)?.lastReadId ?? 0);

const folds = new WeakMap<ChatMessage[], { pending: State['pending']; now: number; fold: Fold }>();

export function useBots(now = 0) {
  const chats = useAgentChats();
  const users = useAppState((s) => s.users);
  const me = useAppState((s) => s.me);
  const messages = useAppState((s) => s.messages);
  const pending = useAppState((s) => s.pending);
  const seen = useAppState((s) => s.docsSeen);
  const complete = useAppState((s) => s.historyComplete);
  return useMemo(() => {
    const all = chats.map((chat) => {
      const list = messages[chat.id] ?? [];
      const known = folds.get(list);
      const stale = known?.pending !== pending || known.now < now;
      const fold = stale ? foldBots(list, me!.id, agentOf({ users, me }, chat)!.id, pending) : known.fold;
      if (stale) folds.set(list, { pending, now: Date.now(), fold });
      return { ...fold, bots: fold.bots.map((bot) => ({ ...bot, unread: unreadBots(bot.messages, me!.id, seen[bot.id] ?? 0) })) };
    });
    const join = <K extends keyof Fold>(key: K) => all.flatMap((fold) => fold[key] as unknown[]) as Fold[K];
    return {
      agents: ownAgents(users, me?.id).filter((a) => runsBots(a.protocol)),
      loading: chats.some((c) => !complete[c.id]),
      bots: join('bots'),
      asks: join('asks'),
      talks: join('talks').sort((a, b) => b.last - a.last),
      friends: join('friends'),
      open: join('open'),
      work: join('work'),
      deeds: join('deeds'),
      unsent: join('unsent'),
    };
  }, [chats, users, me, messages, pending, seen, complete, now]);
}

export type Bots = ReturnType<typeof useBots>;

export const waiting = (bots: Pick<Bots, 'asks'>) => bots.asks.filter((ask) => ask.state === 'open');
