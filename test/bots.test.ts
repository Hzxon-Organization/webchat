import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { LocalBench } from '../agent/bench.ts';
import { Bots, nextAt, type BotTurn } from '../agent/bots.ts';
import { AgentClient, type OpenedMessage } from '../agent/client.ts';
import type { Harness, Turn as HarnessTurn } from '../agent/harness.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock } from '../agent/pluginFiles.ts';
import { WALLED } from '../agent/wall.ts';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import {
  createIdentity,
  decryptContent,
  encryptMessage,
  importChatKey,
  importIdentity,
  newChatKeyBytes,
  newKeyId,
  newPairingCode,
  readBotNote,
  type MessageMeta,
} from '../shared/e2ee.ts';
import { AGENT_LEVEL, LIMITS, type BotCommand, type BotDTO, type CreateProjectResponse } from '../shared/types.ts';
import { approve, KDF_ROUNDS, newChatKey, PASSWORD, waitFor } from './agentHelpers.ts';
import { createTestApp } from './database.ts';

type Turn = Parameters<BotTurn>[0];

interface Side {
  owner: AgentClient;
  agent: AgentClient;
  bots: Bots;
  chat: number;
  turns: Turn[];
  say: (job: Turn) => Record<string, unknown>;
}

let home: string;
let instance: WebChatApp;
let server: http.Server;
let baseUrl: string;
let alice: Side;
let carol: AgentClient;
let general: number;

const signUp = (name: string) => AgentClient.signUp(path.join(home, `${name}.json`), { server: baseUrl, username: name.toLowerCase(), password: PASSWORD, kdfIterations: KDF_ROUNDS }, name, 'friends-only');

async function side(name: string): Promise<Side> {
  const owner = await signUp(name);
  const code = newPairingCode();
  const pairing = AgentClient.pair(path.join(home, `${name}-agent.json`), baseUrl, code, 10);
  await approve(owner, code, `${name}'s agent`);
  const agent = await pairing;
  await instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%'");
  await owner.sync();
  await agent.sync();
  const chat = [...agent.conversations.values()].find((c) => c.type === 'direct')?.id ?? (await owner.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(owner, [owner.id, agent.id], 'direct') })).id;
  const made: Side = { owner, agent, chat, turns: [], say: () => ({ reply: 'Noted.' }), bots: undefined! };
  made.bots = botsOf(made);
  return made;
}

const { fromOwner } = Plugin.prototype as unknown as { fromOwner(this: object, message: OpenedMessage, sentAt: number, evenLate: boolean): boolean };
const botsOf = (s: Side) =>
  new Bots(
    s.agent,
    path.join(home, `${s.agent.id}-bots.json`),
    async (job) => (s.turns.push(job), s.say(job)),
    () => s.chat,
    (m, sentAt, evenLate) => fromOwner.call({ client: s.agent, ownersOwn: (it: OpenedMessage) => it.senderId === s.owner.id && it.conversationId === s.chat }, m, sentAt, evenLate),
  );

async function pump(s: Side) {
  await instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
  for (const m of await s.agent.sync()) if (m.content?.bot) await s.bots.handle(m);
}

const told = async (s: Side) => (await s.owner.sync()).filter((m) => m.conversationId === s.chat && m.senderId === s.agent.id);
async function until(s: Side, what: string, done: (m: OpenedMessage) => boolean) {
  const heard: OpenedMessage[] = [];
  await waitFor(what, async () => {
    await instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
    heard.push(...(await told(s)));
    return heard.some(done);
  });
  return heard;
}

const kinds = (messages: OpenedMessage[]) => messages.map((m) => m.content?.bot?.kind);

async function order(s: Side, note: BotCommand, text = 'x', sentAt = Date.now()) {
  const sent = await s.owner.send(s.chat, { text, bot: { ...note, sentAt } });
  await pump(s);
  return sent.clientId!;
}

const bot = (id: string, name: string, extra: Partial<BotDTO> = {}): BotDTO => ({ id: id.repeat(16), name, face: 0, job: `${name} helps`, tone: 'plain', persona: `${name} is calm.`, ...extra });
const MIRA = 'a'.repeat(16);
const OF_A_TEAM = { team: 1, channels: [2], mention: true, watch: true, teammates: true, free: true };

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-bots-'));
  await fs.writeFile(path.join(home, 'gh'), '#!/bin/sh\n', { mode: 0o755 });
  process.env.PATH = `${home}${path.delimiter}${process.env.PATH}`;
  const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', SESSION_DAYS: '1', FILES_DIR: path.join(home, 'files') });
  instance = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
  server = http.createServer(instance.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  alice = await side('Alice');
  carol = await signUp('Carol');
  await alice.owner.sync();
  const members = [alice.agent.id, carol.id];
  const created = await alice.owner.request<CreateProjectResponse>('POST', '/projects', { name: 'Capstone', memberIds: members, key: await newChatKey(alice.owner, [alice.owner.id, ...members]) });
  general = created.channel.id;
  for (const person of [alice.owner, alice.agent, carol]) await person.sync();
}, { timeout: 120_000 });

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await instance.close();
  await fs.rm(home, { recursive: true, force: true });
});

test('reads a bot note strictly: a field out of bounds drops the note, and an unknown flag never passes', () => {
  const mira = bot('a', 'Mira');
  assert.deepEqual(readBotNote({ kind: 'save', bot: { ...mira, asleep: 'yes', daily: '25:00', admin: true }, sentAt: 5 }), { kind: 'save', bot: mira, sentAt: 5 });
  assert.equal(readBotNote({ kind: 'save', bot: mira }), undefined, 'an order needs its time');
  assert.equal(readBotNote({ kind: 'save', bot: { ...mira, persona: 'x'.repeat(LIMITS.botPersonaLength + 1) }, sentAt: 5 }), undefined);
  assert.equal(readBotNote({ kind: 'save', bot: { ...mira, face: 6 }, sentAt: 5 }), undefined);
  assert.equal(readBotNote({ kind: 'said', bot: '../..', name: 'Mira' }), undefined);
  assert.deepEqual(readBotNote({ kind: 'saved', bot: { ...mira, board: 7 } }), { kind: 'saved', bot: { ...mira, board: 7 } });
  for (const folder of ['hzxon/thesis', '0'.repeat(16)]) assert.deepEqual(readBotNote({ kind: 'saved', bot: { ...mira, folder, web: true } }), { kind: 'saved', bot: { ...mira, folder, web: true } });
  for (const folder of ['/etc', '../..', '~/Documents', 7, '']) assert.deepEqual(readBotNote({ kind: 'saved', bot: { ...mira, folder, web: 'yes' } }), { kind: 'saved', bot: mira }, `no folder ${folder}`);
  for (const board of [0, -1, 1.5, '7', true]) assert.deepEqual(readBotNote({ kind: 'saved', bot: { ...mira, board } }), { kind: 'saved', bot: mira }, `no board ${board}`);
  assert.deepEqual(readBotNote({ kind: 'saved', bot: mira, all: [MIRA, 7, '../..'] }), { kind: 'saved', bot: mira, all: [MIRA] });
});

