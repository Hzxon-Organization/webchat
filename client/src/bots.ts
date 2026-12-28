import { useMemo } from 'react';
import { attendedOnly, readsBoards, runsBots, type BotCardDTO, type BotDTO, type UserDTO } from '../../shared/types';
import { agentOf, agentTeams, awaySince, ownAgents, useAgentChats } from './agents';
import type { HarnessChoice } from './components/HarnessPicker';
import type { ChatConversation, ChatMessage } from './e2ee/keyring';
import { useAppState, type State } from './store';

type Offer = (list: HarnessChoice[] | undefined, harness: string | undefined, model?: string, effort?: string) => { model?: string; effort?: string };

export const forUnattended = (list: HarnessChoice[] | undefined) => list?.map((h) => (!h.reason && h.knobs?.includes('attended') ? { ...h, reason: attendedOnly(h.name) } : h));

export function forBots(all: HarnessChoice[] | undefined) {
  const list = forUnattended(all);
  // An older agent sends no `bot` knob at all.
  return list?.some((h) => h.knobs?.includes('bot')) ? list.map((h) => (h.reason || h.knobs?.includes('bot') ? h : { ...h, reason: `${h.name} cannot run a bot yet` })) : list;
}

export function botPick(list: HarnessChoice[] | undefined, form: Pick<BotDTO, 'harness' | 'model' | 'effort'>, offer: Offer) {
  if (!list) return { harness: form.harness, model: form.model, effort: form.effort, canRun: true };
  const usable = list.filter((h) => !h.reason);
  const harness = usable.some((h) => h.name === form.harness) ? form.harness : (usable[0]?.name ?? form.harness ?? list[0]?.name);
  const { model, effort } = harness ? (harness === form.harness ? offer(list, harness, form.model, form.effort) : offer(list, harness)) : { model: undefined, effort: undefined };
  return { harness, model, effort, canRun: usable.length > 0 };
}

export function botBoards(agent: UserDTO, projects: State['projects'], meId: number, board?: number) {
  const teams = readsBoards(agent.protocol) ? agentTeams(projects, meId, [agent.id]) : undefined;
  return { teams, team: teams?.find((t) => t.id === board) };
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
  talks: Talk[];
  work: Array<{ bot: string; from: number; to: number }>;
  deeds: Array<{ message: ChatMessage; bot: string; text: string; talk?: string }>;
  unsent: ChatMessage[];
}

export function foldBots(messages: ChatMessage[], meId: number, agent: number, pending: State['pending'] = {}, now = Date.now(), away?: number): Fold {
  const bots = new Map<string, Omit<Bot, 'messages' | 'unread'>>();
  const chats = new Map<string, ChatMessage[]>();
  const talks = new Map<string, Talk>();
  const asked = new Map<string, { bot: string; at: number }>();
  const fold: Fold = { bots: [], talks: [], work: [], deeds: [], unsent: [] };
  const waiting = new Set<string>();
  let order: string[] = [];
  const put = (bot: string, m: ChatMessage) => void (chats.get(bot)?.push(m) ?? chats.set(bot, [m]));
  for (const m of messages) {
    const note = m.bot;
    if (!note || m.security !== 'encrypted' || m.senderId !== ('sentAt' in note ? meId : agent)) continue;
    const failed = pending[m.clientId ?? ''] === 'failed';
    const waits = away !== undefined && m.createdAt > away && (note.kind === 'remove' || (note.kind === 'save' && (!!note.bot.asleep || waiting.has(note.bot.id))));
    if (waits && note.kind === 'save') waiting.add(note.bot.id);
    const fresh = !failed && (waits || now - m.createdAt < ORDER_MS);
    if (failed) fold.unsent.push(m);
    if ('from' in note && note.from) fold.work.push({ bot: note.kind === 'line' ? note.by! : note.bot, from: note.from, to: m.createdAt });
    if (note.kind === 'save') {
      if (fresh || !bots.has(note.bot.id)) bots.set(note.bot.id, { ...note.bot, agent, state: fresh ? 'saving' : 'lost' });
    } else if (note.kind === 'saved') {
      bots.set(note.bot.id, { ...note.bot, agent });
      order = note.all ?? order;
    } else if (note.kind === 'remove') {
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
    else if (note.kind === 'line') {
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
    }
  }
  for (const id of new Set([...order, ...bots.keys()])) {
    const bot = bots.get(id);
    if (!bot || bot.state === 'removing') continue;
    const waits = [...asked.values()].filter((a) => a.bot === id).map((a) => a.at);
    fold.bots.push({ ...bot, messages: chats.get(id) ?? [], unread: 0, ...(waits.length && { busySince: Math.min(...waits) }) });
  }
  fold.talks = [...talks.values()].sort((a, b) => b.last - a.last);
  return fold;
}

const unreadBots = (messages: ChatMessage[], meId: number, since: number) => messages.filter((m) => m.id > since && m.bot && m.kind === 'message' && m.senderId !== meId).length;

export const sessionUnread = (s: Pick<State, 'me' | 'messages'>, chat: ChatConversation) =>
  chat.unread && chat.unread - unreadBots(s.messages[chat.id] ?? [], s.me!.id, chat.members.find((m) => m.userId === s.me!.id)?.lastReadId ?? 0);

const folds = new WeakMap<ChatMessage[], { pending: State['pending']; now: number; away?: number; fold: Fold }>();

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
      const agent = agentOf({ users, me }, chat)!.id;
      const away = awaySince(users[agent]);
      const stale = known?.pending !== pending || known.now < now || known.away !== away;
      const fold = stale ? foldBots(list, me!.id, agent, pending, Date.now(), away) : known.fold;
      if (stale) folds.set(list, { pending, now: Date.now(), away, fold });
      return { ...fold, bots: fold.bots.map((bot) => ({ ...bot, unread: unreadBots(bot.messages, me!.id, seen[bot.id] ?? 0) })) };
    });
    const join = <K extends keyof Fold>(key: K) => all.flatMap((fold) => fold[key] as unknown[]) as Fold[K];
    return {
      agents: ownAgents(users, me?.id).filter((a) => runsBots(a.protocol)),
      loading: chats.some((c) => !complete[c.id]),
      bots: join('bots'),
      talks: join('talks').sort((a, b) => b.last - a.last),
      work: join('work'),
      deeds: join('deeds'),
      unsent: join('unsent'),
    };
  }, [chats, users, me, messages, pending, seen, complete, now]);
}

export type Bots = ReturnType<typeof useBots>;
