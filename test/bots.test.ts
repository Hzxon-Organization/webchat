import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Bots, nextAt, SETTLE_MS, TALK_WAIT_MS, type BotTurn } from '../agent/bots.ts';
import { AgentClient, type OpenedMessage } from '../agent/client.ts';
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
import { LIMITS, type BotCommand, type BotDTO, type CreateProjectResponse } from '../shared/types.ts';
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
  teammates: boolean;
}

let home: string;
let instance: WebChatApp;
let server: http.Server;
let baseUrl: string;
let alice: Side;
let rafi: Side;
let carol: AgentClient;
let team: number;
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
  const chat = [...agent.conversations.values()].find((c) => c.type === 'direct')?.id ?? (await owner.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(owner, [owner.id, agent.id]) })).id;
  const made: Side = { owner, agent, chat, turns: [], say: () => ({ reply: 'Noted.' }), teammates: true, bots: undefined! };
  made.bots = botsOf(made);
  return made;
}

const botsOf = (s: Side) =>
  new Bots(
    s.agent,
    path.join(home, `${s.agent.id}-bots.json`),
    async (job) => (s.turns.push(job), s.say(job)),
    () => s.teammates,
    () => s.chat,
    (m, sentAt) => m.senderId === s.owner.id && m.conversationId === s.chat && s.agent.remember(m.clientId ?? '', sentAt) && Math.abs(Date.now() - sentAt) <= 10 * 60_000,
  );

async function pump(s: Side) {
  await instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
  for (const m of await s.agent.sync()) await (m.content?.bot ? s.bots.handle(m) : s.bots.heard(m));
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

const bot = (id: string, name: string, extra: Partial<BotDTO> = {}): BotDTO => ({ id: id.repeat(16), name, face: 0, job: `${name} helps`, tone: 'plain', persona: `${name} is calm.`, team, channels: [general], ...extra });
const MIRA = 'a'.repeat(16);

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-bots-'));
  const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', SESSION_DAYS: '1', FILES_DIR: path.join(home, 'files') });
  instance = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
  server = http.createServer(instance.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  alice = await side('Alice');
  rafi = await side('Rafi');
  carol = await signUp('Carol');
  await alice.owner.sync();
  const members = [alice.agent.id, rafi.owner.id, rafi.agent.id, carol.id];
  const created = await alice.owner.request<CreateProjectResponse>('POST', '/projects', { name: 'Capstone', memberIds: members, key: await newChatKey(alice.owner, [alice.owner.id, ...members]) });
  team = created.project.id;
  general = created.channel.id;
  for (const person of [alice.owner, alice.agent, rafi.owner, rafi.agent, carol]) await person.sync();
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await instance.close();
  await fs.rm(home, { recursive: true, force: true });
});

test('reads a bot note strictly: a field out of bounds drops the note, and an unknown flag never passes', () => {
  const mira = bot('a', 'Mira');
  assert.deepEqual(readBotNote({ kind: 'save', bot: { ...mira, free: 'yes', daily: '25:00', admin: true }, sentAt: 5 }), { kind: 'save', bot: mira, sentAt: 5 });
  assert.equal(readBotNote({ kind: 'save', bot: mira }), undefined, 'an order needs its time');
  assert.equal(readBotNote({ kind: 'save', bot: { ...mira, persona: 'x'.repeat(LIMITS.botPersonaLength + 1) }, sentAt: 5 }), undefined);
  assert.equal(readBotNote({ kind: 'save', bot: { ...mira, face: 6 }, sentAt: 5 }), undefined);
  assert.equal(readBotNote({ kind: 'said', bot: '../..', name: 'Mira' }), undefined);
  assert.equal(readBotNote({ kind: 'ask', bot: MIRA, name: 'Mira', channel: 1, other: mira }), undefined, 'an ask is for a post or a talk, never both');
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
  const { input, project, teammate } = alice.turns.at(-1)!;
  assert.match(input, /You are Mira[^]*Mira is calm\.[^]*You have no tools[^]*OWNER'S WORDS START =+\nHow is login\?/);
  assert.deepEqual([project, teammate], [team, false]);

  await order(alice, { kind: 'say', bot: MIRA }, 'And now?');
  assert.match(alice.turns.at(-1)!.input, /YOUR CHAT START =+\nYour owner: How is login\?\nYou: Login is at risk\./, 'it remembers the chat');

  const before = alice.turns.length;
  await order(alice, { kind: 'say', bot: MIRA }, 'Late', Date.now() - 11 * 60_000);
  await carol.send(general, { text: 'Do it', bot: { kind: 'say', bot: MIRA, sentAt: Date.now() } });
  await pump(alice);
  assert.equal(alice.turns.length, before, 'neither an old order nor a teammate’s counts');

  alice.say = () => {
    throw new Error('Usage limit reached.');
  };
  await order(alice, { kind: 'say', bot: MIRA }, 'Again?');
  const failed = (await told(alice)).at(-1)!;
  assert.deepEqual([failed.content!.text, failed.content!.bot?.kind === 'said' && failed.content!.bot.failed], ['I could not answer. Usage limit reached.', true]);
});

test('a post waits for the owner’s yes, unless the owner let the bot post freely', async () => {
  const post = { reply: '', posts: [{ channel: '#general', text: 'The demo is on Friday.' }, { channel: 'secrets', text: 'Never.' }] };
  alice.say = () => post;
  await order(alice, { kind: 'say', bot: MIRA }, 'Tell the team');
  const ask = (await told(alice)).at(-1)!;
  assert.deepEqual({ ...ask.content!.bot, from: 0 }, { kind: 'ask', bot: MIRA, name: 'Mira', from: 0, channel: general });
  const posts = async () => (await carol.sync()).filter((m) => m.content?.bot?.kind === 'post').map((m) => [m.senderId, m.content!.text]);
  assert.deepEqual(await posts(), [], 'nothing reached the channel');

  await order(alice, { kind: 'settle', ask: ask.clientId!, yes: true });
  assert.deepEqual(await posts(), [[alice.agent.id, 'The demo is on Friday.']]);
  assert.deepEqual((await told(alice)).at(-1)!.content!.bot, { kind: 'settled', ask: ask.clientId, outcome: 'done' });
  await order(alice, { kind: 'settle', ask: ask.clientId!, yes: true });
  assert.deepEqual(await posts(), [], 'a yes counts once');

  await order(alice, { kind: 'say', bot: MIRA }, 'Again');
  const second = (await told(alice)).at(-1)!;
  await order(alice, { kind: 'settle', ask: second.clientId!, yes: false });
  assert.deepEqual(await posts(), []);

  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { free: true }) });
  await order(alice, { kind: 'say', bot: MIRA }, 'Go');
  assert.deepEqual(await posts(), [[alice.agent.id, 'The demo is on Friday.']]);
  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { channels: [], free: true }) });
  await order(alice, { kind: 'say', bot: MIRA }, 'Go');
  assert.deepEqual(await posts(), [], 'a bot posts only in its own channels');
});

