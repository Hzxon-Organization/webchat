import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { Bots } from '../agent/bots.ts';
import type { AgentClient, OpenedMessage } from '../agent/client.ts';
import { AGENT_LEVEL, LIMITS, type BotCommand, type BotNoteDTO } from '../shared/types.ts';
import './fakeBrowser.ts';

const clientBots = '../client/src/bots.ts';
const harnessPicker = '../client/src/components/HarnessPicker.tsx';
const { botBoards, botPick, foldBots, forBots, sessionUnread } = await import(clientBots);
const { offered } = await import(harnessPicker);

const ME = 1;
const AGENT = 2;
const MINUTE = 60_000;
const now = 100 * 24 * 60 * MINUTE;

const mira = { id: 'a'.repeat(16), name: 'Mira', face: 0, job: 'Manager', tone: 'plain' as const, persona: '' };
const otto = { ...mira, id: 'b'.repeat(16), name: 'Otto' };

let id = 0;
const note = (bot: BotNoteDTO, { text = '', ago = 0, ...rest }: { text?: string; ago?: number; senderId?: number; kind?: string; security?: string } = {}) => {
  id += 1;
  const own = 'sentAt' in bot;
  return { id, clientId: `c${id}`, createdAt: now - ago, senderId: own ? ME : AGENT, kind: own || bot.kind === 'said' ? 'message' : 'sync', security: 'encrypted', text, bot, ...rest };
};
const order = (bot: object, rest = {}) => note({ sentAt: now, ...bot } as BotNoteDTO, rest);
const saved = (bot: typeof mira = mira) => note({ kind: 'saved', bot });
const fold = (messages: object[], pending = {}) => foldBots(messages, ME, AGENT, pending, now);

test('a bot is waiting until the agent has it, lost when the agent did not take the order in time, and gone once removed', () => {
  const states = (messages: object[], pending = {}) => fold(messages, pending).bots.map((b: { name: string; state?: string }) => [b.name, b.state]);
  assert.deepEqual(states([order({ kind: 'save', bot: mira })]), [['Mira', 'saving']]);
  assert.deepEqual(states([order({ kind: 'save', bot: mira }, { ago: 11 * MINUTE })]), [['Mira', 'lost']]);
  assert.deepEqual(states([saved(), order({ kind: 'save', bot: { ...mira, name: 'Mia' } }, { ago: 11 * MINUTE })]), [['Mira', undefined]], 'a lost edit leaves the bot the agent runs');
  const unsent = order({ kind: 'save', bot: mira });
  assert.deepEqual(states([unsent], { [unsent.clientId]: 'failed' }), [['Mira', 'lost']]);
  assert.deepEqual(states([saved(), order({ kind: 'remove', bot: mira.id })]), []);
  assert.deepEqual(states([saved(), order({ kind: 'remove', bot: mira.id }, { ago: 11 * MINUTE })]), [['Mira', undefined]]);
  assert.deepEqual(states([saved(), note({ kind: 'removed', bot: mira.id })]), []);
});

test('a sleep and a removal wait for an agent that has been away since before them, however long (K-464)', () => {
  const away = (since: number, ...orders: object[]) => foldBots([saved(), ...orders], ME, AGENT, {}, now, now - since * MINUTE).bots.map((b: { asleep?: true; state?: string }) => [b.asleep, b.state]);
  const at = (ago: number, bot: object) => order(bot, { ago: ago * MINUTE });
  const [sleep, wake, remove] = [at(30, { kind: 'save', bot: { ...mira, asleep: true } }), at(29, { kind: 'save', bot: mira }), at(30, { kind: 'remove', bot: mira.id })];
  assert.deepEqual([away(31, sleep), away(31, sleep, wake), away(31, remove)], [[[true, 'saving']], [[undefined, 'saving']], []]);
  assert.deepEqual([away(28, sleep), away(28, remove), away(31, wake)], [[[undefined, undefined]], [[undefined, undefined]], [[undefined, undefined]]]);
});

