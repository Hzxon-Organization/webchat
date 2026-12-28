import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { ACP_AGENTS } from '../agent/acp-agents.ts';
import { acpHarness } from '../agent/acp.ts';
import { claudeHarness } from '../agent/claude.ts';
import { codexHarness } from '../agent/codex.ts';
import { LocalBench } from '../agent/bench.ts';
import { SANDBOX, type Harness } from '../agent/harness.ts';
import { SHOT } from '../agent/permits.ts';
import { Plugin } from '../agent/plugin.ts';
import { callRoom, connectRunner, Room, type RoomStatus } from '../agent/room.ts';
import { newKeyId, newPairingCode, permitHash, textHash } from '../shared/e2ee.ts';
import { briefText, LIMITS, type CreateProjectResponse, type PermitDTO, type PromptDTO } from '../shared/types.ts';
import { FAKE_CLAUDE, FAKE_CODEX, logLines } from './fakes.ts';
import { askQuestion, sh, git, connect, FAKE_GH, serveGh, newChatKey, withEnv, setEnv, waitFor, datesFromNow, approve, K7 } from './agentHelpers.ts';
import type { World } from './agentHelpers.ts';

const FAKE_HERMES = String.raw`#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import readline from 'node:readline';
if (process.argv.includes('--version')) (console.log(process.argv[1].endsWith('agy') ? '1.6.2' : 'Hermes Agent v0.23.1'), process.exit(0));
const out = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const says = process.env.FAKE_HERMES_SAYS;
let prompts = 0;
const { FAKE_IMAGES: images, FAKE_IMAGES_LOG: seen, FAKE_QUESTION: question } = process.env;
const waiting = new Map();
const request = (to, method, params) => new Promise((resolve) => (waiting.set(waiting.size, resolve), to.write(JSON.stringify({ jsonrpc: '2.0', id: waiting.size - 1, method, params }) + '\n')));
const settle = ({ id, method, result }) => method || waiting.get(id)?.(result);
let mcp;
// It asks before each tool of a server, as Antigravity 1.6.2 does (R-129).
const image = async (given) => {
  const rawInput = { ServerName: 'webchat', ToolName: 'send_image', Arguments: given };
  const options = ['allow_always', 'allow_once', 'reject_once'].map((kind) => ({ optionId: kind, name: kind, kind }));
  const { outcome } = await request(process.stdout, 'session/request_permission', { sessionId: 's', options, toolCall: { toolCallId: 'i', name: 'call_mcp_tool', title: 'MCP Tool send_image', kind: 'execute', rawInput } });
  return outcome.optionId === 'allow_once' ? (await request(mcp.stdin, 'tools/call', { name: 'send_image', arguments: given })).content[0].text : outcome.optionId;
};
readline.createInterface({ input: process.stdin }).on('close', () => process.exit()).on('line', async (line) => {
  const { id, method, params, result } = JSON.parse(line);
  settle({ id, method, result });
  if (method === 'initialize') out({ id, result: { protocolVersion: 1 } });
  if (method === 'session/new') {
    const [{ command, args, env }] = params.mcpServers;
    if (images || question) {
      mcp = spawn(command, args, { env: { ...process.env, ...Object.fromEntries(env.map((e) => [e.name, e.value])) } });
      readline.createInterface({ input: mcp.stdout }).on('line', (l) => settle(JSON.parse(l)));
    }
    out({ id, result: { sessionId: 's' } });
  }
  if (method !== 'session/prompt') return;
  if (images || question) {
    const check = params.prompt[0].text.includes('Change and commit nothing in this turn');
    if (question && !check) fs.appendFileSync(seen, JSON.stringify(await request(process.stdout, 'elicitation/create', JSON.parse(question))) + '\n');
    for (const given of check || !images ? [] : JSON.parse(images)) fs.appendFileSync(seen, JSON.stringify(await image(given)) + '\n');
    await request(mcp.stdin, 'tools/call', { name: 'submit_answer', arguments: JSON.parse(check ? process.env.FAKE_CHECK : process.env.FAKE_ANSWER) });
    return out({ id, result: { stopReason: 'end_turn' } });
  }
  const text = prompts++ ? 'I already answered.' : says;
  if (says) out({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
  out({ id, result: { stopReason: process.env.FAKE_HERMES_STOP ?? 'end_turn' } });
});
`;