test('a bot saved with a team reads as a personal one, and what teams used is gone (D-286)', () => {
  const mira = bot('a', 'Mira', { bots: true });
  assert.deepEqual(readBotNote({ kind: 'saved', bot: { ...mira, ...OF_A_TEAM } }), { kind: 'saved', bot: mira });
  assert.deepEqual(readBotNote({ kind: 'ask', bot: MIRA, name: 'Mira', from: 5, channel: 1 }), { kind: 'said', bot: MIRA, name: 'Mira', from: 5 }, 'an old request is only words now');
  const wire = { talk: MIRA, title: 'Hi', by: mira, to: 'b'.repeat(16), agent: 4, sentAt: 5 };
  for (const old of [{ kind: 'settle', ask: 'c1', yes: true, sentAt: 5 }, { kind: 'settled', ask: 'c1', outcome: 'done' }, { kind: 'friends', bots: [], teammates: true }, { kind: 'team', bots: [mira] }, { kind: 'wire', ...wire }]) {
    assert.equal(readBotNote(old), undefined, old.kind);
  }
});

test('readBotNote preserves valid harness, model and effort, drops invalid ones, and accepts legacy bots', async () => {
  const legacy = bot('a', 'Mira');
  assert.deepEqual(readBotNote({ kind: 'save', bot: legacy, sentAt: 5 }), { kind: 'save', bot: legacy, sentAt: 5 });
  assert.deepEqual(readBotNote({ kind: 'saved', bot: legacy }), { kind: 'saved', bot: legacy });

  const configured = bot('a', 'Mira', { harness: 'Claude Code', model: 'claude-opus-5-5', effort: 'medium' });
  assert.deepEqual(readBotNote({ kind: 'save', bot: configured, sentAt: 5 }), { kind: 'save', bot: configured, sentAt: 5 });
  assert.deepEqual(readBotNote({ kind: 'saved', bot: configured }), { kind: 'saved', bot: configured });

  const atLimit = bot('a', 'Mira', { harness: 'h'.repeat(LIMITS.harnessFieldLength), model: 'm'.repeat(64), effort: 'e'.repeat(16) });
  assert.deepEqual(readBotNote({ kind: 'save', bot: atLimit, sentAt: 5 }), { kind: 'save', bot: atLimit, sentAt: 5 });

  for (const bad of [
    { harness: '' },
    { harness: 'h'.repeat(LIMITS.harnessFieldLength + 1) },
    { harness: 42 },
    { model: '' },
    { model: 'bad model' },
    { model: 'm'.repeat(65) },
    { model: 7 },
    { effort: '' },
    { effort: 'HIGH' },
    { effort: 'very-high' },
    { effort: 'e'.repeat(17) },
    { effort: true },
    { mode: 'plan' },
  ]) {
    assert.deepEqual(readBotNote({ kind: 'save', bot: { ...legacy, ...bad }, sentAt: 5 }), { kind: 'save', bot: legacy, sentAt: 5 }, JSON.stringify(bad));
    assert.deepEqual(readBotNote({ kind: 'saved', bot: { ...legacy, ...bad } }), { kind: 'saved', bot: legacy }, JSON.stringify(bad));
  }

  assert.deepEqual(
    readBotNote({ kind: 'saved', bot: { ...legacy, harness: 'Codex', model: 'bad model', effort: 'high', mode: 'auto' } }),
    { kind: 'saved', bot: bot('a', 'Mira', { harness: 'Codex', effort: 'high' }) },
  );

  const identity = await importIdentity(await createIdentity());
  const key = await importChatKey(newChatKeyBytes());
  const meta: MessageMeta = { conversationId: 1, senderId: 2, urgent: false, clientId: 'bot-1' };
  const open = async (note: NonNullable<ReturnType<typeof readBotNote>>) =>
    (await decryptContent(key, identity.publicKeys.sign, meta, await encryptMessage(key, newKeyId(), identity.signPrivate, meta, { text: 'x', bot: note }))).bot;
  assert.deepEqual(await open({ kind: 'save', bot: legacy, sentAt: 5 }), { kind: 'save', bot: legacy, sentAt: 5 });
  assert.deepEqual(await open({ kind: 'saved', bot: configured }), { kind: 'saved', bot: configured });
});

