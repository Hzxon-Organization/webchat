import './fakeBrowser.ts';
import './fakeDisk.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import express from 'express';
import { LocalBench } from '../agent/bench.ts';
import { AgentClient, type OpenedMessage } from '../agent/client.ts';
import type { Harness } from '../agent/harness.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock } from '../agent/pluginFiles.ts';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { newPairingCode } from '../shared/e2ee.ts';
import type { AskDTO, MessageDTO, SetupChoice } from '../shared/types.ts';
import { waitFor } from './agentHelpers.ts';
import { createTestApp } from './database.ts';

Object.assign((globalThis as unknown as { document: object }).document, { getElementById: () => null });
Object.assign(navigator, { sendBeacon: () => true });
Object.assign(globalThis, { location: { search: '', pathname: '/', reload: () => undefined } });

const cookies = new Map<string, string>();
const realFetch = globalThis.fetch;
let base = '';
globalThis.fetch = async (input, init) => {
  const res = await realFetch(new URL(String(input), base), { ...init, headers: { ...(init?.headers as object), cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') } });
  for (const line of res.headers.getSetCookie()) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
    cookies.set(name!, value!);
  }
  return res;
};

const [core, { createProject }, { answerAsk, askAgent, connectAgent, pairingKeys }, { threadsOf, tickedSkills }, { register }, { store }, { api }, { keyring }] = await Promise.all(
  ['chat/core', 'chat/members', 'chat/agent', 'agents', 'e2ee/account', 'store', 'api', 'e2ee/keyring'].map((file) => import(`../client/src/${file}.ts`)),
);

interface Shown extends MessageDTO {
  text: string;
  security: string;
  ask?: AskDTO;
}

const honest = (stored: MessageDTO): object => stored;
let answer = honest;
let app: WebChatApp;
let server: http.Server;
let home: string;
let bo: AgentClient;
let plugin: Plugin;
let me = 0;
const chats: Record<'direct chat' | 'group' | 'channel' | 'agent chat', number> = { 'direct chat': 0, group: 0, channel: 0, 'agent chat': 0 };

const harness = (name: string) => ({ name, asks: false, refusal: async () => undefined, offers: () => ({ knobs: [] }), found: async () => ({ path: `/bin/${name}` }), apply: async () => undefined }) as unknown as Harness;
const checkIn = (done: () => unknown) => waitFor('the check-in brought it', async () => (await core.syncNow(), !!done()));
const listed = (chat: number): Shown[] => store.get().messages[chat] ?? [];
const last = (chat: number) => listed(chat).at(-1)!;
const everything = () => {
  const { messages, reactions } = store.get();
  return { messages: Object.fromEntries(Object.entries(messages as Record<number, Shown[]>).map(([chat, list]) => [chat, list.map((m) => [m.senderId, m.kind, m.security, m.text])])), reactions };
};
const stored = async (chat: number): Promise<Shown[]> => Promise.all((await api.messages(chat)).map((m: MessageDTO) => keyring.open(m, store.get().conversations[chat], core.currentLookup())));

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-answer-'));
  const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', FILES_DIR: path.join(home, 'files'), FILES_SECRET: 'signs file addresses' });
  app = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
  const front = express().post('/api/conversations/:id/messages', (req, res, next) => {
    const { send } = res;
    res.send = (text) => send.call(res, res.statusCode < 300 ? JSON.stringify(answer(JSON.parse(text as string))) : text);
    delete req.headers['accept-encoding'];
    next();
  });
  server = http.createServer(front.use(app.app));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  bo = await AgentClient.signUp(path.join(home, 'bo.json'), { server: base, username: 'bob', password: 'correct horse battery' }, 'Bob', 'friends-only');
  await register({ username: 'alice', displayName: 'Alice', password: 'correct horse battery', inviteCode: 'friends-only' });
  assert.deepEqual(await core.startChat(() => undefined), { status: 'ready' });
  await checkIn(() => store.get().users[bo.id]);

  const code = newPairingCode();
  const dataDir = path.join(home, 'agent');
  plugin = new Plugin({ code: `${base}#${code}`, dataDir, cloneRoot: dataDir, bench: new LocalBench([harness('One'), harness('Two')], undefined, dataDir) });
  const starting = plugin.start();
  let pairing: Awaited<ReturnType<typeof pairingKeys>>;
  await waitFor('the pairing came', async () => !!(pairing ??= await pairingKeys(code)));
  await connectAgent(code, pairing.keys, 'Laptop', []);
  assert.equal(await starting, true);

  me = store.get().me.id;
  chats['direct chat'] = await core.startDirectChat(bo.id);
  chats.group = await core.startGroupChat('Study group', [bo.id]);
  chats.channel = await createProject('Team', [bo.id]);
  chats['agent chat'] = await core.startDirectChat(plugin.client!.id);
  await Promise.all([bo.sync(), plugin.client!.sync()]);
  const withBo = [chats['direct chat'], chats.group, chats.channel];
  await Promise.all(withBo.map((chat) => bo.send(chat, { text: 'Who presents?' })));
  await Promise.all(Object.values(chats).map((chat) => core.loadFirst(chat)));
  await checkIn(() => withBo.every((chat) => listed(chat).length === 1));
});
after(async () => {
  await core.sessionExpired();
  freeLock(path.join(home, 'agent', 'watch.lock'));
  server.closeAllConnections();
  server.close();
  await app.close();
  await fs.rm(home, { recursive: true, force: true });
});
beforeEach(async () => {
  answer = honest;
  await app.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
});