test('a note counts only from the one who may write it, and only when it was encrypted', () => {
  assert.deepEqual(fold([note({ kind: 'saved', bot: mira }, { senderId: ME }), note({ kind: 'saved', bot: mira }, { security: 'plain' }), order({ kind: 'save', bot: mira }, { senderId: AGENT })]).bots, []);
});

test('a bot is writing from a question until its answer', () => {
  const asked = order({ kind: 'say', bot: mira.id }, { text: 'Hi', ago: MINUTE });
  assert.equal(fold([saved(), asked]).bots[0].busySince, now - MINUTE);
  assert.equal(fold([saved(), asked, note({ kind: 'said', bot: mira.id, name: 'Mira', to: asked.clientId })]).bots[0].busySince, undefined);
  assert.equal(fold([saved(), order({ kind: 'say', bot: mira.id }, { ago: 11 * MINUTE })]).bots[0].busySince, undefined);
});

test('a talk shows once in the chat of each of its bots, holds its lines and what the owner wrote, and keeps how it ended', () => {
  const line = (by: string | undefined, text: string, over?: true) => note({ kind: 'line', talk: 't', title: 'Ready?', pair: [mira, otto], ...(by && { by, from: now - MINUTE }), ...(over && { over }) }, { text });
  const { bots, talks, deeds, work } = fold([saved(), saved(otto), line(mira.id, 'Is it?'), order({ kind: 'step', talk: 't' }, { text: 'Be quick.' }), line(otto.id, 'Yes.'), line(undefined, 'Otto ended the talk.', true)]);
  assert.deepEqual(bots.map((b: { messages: object[] }) => b.messages.length), [1, 1]);
  assert.deepEqual(talks[0].lines.map((m: { text: string }) => m.text), ['Is it?', 'Be quick.', 'Yes.']);
  assert.equal(talks[0].over, 'Otto ended the talk.');
  assert.deepEqual(deeds.map((d: { text: string }) => d.text), ['asked Otto: Ready?']);
  assert.deepEqual(work.map((w: { bot: string }) => w.bot), [mira.id, otto.id]);
});

test('what bots wrote does not count as unread for the coding agents', () => {
  const messages = [saved(), note({ kind: 'said', bot: mira.id, name: 'Mira' }), note({ kind: 'said', bot: mira.id, name: 'Mira' })];
  const chat = { id: 9, unread: 2, members: [{ userId: ME, lastReadId: messages[0]!.id }] };
  const state = { me: { id: ME }, messages: { 9: messages } };
  assert.equal(sessionUnread(state, chat), 0);
  assert.equal(sessionUnread(state, { ...chat, unread: 3 }), 1);
  assert.equal(sessionUnread({ ...state, messages: {} }, chat), 2, 'before the chat is loaded, all of it counts');
});

async function agentWith(t: TestContext, onSend: (bot: BotNoteDTO) => unknown = () => undefined, onTell: () => void = () => undefined) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-bots-page-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const chat: Array<ReturnType<typeof note>> = [];
  const send = async (_chat: number, { text, bot }: { text: string; bot: BotNoteDTO }) => {
    await onSend(bot);
    chat.push(note(bot, { text }));
  };
  const client = { id: AGENT, owner: ME, users: new Map(), send } as unknown as AgentClient;
  const bots = new Bots(client, path.join(home, 'bots.json'), async () => ({ reply: 'Done.' }), () => (onTell(), 9), () => true);
  const tell = async (command: BotCommand & { sentAt?: number }) => {
    const sent = order(command, { text: 'Hi' });
    chat.push(sent);
    await bots.handle({ ...sent, content: { text: sent.text, bot: sent.bot } } as unknown as OpenedMessage);
  };
  return { chat, tell };
}

const TWO_PAGES = LIMITS.pageSize + LIMITS.longPageSize;
const crew = Array.from({ length: LIMITS.bots }, (_, i) => ({ ...mira, id: i.toString(16).repeat(16), name: `Bot ${i}` }));

