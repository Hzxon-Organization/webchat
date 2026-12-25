import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BotNoteDTO } from '../shared/types.ts';
import './fakeBrowser.ts';

const clientBots = '../client/src/bots.ts';
const harnessPicker = '../client/src/components/HarnessPicker.tsx';
const { botCanTalk, botHarnesses, botPick, canBotPeer, foldBots, hasTalkHarness, sessionUnread, TEAM_HARNESS_REASON } = await import(clientBots);
const { offered } = await import(harnessPicker);

const ME = 1;
const AGENT = 2;
const MINUTE = 60_000;
const now = 100 * 24 * 60 * MINUTE;

const mira = { id: 'a'.repeat(16), name: 'Mira', face: 0, job: 'Manager', tone: 'plain' as const, persona: '', channels: [] };
const otto = { ...mira, id: 'b'.repeat(16), name: 'Otto' };

let id = 0;
const note = (bot: BotNoteDTO, { text = '', ago = 0, ...rest }: { text?: string; ago?: number; senderId?: number; kind?: string; security?: string } = {}) => {
  id += 1;
  const own = 'sentAt' in bot;
  return { id, clientId: `c${id}`, createdAt: now - ago, senderId: own ? ME : AGENT, kind: own || bot.kind === 'said' || bot.kind === 'ask' ? 'message' : 'sync', security: 'encrypted', text, bot, ...rest };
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

test('a note counts only from the one who may write it, and only when it was encrypted', () => {
  assert.deepEqual(fold([note({ kind: 'saved', bot: mira }, { senderId: ME }), note({ kind: 'saved', bot: mira }, { security: 'plain' }), order({ kind: 'save', bot: mira }, { senderId: AGENT })]).bots, []);
});

test('a bot is writing from a question until its answer', () => {
  const asked = order({ kind: 'say', bot: mira.id }, { text: 'Hi', ago: MINUTE });
  assert.equal(fold([saved(), asked]).bots[0].busySince, now - MINUTE);
  assert.equal(fold([saved(), asked, note({ kind: 'said', bot: mira.id, name: 'Mira', to: asked.clientId })]).bots[0].busySince, undefined);
  assert.equal(fold([saved(), order({ kind: 'say', bot: mira.id }, { ago: 11 * MINUTE })]).bots[0].busySince, undefined);
});

test('a request waits for one answer, for 7 days, and goes with its bot', () => {
  const ask = note({ kind: 'ask', bot: mira.id, name: 'Mira', channel: 4 }, { text: 'Hello' });
  const state = (messages: object[], pending = {}) => fold(messages, pending).asks.map((a: { state: string }) => a.state);
  const yes = order({ kind: 'settle', ask: ask.clientId, yes: true });
  assert.deepEqual(state([saved(), ask]), ['open']);
  assert.deepEqual(state([saved(), ask, yes]), ['sent']);
  assert.deepEqual(state([saved(), ask, yes], { [yes.clientId]: 'failed' }), ['open'], 'an answer that did not send leaves it open');
  assert.deepEqual(state([saved(), ask, yes, note({ kind: 'settled', ask: ask.clientId, outcome: 'done' })]), ['done']);
  assert.deepEqual(state([saved(), { ...ask, createdAt: now - 8 * 24 * 60 * MINUTE }]), ['late']);
  assert.deepEqual(state([saved(), ask, note({ kind: 'removed', bot: mira.id })]), []);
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

test('bot harness picker defaults to first usable model/effort, disables non-talk harnesses in teams, and isolates peers', () => {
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
  const onlyCodex = [codex, hermes];

  assert.equal(hasTalkHarness(both), true);
  assert.equal(hasTalkHarness(onlyCodex), false);
  assert.equal(botHarnesses(both, false)![0]!.reason, undefined);
  assert.equal(botHarnesses(both, true)![0]!.reason, TEAM_HARNESS_REASON);
  assert.equal(botHarnesses(both, true)![2]!.reason, 'turned off in Agent settings', 'existing refusal stays');

  // New owner-only bot defaults to first usable harness, first visible model, and medium effort.
  const fresh = botPick(both, {}, offered);
  assert.deepEqual(
    { harness: fresh.harness, model: fresh.model, effort: fresh.effort, hasTalk: fresh.hasTalk, canRun: fresh.canRun },
    { harness: 'Codex', model: 'gpt-5.5-codex', effort: 'medium', hasTalk: true, canRun: true },
  );

  // Switching a Codex bot into a team auto-switches to the first available talk harness.
  const switched = botPick(both, { team: 4, harness: 'Codex', model: 'gpt-5.5-mini', effort: 'high' }, offered);
  assert.deepEqual(
    { harness: switched.harness, model: switched.model, effort: switched.effort, canRun: switched.canRun },
    { harness: 'Claude Code', model: 'claude-opus-5-5', effort: 'medium', canRun: true },
  );

  // Existing bot keeps valid model/effort, and falls back when a model has no medium effort or is hidden.
  const haiku = botPick(both, { team: 4, harness: 'Claude Code', model: 'claude-haiku-5-5', effort: 'high' }, offered);
  assert.deepEqual({ harness: haiku.harness, model: haiku.model, effort: haiku.effort }, { harness: 'Claude Code', model: 'claude-haiku-5-5', effort: 'low' });
  const hidden = botPick(both, { harness: 'Codex', model: 'removed-model', effort: 'high' }, offered);
  assert.deepEqual({ harness: hidden.harness, model: hidden.model, effort: hidden.effort }, { harness: 'Codex', model: 'gpt-5.5-codex', effort: 'high' });

  // Agent with only Codex allows owner-only bots and blocks team bots.
  const soloOnly = botPick(onlyCodex, {}, offered);
  assert.deepEqual({ harness: soloOnly.harness, hasTalk: soloOnly.hasTalk, canRun: soloOnly.canRun }, { harness: 'Codex', hasTalk: false, canRun: true });
  const blockedTeam = botPick(onlyCodex, { team: 4, harness: 'Claude Code' }, offered);
  assert.deepEqual({ hasTalk: blockedTeam.hasTalk, canRun: blockedTeam.canRun }, { hasTalk: false, canRun: false });

  // Before setupState loads, form choices are preserved.
  const loading = botPick(undefined, { harness: 'Codex', model: 'gpt-5.5-codex', effort: 'high' }, offered);
  assert.deepEqual({ harness: loading.harness, model: loading.model, effort: loading.effort, canRun: loading.canRun }, { harness: 'Codex', model: 'gpt-5.5-codex', effort: 'high', canRun: true });

  // Peer isolation matches agent/bots.ts.
  assert.equal(botCanTalk({ harness: 'Claude Code' }, both), true);
  assert.equal(botCanTalk({ harness: 'Codex' }, both), false);
  assert.equal(botCanTalk({}, both), true);
  assert.equal(botCanTalk({}, onlyCodex), false);
  assert.equal(canBotPeer({ team: 4, harness: 'Claude Code' }, { harness: 'Codex' }, both), false);
  assert.equal(canBotPeer({ harness: 'Codex' }, { team: 4, harness: 'Claude Code' }, both), false);
  assert.equal(canBotPeer({ team: 4, harness: 'Claude Code' }, { harness: 'Claude Code' }, both), true);
  assert.equal(canBotPeer({ harness: 'Codex' }, { harness: 'Hermes' }, both), true);
  assert.equal(canBotPeer({ team: 4 }, {}, onlyCodex), false);

  // foldBots preserves harness, model, and effort on saved bots.
  const configured = { ...mira, harness: 'Codex', model: 'gpt-5.5-codex', effort: 'high' };
  const folded = fold([saved(configured)]).bots[0];
  assert.deepEqual({ harness: folded.harness, model: folded.model, effort: folded.effort }, { harness: 'Codex', model: 'gpt-5.5-codex', effort: 'high' });
});