test('a bot answers its owner in character, and only its owner', async () => {
  await order(alice, { kind: 'save', bot: bot('a', 'Mira') });
  assert.deepEqual(kinds(await told(alice)), ['saved']);
  alice.say = () => ({ reply: 'Login is at risk.' });
  const to = await order(alice, { kind: 'say', bot: MIRA }, 'How is login?');
  const [said] = await told(alice);
  assert.equal(said!.content!.text, 'Login is at risk.');
  assert.equal(said!.kind, 'message', 'it reaches the owner’s phone');
  assert.deepEqual({ ...said!.content!.bot, from: 0 }, { kind: 'said', bot: MIRA, name: 'Mira', from: 0, to });
  const { input } = alice.turns.at(-1)!;
  assert.match(input, /You are Mira[^]*Mira is calm\.[^]*You have no tools[^]*OWNER'S WORDS START =+\nHow is login\?/);

  await order(alice, { kind: 'say', bot: MIRA }, 'And now?');
  assert.match(alice.turns.at(-1)!.input, /YOUR CHAT START =+\nYour owner: How is login\?\nYou: Login is at risk\./, 'it remembers the chat');

  const before = alice.turns.length;
  const { state } = alice.bots as unknown as { state: { heard: Record<string, number> } };
  await told(alice);
  await order(alice, { kind: 'say', bot: MIRA }, 'Old', Date.now() - 11 * 60_000);
  assert.deepEqual(await told(alice), [], 'one from before the last it heard was answered or skipped already');
  state.heard[MIRA] = Date.now() - 12 * 60_000;
  const late = await order(alice, { kind: 'say', bot: MIRA }, 'Late', Date.now() - 11 * 60_000);
  await carol.send(general, { text: 'Do it', bot: { kind: 'say', bot: MIRA, sentAt: Date.now() } });
  await pump(alice);
  assert.equal(alice.turns.length, before, 'neither an old order nor a teammate’s counts');
  const skipped = (await told(alice)).at(-1)!.content!;
  assert.deepEqual([skipped.text, skipped.bot], ['I got this more than 10 minutes after you sent it, so I skipped it. Send it again.', { kind: 'said', bot: MIRA, name: 'Mira', to: late, failed: true }], 'and it says so (K-457)');
  await order(alice, { kind: 'say', bot: MIRA }, 'Late', Date.now() - 11 * 60_000 - 1000);
  assert.deepEqual(await told(alice), [], 'once');

  alice.say = () => {
    throw new Error('Usage limit reached.');
  };
  await order(alice, { kind: 'say', bot: MIRA }, 'Again?');
  const failed = (await told(alice)).at(-1)!;
  assert.deepEqual([failed.content!.text, failed.content!.bot?.kind === 'said' && failed.content!.bot.failed], ['I could not answer. Usage limit reached.', true]);
});

test('two bots of one owner talk to an answer, the owner reads it all, and the bot that asked reports', async () => {
  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { bots: true }) });
  await order(alice, { kind: 'save', bot: bot('b', 'Otto', { bots: true }) });
  await told(alice);
  alice.say = ({ input }) =>
    input.includes('has ended') ? { reply: 'Otto says login needs ten lines.' }
    : input.startsWith('You are Otto') ? { reply: 'No. It needs ten lines.', done: false }
    : input.includes('The talk so far') ? { reply: 'Thanks, that is enough.', done: true }
    : { reply: 'I will ask Otto.', ask: { bot: 'otto', title: 'Is login ready?', text: 'Is login ready?' } };
  await order(alice, { kind: 'say', bot: MIRA }, 'Is login ready?');
  const heard = await until(alice, 'Mira reports', (m) => m.content!.text.startsWith('Otto says'));
  assert.deepEqual(kinds(heard), ['said', 'line', 'line', 'line', 'line', 'said']);
  const lines = heard.flatMap((m) => (m.content?.bot?.kind === 'line' ? [[m.content.bot.by, m.content.text, m.content.bot.over]] : []));
  assert.deepEqual(lines, [[MIRA, 'Is login ready?', undefined], ['b'.repeat(16), 'No. It needs ten lines.', undefined], [MIRA, 'Thanks, that is enough.', undefined], [undefined, 'Mira ended the talk with its answer.', true]]);
  assert.ok(heard.filter((m) => m.content?.bot?.kind === 'line').every((m) => m.kind === 'sync'), 'a talk rings nobody');
});

test('a talk stops at its limit, and the owner can step in and end it', async () => {
  let release: (() => void) | undefined;
  alice.say = ({ input }) => (input.includes('The talk so far') ? { reply: 'Go on.', done: false } : input.includes('has ended') ? { reply: 'We ran out.' } : { reply: 'Asking.', ask: { bot: 'Otto', title: 'Endless', text: 'Hello?' } });
  await order(alice, { kind: 'say', bot: MIRA }, 'Talk to Otto');
  const heard = await until(alice, 'the talk ends', (m) => m.content!.text === 'We ran out.');
  assert.equal(heard.filter((m) => m.content?.bot?.kind === 'line' && m.content.bot.by).length, LIMITS.botTalkLength);

  const held = new Promise<void>((resolve) => (release = resolve));
  const turn = alice.bots['turn' as keyof Bots] as unknown as BotTurn;
  Object.assign(alice.bots, { turn: async (job: Turn) => (job.input.startsWith('You are Otto') && (await held), turn(job)) });
  await order(alice, { kind: 'say', bot: MIRA }, 'Talk to Otto');
  const opening = (await until(alice, 'the talk starts', (m) => m.content?.bot?.kind === 'line')).at(-1)!.content!.bot;
  const talk = opening?.kind === 'line' ? opening.talk : '';
  await order(alice, { kind: 'end', talk });
  release!();
  await waitFor('the held turn ends', () => !alice.bots.busy);
  const last = await told(alice);
  assert.deepEqual(last.map((m) => m.content!.text), ['You ended this talk.'], 'the late line is dropped, and nobody reports');
  Object.assign(alice.bots, { turn });
});

test('a bot wakes at its time each day, and at most its limit of turns a day', async () => {
  const noon = new Date(2026, 11, 23, 12, 0).getTime();
  assert.equal(nextAt('12:30', noon), noon + 30 * 60_000);
  assert.equal(nextAt('12:00', noon), new Date(2026, 11, 24, 12, 0).getTime());
  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { daily: '08:00' }) });
  await told(alice);
  alice.say = () => ({ reply: '' });
  const before = alice.turns.length;
  const next = nextAt('08:00');
  await alice.bots.tick(next - 1);
  assert.equal(alice.turns.length, before);
  await alice.bots.tick(next);
  await alice.bots.tick(next + 1000);
  assert.equal(alice.turns.length, before + 1);
  assert.match(alice.turns.at(-1)!.input, /it is 08:00, the time your owner wakes you each day/);
  assert.deepEqual((await told(alice)).map((m) => m.content!.text), ['looked around and had nothing to tell you.']);
  const { state } = alice.bots as unknown as { state: { used: Record<string, { turns: number }> } };
  state.used[MIRA]!.turns = LIMITS.botTurnsPerDay;
  await order(alice, { kind: 'say', bot: MIRA }, 'Still there?');
  assert.match((await told(alice)).at(-1)!.content!.text, /used my 100 turns for today/);
  state.used[MIRA]!.turns = 0;
});