test('the first two pages of a long chat show every bot, also the quiet ones, and none that was removed (K-161)', async (t) => {
  const { chat, tell } = await agentWith(t);
  for (const bot of crew) await tell({ kind: 'save', bot });
  const gone = crew.at(-1)!;
  await tell({ kind: 'remove', bot: gone.id });
  for (let i = 0; i < 200; i++) await tell({ kind: 'say', bot: crew[i % 2]!.id });
  assert.ok(chat.slice(0, -TWO_PAGES).length >= 2 * crew.length, 'the notes from when the bots were saved are further back');
  const all = crew.filter((b) => b !== gone).map((b) => b.name);
  for (let loaded = TWO_PAGES; loaded <= chat.length; loaded++) {
    assert.deepEqual(fold(chat.slice(-loaded)).bots.map((b: { name: string }) => b.name), all, `in the same order with ${loaded} messages`);
  }
});

test('an answer goes out once, also when the note that repeats a bot is refused (K-161)', async (t) => {
  let refused: number | undefined;
  const { chat, tell } = await agentWith(t, (bot) => {
    if (refused !== undefined && bot.kind === 'saved') throw new Error(`Slow down a little, ${++refused}.`);
  });
  for (const bot of crew) await tell({ kind: 'save', bot });
  refused = 0;
  const before = chat.length;
  for (let i = 0; i < 20; i++) await tell({ kind: 'say', bot: crew[0]!.id, sentAt: Date.now() });
  assert.ok(refused > 0);
  assert.deepEqual(chat.slice(before).map((m) => m.text), Array.from({ length: 20 }, () => ['Hi', 'Done.']).flat());
});

test('the note that a bot is gone waits for the one that repeats it, which would bring it back (K-161)', async (t) => {
  let [onRepeat, land] = [() => {}, () => {}];
  const repeated = new Promise<void>((resolve) => (onRepeat = resolve));
  const landed = new Promise<void>((resolve) => (land = resolve));
  let removing = false;
  const sent: string[] = [];
  const { chat, tell } = await agentWith(
    t,
    async (bot) => {
      if (bot.kind === 'saved' && chat.length > 2) {
        onRepeat();
        await landed;
      }
      if (bot.kind === 'saved' || bot.kind === 'removed') sent.push(bot.kind);
    },
    () => removing && queueMicrotask(land),
  );
  await tell({ kind: 'save', bot: mira });
  const talking = (async () => {
    while (!removing) await tell({ kind: 'say', bot: mira.id });
  })();
  await repeated;
  removing = true;
  await tell({ kind: 'remove', bot: mira.id });
  await talking;
  assert.deepEqual(sent, ['saved', 'saved', 'removed']);
  assert.deepEqual(fold(chat).bots, []);
});

test('a bot may read the board of a team its owner and its agent share, and nothing with an agent too old for it', () => {
  const projects = Object.fromEntries([[1, [ME, AGENT]], [2, [ME]], [3, [AGENT]]].map(([id, memberIds]) => [id, { id, name: `Team ${id}`, memberIds }]));
  const agent = (protocol: number) => ({ id: AGENT, protocol });
  const names = ({ teams, team }: { teams?: { name: string }[]; team?: { name: string } }) => [teams?.map((t) => t.name), team?.name];
  const able = AGENT_LEVEL.bots | AGENT_LEVEL.botBoards;
  assert.deepEqual(names(botBoards(agent(able), projects, ME, 1)), [['Team 1'], 'Team 1']);
  assert.deepEqual(names(botBoards(agent(able), projects, ME, 2)), [['Team 1'], undefined], 'the agent is not in that team');
  assert.deepEqual(names(botBoards(agent(able), projects, ME, 3)), [['Team 1'], undefined], 'the owner left that team');
  assert.deepEqual(names(botBoards(agent(able), projects, ME)), [['Team 1'], undefined]);
  assert.deepEqual(names(botBoards(agent(AGENT_LEVEL.bots), projects, ME, 1)), [undefined, undefined], 'an older agent drops the pick, so the page shows none');
});