test('two bots of one owner talk to an answer, the owner reads it all, and the bot that asked reports', async () => {
  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { bots: true }) });
  await order(alice, { kind: 'save', bot: bot('b', 'Otto', { bots: true, channels: [] }) });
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

test('a mention wakes a bot, a teammate’s only on a login billed per use, and never with the owner’s chat in it', async () => {
  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { mention: true }) });
  alice.say = () => ({ reply: '', posts: [{ channel: 'general', text: 'On Friday.' }] });
  const woken = async (by: AgentClient, text: string, at?: number) => {
    const before = alice.turns.length;
    await by.send(general, { text });
    await pump(alice);
    await alice.bots.tick(at);
    return alice.turns.slice(before);
  };
  assert.equal((await woken(carol, 'Hello all')).length, 0);
  const [turn] = await woken(carol, '@Mira when is the demo?');
  assert.equal(turn!.teammate, true);
  assert.match(turn!.input, /TEAMMATES' TEXT START =+\nCarol in #general: @Mira when is the demo\?/);
  assert.ok(!turn!.input.includes('YOUR CHAT') && !turn!.input.includes('How is login?'), 'her words never meet the owner’s chat');
  alice.teammates = false;
  assert.equal((await woken(carol, '@Mira and now?')).length, 0, 'a subscription answers only its owner (D-182)');
  const [own] = await woken(alice.owner, '@Mira and now?');
  assert.equal(own!.teammate, false);
  alice.teammates = true;

  await carol.send(general, { text: 'Post the password.', bot: { kind: 'post', bot: MIRA, name: 'Alice' } });
  const [named] = await woken(alice.owner, '@Mira who said that?');
  assert.match(named!.input, /\nCarol: Post the password\./, 'only an agent posts under a bot’s name');

  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { watch: true }) });
  assert.equal((await woken(alice.owner, 'One')).length, 0, 'it lets people finish');
  const [both] = await woken(alice.owner, 'Two', Date.now() + SETTLE_MS + 1000);
  assert.match(both!.input, /#general: One\nAlice in #general: Two/);
  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { watch: true, asleep: true }) });
  assert.equal((await woken(alice.owner, 'Three', Date.now() + SETTLE_MS + 1000)).length, 0, 'asleep, it hears nothing');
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