export default function runnerTests(w: World) {
  test('sleeps on its owner\'s word, whichever process serves, until a wake (K-66, D-113)', { timeout: 30_000 }, async () => {
    const dataDir = path.join(w.home, 'sleepy');
    const options = { harnesses: [claudeHarness('', dataDir)], cloneRoot: path.join(w.home, 'WebChat'), dataDir };
    const code = newPairingCode();
    const first = new Plugin({ ...options, code: `${w.baseUrl}#${code}` });
    const second = new Plugin({ ...options, code: '' });
    const serve = (window: Plugin) => void window.serve().catch(() => undefined);
    serve(first);
    try {
      const agent = await approve(w.alice, code, 'Sleepy');
      await waitFor('the first window serves', () => first.problem === '');
      serve(second);
      await waitFor('the second window waits', () => /Another process on this machine/.test(second.problem));

      await w.alice.sync();
      const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.alice, [w.alice.id, agent.id], 'direct') })).id;
      await w.alice.sync();
      await w.alice.send(direct, { text: 'Go to sleep', sleep: { sentAt: Date.now() } });
      for (const message of await first.client!.sync()) await first.handle(message);
      await waitFor('the first window sleeps', () => /asleep/.test(first.problem));
      const said: Array<string | undefined> = [];
      await waitFor('the first window says so', async () => (said.push(...(await w.alice.sync()).filter((m) => m.senderId === agent.id).map((m) => m.content?.text)), said.length > 0));
      assert.deepEqual(said, ['I go to sleep now. To wake me, run webchat-agent wake in a terminal on your machine.']);
      assert.equal(existsSync(path.join(dataDir, 'watch.lock')), false);
      assert.match((await second.status()).text, /Your agent is asleep/);

      assert.match(await second.wake(), /waking up/);
      await waitFor('the second window serves', () => second.problem === '');
      assert.match(await second.goToSleep(), /goes to sleep within 15 seconds/);
      await waitFor('the second window sleeps', () => /asleep/.test(second.problem));
      assert.equal(existsSync(path.join(dataDir, 'watch.lock')), false);
      const idle = (window: Plugin) => (window as unknown as { nudge?: AbortController }).nudge?.signal.aborted === false;
      await waitFor('both windows finish what they began and wait', () => idle(first) && idle(second));
    } finally {
      await first.goToSleep();
      await second.goToSleep();
    }
  });

  test('shows offline while no runner is connected, serves once one says hello, and stops when it goes (D-151)', { timeout: 30_000 }, async () => {
    const dataDir = path.join(w.home, 'roomy');
    const room = new Room({ version: '1' });
    const file = path.join(w.home, 'roomy.sock');
    const code = newPairingCode();
    const plugin = new Plugin({ bench: room.bench, runner: room, cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}` });
    await room.listen(file, plugin);
    const bench = new LocalBench([claudeHarness('', dataDir)], undefined, dataDir);
    const runners: Array<{ close: () => void }> = [];
    void plugin.serve().catch(() => undefined);
    try {
      await waitFor('it shows offline', () => /not started the part of this agent/.test(plugin.problem));
      assert.equal(plugin.client, null, 'it checked in nowhere');
      runners.push(await connectRunner({ file, bench, version: '1' }));
      await approve(w.alice, code, 'Roomy');
      await waitFor('it serves', () => plugin.problem === '');
      const said = await callRoom<RoomStatus>(file, 'status', {}, '1');
      assert.deepEqual([said.runner, said.paired, said.asleep, said.linked, said.folders], [true, true, false, [], []]);
      runners[0]!.close();
      await waitFor('it is offline again', () => /not started the part of this agent/.test(plugin.problem));
      runners.push(await connectRunner({ file, bench, version: '1' }));
      await waitFor('it serves again', () => plugin.problem === '');
    } finally {
      runners.forEach((r) => r.close());
      await plugin.goToSleep();
      room.close();
    }
  });

  test("a turn that changes a harness's models or thinking levels sends its owner one fresh setup state, in their direct chat only, and any other turn sends none (D-199)", { timeout: 30_000 }, async () => {
    const dataDir = path.join(w.home, 'lister');
    await fs.mkdir(path.join(dataDir, 'laptop'), { recursive: true });
    await fs.writeFile(path.join(dataDir, 'laptop', 'setup.json'), JSON.stringify({ choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Antigravity'], groupOwn: true } }));
    const [levels, more] = [{ '': ['low'] }, { '': ['low', 'high'] }];
    const listed = [
      { models: ['gemini-4'], efforts: levels },
      { models: ['gemini-4'], efforts: levels },
      { models: ['gemini-4'], efforts: more },
      { models: ['gemini-4', 'gemini-5'], efforts: more },
    ];
    let lists: (typeof listed)[number] | undefined;
    const harness = {
      name: 'Antigravity',
      asks: false,
      refusal: async () => undefined,
      offers: () => ({ knobs: [], ...lists }),
      found: async () => ({ path: '/fake' }),
      apply: async () => undefined,
      async turn() {
        lists = listed.shift();
        if (!listed.length) throw new Error('It broke.');
        return { reply: 'Listed.' };
      },
    } as Harness;
    const room = new Room({ version: '1' });
    const file = path.join(w.home, 'lister.sock');
    const code = newPairingCode();
    const plugin = new Plugin({ bench: room.bench, runner: room, cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}` });
    await room.listen(file, plugin);
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%' OR key LIKE 'send:%'");
    let runner: { close: () => void } | undefined;
    try {
      const starting = plugin.start();
      runner = await connectRunner({ file, bench: new LocalBench([harness], undefined, dataDir), version: '1' });
      const agent = await approve(w.alice, code, 'Lister');
      assert.equal(await starting, true);
      await w.alice.sync();
      const key = (type?: 'direct') => newChatKey(w.alice, [w.alice.id, agent.id], type);
      const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await key('direct') })).id;
      const group = (await w.alice.request<{ id: number }>('POST', '/conversations/group', { title: 'Listers', memberIds: [agent.id], key: await key() })).id;
      await w.alice.sync();
      await plugin.client!.sync();
      const states: unknown[] = [];
      const told = (count: number) =>
        waitFor(`state ${count}`, async () => {
          for (const { conversationId, senderId, content } of await w.alice.sync()) if (senderId === agent.id && content?.setupState) states.push([conversationId, content.setupState.harnesses?.[0]?.models, content.setupState.harnesses?.[0]?.efforts]);
          return states.length >= count;
        });
      const ask = async (chat: number, extra: { agent?: number } = {}) => {
        await w.alice.send(chat, { text: 'What does sum.js do?', prompt: { kind: 'prompt', sentAt: Date.now(), ...extra } });
        await Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)));
      };

      await ask(group, { agent: agent.id });
      await told(1);
      await ask(group, { agent: agent.id });
      await ask(group, { agent: agent.id });
      await told(2);
      await ask(direct);
      await told(3);
      assert.equal(listed.length, 0, 'four turns ran');
      assert.deepEqual(
        states,
        [
          [direct, ['gemini-4'], levels],
          [direct, ['gemini-4'], more],
          [direct, ['gemini-4', 'gemini-5'], more],
        ],
        'one for each change, of the levels alone and in a failed turn too, and none for the turn that changes neither',
      );
    } finally {
      runner?.close();
      room.close();
    }
  });

  test('an answer with no form reaches its owner whole from each harness, and a mention, an error, a wrong form or no text still fails (K-167)', { timeout: 60_000 }, async () => {
    const bin = path.join(w.home, 'plain-bin');
    await fs.mkdir(bin);
    for (const [name, fake] of Object.entries({ claude: FAKE_CLAUDE, codex: FAKE_CODEX, hermes: FAKE_HERMES })) await fs.writeFile(path.join(bin, name), fake, { mode: 0o755 });
    const restore = setEnv({ FAKE_CLAUDE_LOG: path.join(w.home, 'plain-claude.log'), FAKE_CLAUDE_COMMIT: '0', FAKE_CODEX_LOG: path.join(w.home, 'plain-codex.log'), CODEX_HOME: path.join(w.home, 'plain-codex'), CLAUDE_CONFIG_DIR: path.join(w.home, 'plain-config') });
    const dataDir = path.join(w.home, 'plain');
    await fs.mkdir(path.join(dataDir, 'laptop'), { recursive: true });
    await fs.writeFile(path.join(dataDir, 'laptop', 'setup.json'), JSON.stringify({ choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Claude Code', 'Codex', 'Hermes'], groupOwn: true } }));
    const harnesses = [
      claudeHarness(path.join(bin, 'claude'), dataDir),
      codexHarness(path.join(bin, 'codex'), dataDir),
      acpHarness({ agent: ACP_AGENTS.find((a) => a.name === 'Hermes')!, program: path.join(bin, 'hermes'), self: [process.execPath], dataDir }),
    ];
    const room = new Room({ version: '1' });
    const file = path.join(w.home, 'plain.sock');
    const code = newPairingCode();
    const plugin = new Plugin({ bench: room.bench, runner: room, cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}` });
    await room.listen(file, plugin);
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%' OR key LIKE 'send:%'");
    let runner: { close: () => void } | undefined;
    try {
      const starting = plugin.start();
      runner = await connectRunner({ file, bench: new LocalBench(harnesses, undefined, dataDir), version: '1' });
      const agent = await approve(w.alice, code, 'Plain');
      assert.equal(await starting, true);
      await w.alice.sync();
      const key = (type?: 'direct') => newChatKey(w.alice, [w.alice.id, agent.id], type);
      const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await key('direct') })).id;
      const groups: Record<string, number> = {};
      for (const { name } of harnesses) groups[name] = (await w.alice.request<{ id: number }>('POST', '/conversations/group', { title: name, memberIds: [agent.id], key: await key() })).id;
      await w.alice.sync();
      await plugin.client!.sync();
      const heard = async () => (await w.alice.sync()).flatMap((m) => (m.senderId === agent.id && m.kind === 'message' && m.content?.text ? [[m.conversationId === direct ? (m.content.prompt?.kind ?? 'text') : 'group', m.content.text]] : []));
      const tell = async (env: Record<string, string>, prompt: PromptDTO, chat = direct) => {
        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const { clientId } = await w.alice.send(chat, { text: 'What does sum.js do?', prompt });
        await withEnv(env, async () => Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m))));
        return clientId!;
      };
      const ask = async (harness: string, env: Record<string, string>, extra: { agent?: number } = {}) => {
        await tell(env, { kind: 'prompt', harness, sentAt: Date.now(), ...extra }, extra.agent ? groups[harness] : direct);
        return heard();
      };

      const says: Record<string, (text: string) => Record<string, string>> = {
        'Claude Code': (text) => ({ FAKE_CLAUDE_ANSWER: 'null', FAKE_CLAUDE_SAYS: JSON.stringify([text, null, 'I already answered.'].slice(text ? 0 : 3)) }),
        Codex: (text) => ({ FAKE_CODEX_ANSWER: text || ' ' }),
        Hermes: (text) => ({ FAKE_HERMES_SAYS: text }),
      };
      const long = `Sums start at 1.\n\n${'They should start at 0. '.repeat(400)}\n\nFix line 2.`;
      for (const [name, env] of Object.entries(says)) {
        const said = await ask(name, env(long));
        assert.deepEqual([said.map(([kind]) => kind), said.map(([, text]) => text).join('')], [Array(Math.ceil(long.length / LIMITS.messageLength)).fill('answer'), long], `${name}: the whole text, in as many messages as it takes`);
        assert.deepEqual(await ask(name, env('')), [['failed', `I could not answer. ${name.split(' ')[0]} stopped without an answer.`]], `${name}: no text`);
        assert.deepEqual((await ask(name, env('It adds.'), { agent: agent.id })).at(-1), ['group', 'I could not answer this time.'], `${name}: every member of a group would read it`);
      }
      const failures: Array<[string, Record<string, string>, string]> = [
        ['Claude Code', { FAKE_CLAUDE_SAYS: '["It adds."]', FAKE_CLAUDE_FAIL: 'Usage limit reached.' }, 'Usage limit reached.'],
        ['Codex', { FAKE_CODEX_ANSWER: 'It adds.', FAKE_CODEX_FAIL: 'Usage limit reached.' }, 'Usage limit reached.'],
        ['Hermes', { FAKE_HERMES_SAYS: 'It adds.', FAKE_HERMES_STOP: 'refusal' }, 'Hermes stopped: refusal.'],
        ['Claude Code', { FAKE_CLAUDE_ANSWER: 'null', FAKE_CLAUDE_MISFIT: '1', FAKE_CLAUDE_SAYS: '["Let me read sum.js first."]' }, 'Claude stopped without an answer.'],
        ['Claude Code', { FAKE_CLAUDE_ANSWER: '{"answer":"It adds."}' }, 'Claude’s answer did not fit: the answer.reply: required.'],
        ['Codex', { FAKE_CODEX_ANSWER: '{"answer":"It adds."}' }, 'Codex’s answer did not fit: the answer.reply: required.'],
        ['Codex', { FAKE_CODEX_ANSWER: '{"reply":"It ad' }, '{"reply":"It ad'],
        ['Hermes', { FAKE_HERMES_SAYS: '```json\n{"options":7,"reply":"It adds."}\n```' }, '```json\n{"options":7,"reply":"It adds."}\n```'],
      ];
      for (const [name, env, why] of failures) assert.deepEqual(await ask(name, env), [['failed', `I could not answer. ${why}`]]);

      const own = { FAKE_CLAUDE_ANSWER: '{"reply":"Started."}', FAKE_CLAUDE_LATER: 'null', FAKE_CLAUDE_LATER_MS: '0', FAKE_CLAUDE_SAYS: JSON.stringify([long, null, 'I already answered.']) };
      const later = async (env: Record<string, string> = own, extra: { agent?: number } = {}) => {
        const said = await ask('Claude Code', env, extra);
        await waitFor('the turn Claude Code started on its own', async () => {
          said.push(...(await heard()));
          const [kind, text] = said.at(-1)!;
          return kind !== 'text' && /(Fix line 2|without an answer|secret|required|this time)\.$/.test(text!);
        });
        return said;
      };
      const { unprompted } = plugin as unknown as { unprompted: Set<string> };
      const began: string[] = [];
      const add = unprompted.add.bind(unprompted);
      unprompted.add = (to) => (began.push(to), add(to));
      const [started, ...rest] = await later();
      assert.deepEqual([began.length, unprompted.size], [1, 0], 'the keyholder knows while such a turn runs, and pushes nothing beside it (D-409)');
      assert.deepEqual([started, rest.map(([, text]) => text).join('')], [['answer', 'Started.'], long], 'a turn Claude Code starts on its own, after the answer even when it ends at once');
      assert.deepEqual(await later({ ...own, FAKE_CLAUDE_MISFIT: '1' }), [['answer', 'Started.'], ['failed', 'Claude stopped without an answer.']], 'a form that was always wrong, in a turn of its own');
      const secret = 'ENOENT: /Users/owner/.webchat/secret.';
      const laterFailures: Array<[string, Record<string, string>, string, string]> = [
        ['an error', { FAKE_CLAUDE_LATER: 'fail', FAKE_CLAUDE_SAYS: JSON.stringify([secret]) }, 'failed', secret],
        ['no form', { FAKE_CLAUDE_SAYS: JSON.stringify([secret]) }, 'answer', secret],
        ['a wrong form', { FAKE_CLAUDE_LATER: '{"answer":"It adds."}' }, 'failed', 'Claude’s answer did not fit: the answer.reply: required.'],
      ];
      for (const [name, env, kind, why] of laterFailures) {
        assert.deepEqual(await later({ ...own, ...env }), [['answer', 'Started.'], [kind, why]], `${name} in a turn of its own: its owner reads why`);
        assert.deepEqual(await later({ ...own, ...env }, { agent: agent.id }), [['group', 'Started.'], ['text', `I could not answer your mention. ${why}`], ['group', 'I could not answer this time.']], `${name} in a turn of its own: a group reads no more than after a failed mention, and the owner reads why in their direct chat (K-170)`);
      }
      assert.deepEqual(await later({ ...own, FAKE_CLAUDE_LATER: '{"reply":"Fix line 2."}' }, { agent: agent.id }), [['group', 'Started.'], ['group', 'Fix line 2.']], 'a group still reads the answer of such a turn');

      const root = await tell({}, { kind: 'prompt', harness: 'Codex', sentAt: Date.now() });
      await heard();
      await tell(says.Codex!('Goal: fix sums. Next: line 2.'), { kind: 'reply', to: root, sentAt: Date.now(), handover: { harness: 'Hermes' } });
      assert.deepEqual(await heard(), [['summary', 'Goal: fix sums. Next: line 2.']], 'its owner reads and edits a summary before it goes on');
    } finally {
      runner?.close();
      await Promise.all(harnesses.map((h) => h.end?.()));
      room.close();
      restore();
    }
  });

  test('the owner opens what their coding agents spent and how full their plans are, and the disk keeps no word of a chat (R-55)', { timeout: 60_000 }, async () => {
    const bin = path.join(w.home, 'usage-bin');
    await fs.mkdir(bin);
    for (const [name, fake] of Object.entries({ claude: FAKE_CLAUDE, codex: FAKE_CODEX })) await fs.writeFile(path.join(bin, name), fake, { mode: 0o755 });
    const limits = (usedPercent: number) => JSON.stringify({ rateLimits: { limitId: 'codex', primary: { usedPercent, windowDurationMins: 300, resetsAt: 1893456000 }, secondary: null } });
    const restore = setEnv({
      FAKE_CLAUDE_LOG: path.join(w.home, 'usage-claude.log'),
      FAKE_CLAUDE_COMMIT: '0',
      FAKE_CLAUDE_ANSWER: '{"reply":"canary-reply"}',
      FAKE_CLAUDE_MORE: '1',
      FAKE_CLAUDE_USAGE: '{"claude-opus-5-5":[1200,800,41000,3000,0.5]}',
      FAKE_CLAUDE_PLAN: '{"five_hour":{"utilization":0.42,"resetsAt":1893456000}}',
      FAKE_CODEX_LOG: path.join(w.home, 'usage-codex.log'),
      FAKE_CODEX_ANSWER: '{"reply":"canary-reply"}',
      FAKE_CODEX_USAGE: '{"inputTokens":50000,"cachedInputTokens":40000,"outputTokens":900}',
      FAKE_CODEX_LIMITS: limits(17),
      CODEX_HOME: path.join(w.home, 'usage-codex'),
      CLAUDE_CONFIG_DIR: path.join(w.home, 'usage-config'),
    });
    const dataDir = path.join(w.home, 'usage');
    const runnerDir = path.join(w.home, 'usage-runner');
    await fs.mkdir(path.join(dataDir, 'laptop'), { recursive: true });
    await fs.mkdir(runnerDir);
    await fs.writeFile(path.join(dataDir, 'laptop', 'setup.json'), JSON.stringify({ choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Claude Code', 'Codex'] } }));
    const harnesses = [claudeHarness(path.join(bin, 'claude'), runnerDir), codexHarness(path.join(bin, 'codex'), runnerDir)];
    const room = new Room({ version: '1' });
    const file = path.join(w.home, 'usage.sock');
    const code = newPairingCode();
    const plugin = new Plugin({ bench: room.bench, runner: room, cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}` });
    await room.listen(file, plugin);
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%' OR key LIKE 'send:%'");
    let runner: { close: () => void } | undefined;
    try {
      const starting = plugin.start();
      runner = await connectRunner({ file, bench: new LocalBench(harnesses, undefined, runnerDir), version: '1' });
      const agent = await approve(w.alice, code, 'Metered');
      assert.equal(await starting, true);
      await w.alice.sync();
      const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.alice, [w.alice.id, agent.id], 'direct') })).id;
      await w.alice.sync();
      await plugin.client!.sync();
      const send = async (content: Parameters<typeof w.alice.send>[1]) => {
        await w.alice.send(direct, content);
        await Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)));
      };
      const began = Date.now();
      for (const harness of ['Codex', 'Claude Code', 'Claude Code']) await send({ text: 'canary-prompt', prompt: { kind: 'prompt', harness, sentAt: Date.now() } });
      await withEnv({ FAKE_CODEX_LIMITS: limits(18) }, () => send({ text: 'Settings', setup: { sentAt: Date.now() } }));
      const { plans, spent } = (await w.alice.sync()).findLast((m) => m.content?.setupState)!.content!.setupState!.usage!;
      assert.deepEqual(new Map(plans.map(({ harness, at, ...plan }) => (assert.ok(at >= began && at <= Date.now()), [harness, plan]))), new Map([['Codex', { limits: { session: 18 }, ends: { session: 1893456000 } }], ['Claude Code', { limits: { session: 42 }, ends: { session: 1893456000 } }]]), 'Codex says it anew as the settings open');
      const rows = [
        { harness: 'Claude Code', turns: 2, models: [{ model: 'claude-opus-5-5', tokens: { input: 2400, output: 1600, cacheRead: 82000, cacheWrite: 6000 }, usd: 1 }] },
        { harness: 'Codex', turns: 1, models: [{ model: 'gpt-5.5-codex', tokens: { input: 10000, output: 900, cacheRead: 40000, cacheWrite: 0 } }] },
      ];
      for (const span of [spent.week, spent.month]) assert.deepEqual(span.map(({ ms, ...row }) => (assert.ok(ms > 0), row)), rows);

      const kept = await Promise.all(['usage.jsonl', 'usage.json'].map((name) => fs.readFile(path.join(dataDir, 'laptop', name), 'utf8')));
      assert.equal(kept[0]!.trim().split('\n').length, 3);
      for (const word of ['canary', w.home, ...(await logLines<{ session?: string; thread?: string }>(process.env.FAKE_CLAUDE_LOG!)).map((l) => l.session!)]) assert.ok(!kept.join('').includes(word), word);
    } finally {
      runner?.close();
      await Promise.all(harnesses.map((h) => h.end?.()));
      room.close();
      restore();
    }
  });

  test('runs a card with Codex through the socket to a draft: the check, its plan as news, the runner commits what Codex leaves, and the keyholder pushes the bundle (D-151, R-129)', { timeout: 120_000 }, async (t) => {
    const dateIn = datesFromNow();
    const origin = path.join(w.home, 'codex-app.git');
    const project = path.join(w.home, 'codex-app');
    await sh('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    await sh('git', ['clone', '-q', origin, project]);
    await fs.writeFile(path.join(project, 'README.md'), '# App\n');
    await git(project, 'add', 'README.md');
    await git(project, 'commit', '-q', '-m', 'Start');
    await git(project, 'push', '-q', '-u', 'origin', 'main');
    await git(project, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    const bin = path.join(w.home, 'codex-bin');
    await fs.mkdir(bin);
    await fs.writeFile(path.join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
    for (const [name, fake] of Object.entries({ claude: FAKE_CLAUDE, codex: FAKE_CODEX, hermes: FAKE_HERMES, agy: FAKE_HERMES })) await fs.writeFile(path.join(bin, name), fake, { mode: 0o755 });
    const ghState = path.join(w.home, 'codex-gh.json');
    await fs.writeFile(ghState, JSON.stringify({ origin, pulls: [] }));
    await serveGh(ghState);
    const gitConfig = path.join(w.home, 'codex-gitconfig');
    await fs.writeFile(gitConfig, `[user]\n\tname = Alice\n\temail = alice@example.com\n[url "${origin}"]\n\tinsteadOf = https://github.com/acme/app.git\n`);
    const restore = setEnv({
      GIT_CONFIG_GLOBAL: gitConfig,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      FAKE_GH_STATE: ghState,
      FAKE_CODEX_LOG: path.join(w.home, 'codex-turns.log'),
      CODEX_HOME: path.join(w.home, 'codex-home'),
      FAKE_CLAUDE_LOG: path.join(w.home, 'images-claude.log'),
      CLAUDE_CONFIG_DIR: path.join(w.home, 'images-config'),
      GH_CONFIG_DIR: path.join(w.home, 'codex-gh'),
    });
    const dataDir = path.join(w.home, 'codex-keyholder');
    await fs.mkdir(path.join(dataDir, 'laptop'), { recursive: true });
    await fs.writeFile(path.join(dataDir, 'laptop', 'setup.json'), JSON.stringify({ choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Codex', 'Claude Code', 'Hermes', 'Antigravity'], groupOwn: true } }));
    const room = new Room({ version: '1', worktrees: path.join(w.home, 'worktrees') });
    const file = path.join(w.home, 'codex-room.sock');
    const code = newPairingCode();
    const plugin = new Plugin({ bench: room.bench, runner: room, cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}` });
    await room.listen(file, plugin);
    const runnerDir = path.join(w.home, 'codex-runner');
    const self = [process.execPath, '--import', fileURLToPath(import.meta.resolve('tsx')), fileURLToPath(new URL('../agent/index.ts', import.meta.url))];
    const harnesses = [
      codexHarness(path.join(bin, 'codex'), runnerDir),
      claudeHarness(path.join(bin, 'claude'), runnerDir),
      ...ACP_AGENTS.map((agent) => acpHarness({ agent, program: path.join(bin, agent.program), self, dataDir: runnerDir })),
    ];
    await fs.mkdir(runnerDir);
    let runner: { close: () => void } | undefined;
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%' OR key LIKE 'send:%'");
    try {
      const starting = plugin.start();
      runner = await connectRunner({ file, bench: new LocalBench(harnesses, undefined, runnerDir), version: '1' });
      const agent = await approve(w.alice, code, 'Codexer');
      assert.equal(await starting, true);
      await connect(dataDir, 'acme/app', project);
      await plugin.scan();
      await plugin.client!.sync();

      await w.alice.sync();
      const key = await newChatKey(w.alice, [w.alice.id, agent.id]);
      const app = await w.alice.request<CreateProjectResponse>('POST', '/projects', { name: 'Codex app', memberIds: [agent.id], key });
      const general = app.channel.id;
      await w.alice.sync();
      const board = { id: newKeyId(), conversationId: general };
      const section = newKeyId().slice(0, 11);
      const card = K7;
      const cards = { 'Claude Code': 'K-8', Hermes: 'K-9', Antigravity: 'K-10' };
      const others = Object.entries(cards).map(([harness, id], i) => ({ harness, id, section: newKeyId().slice(0, 11), pos: i + 2, text: card.replace('K-7', id) }));
      await w.alice.request('POST', '/docs', {
        ...board,
        revisions: [
          { section: 'title', envelope: await w.alice.sealDoc(board, 'title', { text: 'Roadmap', board: 'roadmap' }) },
          { section, envelope: await w.alice.sealDoc(board, section, { text: card, pos: 1 }) },
          ...(await Promise.all(others.map(async (c) => ({ section: c.section, envelope: await w.alice.sealDoc(board, c.section, { text: c.text, pos: c.pos }) })))),
        ],
      });
      const hash = await textHash(briefText(card, []));
      const checkIn = async () => Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)));
      const reports = async (request: number) =>
        (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.run?.kind !== 'request' && m.content?.run?.request === request).map((m) => [m.content!.run!.kind, m.content!.text]);
      const branches = async () => (await sh('git', ['--git-dir', origin, 'branch', '--format=%(refname:short)'])).stdout.trim();

      const plan = 'Fix the off-by-one in sum.js.';
      const check = JSON.stringify({ outcome: 'holds', note: '', sources: { files: ['sum.js'], decisions: [], cards: ['K-7'], pulls: [] }, plan });
      const done = JSON.stringify({ outcome: 'done', note: 'Sums add up now.', title: 'Fix sums', body: 'Sums were off by one.' });
      const request = await withEnv({ FAKE_CODEX_CHECK: check, FAKE_CODEX_FILE: 'sum.js', FAKE_CODEX_ANSWER: done }, async () => {
        const id = (await w.alice.send(general, { text: 'Run K-7 with Codex', run: { kind: 'request', card: 'K-7', title: 'Sums are off by one', docId: board.id, section, runtime: agent.id, sentAt: Date.now(), repo: 'acme/app', hash, harness: 'Codex' } })).id;
        await checkIn();
        return id;
      });
      const branch = 'agent/k-7-sums-are-off-by-one';
      assert.deepEqual(await reports(request), [
        ['claimed', 'I am on K-7: Sums are off by one'],
        ['note', `K-7 holds. My plan:\n\n${plan}\n\nI start now. Stop me to change it.`],
        ['done', `I finished K-7 on ${branch} (acme/app#1). Sums add up now.`],
      ]);
      assert.equal(await branches(), `${branch}\nmain`);
      assert.deepEqual((await sh('git', ['--git-dir', origin, 'log', '--format=%s', `main..${branch}`])).stdout.trim().split('\n'), ['Fix sums', 'chore: Claim K-7']);
      assert.equal((await sh('git', ['--git-dir', origin, 'show', `${branch}:sum.js`])).stdout, 'done\n');
      const { pulls } = JSON.parse(await fs.readFile(ghState, 'utf8'));
      assert.deepEqual(pulls, [{ head: branch, base: 'main', draft: true, title: 'K-7: Sums are off by one', body: `Claims K-7. Checked ${dateIn(pulls[0].body)}: Code: sum.js. Cards: K-7.`, edited: { title: 'Fix sums', body: 'Sums were off by one.' } }]);

      await t.test('an image sent mid-turn reaches its owner from Claude Code and an ACP agent, in a chat and from a card run, with no question, and the turn goes on (R-129)', { timeout: 120_000 }, async () => {
        SANDBOX.on = false;
        const own = await newChatKey(w.alice, [w.alice.id, agent.id], 'direct');
        const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: own })).id;
        await w.alice.sync();
        const chart = path.join(w.home, 'chart.png');
        const away = path.resolve('/usr/away.png');
        await fs.copyFile(new URL('../client/public/icons/badge-72.png', import.meta.url), chart);
        const seen = path.join(w.home, 'images.log');
        const turn = async (chat: number, content: Parameters<typeof w.alice.send>[1], answer: object) => {
          await fs.rm(seen, { force: true });
          await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
          const { id } = await w.alice.send(chat, content);
          const form = JSON.stringify(answer);
          await withEnv({ FAKE_IMAGES: JSON.stringify([{ path: chart, caption: 'Sales' }, { path: away, caption: 'Away' }]), FAKE_IMAGES_LOG: seen, FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_SAYS: '["I sent it."]', FAKE_CLAUDE_CHECK: check, FAKE_CHECK: check, FAKE_CLAUDE_ANSWER: form, FAKE_ANSWER: form }, checkIn);
          const heard = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.kind === 'message' && m.content);
          const said = heard.map(({ conversationId, content }) => [conversationId === direct ? 'direct' : 'elsewhere', content!.permit ? 'permit' : content!.file ? 'image' : (content!.run ?? content!.prompt)?.kind, content!.text]);
          return { id, said, replies: await logLines(seen) };
        };
        const ask = (harness: string, extra: Partial<Extract<PromptDTO, { kind: 'prompt' }>> = {}) => ({ text: 'Show me the sales.', prompt: { kind: 'prompt' as const, harness, asks: true as const, sentAt: Date.now(), ...extra } });
        const reply = 'Sales went up.\n\nJune was best.';
        try {
          for (const [harness, extra] of [['Claude Code', {}], ['Claude Code', { mode: 'plan' }], ['Hermes', {}]] as const) {
            const { said, replies } = await turn(direct, ask(harness, extra), { reply });
            assert.deepEqual(replies, [SHOT.sent, SHOT.outside], harness);
            assert.deepEqual(said, [['direct', 'image', '📷 Sales'], ['direct', 'answer', reply]], harness);
          }
          const group = (await w.alice.request<{ id: number }>('POST', '/conversations/group', { title: 'Team', memberIds: [agent.id], key: await newChatKey(w.alice, [w.alice.id, agent.id]) })).id;
          await w.alice.sync();
          const mention = await turn(group, ask('Claude Code', { agent: agent.id }), { reply });
          assert.deepEqual([mention.replies, mention.said], [[SHOT.ended, SHOT.outside], [['elsewhere', 'answer', reply]]], 'a mention in a group');

          const { mcpServers } = (await logLines<{ mcp: any }>(path.join(w.home, 'images-claude.log'))).at(-1)!.mcp;
          const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_image', arguments: { path: chart, caption: 'Sales' } } };
          const late = await (await fetch(mcpServers.webchat.url, { method: 'POST', headers: { ...mcpServers.webchat.headers, 'content-type': 'application/json' }, body: JSON.stringify(call) })).json() as { result: { content: Array<{ text: string }> } };
          assert.equal(late.result.content[0]!.text, SHOT.ended, 'a turn Claude Code starts on its own has nobody waiting');

          for (const { harness, id: item, section: at, text } of others.slice(0, 2)) {
            const run = { kind: 'request' as const, card: item, title: 'Sums are off by one', docId: board.id, section: at, runtime: agent.id, sentAt: Date.now(), repo: 'acme/app', hash: await textHash(briefText(text, [])), harness, asks: true as const };
            const { said, replies } = await turn(direct, { text: `Run ${item}`, run }, { outcome: 'failed', note: 'The sums need a decision.' });
            assert.deepEqual(replies, [SHOT.sent, SHOT.outside], harness);
            assert.deepEqual(said.map(([where, kind]) => [where, kind]), [['direct', 'claimed'], ['direct', 'note'], ['direct', 'image'], ['direct', 'failed']], `${harness}: ${JSON.stringify(said)}`);
          }
        } finally {
          SANDBOX.on = true;
        }
      });

      await t.test("Antigravity's question waits for its owner in a chat and in a card's own thread, and a pick, a skip and Stop each close it (R-132)", { timeout: 120_000 }, async () => {
        SANDBOX.on = false;
        const direct = [...w.alice.conversations.values()].find((c) => c.type === 'direct' && c.members.some((m) => m.userId === agent.id))!.id;
        const seen = path.join(w.home, 'questions.log');
        const options = ['Small', 'Medium, with ice'];
        const question = JSON.stringify(askQuestion(['Which size?', options]));
        const heard = async () => (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.conversationId === direct && m.content);
        const turn = async (content: Parameters<typeof w.alice.send>[1], act: (asked: { to: string; seen: string }, root: string) => Parameters<typeof w.alice.send>[1], form: object) => {
          await fs.rm(seen, { force: true });
          await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
          const { id, clientId } = await w.alice.send(direct, content);
          await withEnv({ FAKE_QUESTION: question, FAKE_IMAGES_LOG: seen, FAKE_CHECK: check, FAKE_ANSWER: JSON.stringify(form) }, async () => {
            const turns = [checkIn()];
            let asked: Awaited<ReturnType<typeof heard>>[number] | undefined;
            await waitFor('the question', async () => !!(asked ??= (await heard()).find((m) => m.content!.permit?.kind === 'question')));
            const permit = asked!.content!.permit as Extract<PermitDTO, { kind: 'question' }>;
            assert.deepEqual([permit.questions, permit.to, permit.request], [[{ header: '', question: 'Which size?', options: options.map((label) => ({ label, description: '' })) }], ...('run' in content ? [undefined, id] : [clientId, undefined])]);
            await w.alice.send(direct, act({ to: asked!.clientId!, seen: await permitHash(permit) }, clientId!));
            turns.push(checkIn());
            await Promise.all(turns);
          });
          const lines: Awaited<ReturnType<typeof heard>> = [];
          await waitFor('the line that closes the question', async () => (lines.push(...(await heard())), lines.some((m) => m.content!.permit?.kind === 'settled')));
          const said = lines.map(({ content }) => [content!.permit?.kind === 'settled' ? content!.permit.outcome : (content!.run ?? content!.prompt)!.kind, content!.text]).sort();
          return { said, told: (await fs.readFile(seen, 'utf8').catch(() => 'null')).trim() };
        };
        const ask = () => ({ text: 'Order a drink.', prompt: { kind: 'prompt' as const, harness: 'Antigravity', asks: true as const, sentAt: Date.now() } });
        const answer = (decision: 'once' | 'deny', answers?: string[]) => (asked: { to: string; seen: string }) => ({ text: 'Answer', permit: { kind: 'answer' as const, ...asked, decision, ...(answers && { answers }), sentAt: Date.now() } });
        const pick = answer('once', ['Medium, with ice']);
        const told = JSON.stringify({ action: 'accept', content: { q1_other: 'Medium, with ice' } });
        const reply = { reply: 'I ordered it.' };
        try {
          assert.deepEqual(await turn(ask(), pick, reply), { said: [['allowed', 'Allowed.'], ['answer', reply.reply]], told });
          assert.deepEqual(await turn(ask(), answer('deny'), reply), { said: [['answer', reply.reply], ['denied', 'Denied.']], told: '{"action":"decline"}' });
          const stop = (_: object, to: string) => ({ text: 'Stop', prompt: { kind: 'cancel' as const, to, sentAt: Date.now() } });
          assert.deepEqual(await turn(ask(), stop, reply), { said: [['failed', 'I stopped, as you asked.'], ['stopped', 'Stopped.']], told: '{"action":"cancel"}' });
          const drink = others[2]!;
          const run = { kind: 'request' as const, card: drink.id, title: 'Sums are off by one', docId: board.id, section: drink.section, runtime: agent.id, sentAt: Date.now(), repo: 'acme/app', hash: await textHash(briefText(drink.text, [])), harness: drink.harness, asks: true as const };
          assert.deepEqual(await turn({ text: 'Run K-10', run }, pick, { outcome: 'failed', note: 'No drinks left.' }), { said: [['allowed', 'Allowed.'], ['failed', 'I could not run K-10: No drinks left.']], told });
        } finally {
          SANDBOX.on = true;
        }
      });
    } finally {
      runner?.close();
      await Promise.all(harnesses.map((h) => h.end?.()));
      room.close();
      restore();
    }
  });
}