test('bot harness picker defaults to the first usable model and effort', () => {
  const claude = {
    name: 'Claude Code',
    knobs: ['own', 'talk'],
    models: ['claude-opus-5-5', 'claude-haiku-5-5'],
    efforts: { 'claude-opus-5-5': ['low', 'medium', 'high'], 'claude-haiku-5-5': ['low'] },
  };
  const codex = {
    name: 'Codex',
    knobs: ['own'],
    models: ['gpt-5.5-codex', 'gpt-5.5-mini'],
    efforts: { 'gpt-5.5-codex': ['low', 'medium', 'high'], 'gpt-5.5-mini': ['low', 'high'] },
  };
  const hermes = { name: 'Hermes', knobs: ['own'], reason: 'turned off in Agent settings' };
  const both = [codex, claude, hermes];

  const fresh = botPick(both, {}, offered);
  assert.deepEqual(
    { harness: fresh.harness, model: fresh.model, effort: fresh.effort, canRun: fresh.canRun },
    { harness: 'Codex', model: 'gpt-5.5-codex', effort: 'medium', canRun: true },
  );

  const switched = botPick(both, { harness: 'Hermes', model: 'gone', effort: 'high' }, offered);
  assert.deepEqual({ harness: switched.harness, model: switched.model, effort: switched.effort, canRun: switched.canRun }, { harness: 'Codex', model: 'gpt-5.5-codex', effort: 'medium', canRun: true });

  const haiku = botPick(both, { harness: 'Claude Code', model: 'claude-haiku-5-5', effort: 'high' }, offered);
  assert.deepEqual({ harness: haiku.harness, model: haiku.model, effort: haiku.effort }, { harness: 'Claude Code', model: 'claude-haiku-5-5', effort: 'low' });
  const hidden = botPick(both, { harness: 'Codex', model: 'removed-model', effort: 'high' }, offered);
  assert.deepEqual({ harness: hidden.harness, model: hidden.model, effort: hidden.effort }, { harness: 'Codex', model: 'gpt-5.5-codex', effort: 'high' });

  assert.equal(botPick([hermes], {}, offered).canRun, false);

  const linked = [{ ...hermes, reason: undefined }, codex];
  assert.equal(botPick(forBots(linked), { harness: 'Hermes' }, offered).harness, 'Hermes', 'an agent from before the knob names no harness for bots');
  const told = forBots([linked[0]!, { ...codex, knobs: ['own', 'bot'] }]);
  assert.match(told[0].reason, /^Hermes cannot run a bot/);
  assert.equal(botPick(told, { harness: 'Hermes' }, offered).harness, 'Codex');

  const antigravity = { name: 'Antigravity', knobs: ['own', 'attended'] };
  const why = 'Antigravity runs only when you start it';
  for (const list of [[antigravity], [antigravity, { ...codex, knobs: ['own', 'bot'], reason: 'You have not linked Codex.' }]]) {
    assert.equal(forBots(list)[0].reason, why, 'one that only its owner may start (K-420)');
    assert.equal(botPick(forBots(list), { harness: 'Antigravity' }, offered).canRun, false, 'also where it is the only one');
  }
  assert.equal(botPick(forBots([antigravity, { ...codex, knobs: ['own', 'bot'] }]), { harness: 'Antigravity' }, offered).harness, 'Codex');

  const loading = botPick(undefined, { harness: 'Codex', model: 'gpt-5.5-codex', effort: 'high' }, offered);
  assert.deepEqual({ harness: loading.harness, model: loading.model, effort: loading.effort, canRun: loading.canRun }, { harness: 'Codex', model: 'gpt-5.5-codex', effort: 'high', canRun: true });

  const configured = { ...mira, harness: 'Codex', model: 'gpt-5.5-codex', effort: 'high' };
  const folded = fold([saved(configured)]).bots[0];
  assert.deepEqual({ harness: folded.harness, model: folded.model, effort: folded.effort }, { harness: 'Codex', model: 'gpt-5.5-codex', effort: 'high' });
});