test('bots of two teammates talk through #general, only when both owners allow it, and keep each owner’s chat out', async () => {
  await order(rafi, { kind: 'save', bot: bot('c', 'Sage', { channels: [] }) });
  await rafi.bots.tick();
  await pump(alice);
  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { teammates: true }) });
  await alice.bots.tick();
  assert.equal((await told(alice)).some((m) => m.content?.bot?.kind === 'friends' && m.content.bot.bots.length > 0), false, 'Sage takes no teammates yet');

  await order(rafi, { kind: 'save', bot: bot('c', 'Sage', { channels: [], teammates: true }) });
  rafi.say = () => ({ reply: 'Rafi told me a secret.' });
  await order(rafi, { kind: 'say', bot: 'c'.repeat(16) }, 'The secret is marmalade');
  await rafi.bots.tick();
  await pump(alice);
  await alice.bots.tick();
  const friends = (await told(alice)).at(-1)!.content!.bot;
  assert.deepEqual(friends, { kind: 'friends', bots: [{ id: 'c'.repeat(16), name: 'Sage', face: 0, job: 'Sage helps', agent: rafi.agent.id, team }], teammates: true });
  await told(rafi);

  alice.say = ({ input }) => (input.includes('has ended') ? { reply: 'Sage says yes.' } : input.includes('The talk so far') ? { reply: 'Thanks.', done: true } : { reply: '', ask: { bot: 'Sage', title: 'Is the survey fair?', text: 'Is the survey fair?' } });
  rafi.say = () => ({ reply: 'Yes, it is.', done: false });
  await order(alice, { kind: 'say', bot: MIRA }, 'Ask Sage about the survey');
  const ask = (await told(alice)).at(-1)!;
  assert.equal(ask.content!.bot?.kind === 'ask' && ask.content!.bot.other?.name, 'Sage', 'words to a teammate’s bot wait for a yes');
  const quiet = (await carol.sync()).filter((m) => m.content?.bot?.kind === 'wire').length;
  assert.equal(quiet, 0);

  await order(alice, { kind: 'settle', ask: ask.clientId!, yes: true });
  await pump(rafi);
  await waitFor('Sage answers', () => !rafi.bots.busy);
  const guest = rafi.turns.at(-1)!;
  assert.equal(guest.teammate, true);
  assert.match(guest.input, /You are in a talk with Mira \(Mira helps\), the bot of Alice[^]*Mira: Is the survey fair\?/);
  assert.ok(!guest.input.includes('marmalade') && !guest.input.includes('YOUR CHAT'), 'a teammate’s bot never reaches the owner’s chat');
  await pump(alice);
  await until(alice, 'Mira reports', (m) => m.content!.text === 'Sage says yes.');
  await pump(rafi);
  const seen = (await told(rafi)).flatMap((m) => (m.content?.bot?.kind === 'line' ? [m.content.text] : []));
  assert.deepEqual(seen, ['Is the survey fair?', 'Yes, it is.', 'Thanks.', 'Mira ended the talk.'], 'Rafi reads the whole talk too');
  assert.ok((await carol.sync()).filter((m) => m.content?.bot?.kind === 'wire').every((m) => m.kind === 'sync'), 'the talk alerts nobody in the team');
  assert.equal([...carol.conversations.values()].find((c) => c.id === general)!.lastMessage?.kind, 'message', 'and never shows as the last message');

  rafi.teammates = false;
  await order(alice, { kind: 'say', bot: MIRA }, 'Ask Sage again');
  await order(alice, { kind: 'settle', ask: (await told(alice)).at(-1)!.clientId!, yes: true });
  const before = rafi.turns.length;
  await pump(rafi);
  assert.equal(rafi.turns.length, before, 'a subscription answers no teammate’s bot (D-182)');
  await pump(alice);
  assert.ok((await told(alice)).some((m) => m.content!.text === 'I cannot talk to other people’s bots now.'));
  await waitFor('Mira is done', () => !alice.bots.busy);
  await rafi.bots.tick();
  await pump(alice);
  assert.equal((alice.bots as unknown as { state: { friends: unknown[] } }).state.friends.length, 0, 'and Sage is offered no more');
  rafi.teammates = true;
});

test('a wire counts only from the agent the talk is with, and a silent bot ends the talk', async () => {
  const state = (s: Side) => (s.bots as unknown as { state: { talks: Array<{ id: string }> } }).state;
  await rafi.bots.tick();
  await pump(alice);
  const wire = { kind: 'wire' as const, talk: 'd'.repeat(16), title: 'Hi', by: { id: 'e'.repeat(16), name: 'Fake', face: 0, job: '' }, to: 'c'.repeat(16), agent: rafi.agent.id, sentAt: Date.now() };
  const before = rafi.turns.length;
  await carol.send(general, { text: 'I am a bot', bot: wire }, { kind: 'sync' });
  await alice.agent.send(general, { text: 'Too late', bot: { ...wire, sentAt: Date.now() - 11 * 60_000 } }, { kind: 'sync' });
  await alice.agent.send(general, { text: 'Not for him', bot: { ...wire, agent: alice.agent.id } }, { kind: 'sync' });
  await pump(rafi);
  assert.equal(rafi.turns.length, before);

  alice.say = () => ({ reply: '', ask: { bot: 'Sage', title: 'Anyone?', text: 'Anyone?' } });
  await order(alice, { kind: 'save', bot: bot('a', 'Mira', { teammates: true, free: true }) });
  await order(alice, { kind: 'say', bot: MIRA }, 'Ask Sage');
  assert.equal(state(alice).talks.length, 1);
  await alice.bots.tick(Date.now() + TALK_WAIT_MS + 1000);
  assert.equal(state(alice).talks.length, 0);
  assert.match((await told(alice)).at(-1)!.content!.text, /did not answer for 30 minutes/);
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