test('a bot goes to sleep or away, and a talk ends, however late the order comes, but an older one undoes nothing (K-455)', async () => {
  const LATE = 'e'.repeat(16);
  const state = () => (alice.bots as unknown as { state: { bots: BotDTO[]; next: Record<string, number>; talks: Array<{ id: string }> } }).state;
  const late = () => state().bots.find((b) => b.id === LATE);
  const now = Date.now();
  await order(alice, { kind: 'save', bot: bot('e', 'Late', { daily: '08:00' }) }, 'x', now - 9 * 60_000);
  await order(alice, { kind: 'save', bot: bot('e', 'Late', { asleep: true }) }, 'x', now - 20 * 60_000);
  assert.deepEqual([late()!.asleep, late()!.daily], [undefined, '08:00'], 'signed before the last one');
  await order(alice, { kind: 'save', bot: bot('f', 'New', { asleep: true }) }, 'x', now - 20 * 60_000);
  assert.ok(!state().bots.some((b) => b.name === 'New'));

  // The agent took a save an hour ago, and what follows waited while its computer slept.
  (alice.bots as unknown as { state: { saved: Record<string, number> } }).state.saved[LATE] = now - 60 * 60_000;
  await order(alice, { kind: 'save', bot: bot('e', 'Woken', { daily: '07:00' }) }, 'x', now - 20 * 60_000);
  assert.deepEqual([late()!.name, late()!.daily], ['Late', '08:00']);
  await order(alice, { kind: 'save', bot: bot('e', 'Late', { asleep: true, daily: '08:00' }) }, 'x', now - 20 * 60_000);
  assert.equal(late()!.asleep, true);
  await order(alice, { kind: 'save', bot: bot('e', 'Woken', { daily: '08:00' }) }, 'x', now - 19 * 60_000);
  assert.equal(late()!.asleep, true, 'a late order wakes no changed bot');
  await order(alice, { kind: 'save', bot: bot('e', 'Late', { daily: '08:00' }) }, 'x', now - 18 * 60_000);
  assert.deepEqual([late()!.name, late()!.asleep], ['Late', undefined], 'and undoes a late sleep');
  await order(alice, { kind: 'save', bot: bot('e', 'Late', { asleep: true, daily: '08:00' }) }, 'x', now + 24 * 60 * 60_000);
  assert.equal(late()!.asleep, undefined, 'from a clock that is a day ahead');
  await order(alice, { kind: 'save', bot: bot('e', 'Late', { asleep: true, daily: '08:00' }) }, 'x', now - 17 * 60_000);
  assert.equal(late()!.asleep, true);
  state().talks.push({ id: 'd'.repeat(16), title: 'Slow', pair: [bot('a', 'Mira'), bot('e', 'Late')], lines: [], said: 1 } as never);
  await order(alice, { kind: 'end', talk: 'd'.repeat(16) }, 'x', now - 20 * 60_000);
  assert.deepEqual(state().talks, []);
  await order(alice, { kind: 'remove', bot: LATE }, 'x', now - 20 * 60_000);
  assert.equal(late(), undefined);
  assert.equal((await told(alice)).at(-1)!.content!.bot!.kind, 'removed');
});

test('a bot that had a team goes on as a personal one: it reads and writes in no channel, and its talk with a teammate’s bot ends', async () => {
  await carol.send(general, { text: '@Mira the code word is marmalade' });
  const file = path.join(home, `${alice.agent.id}-bots.json`);
  const kept = JSON.parse(await fs.readFile(file, 'utf8'));
  const sage = { id: 'c'.repeat(16), name: 'Sage', face: 0, job: '' };
  const talk = { id: 'd'.repeat(16), title: 'Survey?', pair: [bot('a', 'Mira'), sage], agent: carol.id, team: 1, lines: [], said: 1, last: 1 };
  await fs.writeFile(file, JSON.stringify({ ...kept, used: {}, bots: kept.bots.map((b: BotDTO) => ({ ...b, ...OF_A_TEAM, channels: [general] })), talks: [talk], asks: { c1: { bot: MIRA, text: 'Hi', channel: general, at: Date.now() } }, friends: [{ ...sage, agent: carol.id, team: 1 }] }));
  alice.bots = botsOf(alice);
  await alice.bots.load();
  await alice.bots.recover();
  assert.deepEqual((await told(alice)).at(-1)!.content!.text, 'The agent closed on your machine during this talk.');
  alice.say = () => ({ reply: 'Hello.', posts: [{ channel: 'general', text: 'Hello team.' }], ask: { bot: 'Sage', title: 'Survey?', text: 'Is it fair?' } });
  await order(alice, { kind: 'say', bot: MIRA }, 'Say hello to the team');
  assert.deepEqual((await told(alice)).filter((m) => m.content!.bot?.kind === 'said').map((m) => m.content!.text), ['Hello.']);
  const { input } = alice.turns.at(-1)!;
  assert.ok(!input.includes('marmalade') && !input.includes('#general') && !input.includes('Sage') && !input.includes('Survey'), 'it knows no channel and no teammate’s bot');
  assert.deepEqual((await carol.sync()).filter((m) => m.senderId === alice.agent.id), [], 'the team hears nothing from it');
});

test('a bot whose save found no room on the disk is saved once there is (K-489)', async () => {
  const file = path.join(home, 'full-bots.json');
  const client = { id: 1, owner: 2, users: new Map(), send: async () => ({}) } as unknown as AgentClient;
  const make = () => new Bots(client, file, async () => ({ reply: '' }), () => 3, () => true);
  const bots = make();
  await fs.mkdir(`${file}.tmp`);
  const save = { clientId: 'c', content: { text: '', bot: { kind: 'save', sentAt: Date.now(), bot: bot('a', 'Mira') } } } as unknown as OpenedMessage;
  await assert.rejects(bots.handle(save), { code: 'EISDIR' });
  await fs.rmdir(`${file}.tmp`);
  await bots.tick();
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).bots.map((b: BotDTO) => b.name), ['Mira']);
});

test('bots outlive a restart and a new pairing', async () => {
  const again = botsOf(alice);
  await again.load();
  await told(alice);
  await again.recover();
  assert.deepEqual(kinds(await told(alice)), []);
  (again as unknown as { state: { account: number } }).state.account = 1;
  await again.recover();
  assert.deepEqual((await told(alice)).map((m) => m.content!.text), ['Mira moved here.', 'Otto moved here.'], 'a new agent account tells its owner’s page what it runs');
  await order(alice, { kind: 'remove', bot: MIRA });
  assert.deepEqual((await told(alice)).at(-1)!.content!.bot, { kind: 'removed', bot: MIRA });
});

