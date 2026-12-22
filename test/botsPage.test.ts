import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BotNoteDTO } from '../shared/types.ts';
import './fakeBrowser.ts';

const clientBots = '../client/src/bots.ts';
const { foldBots, sessionUnread } = await import(clientBots);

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