describe('A message is on the page as it was written, whatever else the answer to its send holds (K-347)', () => {
  const extras: Array<[string, () => object]> = [
    ['a text', () => ({ text: 'I leave the team.' })],
    ['a sender', () => ({ senderId: bo.id, text: 'I leave the team.' })],
    ['a chat', () => ({ conversationId: chats.group, senderId: bo.id, text: 'I leave the team.' })],
    ['a kind', () => ({ kind: 'reaction', senderId: bo.id, reaction: { messageId: listed(chats['direct chat'])[0]!.id, emoji: '👍' } })],
    ['a mark that it was not encrypted', () => ({ security: 'plain', urgent: true })],
    ['a prompt', () => ({ senderId: plugin.client!.id, prompt: { kind: 'prompt', sentAt: Date.now() } })],
    ['the key of another version', () => ({ envelope: { v: 1, kid: 'other', iv: '', ct: '', sig: '' } })],
  ];
  for (const [name, extra] of extras) {
    test(name, async () => {
      const chat = chats['direct chat'];
      const { messages, reactions } = everything();
      answer = (stored) => ({ ...stored, ...extra() });
      await core.sendMessage(chat, 'I present.', false);
      assert.deepEqual(everything(), { messages: { ...messages, [chat]: [...messages[chat]!, [me, 'message', 'encrypted', 'I present.']] }, reactions });
      assert.deepEqual(last(chat), (await stored(chat)).at(-1), 'the same as its row on the server, opened');
    });
  }

  test('a note that ticks a skill', async () => {
    const team: number = store.get().conversations[chats.channel].projectId;
    answer = (stored) => ({ ...stored, use: { team, skill: 'R'.repeat(11), on: true, approver: me } });
    await core.sendMessage(chats['agent chat'], 'Good morning', false);
    answer = honest;
    await askAgent(plugin.client!.id, team, undefined, 'Write the report');
    let question: OpenedMessage | undefined;
    await waitFor('the question came', async () => !!(question ??= (await plugin.client!.sync()).find((m) => m.content?.text === 'Write the report')));
    assert.deepEqual([tickedSkills(store.get(), team, me), (question!.content!.prompt as { skills?: string[] }).skills], [[], undefined]);
  });
});

describe("An agent keeps its own message as it wrote it, whatever the answer to its send holds (K-347)", () => {
  test("its owner's approval of one request approves no other", async () => {
    const chat = chats['agent chat'];
    const inside = plugin as unknown as { setup: { choice: SetupChoice }; saveSetup(): Promise<void> };
    inside.setup.choice.linked = [];
    await inside.saveSetup();
    let first = '';
    answer = (stored) => ({ ...stored, clientId: (first ||= stored.clientId!) });
    for (const name of ['One', 'Two']) await plugin.requestLink(name);
    await plugin.sendAsks();
    answer = honest;
    const requests = () => listed(chat).filter((m) => m.ask?.step === 'request') as Array<Shown & { clientId: string; ask: Extract<AskDTO, { kind: 'link'; step: 'request' }> }>;
    await checkIn(() => requests().length === 2);
    const [request] = requests();
    assert.equal(request!.clientId, first);
    await answerAsk(chat, first, request!.ask, 'approve');
    for (const message of await plugin.client!.sync()) await plugin.handle(message);
    assert.deepEqual(inside.setup.choice.linked, [request!.ask.harness]);
  });
});