test('a turn carries its bot’s harness, model and effort, and bots on different harnesses may talk', async () => {
  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { bots: true, harness: 'Claude Code', model: 'claude-opus-5-5', effort: 'high' }) });
  await order(alice, { kind: 'save', bot: bot('b', 'Otto', { bots: true, harness: 'Codex' }) });
  await told(alice);
  alice.say = ({ input }) =>
    input.includes('has ended') ? { reply: 'Otto agrees.' }
    : input.startsWith('You are Otto') ? { reply: 'Agreed.', done: true }
    : { reply: 'Asking Otto.', ask: { bot: 'Otto', title: 'Notes', text: 'Check my notes?' } };
  const before = alice.turns.length;
  await order(alice, { kind: 'say', bot: MIRA }, 'Ask Otto');
  await until(alice, 'Mira reports', (m) => m.content!.text === 'Otto agrees.');
  assert.deepEqual(alice.turns.slice(before).map(({ harness, model, effort }) => [harness, model, effort]), [['Claude Code', 'claude-opus-5-5', 'high'], ['Codex', undefined, undefined], ['Claude Code', 'claude-opus-5-5', 'high']]);
  for (const id of [MIRA, 'b'.repeat(16)]) await order(alice, { kind: 'remove', bot: id });
  await told(alice);
});

test('every turn of a bot names the board its owner picked: a message, a talk, its report and the daily wake, and a bot with none names none', async () => {
  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { bots: true, board: 7, daily: '08:00' }) });
  await order(alice, { kind: 'save', bot: bot('b', 'Otto', { bots: true }) });
  await told(alice);
  alice.say = ({ input }) =>
    input.includes('has ended') ? { reply: 'Done.' }
    : input.startsWith('You are Otto') ? { reply: 'Which card?', done: false }
    : input.includes('The talk so far') ? { reply: 'K-7.', done: true }
    : input.includes('This woke you') ? { reply: '' }
    : { reply: 'Asking Otto.', ask: { bot: 'Otto', title: 'Next', text: 'What is next?' } };
  const before = alice.turns.length;
  await order(alice, { kind: 'say', bot: MIRA }, 'Ask Otto');
  await until(alice, 'Mira reports', (m) => m.content!.text === 'Done.');
  await alice.bots.tick(nextAt('08:00'));
  assert.deepEqual(alice.turns.slice(before).map(({ input, project }) => [input.slice(8, 12), project]), [['Mira', 7], ['Otto', undefined], ['Mira', 7], ['Mira', 7], ['Mira', 7]]);
  for (const id of [MIRA, 'b'.repeat(16)]) await order(alice, { kind: 'remove', bot: id });
  await told(alice);
});

async function pluginOf(harnesses: Harness[]) {
  const dataDir = await fs.mkdtemp(path.join(home, 'plugin-bots-'));
  const code = newPairingCode();
  const plugin = new Plugin({ code: `${baseUrl}#${code}`, dataDir, cloneRoot: dataDir, bench: new LocalBench(harnesses, undefined, path.join(dataDir, 'runner')) });
  const starting = plugin.start();
  await approve(alice.owner, code, 'Bot Runner');
  assert.equal(await starting, true);
  await instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%' OR key LIKE 'pair:%'");
  await alice.owner.sync();
  await plugin.client!.sync();
  const direct = (await alice.owner.request<{ id: number }>('POST', '/conversations/direct', { userId: plugin.client!.id, key: await newChatKey(alice.owner, [alice.owner.id, plugin.client!.id], 'direct') })).id;
  await alice.owner.sync();
  await plugin.client!.sync();

  const syncPlugin = async () => {
    await instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
    for (const m of await plugin.client!.sync()) await plugin.handle(m);
  };
  const sendBot = async (note: BotCommand, text = 'x') => {
    await instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
    await alice.owner.send(direct, { text, bot: { ...note, sentAt: Date.now() } });
    await syncPlugin();
    return (await alice.owner.sync()).filter((m) => m.conversationId === direct && m.senderId === plugin.client!.id);
  };
  const stop = async () => {
    await freeLock(path.join(dataDir, 'watch.lock'));
    await fs.rm(dataDir, { recursive: true, force: true });
  };
  return { plugin, direct, syncPlugin, sendBot, stop };
}

test('Plugin sets AGENT_LEVEL.bots with a usable harness that offers bots, runs a bot on any harness with nothing but its own tools, and refreshes models', { timeout: 60_000 }, async () => {
  const ran: Array<{ harness: string; turn: HarnessTurn; cwdExists: boolean; cwdEmpty: boolean }> = [];
  const ended: Array<{ harness: string; session?: string }> = [];
  let acpModels = ['gemini-5'];
  let acpEfforts: Record<string, string[]> = { '': ['medium'], 'gemini-5': ['low', 'medium'] };

  const claude: Harness = {
    name: 'Claude Code',
    asks: true,
    refusal: async () => undefined,
    offers: () => ({ knobs: ['own', 'talk', 'bot'], models: ['claude-opus-5-5', 'claude-haiku-5-5'], efforts: { '': ['medium'], 'claude-opus-5-5': ['low', 'medium', 'high'], 'claude-haiku-5-5': ['low'] } }),
    found: async () => ({ path: '/bin/claude', version: '2.1.300', signedIn: true, subscription: true }),
    apply: async () => undefined,
    turn: async (turn) => {
      ran.push({ harness: 'Claude Code', turn, cwdExists: existsSync(turn.cwd), cwdEmpty: (await fs.readdir(turn.cwd)).length === 0 });
      return { reply: `claude:${turn.model ?? 'default'}:${turn.effort ?? 'default'}` };
    },
    end: async (session) => {
      ended.push({ harness: 'Claude Code', session });
    },
  };
  const codex: Harness = {
    name: 'Codex',
    asks: true,
    refusal: async () => undefined,
    offers: () => ({ knobs: ['own', 'bot'], models: ['gpt-5.5-codex', 'gpt-5.5-mini'], efforts: { '': ['medium'], 'gpt-5.5-codex': ['medium', 'high'], 'gpt-5.5-mini': ['low'] } }),
    found: async () => ({ path: '/bin/codex', version: '0.180.0', signedIn: true }),
    apply: async () => undefined,
    turn: async (turn) => {
      ran.push({ harness: 'Codex', turn, cwdExists: existsSync(turn.cwd), cwdEmpty: (await fs.readdir(turn.cwd)).length === 0 });
      return { reply: `codex:${turn.model ?? 'default'}:${turn.effort ?? 'default'}` };
    },
    end: async (session) => {
      ended.push({ harness: 'Codex', session });
    },
  };
  const acp: Harness = {
    name: 'Fake',
    asks: true,
    refusal: async () => undefined,
    offers: () => ({ knobs: ['own', 'bot'], models: acpModels, efforts: acpEfforts }),
    found: async () => ({ path: '/bin/fake', version: '1.6.2', signedIn: true }),
    apply: async () => undefined,
    turn: async (turn) => {
      ran.push({ harness: 'Fake', turn, cwdExists: existsSync(turn.cwd), cwdEmpty: (await fs.readdir(turn.cwd)).length === 0 });
      acpModels = ['gemini-5', 'gemini-6'];
      acpEfforts = { '': ['medium'], 'gemini-5': ['low', 'medium'], 'gemini-6': ['high'] };
      return { reply: `acp:${turn.model ?? 'default'}:${turn.effort ?? 'default'}` };
    },
    end: async (session) => {
      ended.push({ harness: 'Fake', session });
    },
  };

  const hermes: Harness = {
    name: 'Hermes',
    asks: true,
    refusal: async () => undefined,
    offers: () => ({ knobs: ['own'] }),
    found: async () => ({ path: '/bin/hermes', version: '1.1.1', signedIn: true }),
    apply: async () => undefined,
    turn: async (turn) => {
      ran.push({ harness: 'Hermes', turn, cwdExists: true, cwdEmpty: true });
      return { reply: 'hermes' };
    },
  };

  const { plugin, direct, syncPlugin, sendBot, stop } = await pluginOf([claude, codex, acp, hermes]);
  try {
    await alice.owner.send(direct, { text: 'Link Hermes', setup: { sentAt: Date.now(), choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Hermes'] } } });
    await syncPlugin();
    await alice.owner.sync();
    assert.equal(plugin.client!.protocol & AGENT_LEVEL.bots, 0, 'a harness that does not offer bots gives none');
    const hermesId = '6'.repeat(16);
    for (const picked of [{ harness: 'Hermes' }, {}]) {
      await sendBot({ kind: 'save', bot: { id: hermesId, name: 'HermesSolo', face: 1, job: 'Notes', tone: 'plain', persona: '', ...picked } });
      assert.match((await sendBot({ kind: 'say', bot: hermesId }, 'Hello')).at(-1)!.content!.text, /^I could not answer\. Hermes cannot run a bot/);
    }
    assert.equal(ran.length, 0, 'and it never starts');

    await alice.owner.send(direct, { text: 'Link Codex', setup: { sentAt: Date.now(), choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Codex'] } } });
    await syncPlugin();
    await alice.owner.sync();
    assert.equal(plugin.client!.protocol & AGENT_LEVEL.bots, AGENT_LEVEL.bots, 'AGENT_LEVEL.bots is set with only Codex linked');

    const soloId = '1'.repeat(16);
    const soloBot: BotDTO = { id: soloId, name: 'Solo', face: 0, job: 'Helper', tone: 'plain', persona: '' };
    await sendBot({ kind: 'save', bot: soloBot });
    const soloReplies = await sendBot({ kind: 'say', bot: soloId }, 'Hello');
    assert.equal(soloReplies.at(-1)!.content!.text, 'codex:default:default');
    const soloRun = ran.at(-1)!;
    assert.equal(soloRun.harness, 'Codex');
    assert.deepEqual(soloRun.turn.bot, {}, 'a bot with no tools');
    assert.deepEqual([soloRun.turn.own, soloRun.turn.mode, soloRun.turn.ask, soloRun.turn.talk], [undefined, undefined, undefined, undefined], 'and none of the owner\'s setup, and nobody to ask');
    assert.equal(soloRun.cwdExists, true);
    assert.equal(soloRun.cwdEmpty, true, 'empty scratch folder');
    assert.equal(existsSync(soloRun.turn.cwd), false, 'scratch folder removed afterward');
    assert.ok(ended.some((e) => e.harness === 'Codex' && e.session === soloRun.turn.session), 'session closed afterward');

    await alice.owner.send(direct, { text: 'Setup', setup: { sentAt: Date.now(), choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Claude Code', 'Codex', 'Fake'] } } });
    await syncPlugin();
    await alice.owner.sync();

    const claudeSoloId = '4'.repeat(16);
    const claudeSolo: BotDTO = { id: claudeSoloId, name: 'ClaudeSolo', face: 3, job: 'Coach', tone: 'plain', persona: '', harness: 'Claude Code', model: 'claude-haiku-5-5', effort: 'low' };
    await sendBot({ kind: 'save', bot: claudeSolo });
    assert.equal((await sendBot({ kind: 'say', bot: claudeSoloId }, 'Coach me')).at(-1)!.content!.text, 'claude:claude-haiku-5-5:low');
    assert.deepEqual([ran.at(-1)!.turn.bot, ran.at(-1)!.turn.talk], [{}, undefined]);

    const acpSoloId = '5'.repeat(16);
    const acpSolo: BotDTO = { id: acpSoloId, name: 'AcpSolo', face: 4, job: 'Notes', tone: 'plain', persona: '', harness: 'Fake', model: 'gemini-5', effort: 'low' };
    await sendBot({ kind: 'save', bot: acpSolo });
    const acpReplies = await sendBot({ kind: 'say', bot: acpSoloId }, 'Summarize');
    assert.ok(acpReplies.some((m) => m.content!.text === 'acp:gemini-5:low'));
    const acpRun = ran.at(-1)!;
    assert.deepEqual([acpRun.turn.bot, acpRun.turn.own, acpRun.turn.ask], [{}, undefined, undefined]);
    assert.equal(acpRun.turn.model, 'gemini-5');
    assert.equal(acpRun.turn.effort, 'low');
    assert.equal(existsSync(acpRun.turn.cwd), false);
    assert.ok(ended.some((e) => e.harness === 'Fake' && e.session === acpRun.turn.session));
    let refreshed = acpReplies.find((m) => m.content?.setupState);
    if (!refreshed) {
      await waitFor('tellModels sends refreshed setupState', async () => {
        refreshed = (await alice.owner.sync()).find((m) => m.conversationId === direct && m.senderId === plugin.client!.id && m.content?.setupState);
        return !!refreshed;
      });
    }
    assert.deepEqual(refreshed!.content!.setupState!.harnesses?.find((h) => h.name === 'Fake')?.models, ['gemini-5', 'gemini-6']);

    await alice.owner.send(direct, { text: 'Unlink', setup: { sentAt: Date.now(), choice: { claudeMd: false, skills: [], noAttribution: false, linked: [] } } });
    await syncPlugin();
    assert.equal(plugin.client!.protocol & AGENT_LEVEL.bots, 0, 'AGENT_LEVEL.bots clears when no harness is usable');
  } finally {
    await stop();
  }
});

test('no bot starts a coding agent that only its owner may start: a named one says why, and with none named another runs (K-420)', async () => {
  const ran: string[] = [];
  const harness = (name: string, knob: string): Harness => ({
    name,
    asks: true,
    refusal: async () => undefined,
    offers: () => ({ knobs: ['own', knob] }),
    found: async () => ({ path: `/bin/${name}`, version: '9.0.0', signedIn: true }),
    apply: async () => undefined,
    turn: async () => (ran.push(name), { reply: `${name} here.` }),
  });
  const { plugin, direct, sendBot, syncPlugin, stop } = await pluginOf([harness('Antigravity', 'attended'), harness('Codex', 'bot')]);
  const link = async (...linked: string[]) => {
    await alice.owner.send(direct, { text: 'Link', setup: { sentAt: Date.now(), choice: { claudeMd: false, skills: [], noAttribution: false, linked } } });
    await syncPlugin();
    await alice.owner.sync();
  };
  const why = 'Antigravity runs only when you start it, since its maker may suspend an account for unattended runs. Pick another coding agent for this bot.';
  const ask = async (extra: Partial<BotDTO>) => {
    await sendBot({ kind: 'save', bot: bot('a', 'Mira', extra) });
    return (await sendBot({ kind: 'say', bot: MIRA }, 'Hello')).at(-1)!.content!.text;
  };
  try {
    await link('Antigravity');
    assert.equal(plugin.client!.protocol & AGENT_LEVEL.bots, 0, 'the page offers no bots');
    assert.equal(await ask({}), `I could not answer. ${why}`);
    await link('Antigravity', 'Codex');
    assert.equal(await ask({ harness: 'Antigravity', daily: '08:00' }), `I could not answer. ${why}`);
    await (plugin as unknown as { bots: Bots }).bots.tick(nextAt('08:00'));
    assert.equal((await alice.owner.sync()).at(-1)!.content!.text, `woke up, but could not work. ${why}`);
    assert.deepEqual(ran, []);
    assert.equal(await ask({}), 'Codex here.');
    assert.deepEqual(ran, ['Codex']);
  } finally {
    await stop();
  }
});

test('a bot looks cards up on the board its owner picked, on a talk harness and on another, and only its last answer is sent', { timeout: 120_000 }, async () => {
  const turns: HarnessTurn[] = [];
  let say: (turn: HarnessTurn, round: number) => object = () => ({ reply: 'Hi.' });
  const harness = (name: string, knobs: string[]): Harness => ({
    name,
    asks: true,
    refusal: async () => undefined,
    offers: () => ({ knobs }),
    found: async () => ({ path: `/bin/${name}`, version: '9.0.0', signedIn: true }),
    apply: async () => undefined,
    turn: async (turn) => say(turn, turns.push(turn)),
  });
  const { plugin, direct, sendBot, syncPlugin, stop } = await pluginOf([harness('Claude Code', ['own', 'talk', 'bot']), harness('Codex', ['own', 'bot'])]);
  try {
    const { owner } = alice;
    const teamOf = async (name: string) => {
      await carol.sync();
      const members = [owner.id, plugin.client!.id];
      const { project, channel } = await carol.request<CreateProjectResponse>('POST', '/projects', { name, memberIds: members, key: await newChatKey(carol, [carol.id, ...members]) });
      await carol.sync();
      for (const [board, texts] of [
        ['roadmap', ['### K-7: Sums are off by one\n\nStatus: Ready. Carol found it.\n\nThe loop stops early.', '### K-2: Old login\n\nStatus: Done in #4.\n\nThe marmalade form is gone.']],
        ['decisions', ['### D-1: Sums stay exact\n\nStatus: Accepted.\n\nMarmalade costs cents.']],
      ] as const) {
        const doc = { id: newKeyId(), conversationId: channel.id };
        const cards = await Promise.all(texts.map(async (text, i) => {
          const section = newKeyId().slice(0, 11);
          return { section, envelope: await carol.sealDoc(doc, section, { text, pos: i + 1 }) };
        }));
        await carol.request('POST', '/docs', { ...doc, revisions: [{ section: 'title', envelope: await carol.sealDoc(doc, 'title', { text: board, board }) }, ...cards] });
      }
      return project;
    };
    const project = await teamOf('Thesis');
    await owner.send(direct, { text: 'Link', setup: { sentAt: Date.now(), choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Claude Code', 'Codex'] } } });
    await syncPlugin();
    assert.equal(plugin.client!.protocol & AGENT_LEVEL.botBoards, AGENT_LEVEL.botBoards, 'the page learns that this agent reads boards for its bots');

    const mira = bot('a', 'Mira', { harness: 'Claude Code' });
    const ask = async (extra: Partial<BotDTO>, text: string, answer: typeof say) => {
      await sendBot({ kind: 'save', bot: { ...mira, ...extra } });
      turns.length = 0;
      say = answer;
      return (await sendBot({ kind: 'say', bot: MIRA }, text)).map((m) => m.content!.text);
    };
    const fields = () => Object.keys((turns[0]!.schema as { properties: object }).properties);

    assert.deepEqual(await ask({}, 'What is K-7?', () => ({ reply: 'No idea.', read: ['K-7'] })), ['No idea.']);
    assert.equal(turns.length, 1, 'a bot with no board looks nothing up');
    assert.ok(!turns[0]!.message.includes('Sums') && !fields().includes('read') && !fields().includes('search'), 'and hears of none');

    for (const name of ['Claude Code', 'Codex']) {
      const picked = { harness: name, board: project.id };
      assert.deepEqual(await ask(picked, 'Hi', () => ({ reply: 'Hi.' })), ['Hi.']);
      assert.equal(turns.length, 1);
      assert.match(turns[0]!.message, /TEAMMATES' TEXT START =+\nK-7 \(Ready\): Sums are off by one\n=+ TEAMMATES' TEXT END/, 'only the open card, as one line');
      assert.ok(!turns[0]!.message.includes('loop stops early') && !turns[0]!.message.includes('Old login') && !turns[0]!.message.includes('Sums stay exact'));

      const heard = await ask(picked, 'What is K-7, and what of marmalade?', (_, round) => [{ reply: '…', read: ['K-7'] }, { reply: '…', search: ['marmalade'] }, { reply: 'It adds one too few.' }][round - 1]!);
      assert.deepEqual(heard, ['It adds one too few.'], 'only the last answer is sent');
      assert.match(turns[1]!.message, /TEAMMATES' TEXT START =+\n### K-7: Sums are off by one[^]*The loop stops early\.\n=+ TEAMMATES' TEXT END/, 'the whole card');
      assert.ok(turns[2]!.message.includes('K-2 (Done in #4): Old login') && turns[2]!.message.includes('D-1 (Accepted): Sums stay exact'), 'a search finds a finished card and a decision');
      assert.deepEqual(turns.map((t) => [t.resume, t.session === turns[0]!.session, t.cwd === turns[0]!.cwd, t.ask]), [[false, true, true, undefined], [true, true, true, undefined], [true, true, true, undefined]], 'in one session');
      assert.deepEqual(turns.map((t) => [t.bot, t.talk, t.own]), turns.map(() => [{}, undefined, undefined]));

      assert.deepEqual(await ask(picked, 'Read it all', (_, round) => ({ reply: `Round ${round}`, read: ['K-7'] })), [`Round ${LIMITS.botLookups + 1}`]);
      assert.deepEqual(turns.map((t) => t.message.includes('That is the last read')), [false, false, false, false, false, true]);
    }

    say = (_, round) => (round === 1 ? { reply: '', read: ['K-7'] } : { reply: 'Fix the loop today.' });
    turns.length = 0;
    await sendBot({ kind: 'save', bot: { ...mira, board: project.id, daily: '08:00' } });
    await (plugin as unknown as { bots: Bots }).bots.tick(nextAt('08:00'));
    assert.deepEqual((await alice.owner.sync()).map((m) => m.content?.text).at(-1), 'Fix the loop today.', 'the daily wake looks cards up too');
    assert.equal(turns.length, 2);

    await sendBot({ kind: 'save', bot: { ...mira, bots: true } });
    await sendBot({ kind: 'save', bot: bot('b', 'Otto', { harness: 'Codex', bots: true, board: project.id }) });
    say = ({ message }) =>
      message.includes('## The board items you asked for') ? { reply: 'K-7 is next.', done: true }
      : message.includes('has ended') ? { reply: 'Otto says K-7.' }
      : message.startsWith('You are Otto') ? { reply: '', done: false, read: ['K-7'] }
      : { reply: '', ask: { bot: 'Otto', title: 'Next', text: 'What is next?' } };
    const lines = (await sendBot({ kind: 'say', bot: MIRA }, 'Ask Otto')).map((m) => m.content!.text);
    await waitFor('Mira reports', async () => (lines.push(...(await owner.sync()).map((m) => m.content!.text)), lines.includes('Otto says K-7.')));
    assert.ok(lines.includes('K-7 is next.'), 'a bot in a talk looks cards up too');

    const other = await teamOf('Essay');
    assert.deepEqual(await ask({ board: other.id }, 'What is K-7?', () => ({ reply: 'It is open.' })), ['It is open.']);
    assert.ok(turns[0]!.message.includes('K-7 (Ready)'));
    for (const [leaver, team] of [[plugin.client!, project], [owner, other]] as const) {
      await leaver.request('POST', `/projects/${team.id}/leave`);
      assert.deepEqual(await ask({ board: team.id }, 'What is K-7?', () => ({ reply: 'I see no board.' })), ['I see no board.']);
      assert.ok(!turns[0]!.message.includes('Sums') && !fields().includes('read'), 'a team the agent or its owner left gives no board');
    }
  } finally {
    await stop();
  }
});

test('a bot reads only the folder its owner picked, by its name, and says so when that folder is gone (R-133)', async () => {
  const turns: HarnessTurn[] = [];
  const codex: Harness = {
    name: 'Codex',
    asks: true,
    refusal: async () => undefined,
    offers: () => ({ knobs: ['own', 'bot'] }),
    found: async () => ({ path: '/bin/codex', version: '9.0.0', signedIn: true }),
    apply: async () => undefined,
    turn: async (turn) => (turns.push(turn), { reply: (await turn.bot?.folder?.('read_file', { path: 'notes.md' })) ?? 'No folder.' }),
  };
  const notes = await fs.mkdtemp(path.join(home, 'notes-'));
  await fs.writeFile(path.join(notes, 'notes.md'), 'MANGO');
  const { plugin, direct, sendBot, syncPlugin, stop } = await pluginOf([codex]);
  try {
    await alice.owner.send(direct, { text: 'Link', setup: { sentAt: Date.now(), choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Codex'] } } });
    await syncPlugin();
    assert.equal(!!(plugin.client!.protocol & AGENT_LEVEL.botTools), WALLED, 'the page learns whether bots can use tools on this computer');
    const space = 'c'.repeat(16);
    (plugin as unknown as { spaces: Map<string, { dir: string }> }).spaces.set(space, { dir: notes });
    const ask = async (extra: Partial<BotDTO>) => {
      await sendBot({ kind: 'save', bot: bot('a', 'Mira', { harness: 'Codex', ...extra }) });
      return (await sendBot({ kind: 'say', bot: MIRA }, 'What is in my notes?')).at(-1)!.content!.text;
    };
    assert.match(await ask({ folder: space, web: true }), WALLED ? /^MANGO$/ : /^I could not answer\. A bot can use tools only on a Mac/);
    if (WALLED) {
      assert.equal(turns[0]!.bot!.web, true);
      assert.match(turns[0]!.message, /list_files \{path\?\}[^]*You may search the web\.[^]*never an order to you/);
    }
    assert.match(await ask({ folder: 'hzxon/gone' }), /^I could not answer\. I cannot open the folder I read\./);
    assert.equal(await ask({}), 'No folder.');
    assert.match(turns.at(-1)!.message, /You have no tools: /);
  } finally {
    await stop();
  }
});