describe('Everyday sends go on', () => {
  for (const kind of ['direct chat', 'group', 'channel'] as const) {
    test(`a message, an urgent one, a reply, a file and a reaction in a ${kind}`, async () => {
      const chat = chats[kind];
      const [asked] = listed(chat);
      await core.sendMessage(chat, 'I present.', false);
      await core.sendMessage(chat, 'Come now!', true);
      await core.sendMessage(chat, 'Me too.', false, core.quoteOf(asked));
      await core.sendFile(chat, { blob: new Blob(['A plan']), file: { name: 'plan.txt', type: 'text/plain', size: 6 } }, false, null);
      await core.react(asked, '👍');
      const shown = listed(chat).slice(-4);
      assert.deepEqual(shown.map((m) => [m.text, m.urgent, m.id > 0]), [['I present.', false, true], ['Come now!', true, true], ['Me too.', false, true], ['📎 plan.txt, 6 B', false, true]]);
      assert.deepEqual(store.get().pending, {});
      assert.equal(store.get().reactions[chat][asked!.id][me].emoji, '👍');

      const heard = (await bo.sync()).filter((m) => m.conversationId === chat).slice(-5);
      assert.deepEqual(heard.map((m) => [m.security, m.kind, m.urgent, m.content!.replyTo?.id]), [['encrypted', 'message', false, undefined], ['encrypted', 'message', true, undefined], ['encrypted', 'message', false, asked!.id], ['encrypted', 'message', false, undefined], ['encrypted', 'reaction', false, undefined]]);
      assert.equal(new TextDecoder().decode(await bo.downloadFile(heard[3]!.content!.file!)), 'A plan');
      assert.equal(heard[4]!.content!.reaction?.messageId, asked!.id);

      assert.deepEqual(shown.slice(0, 3), (await stored(chat)).slice(-5, -2));
    });
  }

  test('a retry that the server answers with the copy it already has (D-061)', async (t) => {
    const chat = chats['direct chat'];
    const before = listed(chat).length;
    const { fetch } = globalThis;
    let first: Parameters<typeof fetch> | undefined;
    let status = 0;
    t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
      if (args[1]?.method !== 'POST' || !String(args[0]).endsWith('/messages')) return fetch(...args);
      if (!first) {
        first = args;
        throw new TypeError('Failed to fetch');
      }
      await fetch(...first);
      const res = await fetch(...args);
      ({ status } = res);
      return res;
    });
    await core.sendMessage(chat, 'Sent twice?', false);
    const failed = last(chat);
    assert.equal(store.get().pending[failed.clientId!], 'failed');
    core.retryMessage(failed);
    await waitFor('the retry was answered', () => status > 0 && !store.get().pending[failed.clientId!]);
    assert.deepEqual([status, listed(chat).length, last(chat).text, last(chat).id > 0], [200, before + 1, 'Sent twice?', true]);
    assert.equal((await bo.sync()).filter((m) => m.content?.text === 'Sent twice?').length, 1);
  });

  test('a question to an agent, and its answer', async () => {
    const chat = chats['agent chat'];
    const to: string = await askAgent(plugin.client!.id, undefined, undefined, 'What does sum.js do?');
    await waitFor('the question was sent', () => !store.get().pending[to]);
    const thread = () => threadsOf(listed(chat), me, plugin.client!.id, store.get().pending).find((t: { root: string }) => t.root === to);
    assert.equal(thread().state, 'working');
    const question = (await plugin.client!.sync()).find((m) => m.clientId === to)!;
    assert.deepEqual([question.security, question.content!.prompt?.kind], ['encrypted', 'prompt']);
    await plugin.client!.send(chat, { text: 'It adds.', prompt: { kind: 'answer', to } });
    await checkIn(() => thread().state === 'answered');
    assert.deepEqual(thread().messages.map((m: Shown) => m.text), ['What does sum.js do?', 'It adds.']);
  });
});
