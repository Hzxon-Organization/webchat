import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterEach, before, beforeEach, describe, test } from 'node:test';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { acpAbout, acpHarness, acpSteps } from '../agent/acp.ts';
import { ACP_AGENTS, type AcpAgent } from '../agent/acp-agents.ts';
import { fits, listenForAnswers, NoForm } from '../agent/answer.ts';
import { openFolder } from '../agent/folder.ts';
import { doingOf, SANDBOX } from '../agent/harness.ts';
import { IMAGE_TOOL, Permits, SHOT } from '../agent/permits.ts';
import { Peer } from '../agent/rpc.ts';
import { OUTSIDE } from '../agent/rulebook.ts';
import { Quiet } from '../agent/runner.ts';
import { permitHash } from '../shared/e2ee.ts';
import { acpRow, harnessFinder, SUPPORTED, supported, supportedList } from '../agent/harnesses.ts';
import type { AgentClient, OpenedMessage } from '../agent/client.ts';
import type { Ask, Harness, Reply, Turn } from '../agent/harness.ts';
import { askQuestion } from './agentHelpers.ts';
import { logLines } from './fakes.ts';
import { HARNESS_WARNING, LIMITS, type PermitDTO, type SessionAboutDTO, type SessionEventDTO } from '../shared/types.ts';

const FAKE_ACP = String.raw`#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import readline from 'node:readline';
if (process.argv[2] === '--version') {
  console.log('fake-acp ' + (process.env.FAKE_ACP_VERSION ?? '0.3.1'));
  process.exit(0);
}
const env = process.env;
const log = (entry) => fs.appendFileSync(env.FAKE_ACP_LOG, JSON.stringify(entry) + '\n');
const out = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
log({ start: { argv: process.argv.slice(2), env, pid: process.pid } });
if (env.FAKE_ACP_PIDFILE) fs.writeFileSync(env.FAKE_ACP_PIDFILE, String(process.pid));
const OPTIONS = [
  { optionId: 'aa', name: 'Always', kind: 'allow_always' },
  { optionId: 'ao', name: 'Once', kind: 'allow_once' },
  { optionId: 'ra', name: 'Never', kind: 'reject_always' },
  { optionId: 'ro', name: 'No', kind: 'reject_once' },
];
let next = 1;
const waiting = new Map();
const ask = (method, params) => new Promise((resolve) => (waiting.set(next, resolve), out({ id: next++, method, params })));
let server;
let mcpNext = 1;
const mcpWaiting = new Map();
const mcp = (method, params) => new Promise((resolve) => (mcpWaiting.set(mcpNext, resolve), server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: mcpNext++, method, params }) + '\n')));
process.on('exit', () => server?.kill());
async function startMcp(config) {
  server?.kill();
  log({ mcp: config });
  server = spawn(config.command, config.args, { env: { ...process.env, ...Object.fromEntries(config.env.map((e) => [e.name, e.value])) } });
  readline.createInterface({ input: server.stdout }).on('line', (line) => {
    const m = JSON.parse(line);
    if (m.id !== undefined) mcpWaiting.get(m.id)?.(m);
    else log({ mcpNote: m.method });
  });
  await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake', version: '1' } });
}
let prompts = 0;
let current;
// Config options as Antigravity lists them, when FAKE_ACP_CONFIG is set.
const LEVELS = { 'gemini-4': ['low', 'medium', 'high', 'xhigh'], 'claude-opus-5-5': ['low', 'medium', 'high'], 'gemini-pro-orchestrator': undefined };
const byModel = (model) => [
  { id: 'model', category: 'model', currentValue: model, options: Object.keys(LEVELS).map((value) => ({ value, name: value })) },
  ...(LEVELS[model] ? [{ id: 'thought_level', category: 'thought_level', currentValue: 'high', options: LEVELS[model].map((value) => ({ value, name: value })) }] : []),
];
let config = env.FAKE_ACP_CONFIG === 'by-model'
  ? byModel(env.FAKE_ACP_DEFAULT_MODEL || 'gemini-4')
  : env.FAKE_ACP_CONFIG === 'grouped'
  ? [
      { id: 'model', category: 'model', currentValue: 'gemini-4', options: [{ group: 'gemini', name: 'Gemini', options: [{ value: 'gemini-4', name: 'Gemini 4' }, { value: 'gemini-5', name: 'Gemini 5' }] }] },
      { id: 'thought_level', category: 'thought_level', currentValue: 'high', options: [{ group: 'levels', name: 'Levels', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] }] },
      { id: 'mode', category: 'mode', currentValue: 'default', options: [{ group: 'modes', name: 'Modes', options: [{ value: 'default', name: 'Default' }, { value: 'accept-edits', name: 'Accept Edits' }] }] },
    ]
  : env.FAKE_ACP_CONFIG && [
      { id: 'model', category: 'model', currentValue: 'gemini-4', options: [{ value: 'gemini-4', name: 'Gemini 4' }] },
      { id: 'thought_level', category: 'thought_level', currentValue: 'high', options: ['low', 'high'].map((value) => ({ value, name: value })) },
      { id: 'mode', category: 'mode', currentValue: 'default', options: ['default', 'accept-edits', 'auto', 'plan'].map((value) => ({ value, name: value })) },
    ];
let authed = false;
async function prompt(params) {
  const n = prompts++;
  log({ prompt: params.prompt[0].text, n });
  if (env.FAKE_ACP_CONFIG_DRIFT && n === 0) {
    config = [
      { id: 'model', category: 'model', currentValue: 'gemini-4', options: [{ group: 'gemini', name: 'Gemini', options: [{ value: 'gemini-4', name: 'Gemini 4' }, { value: 'gemini-5', name: 'Gemini 5' }, { value: 'gemini-6', name: 'Gemini 6' }] }] },
      { id: 'thought_level', category: 'thought_level', currentValue: 'high', options: [{ group: 'levels', name: 'Levels', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] }] },
      { id: 'mode', category: 'mode', currentValue: 'default', options: [{ group: 'modes', name: 'Modes', options: [{ value: 'default', name: 'Default' }, { value: 'accept-edits', name: 'Accept Edits' }] }] },
    ];
    out({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'config_option_update', configOptions: config } } });
  }
  if (env.FAKE_ACP_DRIFT_MODEL && n === 0) {
    config = byModel(env.FAKE_ACP_DRIFT_MODEL);
    out({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'config_option_update', configOptions: config } } });
  }
  // Its reasoning, in two chunks, before anything else, as Antigravity streams it.
  if (env.FAKE_ACP_THOUGHT) [env.FAKE_ACP_THOUGHT.slice(0, 7), env.FAKE_ACP_THOUGHT.slice(7)].forEach((text) => out({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } } } }));
  if (env.FAKE_ACP_NOTE) out({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'read', title: 'Reading secrets', locations: [{ path: 'sum.js' }] } } });
  if (env.FAKE_ACP_CALLS) for (const update of JSON.parse(env.FAKE_ACP_CALLS)) out({ method: 'session/update', params: { sessionId: 'acp-1', update } });
  // Two chunks of one message, as an agent streams it.
  const chunk = (text) => out({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'agent_message_chunk', ...(!env.FAKE_ACP_NO_MSG_ID && { messageId: 'm' + n }), content: { type: 'text', text } } } });
  if (env.FAKE_ACP_TEXT) [env.FAKE_ACP_TEXT.slice(0, 7), env.FAKE_ACP_TEXT.slice(7)].forEach(chunk);
  (JSON.parse(env.FAKE_ACP_SAYS ?? '[]')[n] ?? []).forEach((text, i) => {
    if (i) out({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'tool_call', toolCallId: 's' + i, kind: 'read', title: 'sum.js' } } });
    [text.slice(0, 7), text.slice(7)].forEach(chunk);
  });
  if (env.FAKE_ACP_BARE) process.stdout.write('null\n' + JSON.stringify({ jsonrpc: '2.0', method: 'session/update' }) + '\n');
  if (env.FAKE_ACP_MALFORMED) {
    for (const update of [
      { sessionUpdate: 'plan', entries: [null, { content: 123, status: 'completed' }] },
      { sessionUpdate: 'tool_call', kind: 'read', title: 99, locations: [{ path: 123 }] },
      { sessionUpdate: 'tool_call_update', status: 'completed', content: [null, { type: 'diff', path: 7 }, { type: 'diff', path: 'a.js', oldText: 1, newText: null }] },
      { sessionUpdate: 'agent_message_chunk', content: null },
      { sessionUpdate: 'agent_message_chunk', content: { text: 123 } },
    ]) out({ method: 'session/update', params: { sessionId: 'acp-1', update } });
  }
  const questions = (async () => {
    for (const item of JSON.parse(env.FAKE_ACP_ASK ?? '[]')) {
      const reply = await ask('session/request_permission', { sessionId: 'acp-1', toolCall: item.toolCall, options: item.options ?? OPTIONS });
      log({ permission: item.toolCall.title, answer: reply.result });
    }
    for (const params of JSON.parse(env.FAKE_ACP_ELICIT ?? '[]')) {
      const { result, error } = await ask('elicitation/create', { sessionId: 'acp-1', toolCallId: 'q', ...params });
      log({ question: result ?? error.code });
    }
  })();
  if (!env.FAKE_ACP_ASIDE) await questions;
  if (env.FAKE_ACP_FS) for (const method of ['fs/read_text_file', 'terminal/create']) log({ refused: method, code: (await ask(method, { sessionId: 'acp-1' })).error?.code });
  if (env.FAKE_ACP_MCP_BAD) {
    const badTool = await mcp('tools/call', { name: 'nope', arguments: {} });
    const badMethod = await mcp('resources/list', {});
    log({ mcpErrors: [badTool.error?.code, badMethod.error?.code] });
  }
  if (env.FAKE_ACP_OMIT_ARGS) {
    const reply = (await mcp('tools/call', { name: 'submit_answer' })).result;
    log({ call: 'omitted', isError: reply.isError ?? false, text: reply.content[0].text });
  }
  for (const call of JSON.parse(env.FAKE_ACP_TOOLS ?? '[]')) log({ tool: call.name, text: (await mcp('tools/call', call)).result.content[0].text });
  if (env.FAKE_ACP_HANG) return new Promise(() => {});
  const calls = JSON.parse(env.FAKE_ACP_ANSWERS ?? '[[{"reply":"It adds."}]]')[n] ?? [];
  if (calls.length) log({ tools: (await mcp('tools/list', {})).result.tools });
  for (const args of calls) {
    const reply = (await mcp('tools/call', { name: 'submit_answer', arguments: args })).result;
    log({ call: args, isError: reply.isError ?? false, text: reply.content[0].text });
  }
  if (env.FAKE_ACP_AFTER_ANSWER) {
    out({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'agent_message_chunk', messageId: 'late', content: { type: 'text', text: 'extra chatter' } } } });
    out({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'extra thought' } } } });
    out({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'tool_call', toolCallId: 'late', kind: 'read', title: 'Late', locations: [{ path: 'late.js' }] } } });
    await new Promise((r) => setTimeout(r, 40));
  }
  if (env.FAKE_ACP_SLOW_END) return new Promise(() => {});
  await questions;
  return 'end_turn';
}
readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.method === undefined) return waiting.get(m.id)?.(m);
  log({ in: m.method, params: m.params });
  const reply = (result) => out({ id: m.id, result });
  switch (m.method) {
    case 'initialize':
      if (env.FAKE_ACP_CRASH) (console.error('boom: no key'), process.exit(3));
      if (env.FAKE_ACP_HANG_INIT) return;
      return reply({
        protocolVersion: Number(env.FAKE_ACP_PROTOCOL ?? 1),
        agentCapabilities: { loadSession: !!env.FAKE_ACP_LOAD, sessionCapabilities: env.FAKE_ACP_RESUME ? { resume: {} } : {} },
        authMethods: env.FAKE_ACP_SIGNIN ? [{ id: 'key', name: 'Key', ...(env.FAKE_ACP_SIGNIN === 'terminal' && { type: 'terminal' }) }] : [],
      });
    case 'authenticate':
      authed = true;
      return reply({});
    case 'session/new':
    case 'session/resume':
    case 'session/load':
      if (env.FAKE_ACP_SIGNIN && !authed) return out({ id: m.id, error: { code: -32000, message: 'Authentication required' } });
      if (env.FAKE_ACP_FORGOT && m.method !== 'session/new') return out({ id: m.id, error: { code: -32002, message: 'No such session' } });
      if (m.params.mcpServers[0]) await startMcp(m.params.mcpServers[0]);
      if (env.FAKE_ACP_LIST_EARLY) log({ earlyTools: (await mcp('tools/list', {})).result.tools });
      if (m.method === 'session/load') out({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'tool_call', kind: 'read', title: 'Replayed', locations: [{ path: process.cwd() + '/old.js' }] } } });
      return reply({ ...(m.method === 'session/new' && !env.FAKE_ACP_NO_SESSION_ID && { sessionId: 'acp-1' }), ...(config && { configOptions: config }) });
    case 'session/set_config_option':
      if (env.FAKE_ACP_HANG_CONFIG) return;
      if (env.FAKE_ACP_CONFIG === 'by-model' && m.params.configId === 'model') config = byModel(m.params.value);
      else config.find((o) => o.id === m.params.configId).currentValue = m.params.value;
      return reply({ configOptions: config });
    case 'session/prompt': {
      current = m.id;
      const stop = await prompt(m.params);
      current = undefined;
      return reply({ stopReason: stop });
    }
    case 'session/cancel':
      if (env.FAKE_ACP_CANCEL_ENDS && current !== undefined) out({ id: current, result: { stopReason: 'cancelled' } });
  }
}).on('close', () => process.exit(0));
`;

const UNSENT = 'WebChat cannot show what this call sends. An allow holds for this call alone.';
const REPLY = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
const CHECK = { type: 'object', properties: { outcome: { type: 'string', enum: ['holds', 'stale'] } }, required: ['outcome'] };
const tsx = fileURLToPath(import.meta.resolve('tsx'));
const SELF = [process.execPath, '--import', tsx, fileURLToPath(new URL('../agent/index.ts', import.meta.url))];

const FAKE: AcpAgent = {
  id: 'fake',
  name: 'Fake',
  program: 'fake-acp',
  args: ['--acp'],
  isolation: { args: ['--no-user-config'], env: { FAKE_ISOLATED: '1' }, checked: '2026-11-13: fake-acp --help lists --no-user-config' },
  min: '0.2.0',
  login: ['FAKE_LOGIN_TOKEN'],
  checked: '2026-11-13: fake-acp --version printed fake-acp 0.3.1',
};

const LISTING: AcpAgent = { ...FAKE, listing: { args: ['--settings', '{data}'], env: { FAKE_NO_UPDATE: '1' }, checked: '2026-12-23: fake-acp --settings <folder> listed its models' } };

const BOT: AcpAgent = {
  ...FAKE,
  bot: {
    args: ['--home', '{data}'],
    env: { FAKE_ACP_LOG: '{data}/log.jsonl', FAKE_ACP_PIDFILE: '{data}/pid' },
    search: 'web_search',
    lasts: true,
    prepare: async ({ gate, web }) => ({ files: { 'config/settings.json': JSON.stringify({ gate, web }) } }),
    min: '0.3.0',
    checked: '2026-12-25: fake-acp --home <folder> read its settings there',
  },
};

const ANTIGRAVITY = ACP_AGENTS.find((a) => a.id === 'antigravity')!;

function entryProblem(agent: AcpAgent, others: AcpAgent[] = []) {
  if (!/^[a-z0-9-]+$/.test(agent.id)) return 'its id is not lower case letters, digits and dashes';
  if (['claude', 'codex'].includes(agent.id) || ['claude code', 'codex'].includes(agent.name.toLowerCase())) return 'it takes a built-in adapter\'s name';
  if (others.some((o) => o.id === agent.id || o.name === agent.name)) return 'its id or name is taken';
  if (!/^[a-z][a-z0-9._-]*$/.test(agent.program) || ['npx', 'uvx', 'bunx', 'pipx', 'sh', 'bash', 'zsh', 'env', 'node', 'python', 'python3'].includes(agent.program)) return 'its program is a path or a launcher';
  if (!/^\d+(\.\d+)*$/.test(agent.min)) return 'its minimum version is no version';
  if (!/^\d{4}-\d\d-\d\d: \S/.test(agent.checked)) return 'it has no dated check';
  if (agent.listing && !/^\d{4}-\d\d-\d\d: \S/.test(agent.listing.checked)) return 'its listing has no dated check';
  if (agent.bot && !/^\d{4}-\d\d-\d\d: \S/.test(agent.bot.checked)) return 'its bots have no dated check';
  const { isolation } = agent;
  if (!isolation) return HARNESS_WARNING[agent.name] ? undefined : 'it has no isolation and no warning for the owner';
  if (!isolation.args?.length && !Object.keys(isolation.env ?? {}).length) return 'it has no flag or variable that skips the owner\'s settings and MCP servers';
  if (!/^\d{4}-\d\d-\d\d: \S/.test(isolation.checked)) return 'its isolation has no dated check';
}

describe('the ACP adapter', () => {
  let root: string;
  let work: string;
  let data: string;
  let program: string;
  let logFile: string;
  let pidFile: string;
  const saved = { ...process.env };
  const made: Harness[] = [];

  before(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-acp-')));
    program = path.join(root, 'bin', 'fake-acp');
    await fs.mkdir(path.dirname(program));
    await fs.writeFile(program, FAKE_ACP, { mode: 0o755 });
  });

  beforeEach(async () => {
    work = path.join(root, `work-${randomUUID()}`);
    data = path.join(root, `data-${randomUUID()}`);
    await Promise.all([work, data].map((dir) => fs.mkdir(dir)));
    [logFile, pidFile] = [path.join(data, 'log.jsonl'), path.join(data, 'pid')];
    Object.assign(process.env, { FAKE_ACP_LOG: logFile, FAKE_ACP_PIDFILE: pidFile });
  });

  afterEach(async () => {
    await Promise.all(made.splice(0).map((harness) => harness.end?.()));
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });

  const adapter = (timing: Parameters<typeof acpHarness>[0]['timing'] = {}, agent = FAKE) => {
    const harness = acpHarness({ agent, program, self: SELF, dataDir: data, timing });
    made.push(harness);
    return harness;
  };
  const turn = (over: Partial<Turn> = {}): Turn => ({ cwd: work, session: 's1', resume: false, message: 'What does sum.js do?', schema: REPLY, setup: {}, signal: new AbortController().signal, ...over });
  const log = () => logLines<Record<string, any>>(logFile);
  const logged = async (key: string) => (await log()).filter((entry) => key in entry);
  const alive = async () => {
    try {
      process.kill(Number(await fs.readFile(pidFile, 'utf8')), 0);
      return true;
    } catch {
      return false;
    }
  };
  const gone = async () => {
    for (let i = 0; i < 100 && (await alive()); i++) await sleep(50);
    return !(await alive());
  };

  test("a read of the stand-in's log while its last line is half written gives the whole lines before it (K-189)", async () => {
    await fs.writeFile(logFile, '{"start":{}}\n{"prompt":"What do');
    assert.deepEqual(await log(), [{ start: {} }]);
    await fs.appendFile(logFile, 'es it do?"}\n');
    assert.deepEqual(await log(), [{ start: {} }, { prompt: 'What does it do?' }]);
  });

  test("the session's details read the agent's plan, finished diffs, model, context and commands (R-072)", () => {
    const steps = (update: Parameters<typeof acpSteps>[0]) => acpSteps(update, '/w', new Map()).map(({ at: _, ...s }) => s);
    assert.deepEqual(steps({ sessionUpdate: 'plan', entries: [{ content: 'Read', status: 'completed' }, { content: 'Fix', status: 'in_progress' }, { content: 'Test', status: 'pending' }] }), [{ kind: 'plan', title: 'Plan', detail: '[x] Read\n[~] Fix\n[ ] Test' }]);
    const diff = { type: 'diff', path: '/w/src/a.ts', oldText: 'a', newText: 'b' };
    assert.deepEqual(steps({ sessionUpdate: 'tool_call_update', status: 'completed', content: [{ type: 'content' }, diff] }), [{ kind: 'edit', title: 'src/a.ts', detail: '- a\n+ b' }]);
    assert.deepEqual(steps({ sessionUpdate: 'tool_call', status: 'in_progress', content: [diff] }), [], 'only a finished call changed the file');
    assert.deepEqual(steps({ sessionUpdate: 'tool_call', kind: 'read', title: 'File sum.js', status: 'in_progress', locations: [{ path: 'src/sum.js' }] }), [{ kind: 'read', title: 'src/sum.js' }]);
    for (const title of ['Run mcp_webchat_submit_answer', 'mcp__webchat__submit_answer', 'submit_answer']) assert.deepEqual(steps({ sessionUpdate: 'tool_call', kind: 'other', title }), [], title);
    assert.deepEqual(acpAbout({ sessionUpdate: 'usage_update', used: 5300 }), { context: 5300 });
    assert.deepEqual(acpAbout({ sessionUpdate: 'config_option_update', configOptions: [{ category: 'mode', currentValue: 'auto', options: [{ value: 'default', name: 'Default' }, { value: 'auto', name: 'Auto' }] }, { category: 'model', currentValue: 'gemini-3-pro' }] }), { model: 'gemini-3-pro', mode: 'Auto' }, 'its mode by the name the agent gives it');
    assert.deepEqual(acpAbout({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'review' }, {}] }), { commands: ['review'] });
    assert.equal(acpAbout({ sessionUpdate: 'agent_message_chunk' }), undefined);
  });

  test('a peer whose input breaks throws nothing: on Linux a child that exits resets its pipe', async () => {
    const input = new PassThrough();
    new Peer({ input, output: new PassThrough() });
    input.destroy(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }));
    await sleep(10);
  });

  test('fits reads the keywords the plugin\'s schemas use', () => {
    const schema = { type: 'object', properties: { outcome: { type: 'string', enum: ['done', 'failed'] }, drafts: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] } }, ok: { type: 'boolean' } }, required: ['outcome'] };
    assert.equal(fits(schema, { outcome: 'done', drafts: [{ n: 1 }], ok: true }), undefined);
    assert.equal(fits(schema, { outcome: 'done', extra: 1 }), undefined);
    assert.equal(fits(schema, {}), 'the answer.outcome: required');
    assert.equal(fits(schema, { outcome: 'later' }), 'the answer.outcome: expected one of "done", "failed"');
    assert.equal(fits(schema, { outcome: 'done', drafts: [{ n: 1.5 }] }), 'the answer.drafts[0].n: expected an integer');
    assert.equal(fits(schema, { outcome: 'done', drafts: {} }), 'the answer.drafts: expected an array');
    assert.equal(fits(schema, { outcome: 'done', ok: 'yes' }), 'the answer.ok: expected a boolean');
    assert.equal(fits(schema, [1]), 'the answer: expected an object');
  });

  test('the answer socket stays short enough for macOS, and serves nobody without the token', async () => {
    const listener = await listenForAnswers();
    try {
      const address = listener.env[0].value;
      if (process.platform !== 'win32') assert.ok(address.length < 104, address);
      const socket = net.connect(address);
      const lines = readline.createInterface({ input: socket })[Symbol.asyncIterator]();
      socket.write(`${JSON.stringify({ token: 'wrong', id: 1, op: 'schema' })}\n`);
      assert.deepEqual(JSON.parse((await lines.next()).value as string), { id: 1, error: 'No.' });
      socket.write(`${JSON.stringify({ token: listener.env[1].value, id: 2, op: 'schema' })}\n`);
      assert.deepEqual(JSON.parse((await lines.next()).value as string), { id: 2, schema: { type: 'object' }, tools: [IMAGE_TOOL] });
      socket.destroy();
    } finally {
      await listener.close();
    }
  });

  test('a line on the answer socket that is no call is dropped or refused, and the socket goes on serving', async () => {
    const listener = await listenForAnswers();
    try {
      const socket = net.connect(listener.env[0].value);
      const lines = readline.createInterface({ input: socket })[Symbol.asyncIterator]();
      socket.write(`x\nnull\n${JSON.stringify({ token: listener.env[1].value, id: 1, op: 'schema' })}\n`);
      assert.deepEqual(JSON.parse((await lines.next()).value as string), { error: 'No.' });
      assert.deepEqual(JSON.parse((await lines.next()).value as string), { id: 1, schema: { type: 'object' }, tools: [IMAGE_TOOL] });
      socket.destroy();
    } finally {
      await listener.close();
    }
  });

  test('a line that is no message, or an update with no params, is dropped, and the turn goes on', async () => {
    process.env.FAKE_ACP_BARE = '1';
    assert.deepEqual(await adapter().turn(turn()), { reply: 'It adds.' });
  });

  test('a turn answers through submit_answer, with the message on the protocol and in no argument or variable', async () => {
    process.env.FAKE_ACP_NOTE = '1';
    process.env.GH_TOKEN = 'canary-gh';
    const progress: string[] = [];
    const answer = await adapter().turn(turn({ progress: (sentence) => progress.push(sentence) }));
    assert.deepEqual(answer, { reply: 'It adds.' });
    const entries = await log();
    const one = (match: (e: Record<string, any>) => unknown) => entries.find(match)!;
    const start = one((e) => e.start).start;
    assert.deepEqual(start.argv, ['--acp', '--no-user-config']);
    assert.equal(start.env.FAKE_ISOLATED, '1');
    const init = one((e) => e.in === 'initialize').params;
    assert.deepEqual([init.protocolVersion, init.clientCapabilities], [1, { fs: { readTextFile: false, writeTextFile: false }, terminal: false }]);
    const create = one((e) => e.in === 'session/new').params;
    assert.equal(create.cwd, work);
    assert.equal(create.mcpServers.length, 1);
    const [mcp] = create.mcpServers;
    assert.deepEqual([mcp.name, mcp.command, mcp.args.at(-1)], ['webchat', process.execPath, 'answer']);
    assert.ok(Array.isArray(mcp.env));
    assert.deepEqual(one((e) => e.tools).tools[0].inputSchema, REPLY);
    const prompt = one((e) => 'prompt' in e).prompt as string;
    assert.ok(prompt.includes('What does sum.js do?') && prompt.includes('submit_answer'));
    const everywhere = JSON.stringify([start.argv, start.env, mcp.args, mcp.env]);
    assert.ok(!everywhere.includes('What does sum.js do?') && !everywhere.includes('canary-gh'));
    assert.deepEqual(progress, ['Reading sum.js']);
  });

  test('a slash command stays at the start of the ACP prompt, before the submit_answer brief', async () => {
    process.env.FAKE_ACP_ANSWERS = JSON.stringify([[{ reply: 'Started.' }]]);
    const harness = adapter();
    assert.deepEqual(await harness.turn(turn({ own: true, message: '/swarm Read ORCHESTRATE.md\n\nContext.' })), { reply: 'Started.' });
    const prompt = (await logged('prompt'))[0]!.prompt as string;
    assert.ok(prompt.startsWith('/swarm Read ORCHESTRATE.md\n\nContext.\n\nEnd this turn by calling the submit_answer tool'));
    await harness.end!('s1');
  });

  test('a session keeps one process for its turns, and serves each turn\'s own schema', async () => {
    process.env.FAKE_ACP_ANSWERS = JSON.stringify([[{ reply: 'First.' }], [{ outcome: 'holds' }]]);
    const harness = adapter();
    assert.deepEqual(await harness.turn(turn()), { reply: 'First.' });
    assert.deepEqual(await harness.turn(turn({ resume: true, schema: CHECK, message: 'Check the card.' })), { outcome: 'holds' });
    const entries = await log();
    assert.equal(entries.filter((e) => e.start).length, 1);
    assert.equal(entries.filter((e) => e.in === 'initialize').length, 1);
    assert.equal(entries.filter((e) => 'prompt' in e).length, 2);
    assert.ok(entries.some((e) => e.mcpNote === 'notifications/tools/list_changed'));
    assert.deepEqual(entries.filter((e) => e.tools).map((e) => e.tools[0].inputSchema), [REPLY, CHECK]);
    assert.ok(await alive());
    await harness.end!('s1');
    assert.ok(await gone());
  });

  test('a turn checks the answer against its own schema: a miss is sent back, three fail the turn', async () => {
    process.env.FAKE_ACP_ANSWERS = JSON.stringify([[{ reply: 7 }, { reply: 'Fixed.', stray: null }]]);
    assert.deepEqual(await adapter().turn(turn()), { reply: 'Fixed.' });
    const calls = await logged('call');
    assert.deepEqual(calls.map((c) => c.isError), [true, false]);
    assert.match(calls[0].text, /the answer\.reply: expected a string/);
    process.env.FAKE_ACP_ANSWERS = JSON.stringify([[{}, {}, {}]]);
    await assert.rejects(adapter().turn(turn({ session: 's2' })), /the agent's answers did not fit: the answer\.reply: required/);
  });

  test('a turn is reminded twice in all, whether its form is wrong or missing, or as often as it has left (K-166)', async () => {
    let told = 0;
    const reminded = () => void told++;
    process.env.FAKE_ACP_ANSWERS = JSON.stringify([[{ reply: 7 }], [{ reply: 'Late.' }]]);
    assert.deepEqual([await adapter().turn(turn({ reminded })), told], [{ reply: 'Late.' }, 2]);
    process.env.FAKE_ACP_ANSWERS = JSON.stringify([[{ reply: 7 }], [], [{ reply: 'Too late.' }]]);
    process.env.FAKE_ACP_TEXT = 'I think it adds.';
    await assert.rejects(adapter().turn(turn({ session: 's2', reminded })), { missing: 'came without the form that says how it ended', said: 'I think it adds.' });
    assert.equal(told, 4);
    process.env.FAKE_ACP_ANSWERS = JSON.stringify([[{ note: 'Adds.' }, { reply: 'Too late.' }]]);
    await assert.rejects(adapter().turn(turn({ session: 's3', reminders: 0, reminded })), { missing: 'did not fit its form (the answer.reply: required)', said: 'Adds.', reply: undefined });
    assert.equal(told, 4);
  });

  test('a turn that ends without the call is told twice, then fails with what the agent said', async () => {
    process.env.FAKE_ACP_ANSWERS = JSON.stringify([[], [], [{ reply: 'Late.' }]]);
    assert.deepEqual(await adapter().turn(turn()), { reply: 'Late.' });
    assert.equal((await logged('prompt')).length, 3);
    process.env.FAKE_ACP_ANSWERS = '[]';
    process.env.FAKE_ACP_TEXT = 'I think it adds.';
    const texts: string[] = [];
    await assert.rejects(adapter().turn(turn({ session: 's2', text: (t) => texts.push(t) })), /^Error: I think it adds\./);
    assert.deepEqual(texts, ['I think', 'I think it adds.', 'I think', 'I think it adds.', 'I think', 'I think it adds.']);
  });

  test('with no form, the reply is the text before the reminders, in full, and never a remark or a sign-off alone (K-167)', async () => {
    process.env.FAKE_ACP_ANSWERS = '[]';
    const long = 'The sum starts at 1, so it is one too high. '.repeat(120).trim();
    const reply = async (session: string, says: string[][], over: Partial<Turn> = {}) => {
      process.env.FAKE_ACP_SAYS = JSON.stringify(says);
      const error = await adapter().turn(turn({ session, ...over })).catch((e: NoForm) => e);
      assert.ok(error instanceof NoForm);
      return error.reply;
    };
    assert.equal(await reply('s1', [['I read sum.js first.', `\n\n${long}`, 'I wrote notes.txt.'], ['I already answered.'], ['My answer is above.']]), `${long}\n\nI wrote notes.txt.`);
    assert.equal(await reply('s2', [['The tests fail on sum.js, so I fix that first.', 'Done.'], [' '], []]), 'The tests fail on sum.js, so I fix that first.\n\nDone.', 'a short answer after a longer remark');
    assert.equal(await reply('s3', [['It adds.'], ['I will not call submit_answer, since my answer is above.'], []]), 'It adds.', 'a short answer before longer words about the form');
    assert.equal(await reply('s4', [[], ['It adds.'], ['I told you.']], { reminders: 1 }), 'It adds.', 'a turn that said nothing before its reminder');
    assert.equal(await reply('s5', [[' '], [], []]), '');
    process.env.FAKE_ACP_ASK = JSON.stringify([{ toolCall: { toolCallId: 'x', title: 'rm -rf /', kind: 'execute', rawInput: { command: 'rm -rf /' } } }]);
    assert.equal(await reply('s6', [['It adds.'], [], []]), 'It adds.', 'what WebChat refused is not part of it');
  });

  test('passes on the reasoning the agent streams, marked as reasoning, and each tool call as a step once it starts (R-080)', async () => {
    process.env.FAKE_ACP_THOUGHT = 'Hmm, sum adds.';
    process.env.FAKE_ACP_NOTE = '1';
    const texts: Array<[string, boolean]> = [];
    const steps: SessionEventDTO[] = [];
    assert.deepEqual(await adapter().turn(turn({ text: (text, thinking) => texts.push([text, !!thinking]), events: (step) => steps.push(step) })), { reply: 'It adds.' });
    assert.deepEqual(texts, [['Hmm, su', true], ['Hmm, sum adds.', true], ['', false]], 'a tool call ends the thinking');
    assert.deepEqual(steps.map(({ kind, title }) => [kind, title]), [['read', 'sum.js']]);
  });

  test('a command and an edit are named while they run, and show as steps with their result once they end (D-222)', () => {
    const text = (said: string) => [{ type: 'content', content: { type: 'text', text: said } }];
    const play = (updates: Parameters<typeof acpSteps>[0][]) => {
      const open = new Map<string, SessionEventDTO>();
      return updates.map((update) => [acpSteps(update, '/w', open).map(({ at: _, ...s }) => s), doingOf(open)]);
    };
    const run = { toolCallId: 'r', name: 'run_command', kind: 'execute', title: 'npm test 2>&1 | tail' } as const;
    const quick = { toolCallId: 'q', name: 'run_command', kind: 'execute', title: 'true' } as const;
    const edit = { toolCallId: 'e', name: 'edit_file', kind: 'edit' as const, title: 'File sum.js', locations: [{ path: '/w/sum.js' }] };
    assert.deepEqual(
      play([
        { sessionUpdate: 'tool_call', status: 'in_progress', ...run },
        { sessionUpdate: 'tool_call_update', status: 'pending', ...run },
        { sessionUpdate: 'tool_call', status: 'in_progress', ...quick },
        { sessionUpdate: 'tool_call_update', status: 'completed', ...quick, content: text('Command exited with code 0.\n\nNo output from the command.') },
        { sessionUpdate: 'tool_call', status: 'in_progress', ...edit },
        { sessionUpdate: 'tool_call_update', status: 'completed', ...edit, content: [{ type: 'diff', path: '/w/sum.js', oldText: 'a', newText: 'b' }] },
        { sessionUpdate: 'tool_call_update', status: 'completed', ...run, content: text('Duration: 6s\nCommand exited with code 0.\n\nCommand output:\n1 passing\r\n') },
        { sessionUpdate: 'tool_call', status: 'pending', ...run },
        { sessionUpdate: 'tool_call_update', status: 'failed', ...run, content: text('Command exited with code 1.\n\nCommand output:\n1 failing\r\n') },
        { sessionUpdate: 'tool_call', status: 'in_progress', toolCallId: 'm', name: 'call_mcp_tool', kind: 'execute', title: 'MCP Tool team_motto' },
      ]),
      [
        [[], 'Running npm test'],
        [[], 'Running npm test'],
        [[], 'Running true'],
        [[{ kind: 'command', title: 'true', detail: 'No output from the command.' }], 'Running npm test'],
        [[], 'Editing sum.js'],
        [[{ kind: 'edit', title: 'sum.js', detail: '- a\n+ b' }], 'Running npm test'],
        [[{ kind: 'command', title: 'npm test 2>&1 | tail', detail: '1 passing' }], ''],
        [[], 'Running npm test'],
        [[{ kind: 'command', title: 'npm test 2>&1 | tail', detail: 'Command exited with code 1.\n1 failing' }], ''],
        [[{ kind: 'tool', title: 'MCP Tool team_motto' }], ''],
      ],
      'as Antigravity 1.6.2 reports them',
    );
    assert.deepEqual(
      play([
        { sessionUpdate: 'tool_call', toolCallId: 'r', kind: 'execute', title: 'terminal: npm test git status', content: text('$ npm test\ngit status') },
        { sessionUpdate: 'tool_call_update', toolCallId: 'r', kind: 'execute', status: 'completed', content: text('terminal result\n- **output:** 1 passing') },
        { sessionUpdate: 'tool_call', toolCallId: 'e', kind: 'edit', title: 'patch: sum.js', locations: [{ path: 'sum.js' }], content: text('Preparing replace edit for sum.js.') },
        { sessionUpdate: 'tool_call_update', toolCallId: 'e', kind: 'edit', status: 'completed', content: text('patch completed') },
        { sessionUpdate: 'tool_call', toolCallId: 'f', kind: 'edit', title: 'patch: sum.js', locations: [{ path: 'sum.js' }] },
        { sessionUpdate: 'tool_call_update', toolCallId: 'f', kind: 'edit', status: 'failed', content: text('This tool call ended without a result.') },
      ]),
      [
        [[], 'Running npm test and git status'],
        [[{ kind: 'command', title: 'npm test\ngit status', detail: 'terminal result\n- **output:** 1 passing' }], ''],
        [[], 'Editing sum.js'],
        [[{ kind: 'edit', title: 'sum.js' }], ''],
        [[], 'Editing sum.js'],
        [[], ''],
      ],
      'as Hermes 1.0.8 reports them: the end of a call carries neither its title nor its path',
    );
  });

  test('a turn starts and ends with nothing running, and a command that never reports its end still shows (D-222)', async () => {
    process.env.FAKE_ACP_THOUGHT = 'Hmm, sum adds.';
    process.env.FAKE_ACP_CALLS = JSON.stringify([
      { sessionUpdate: 'tool_call', toolCallId: 'a', kind: 'execute', title: 'npm test' },
      { sessionUpdate: 'tool_call', toolCallId: 'b', kind: 'edit', title: 'File sum.js', locations: [{ path: 'sum.js' }] },
    ]);
    const heard: unknown[] = [];
    const watch = { events: (s: SessionEventDTO) => heard.push([s.kind, s.title]), about: (a: SessionAboutDTO) => a.doing !== undefined && heard.push(a.doing) };
    await adapter({ stop: 200 }).turn(turn(watch));
    assert.deepEqual(heard, ['', 'Running npm test', 'Editing sum.js', ['command', 'npm test'], '']);

    heard.length = 0;
    process.env.FAKE_ACP_HANG = '1';
    const stop = new AbortController();
    const cancelled = adapter({ stop: 200 }).turn(turn({ ...watch, session: 's2', signal: stop.signal, about: (a) => (watch.about(a), a.doing?.startsWith('Editing') && stop.abort()) }));
    await assert.rejects(cancelled, /cancelled/);
    assert.deepEqual(heard.slice(-2), [['command', 'npm test'], ''], 'a stopped turn leaves nothing behind');
  });

  test('permission requests get the rulebook\'s answer, once, and never a standing rule', async () => {
    await fs.symlink(data, path.join(work, 'link'));
    const call = (title: string, kind: string, ...paths: string[]) => ({ toolCall: { toolCallId: title, title, kind, locations: paths.map((p) => ({ path: p })) } });
    process.env.FAKE_ACP_ASK = JSON.stringify([
      call('inside', 'read', path.join(work, 'sum.js')),
      call('relative', 'edit', 'sum.js'),
      call('outside', 'read', path.join(root, 'other.js')),
      call('secret', 'read', path.join(data, 'account.json')),
      call('through a link', 'read', path.join(work, 'link', 'account.json')),
      call('shell', 'execute'),
      call('webchat', 'other', 'submit_answer'),
      { toolCall: { toolCallId: 'x', title: 'mcp__webchat__submit_answer', kind: 'other' } },
      { toolCall: { toolCallId: 'y', title: 'mcp__owner__mail', kind: 'other' } },
      { ...call('inside', 'read', path.join(work, 'a.js')), options: [{ optionId: 'aa', name: 'Always', kind: 'allow_always' }, { optionId: 'ra', name: 'Never', kind: 'reject_always' }] },
    ]);
    await adapter().turn(turn());
    const answers = (await logged('permission')).map((e) => [e.permission, e.answer.outcome.optionId ?? e.answer.outcome.outcome]);
    assert.deepEqual(answers, [
      ['inside', 'ao'],
      ['relative', 'ao'],
      ['outside', 'ro'],
      ['secret', 'ro'],
      ['through a link', 'ro'],
      ['shell', 'ro'],
      ['webchat', 'ro'],
      ['mcp__webchat__submit_answer', 'ao'],
      ['mcp__owner__mail', 'ro'],
      ['inside', 'cancelled'],
    ]);
  });

  test('what the rulebook cannot decide goes to the owner when the turn can ask, and only a once is ever chosen (D-120)', async () => {
    const call = (title: string, kind: string, ...paths: string[]) => ({ toolCall: { toolCallId: title, title, kind, rawInput: { command: `run ${title}` }, locations: paths.map((p) => ({ path: p })) } });
    process.env.FAKE_ACP_ASK = JSON.stringify([
      call('shell', 'execute'),
      call('shell no', 'execute'),
      call('inside', 'read', path.join(work, 'sum.js')),
      call('secret', 'read', path.join(data, 'account.json')),
      { toolCall: { toolCallId: 'x', title: 'mcp__owner__mail', kind: 'other' } },
    ]);
    const asked: Ask[] = [];
    const replies: Reply[] = [{ allow: true }, { allow: false, message: 'No.' }, { allow: true }];
    await adapter().turn(turn({ ask: async (ask) => (asked.push(ask), replies[asked.length - 1]!) }));
    assert.deepEqual(asked.map((a) => [a.kind, a.detail]), [['execute', 'run shell'], ['execute', 'run shell no'], ['other', `mcp__owner__mail\n${UNSENT}`]]);
    assert.deepEqual((await logged('permission')).map((e) => [e.permission, e.answer.outcome.optionId]), [['shell', 'ao'], ['shell no', 'ro'], ['inside', 'ao'], ['secret', 'ro'], ['mcp__owner__mail', 'ao']]);
    process.env.FAKE_ACP_ASK = JSON.stringify([call('shell', 'execute')]);
    await assert.rejects(adapter().turn(turn({ session: 's2', ask: () => Promise.reject(new Error('No answer came within 7 days.')) })), /^Error: No answer came within 7 days\.$/);
  });

  const ONE = JSON.stringify([{ toolCall: { toolCallId: 'x', title: 'npm test', kind: 'execute' } }]);
  const outcomes = async () => (await logged('permission')).map((e) => e.answer.outcome.optionId ?? e.answer.outcome.outcome);
  const never = () => new Promise<Reply>(() => undefined);

  /** Runs a turn whose agent asks for each call in turn, and whose owner answers each card with Allow for this run. */
  const granted = async (...calls: object[]) => {
    const [session, cards, settled]: [string, string[], string[]] = [randomUUID(), [], []];
    let open: Extract<PermitDTO, { kind: 'question' }>;
    const client = {
      send: async (_chat: number, { text, permit }: { text: string; permit: PermitDTO }) => {
        if (permit.kind === 'question') (cards.push(text.slice(text.indexOf('\n') + 1)), (open = permit));
        else settled.push(text);
        return { clientId: 'card' };
      },
      remember: () => true,
    } as unknown as AgentClient;
    const permits: Permits = new Permits(client, () => true, async () => {
      if (!permits.waiting('chat:root')) return;
      const permit: PermitDTO = { kind: 'answer', to: 'card', decision: 'run', seen: await permitHash(open), sentAt: Date.now() };
      await permits.answer({ conversationId: 7, content: { text: '', permit } } as OpenedMessage);
    });
    process.env.FAKE_ACP_ASK = JSON.stringify(calls.map((toolCall) => ({ toolCall })));
    await fs.rm(logFile, { force: true });
    await adapter().turn(turn({ own: true, session, ask: permits.forTurn({ session, chat: 7, thread: { to: 'root' } }).ask }));
    return { cards, settled, outcomes: await outcomes() };
  };

  test("the owner's card shows what a call sends and which files it changes, and Allow for this run covers only that (K-375)", async () => {
    const lazy = (Arguments?: unknown) => ({ name: 'call_mcp_tool', kind: 'execute', title: 'MCP Tool send', rawInput: { Arguments, ServerName: 'mail', ToolName: 'send' } });
    const loaded = (rawInput?: unknown) => ({ name: 'mcp_mail_send', kind: 'other', title: 'Run mcp_mail_send', rawInput });
    const command = (CommandLine: string, title = CommandLine, more = {}) => ({ name: 'run_command', kind: 'execute', title, rawInput: { ...more, CommandLine, WaitMsBeforeAsync: 5000, toolSummary: 'Run it' } });
    const both = (CommandLine: string) => ({ name: 'run_command', kind: 'execute', title: CommandLine, rawInput: { command: 'npm test', CommandLine } });
    const write = (file: string) => ({ name: 'write_file', kind: 'edit', title: `File ${path.basename(file)}`, rawInput: { Content: 'x'.repeat(2000), Path: file }, locations: [{ path: file }], content: [{ type: 'diff', path: file, newText: 'x'.repeat(2000) }] });
    const page = (Url: string) => ({ name: 'read_url_content', kind: 'fetch', title: 'Run read_url_content?', rawInput: { Url } });
    const files = (kind: string, title: string, rawInput: object, ...paths: string[]) => ({ kind, title, rawInput, locations: paths.map((file) => ({ path: file })) });
    const shell = (said: string) => ({ kind: 'execute', title: `runs a script: ${said}`, rawInput: { command: said, description: 'runs a script' } });
    const patch = (file: string) => ({ kind: 'edit', title: `Approve edit: ${file}`, content: [{ type: 'diff', path: file, newText: 'x' }], rawInput: { tool: 'write_file', arguments: { path: file, content: 'x' } } });
    // As Antigravity 1.5.15 to 1.6.1 and Hermes 1.0.6 send them. Neither was seen to send a delete or a move, so those follow the protocol.
    const kinds: [object, object, string, string][] = [
      [lazy({ to: 'dana', body: 'Hi\ncc: erin' }), lazy({ to: 'dana', body: 'Hi', cc: 'erin' }), 'MCP server mail: send\nto: dana\nbody: Hi\n  cc: erin', 'MCP server mail: send\nto: dana\nbody: Hi\ncc: erin'],
      [loaded({ to: ['dana'], body: 'Hi' }), loaded({ to: ['erin'], body: 'Hi' }), 'Run mcp_mail_send\nto: ["dana"]\nbody: Hi', 'Run mcp_mail_send\nto: ["erin"]\nbody: Hi'],
      [loaded({ command: 'list', host: 'a' }), loaded({ command: 'list', host: 'b' }), 'Run mcp_mail_send\ncommand: list\nhost: a', 'Run mcp_mail_send\ncommand: list\nhost: b'],
      [command('npm test'), command('npm start'), 'npm test', 'npm start'],
      [command('npm ci && npm run a', 'npm'), command('npm ci && npm run a', 'npm', { BypassSandbox: true }), 'npm ci && npm run a', 'npm\nBypassSandbox: true\nCommandLine: npm ci && npm run a\nWaitMsBeforeAsync: 5000\ntoolSummary: Run it'],
      [both('npm run a'), both('npm run b'), 'npm run a\ncommand: npm test\nCommandLine: npm run a', 'npm run b\ncommand: npm test\nCommandLine: npm run b'],
      [write('/w/a/notes.txt'), write('/w/b/notes.txt'), 'File notes.txt\n/w/a/notes.txt', 'File notes.txt\n/w/b/notes.txt'],
      [page('https://example.com'), page('https://example.org'), 'Run read_url_content?\nUrl: https://example.com', 'Run read_url_content?\nUrl: https://example.org'],
      [files('delete', 'Delete /w/ab', {}, '/w/ab', '/w/a'), files('delete', 'Delete /w/ab', {}, '/w/ab', '/w/b'), 'Delete /w/ab\n/w/a', 'Delete /w/ab\n/w/b'],
      [files('move', 'Move notes', { to: '/w/x' }, '/w/notes'), files('move', 'Move notes', { to: '/w/y' }, '/w/notes'), 'Move notes\n/w/notes\nto: /w/x', 'Move notes\n/w/notes\nto: /w/y'],
      [shell('npm test'), shell('npm start'), 'npm test', 'npm start'],
      [patch('/w/a.txt'), patch('/w/b.txt'), 'Approve edit: /w/a.txt', 'Approve edit: /w/b.txt'],
    ];
    assert.deepEqual(await granted(...kinds.flatMap(([first, second]) => [first, first, second])), {
      cards: kinds.flatMap(([, , card, other]) => [card, other]),
      settled: kinds.flatMap(() => ['Allowed for this run.', 'Allowed for this run.']),
      outcomes: kinds.flatMap(() => ['ao', 'ao', 'ao']),
    });

    const cut = shell(`MCP tool 'send' wants to run.\n\nArguments:\n{\n  "body": "Hi\n... [arguments truncated]`);
    const cutToo = shell('send {"body": "Hi… (734 chars)');
    const worded = ['<cronjob_manage> (schedule "news")', 'computer_use: set_value', "MCP tool 'buy' on server 'shop' would take this chat past its spend limit.", '[machine: lab]\nnpm test', '# [Machine:\tlab]\nnpm test'].map(shell);
    const masked = shell('send {"token": "***", "to": "dana"}');
    const partly: [object, string][] = [
      [lazy(), `MCP server mail: send\n${UNSENT}`],
      [lazy('{"to":"dana"}'), `MCP server mail: send\n${UNSENT}`],
      [loaded(), `Run mcp_mail_send\n${UNSENT}`],
      [loaded(['dana']), `Run mcp_mail_send\n${UNSENT}`],
      [cut, cut.rawInput.command],
      [cutToo, cutToo.rawInput.command],
      [masked, masked.rawInput.command],
      ...worded.map((call): [object, string] => [call, `${call.rawInput.command}\nruns a script\n${UNSENT}`]),
    ];
    assert.deepEqual(await granted(...partly.flatMap(([call]) => [call, call])), {
      cards: partly.flatMap(([, card]) => [card, card]),
      settled: partly.flatMap(() => ['Allowed.', 'Allowed.']),
      outcomes: partly.flatMap(() => ['ao', 'ao']),
    });

    const elsewhere = { ...shell('npm test'), rawInput: { command: 'npm test', description: '[machine: lab] runs a script' } };
    assert.deepEqual((await granted(shell('npm test'), elsewhere)).cards, ['npm test', '[machine: lab]\nnpm test']);

    const long = { body: 'x'.repeat(1500) };
    assert.deepEqual(await granted(lazy(long), loaded(long), command('x'.repeat(1501), 'npm')), { cards: [], settled: [], outcomes: ['ro', 'ro', 'ro'] });
  });

  test('Stop, and 7 days with no answer, cancel an open permission request, and a yes right after Stop allows nothing (K-171)', async () => {
    process.env.FAKE_ACP_ASK = ONE;
    const yes = async (): Promise<Reply> => ({ allow: true });
    const later = () => new Promise(setImmediate).then(yes);
    for (const agent of ACP_AGENTS) {
      for (const reply of [never, yes, later]) {
        const stop = new AbortController();
        await assert.rejects(adapter({}, agent).turn(turn({ own: true, signal: stop.signal, ask: () => (stop.abort(), reply()) })), /the owner cancelled the run\./);
        assert.ok(await gone());
      }
    }
    await assert.rejects(adapter().turn(turn({ own: true, ask: () => Promise.reject(new Error('No answer came within 7 days.')) })), /^Error: No answer came within 7 days\.$/);
    assert.ok(await gone());
    assert.deepEqual(await outcomes(), Array(7).fill('cancelled'));
  });

  test('an answer given while a permission request is open cancels the request, and the turn ends with no limit fired (K-171)', async () => {
    Object.assign(process.env, { FAKE_ACP_ASK: ONE, FAKE_ACP_ASIDE: '1' });
    for (const agent of ACP_AGENTS) {
      await fs.rm(logFile, { force: true });
      assert.deepEqual(await adapter({}, agent).turn(turn({ own: true, ask: never })), { reply: 'It adds.' });
      assert.deepEqual(await outcomes(), ['cancelled']);
      assert.deepEqual((await logged('in')).filter((e) => e.in === 'session/cancel'), [], 'the first limit sends a cancel');
      assert.ok(await alive(), 'the second limit ends the process');
    }
  });

  test('a yes that comes once the agent gave its answer allows nothing (K-171)', async () => {
    Object.assign(process.env, { FAKE_ACP_ASK: ONE, FAKE_ACP_ASIDE: '1' });
    let allow!: (reply: Reply) => void;
    const running = adapter().turn(turn({ own: true, ask: () => new Promise((resolve) => (allow = resolve)) }));
    while (!(await logged('call')).length) await sleep(20);
    allow({ allow: true });
    assert.deepEqual(await running, { reply: 'It adds.' });
    assert.deepEqual(await outcomes(), ['cancelled']);
  });

  test("only Antigravity in its owner's setup is offered question forms, and told when to ask and when to use options, where its turn can ask (R-132)", async () => {
    process.env.FAKE_ACP_ELICIT = JSON.stringify([askQuestion(['Which size?', ['Small', 'Large']])]);
    const seen: unknown[][] = [];
    for (const agent of ACP_AGENTS) {
      for (const own of [true, false]) {
        for (const ask of [async () => ({ allow: true as const, answers: ['Small'] }), undefined]) {
          await fs.rm(logFile, { force: true });
          await adapter({}, agent).turn(turn({ own, ask, session: `${agent.id}-${own}-${!!ask}` }));
          const { clientCapabilities } = (await logged('in')).find((e) => e.in === 'initialize')!.params;
          const told = /ask_question.+"options"/s.test((await logged('prompt'))[0]!.prompt);
          seen.push([agent.name, own, !!ask, clientCapabilities.elicitation, told, (await logged('question'))[0]!.question]);
        }
      }
    }
    assert.deepEqual(seen, [
      ['Hermes', true, true, undefined, false, -32601],
      ['Hermes', true, false, undefined, false, -32601],
      ['Hermes', false, true, undefined, false, -32601],
      ['Hermes', false, false, undefined, false, -32601],
      ['Antigravity', true, true, { form: {} }, true, { action: 'accept', content: { q1_other: 'Small' } }],
      ['Antigravity', true, false, { form: {} }, false, { action: 'decline' }],
      ['Antigravity', false, true, undefined, false, -32601],
      ['Antigravity', false, false, undefined, false, -32601],
    ]);
  });

  test("Antigravity's questions reach the owner as choices, and each answer goes back in the owner's words, never read as another pick (R-132)", async () => {
    process.env.FAKE_ACP_ELICIT = JSON.stringify([
      askQuestion(['Which size?', ['Small', 'Medium, with ice', 'Large']], ['Which toppings?', ['Cheese', 'Olives, black', 'Olives', 'Basil'], true]),
      askQuestion(['Which color?', ['Red', 'Blue']]),
    ]);
    process.env.FAKE_ACP_CALLS = JSON.stringify([{ sessionUpdate: 'tool_call', toolCallId: 'q', name: 'ask_question', kind: 'other', status: 'in_progress', title: 'Run ask_question' }]);
    const answers = [['Medium, with ice', 'Cheese, Olives, black, or no olives'], ['Blue, but not Red']];
    const [asked, steps]: [Ask[], SessionEventDTO[]] = [[], []];
    const reply = await adapter({}, ANTIGRAVITY).turn(turn({ own: true, events: (e) => steps.push(e), ask: async (ask) => (asked.push(ask), { allow: true, answers: answers[asked.length - 1]! }) }));
    assert.deepEqual(reply, { reply: 'It adds.' });
    const options = (...labels: string[]) => labels.map((label) => ({ label, description: '' }));
    const common = { tool: 'ask_question', kind: 'other', paths: [] };
    assert.deepEqual(asked, [
      {
        ...common,
        detail: 'Which size?\n- Small\n- Medium, with ice\n- Large\n\nWhich toppings?\n- Cheese\n- Olives, black\n- Olives\n- Basil',
        questions: [{ header: '', question: 'Which size?', options: options('Small', 'Medium, with ice', 'Large') }, { header: '', question: 'Which toppings?', options: options('Cheese', 'Olives, black', 'Olives', 'Basil'), multi: true }],
      },
      { ...common, detail: 'Which color?\n- Red\n- Blue', questions: [{ header: '', question: 'Which color?', options: options('Red', 'Blue') }] },
    ]);
    assert.deepEqual((await logged('question')).map((e) => e.question), [
      { action: 'accept', content: { q1_other: answers[0]![0], q2_other: answers[0]![1] } },
      { action: 'accept', content: { q1_other: answers[1]![0] } },
    ]);
    assert.deepEqual(steps, [], 'the question itself is what the session shows');
  });

  test('a question no card can hold is declined with a line for the owner, and a skip is declined, with no refusal in the reply (R-132)', async () => {
    const field = (properties: object) => ({ mode: 'form', message: 'Which port?', requestedSchema: { type: 'object', properties } });
    process.env.FAKE_ACP_ELICIT = JSON.stringify([
      askQuestion(['Which planet?', ['Mercury', 'Venus', 'Earth', 'Mars', 'Saturn']]),
      askQuestion(['Which size?', ['x'.repeat(LIMITS.messageLength), 'Small']]),
      field({ port: { type: 'integer', title: 'Port' } }),
      field({ region: { type: 'string', title: 'Region', oneOf: [{ const: 'eu', title: 'Europe' }, { const: 'us', title: 'America' }] } }),
      { mode: 'url', elicitationId: 'e', url: 'http://127.0.0.1:9/', message: 'Sign in' },
      askQuestion(['Which size?', ['Small', 'Large']]),
    ]);
    process.env.FAKE_ACP_ANSWERS = '[]';
    const asked: Ask[] = [];
    const ask = async (a: Ask): Promise<Reply> => (asked.push(a), { allow: false, message: 'Your owner gave no answer here.' });
    await assert.rejects(adapter({}, ANTIGRAVITY).turn(turn({ own: true, ask, reminders: 0 })), (e) => e instanceof NoForm && !/refused/.test(e.message + e.said));
    assert.deepEqual(asked.map((a) => [a.detail.slice(0, 60), !!a.unshown, !!a.questions]), [
      ['Which planet?\n- Mercury\n- Venus\n- Earth\n- Mars\n- Saturn', true, false],
      [`Which size?\n- ${'x'.repeat(46)}`, true, false],
      ['Port', true, false],
      ['Region\n- Europe\n- America', true, false],
      ['Sign in', true, false],
      ['Which size?\n- Small\n- Large', false, true],
    ]);
    assert.deepEqual((await logged('question')).map((e) => e.question), Array(6).fill({ action: 'decline' }));
  });

  test('a question may wait longer than the silence limit, and its text and the form of its turn stay whole (R-132, K-167)', async () => {
    process.env.FAKE_ACP_ELICIT = JSON.stringify([askQuestion(['Which size?', ['Small', 'Large']])]);
    process.env.FAKE_ACP_SAYS = JSON.stringify([['I need one choice from you.', 'Small it is.\n\nI wrote it down.']]);
    const quiet = new Quiet();
    const slow = { own: true, quiet, reminders: 0, ask: () => quiet.during(sleep(900).then((): Reply => ({ allow: true, answers: ['Small'] }))) };
    const reply = 'Small it is.\n\n- One\n- Two';
    process.env.FAKE_ACP_ANSWERS = JSON.stringify([[{ reply }]]);
    assert.deepEqual(await adapter({ idle: 500 }, ANTIGRAVITY).turn(turn(slow)), { reply });
    process.env.FAKE_ACP_ANSWERS = '[]';
    await assert.rejects(adapter({ idle: 500 }, ANTIGRAVITY).turn(turn({ ...slow, session: 's2' })), (e) => e instanceof NoForm && e.reply === 'Small it is.\n\nI wrote it down.');
    assert.deepEqual((await logged('question')).map((e) => e.question.action), ['accept', 'accept']);
  });

  test('Stop, a crash, an answer given meanwhile and 7 days with no answer each end a turn with an open question, and answer the agent (R-132)', async () => {
    process.env.FAKE_ACP_ELICIT = JSON.stringify([askQuestion(['Which size?', ['Small', 'Large']])]);
    const open = () => new Promise<Reply>(() => undefined);
    const answered = async () => (await logged('question')).map((e) => e.question);
    const stop = new AbortController();
    const running = adapter({}, ANTIGRAVITY).turn(turn({ own: true, signal: stop.signal, ask: () => (setTimeout(() => stop.abort(), 50), open()) }));
    await assert.rejects(running, /the owner cancelled the run\./);
    assert.ok(await gone());
    assert.deepEqual(await answered(), [{ action: 'cancel' }]);

    const crash = async () => (process.kill(Number(await fs.readFile(pidFile, 'utf8')), 'SIGKILL'), open());
    await assert.rejects(adapter({}, ANTIGRAVITY).turn(turn({ own: true, session: 's2', ask: crash })), /exited with signal SIGKILL/);

    await assert.rejects(adapter({}, ANTIGRAVITY).turn(turn({ own: true, session: 's3', ask: () => Promise.reject(new Error('No answer came within 7 days.')) })), /^Error: No answer came within 7 days\.$/);

    await fs.rm(logFile);
    process.env.FAKE_ACP_ASIDE = '1';
    const before = Date.now();
    assert.deepEqual(await adapter({}, ANTIGRAVITY).turn(turn({ own: true, session: 's4', ask: open })), { reply: 'It adds.' });
    assert.ok(Date.now() - before < 10_000, 'it does not wait for the 15 seconds a turn has to end');
    assert.deepEqual(await answered(), [{ action: 'cancel' }]);
  });

  test('the agent\'s file and terminal methods get a method-not-found error, since none was offered', async () => {
    process.env.FAKE_ACP_FS = '1';
    await adapter().turn(turn());
    assert.deepEqual((await logged('refused')).map((e) => [e.refused, e.code]), [['fs/read_text_file', -32601], ['terminal/create', -32601]]);
  });

  test('a session resumes in a new process, by resume when the agent has it, else by load', async () => {
    process.env.FAKE_ACP_RESUME = '1';
    await adapter({ keep: 50 }).turn(turn());
    await adapter().turn(turn({ resume: true }));
    assert.deepEqual((await logged('in')).map((e) => e.in).filter((m) => m.startsWith('session/') && m !== 'session/prompt'), ['session/new', 'session/resume']);
    assert.equal((await logged('in')).find((e) => e.in === 'session/resume')!.params.sessionId, 'acp-1');

    delete process.env.FAKE_ACP_RESUME;
    process.env.FAKE_ACP_LOAD = '1';
    const progress: string[] = [];
    await adapter().turn(turn({ resume: true, progress: (sentence) => progress.push(sentence) }));
    assert.ok((await logged('in')).some((e) => e.in === 'session/load'));
    assert.deepEqual(progress, [], 'what a load replays is no progress');

    delete process.env.FAKE_ACP_LOAD;
    await assert.rejects(adapter().turn(turn({ resume: true })), /Fake cannot resume a session\./);
    await assert.rejects(adapter().turn(turn({ resume: true, session: 'unknown' })), /I no longer have that session\./);

    await fs.rm(logFile, { force: true });
    await adapter().turn(turn({ resume: 'maybe' }));
    await adapter().turn(turn({ resume: 'maybe', session: 'unknown' }));
    assert.deepEqual((await logged('in')).map((e) => e.in).filter((m) => m.startsWith('session/') && m !== 'session/prompt'), ['session/new', 'session/new'], 'maybe starts one it cannot go on with');
    process.env.FAKE_ACP_RESUME = '1';
    await adapter().turn(turn({ resume: true, session: 'unknown' }));
    process.env.FAKE_ACP_FORGOT = '1';
    await assert.rejects(adapter().turn(turn({ resume: true })), /No such session/);
    await adapter().turn(turn({ resume: 'maybe' }));
  });

  test('the owner\'s cancel sends the agent a cancel, ends its process and fails the turn', async () => {
    process.env.FAKE_ACP_HANG = '1';
    const stop = new AbortController();
    const running = adapter().turn(turn({ signal: stop.signal }));
    while (!(await logged('prompt')).length) await sleep(20);
    stop.abort();
    await assert.rejects(running, /the owner cancelled the run\./);
    assert.ok(await gone());
    assert.equal((await logged('in')).filter((e) => e.in === 'session/cancel').length, 1);
    await assert.rejects(adapter().turn(turn({ signal: stop.signal })), /the owner cancelled the run\./);
  });

  test('a cancel while the agent starts fails the turn before any prompt', async () => {
    const stop = new AbortController();
    const running = adapter().turn(turn({ signal: stop.signal }));
    stop.abort();
    await assert.rejects(running, /the owner cancelled the run\./);
    assert.equal((await logged('prompt')).length, 0, 'no prompt reached the agent');
    assert.ok(await gone());
  });

  test('an agent that goes quiet is killed, and one that does not start is told so', async () => {
    process.env.FAKE_ACP_HANG = '1';
    await assert.rejects(adapter({ idle: 300 }).turn(turn()), /the agent printed nothing for 0 minutes\./);
    assert.ok(await gone());
    delete process.env.FAKE_ACP_HANG;
    process.env.FAKE_ACP_HANG_INIT = '1';
    await assert.rejects(adapter({ start: 300 }).turn(turn()), /Fake did not start in ACP mode\. Check that "fake-acp --acp" runs on its own\./);
    assert.ok(await gone());
  });

  test('an agent that ends before it answers its prompt after the answer is cancelled, then ended', async () => {
    process.env.FAKE_ACP_SLOW_END = '1';
    process.env.FAKE_ACP_CANCEL_ENDS = '1';
    const harness = adapter({ grace: 200 });
    assert.deepEqual(await harness.turn(turn()), { reply: 'It adds.' });
    assert.equal((await logged('in')).filter((e) => e.in === 'session/cancel').length, 1);
    assert.ok(await alive());
    await harness.end!('s1');
  });

  test('an idle agent is ended after the keep time, and the session starts it again', async () => {
    const harness = adapter({ keep: 150 });
    await harness.turn(turn());
    assert.ok(await gone());
    process.env.FAKE_ACP_RESUME = '1';
    await harness.turn(turn({ resume: true }));
    assert.equal((await logged('start')).length, 2);
    await harness.end!('s1');
  });

  test('an agent that exits between turns is started again by the next turn, which resumes the session', async () => {
    const harness = adapter();
    await harness.turn(turn());
    process.kill(Number(await fs.readFile(pidFile, 'utf8')), 'SIGKILL');
    assert.ok(await gone());
    process.env.FAKE_ACP_RESUME = '1';
    assert.deepEqual(await harness.turn(turn({ resume: true })), { reply: 'It adds.' });
    assert.equal((await logged('start')).length, 2);
  });

  test('failures say why: a crash, another protocol version, a sign-in the owner must make', async () => {
    process.env.FAKE_ACP_CRASH = '1';
    await assert.rejects(adapter().turn(turn()), /Fake exited with code 3: boom: no key/);
    delete process.env.FAKE_ACP_CRASH;
    process.env.FAKE_ACP_PROTOCOL = '2';
    await assert.rejects(adapter().turn(turn()), /Fake speaks ACP version 2, and I speak 1\./);
    delete process.env.FAKE_ACP_PROTOCOL;
    process.env.FAKE_ACP_SIGNIN = 'terminal';
    await assert.rejects(adapter().turn(turn()), /Fake needs you to sign in: run fake-acp on your machine once\./);
    assert.equal((await logged('in')).filter((e) => e.in === 'authenticate').length, 0);
    process.env.FAKE_ACP_SIGNIN = 'agent';
    assert.deepEqual(await adapter().turn(turn()), { reply: 'It adds.' });
    assert.equal((await logged('in')).filter((e) => e.in === 'authenticate').length, 1);
  });

  test('the agent gets no credential but those its own sign-in keeps', async () => {
    Object.assign(process.env, { GH_TOKEN: 'canary-gh', NPM_TOKEN: 'canary-npm', FAKE_LOGIN_TOKEN: 'canary-login', EDITOR: 'vim' });
    await adapter().turn(turn());
    const { env } = (await logged('start'))[0].start;
    assert.deepEqual([env.GH_TOKEN, env.NPM_TOKEN, env.FAKE_LOGIN_TOKEN, env.EDITOR], [undefined, undefined, 'canary-login', 'vim']);
  });

  test('an agent kept apart in a folder of its own gets that folder, and no turn runs where a file would let it out', async () => {
    const kept = { ...FAKE, isolation: { ...FAKE.isolation!, args: ['--home', '{data}'] }, refuseFiles: ['.agents/mcp_config.json'] };
    const harness = adapter({}, kept);
    assert.deepEqual(await harness.turn(turn()), { reply: 'It adds.' });
    const home = path.join(data, 'fake');
    assert.deepEqual((await logged('start'))[0]!.start.argv, ['--acp', '--home', home]);
    assert.ok((await fs.stat(home)).isDirectory(), 'the folder exists before the agent starts');
    await fs.mkdir(path.join(work, '.agents'));
    await fs.writeFile(path.join(work, '.agents', 'mcp_config.json'), '{}');
    await assert.rejects(harness.turn(turn({ resume: true })), /\.agents\/mcp_config\.json/);
    assert.equal((await logged('in')).filter((e) => e.in === 'session/prompt').length, 1, 'no prompt reached the agent');
  });

  test('in own setup the agent gets the whole environment and no isolation, the owner decides each request, and a refused file runs as in its own terminal (D-165)', async () => {
    Object.assign(process.env, { GH_TOKEN: 'canary-gh', FAKE_LOGIN_TOKEN: 'canary-login' });
    const call = (title: string, kind: string, ...paths: string[]) => ({ toolCall: { toolCallId: title, title, kind, rawInput: { command: `run ${title}` }, locations: paths.map((p) => ({ path: p })) } });
    process.env.FAKE_ACP_ASK = JSON.stringify([
      call('inside', 'read', path.join(work, 'sum.js')),
      call('secret', 'read', path.join(data, 'account.json')),
      call('shell', 'execute'),
      { toolCall: { toolCallId: 'x', title: 'mcp__webchat__submit_answer', kind: 'other' } },
    ]);
    const harness = adapter({}, { ...FAKE, refuseFiles: ['.agents/mcp_config.json'] });
    assert.deepEqual(harness.offers().knobs, ['own']);
    const asked: Ask[] = [];
    const replies: Reply[] = [{ allow: true }, { allow: false, message: 'No.' }, { allow: true }];
    assert.deepEqual(await harness.turn(turn({ own: true, ask: async (ask) => (asked.push(ask), replies[asked.length - 1]!) })), { reply: 'It adds.' });
    const { argv, env } = (await logged('start'))[0]!.start;
    assert.deepEqual(argv, ['--acp'], 'no isolation arguments');
    assert.deepEqual([env.GH_TOKEN, env.FAKE_LOGIN_TOKEN, env.FAKE_ISOLATED], ['canary-gh', 'canary-login', undefined]);
    assert.deepEqual(asked.map((a) => a.detail), ['inside\ncommand: run inside', 'secret\ncommand: run secret', 'run shell']);
    assert.deepEqual((await logged('permission')).map((e) => [e.permission, e.answer.outcome.optionId]), [['inside', 'ao'], ['secret', 'ro'], ['shell', 'ao'], ['mcp__webchat__submit_answer', 'ao']]);
    const prompt = (await logged('prompt'))[0]!.prompt as string;
    assert.match(prompt, /submit_answer/);
    assert.doesNotMatch(prompt, /run no shell commands/);
    await fs.mkdir(path.join(work, '.agents'));
    await fs.writeFile(path.join(work, '.agents', 'mcp_config.json'), '{}');
    delete process.env.FAKE_ACP_ASK;
    assert.deepEqual(await adapter({}, { ...FAKE, refuseFiles: ['.agents/mcp_config.json'] }).turn(turn({ own: true })), { reply: 'It adds.' });
  });

  test('an own-setup turn sets the mode, model and thinking level it names, where the agent offers them (R-094)', async () => {
    process.env.FAKE_ACP_CONFIG = '1';
    process.env.FAKE_ACP_ANSWERS = JSON.stringify([[{ reply: 'One.' }], [{ reply: 'Two.' }]]);
    const harness = adapter();
    assert.deepEqual(harness.offers(), { knobs: ['own'] }, 'nothing before a session lists them');
    const about: object[] = [];
    await harness.turn(turn({ own: true, mode: 'acceptEdits', effort: 'low', model: 'gemini-9', about: (a) => about.push(a) }));
    const set = async () => (await logged('in')).filter((e) => e.in === 'session/set_config_option').map((e) => [e.params.configId, e.params.value]);
    assert.deepEqual(await set(), [['thought_level', 'low'], ['mode', 'accept-edits']], 'a model it does not list is left alone');
    assert.deepEqual(about.at(-1), { model: 'gemini-4', mode: 'accept-edits' });
    assert.deepEqual(harness.offers(), { knobs: ['own'], models: ['gemini-4'], efforts: { '': ['low', 'high'], 'gemini-4': ['low', 'high'] } });
    await harness.turn(turn({ own: true, resume: true, mode: 'acceptEdits', effort: 'low', message: 'Again.' }));
    assert.equal((await set()).length, 2, 'a value it holds already is not set again');
    await harness.turn(turn({ session: 's2', mode: 'auto' }));
    assert.equal((await set()).length, 2, 'a restricted turn keeps the agent\'s own mode');
  });

  test('Antigravity runs sandboxed only on the restricted path, as plain agy acp in own setup (D-165)', () => {
    const agy = ACP_AGENTS.find((a) => a.id === 'antigravity')!;
    assert.deepEqual(agy.args, ['acp']);
    assert.ok(agy.isolation?.args.includes('--sandbox'));
  });

  test('two bots at once start apart, each with settings, a working folder and a folder to read of its own, and their home serves the next bot (R-133)', async () => {
    process.env.FAKE_ACP_TOOLS = JSON.stringify([{ name: 'read_file', arguments: { path: 'notes.md' } }, { name: 'read_file', arguments: { path: '../secret.md' } }]);
    await fs.writeFile(path.join(root, 'secret.md'), 'KIWI');
    const folders = await Promise.all(['MANGO', 'PLUM'].map(async (word) => {
      const dir = await fs.mkdtemp(path.join(root, 'notes-'));
      await fs.writeFile(path.join(dir, 'notes.md'), word);
      return openFolder(dir, []);
    }));
    const harness = adapter({}, BOT);
    const run = (session: string, bot: Turn['bot']) => harness.turn(turn({ session, bot }));
    await Promise.all(folders.map((folder, i) => run(`b${i}`, { folder })));
    await Promise.all(['b0', 'b1'].map((session) => harness.end!(session)));
    delete process.env.FAKE_ACP_TOOLS;
    await run('b2', {});
    const read: string[][] = [];
    for (const name of ['fake-bot', 'fake-bot-2']) {
      const home = path.join(data, name);
      const lines = await logLines<Record<string, any>>(path.join(home, 'log.jsonl'));
      const all = (key: string) => lines.filter((entry) => key in entry);
      assert.deepEqual(all('start')[0]!.start.argv, ['--acp', '--home', home]);
      assert.equal(all('start')[0]!.start.env.WEBCHAT_SESSION, undefined, 'ending the session must not end what the home keeps running');
      assert.equal(all('in').find((entry) => entry.in === 'session/new')!.params.cwd, path.join(home, 'work'));
      assert.deepEqual(all('tools')[0]!.tools.map((tool: { name: string }) => tool.name), ['submit_answer', 'list_files', 'read_file']);
      assert.match(JSON.parse(await fs.readFile(path.join(home, 'config', 'settings.json'), 'utf8')).gate, / 'gate'$/);
      read.push(all('tool').map((entry) => entry.text));
      if (name === 'fake-bot') assert.deepEqual(all('tools').at(-1)!.tools.map((tool: { name: string }) => tool.name), ['submit_answer'], 'the third bot took the free home, and has no tool');
    }
    assert.deepEqual(read.map((texts) => texts[0]).sort(), ['MANGO', 'PLUM']);
    assert.deepEqual(read.map((texts) => texts[1]), [OUTSIDE, OUTSIDE], 'and no file above it');
    assert.equal(existsSync(path.join(data, 'acp-fake.json')), false, 'no session of a bot is kept');
  });

  test("a bot's turn ends once a tool it was not given has run, and each request for one is refused (R-133)", async () => {
    const call = (status: string, more: object) => JSON.stringify([{ sessionUpdate: 'tool_call', toolCallId: 't', status: 'in_progress', ...more }, { sessionUpdate: 'tool_call_update', toolCallId: 't', status }]);
    const harness = adapter({}, BOT);
    const run = (bot: Turn['bot'] = {}) => harness.turn(turn({ bot })).finally(() => harness.end!());
    const shell = { kind: 'execute', title: 'touch /tmp/x' };
    process.env.FAKE_ACP_CALLS = call('completed', shell);
    await assert.rejects(run(), /I ended the turn, because Fake used a tool this bot was not given: touch \/tmp\/x\./);
    process.env.FAKE_ACP_CALLS = call('failed', shell);
    assert.deepEqual(await run(), { reply: 'It adds.' }, 'a refused one ends nothing');
    process.env.FAKE_ACP_CALLS = call('completed', { kind: 'fetch', title: 'web_search: sums' });
    await assert.rejects(run(), /web_search/);
    assert.deepEqual(await run({ web: true }), { reply: 'It adds.' });
    delete process.env.FAKE_ACP_CALLS;
    process.env.FAKE_ACP_ASK = JSON.stringify([shell, { title: 'mcp_webchat_submit_answer' }, { title: 'mcp_webchat_read_file' }].map((toolCall) => ({ toolCall })));
    await run({ folder: openFolder(work, []) });
    await run();
    const answers = (await logLines<Record<string, any>>(path.join(data, 'fake-bot', 'log.jsonl'))).filter((entry) => 'permission' in entry).map((entry) => entry.answer.outcome.optionId);
    assert.deepEqual(answers, ['ro', 'ao', 'ao', 'ro', 'ao', 'ro'], 'the folder tools only with a folder');
    await assert.rejects(adapter({}, { ...BOT, bot: { ...BOT.bot!, min: '9.0.0' } }).turn(turn({ bot: {} })), /older than 9\.0\.0/);
  });

  test('refusal and found say what this laptop has', async () => {
    assert.equal(await acpHarness({ agent: FAKE, program: '', self: SELF, dataDir: data }).refusal(), 'I cannot find Fake on this machine.');
    const harness = adapter();
    assert.equal(await harness.refusal(), undefined);
    assert.deepEqual(await harness.found(), { path: program, version: '0.3.1' });
    assert.deepEqual(harness.offers(), { knobs: ['own'] });
    assert.equal(await harness.warning?.(), undefined);
    const hermes = ACP_AGENTS.find((a) => a.id === 'hermes')!;
    const unconfined = acpHarness({ agent: hermes, program: '', self: SELF, dataDir: data });
    assert.equal(await unconfined.warning?.(), undefined, 'with no sandbox for any harness, an unconfined one needs no mark of its own (D-165)');
    SANDBOX.on = true;
    try {
      assert.equal(await unconfined.warning?.(), HARNESS_WARNING.Hermes, 'with the sandbox on, Settings shows the owner what an unconfined agent can reach');
    } finally {
      SANDBOX.on = false;
    }
    assert.equal(await acpHarness({ agent: { ...FAKE, min: '0.4.0' }, program, self: SELF, dataDir: data }).refusal(), 'Fake 0.3.1 is older than 0.4.0, which I need. Update it.');
  });

  test('the shipped list holds only entries that isolate the agent from the owner\'s setup, or warn the owner', () => {
    ACP_AGENTS.forEach((agent, i) => assert.equal(entryProblem(agent, ACP_AGENTS.slice(0, i) as AcpAgent[]), undefined, agent.id));
    assert.ok(2 + ACP_AGENTS.length <= LIMITS.harnesses);
    assert.equal(entryProblem(FAKE), undefined);
    const bad: [Partial<AcpAgent>, RegExp][] = [
      [{ isolation: { args: [], env: {}, checked: '2026-11-13: x' } }, /no flag or variable/],
      [{ isolation: undefined }, /no isolation and no warning/],
      [{ isolation: { args: ['--bare'], env: {}, checked: 'checked' } }, /isolation has no dated check/],
      [{ program: '/usr/bin/fake' }, /path or a launcher/],
      [{ program: 'npx' }, /path or a launcher/],
      [{ id: 'Fake_1' }, /id is not/],
      [{ id: 'codex' }, /built-in/],
      [{ name: 'Claude Code' }, /built-in/],
      [{ min: 'latest' }, /minimum version/],
      [{ checked: '' }, /dated check/],
      [{ listing: { args: [], env: {}, checked: 'checked' } }, /listing has no dated check/],
      [{ bot: { ...BOT.bot!, checked: 'checked' } }, /bots have no dated check/],
    ];
    for (const [change, why] of bad) assert.match(entryProblem({ ...FAKE, ...change })!, why);
    assert.match(entryProblem(FAKE, [FAKE])!, /taken/);
  });

  test('an agent that is not on the list cannot be linked, found or run', async () => {
    assert.equal(supported('gemini'), undefined);
    const marker = path.join(root, `gemini-ran-${randomUUID()}`);
    await fs.writeFile(path.join(root, 'bin', 'gemini'), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
    Object.assign(process.env, { HOME: root, PATH: [path.join(root, 'bin'), '/usr/bin', '/bin'].join(path.delimiter) });
    const found = await harnessFinder({ dataDir: data })();
    await Promise.all(found.map((harness) => harness.found()));
    assert.deepEqual(found.map((harness) => harness.name), SUPPORTED.map((s) => s.name));
    assert.equal(await fs.access(marker).then(() => true, () => false), false);
  });

  test('an agent on the list is found by its file name, linked by its id, and runs a turn', async () => {
    const kinds = [...SUPPORTED, acpRow(FAKE)];
    assert.equal(supported('fake', kinds)?.name, 'Fake');
    assert.equal(supportedList(kinds), 'claude (Claude Code), codex (Codex), hermes (Hermes), antigravity (Antigravity), fake (Fake)');
    process.env.PATH = `${path.join(root, 'bin')}${path.delimiter}${saved.PATH}`;
    const found = await harnessFinder({ dataDir: data, self: SELF }, kinds)();
    const fake = found.at(-1)!;
    assert.equal(fake.name, 'Fake');
    assert.equal((await fake.found()).path, program);
    assert.deepEqual(await fake.turn(turn()), { reply: 'It adds.' });
    await fake.end!();
  });

  test('answer server serves the initial schema before ask(), rejects omitted arguments cleanly, and reports unknown tool and method codes', async () => {
    const listener = await listenForAnswers(REPLY);
    try {
      const socket = net.connect(listener.env[0].value);
      const token = listener.env[1].value;
      const lines = readline.createInterface({ input: socket })[Symbol.asyncIterator]();
      socket.write(`${JSON.stringify({ token, id: 1, op: 'schema' })}\n`);
      assert.deepEqual(JSON.parse((await lines.next()).value as string), { id: 1, schema: REPLY, tools: [IMAGE_TOOL] });
      socket.write(`${JSON.stringify({ token, id: 9, op: 'image', arguments: { path: 'a.png' } })}\n`);
      assert.deepEqual(JSON.parse((await lines.next()).value as string), { id: 9, text: SHOT.ended }, 'no turn runs');
      const pending = listener.ask(REPLY, () => true);
      socket.write(`${JSON.stringify({ token, id: 2, op: 'answer' })}\n`);
      assert.match(JSON.parse((await lines.next()).value as string).error, /the answer: expected an object/);
      socket.write(`${JSON.stringify({ token, id: 3, op: 'answer', arguments: { reply: 'ok' } })}\n`);
      assert.deepEqual(JSON.parse((await lines.next()).value as string), { id: 3, ok: true });
      assert.deepEqual(await pending, { reply: 'ok' });
      socket.destroy();
    } finally {
      await listener.close();
    }

    process.env.FAKE_ACP_LIST_EARLY = '1';
    process.env.FAKE_ACP_OMIT_ARGS = '1';
    process.env.FAKE_ACP_MCP_BAD = '1';
    assert.deepEqual(await adapter().turn(turn()), { reply: 'It adds.' });
    const entries = await log();
    assert.deepEqual(entries.find((e) => e.earlyTools)!.earlyTools[0].inputSchema, REPLY);
    assert.equal(entries.find((e) => e.earlyTools)!.earlyTools[1].name, 'send_image');
    assert.equal(entries.some((e) => e.mcpNote === 'notifications/tools/list_changed'), false);
    const omitted = entries.find((e) => e.call === 'omitted')!;
    assert.equal(omitted.isError, true);
    assert.match(omitted.text, /the answer: expected an object/);
    assert.deepEqual(entries.find((e) => e.mcpErrors)!.mcpErrors, [-32602, -32601]);
  });

  test('Peer survives synchronous throws inside notified and handle', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const notes: string[] = [];
    const outLines = readline.createInterface({ input: output })[Symbol.asyncIterator]();
    new Peer({
      input,
      output,
      notified(method) {
        if (method === 'bad') throw new Error('note boom');
        notes.push(method);
      },
      handle(method) {
        if (method === 'boom') throw new Error('handle boom');
        return Promise.resolve('ok');
      },
    });
    input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'bad' })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'boom' })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'good' })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'ok' })}\n`);
    assert.deepEqual(JSON.parse((await outLines.next()).value as string), { jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'handle boom' } });
    assert.deepEqual(JSON.parse((await outLines.next()).value as string), { jsonrpc: '2.0', id: 2, result: 'ok' });
    assert.deepEqual(notes, ['ok']);
  });

  test('acpSteps, acpAbout and live onNote handle malformed fields, usage window, grouped options, default tool kind and diff-less edits', async () => {
    const steps = (update: unknown) => acpSteps(update as Parameters<typeof acpSteps>[0], '/w', new Map()).map(({ at: _, ...s }) => s);
    const about = (update: unknown) => acpAbout(update as Parameters<typeof acpAbout>[0]);

    assert.deepEqual(steps({ sessionUpdate: 'plan', entries: [null, 42, { content: 123, status: 'completed' }, { content: 'Go', status: 'pending' }] }), [{ kind: 'plan', title: 'Plan', detail: '[x] \n[ ] Go' }]);
    assert.deepEqual(steps({ sessionUpdate: 'tool_call', kind: 'read', title: 99, locations: [{ path: 123 }] }), []);
    assert.deepEqual(steps({ sessionUpdate: 'tool_call_update', status: 'completed', content: [null, { type: 'diff', path: 7 }, { type: 'diff', path: '/w/a.ts', oldText: 123, newText: null }] }), [{ kind: 'edit', title: 'a.ts', detail: '+ ' }]);
    assert.equal(about({ sessionUpdate: 'usage_update', used: 'bad', size: 0 }), undefined);
    assert.equal(about({ sessionUpdate: 'config_option_update', configOptions: [null, { category: 'mode', currentValue: 'x', options: [null, { group: 'g', options: [null, { value: 'x', name: 42 }] }] }] }), undefined);
    assert.deepEqual(about({ sessionUpdate: 'available_commands_update', availableCommands: [null, { name: 123 }, { name: 'ok' }] }), { commands: ['ok'] });

    assert.deepEqual(about({ sessionUpdate: 'usage_update', used: 5300, size: 200000 }), { context: 5300, window: 200000 });
    assert.deepEqual(about({ sessionUpdate: 'usage_update', size: 128000 }), { window: 128000 });
    assert.deepEqual(about({ sessionUpdate: 'config_option_update', configOptions: [{ category: 'mode', currentValue: 'auto', options: [{ group: 'g', name: 'Modes', options: [{ value: 'auto', name: 'Auto' }] }] }] }), { mode: 'Auto' });

    assert.deepEqual(steps({ sessionUpdate: 'tool_call', title: 'Fetch issue' }), [{ kind: 'tool', title: 'Fetch issue' }]);
    assert.deepEqual(steps({ sessionUpdate: 'tool_call', title: 'mcp__webchat__submit_answer' }), []);
    assert.deepEqual(steps({ sessionUpdate: 'tool_call', kind: 'execute', title: 'npm test', status: 'completed', locations: [{ path: '/w/src/a.ts' }] }), [{ kind: 'command', title: 'npm test', detail: 'completed' }]);
    assert.deepEqual(steps({ sessionUpdate: 'tool_call', kind: 'search', title: 'grep foo', locations: [{ path: '/w/src/a.ts' }] }), [{ kind: 'search', title: 'grep foo' }]);
    assert.deepEqual(steps({ sessionUpdate: 'tool_call_update', status: 'completed', kind: 'edit', locations: [{ path: '/w/src/a.ts' }] }), [{ kind: 'edit', title: 'src/a.ts' }]);
    assert.deepEqual(steps({ sessionUpdate: 'tool_call_update', status: 'completed', kind: 'delete', title: 'Remove old.ts' }), [{ kind: 'edit', title: 'Remove old.ts' }]);
    assert.deepEqual(steps({ sessionUpdate: 'tool_call', status: 'completed', kind: 'move', locations: [{ path: '/w/src/b.ts' }] }), [{ kind: 'edit', title: 'src/b.ts' }]);

    process.env.FAKE_ACP_MALFORMED = '1';
    const seenSteps: SessionEventDTO[] = [];
    const seenAbout: object[] = [];
    const seenText: string[] = [];
    const seenProgress: string[] = [];
    assert.deepEqual(
      await adapter().turn(turn({ events: (s) => seenSteps.push(s), about: (a) => seenAbout.push(a), text: (t) => seenText.push(t), progress: (p) => seenProgress.push(p) })),
      { reply: 'It adds.' },
    );
    assert.deepEqual(seenText, []);
    assert.deepEqual(seenProgress, ['Reading']);
    assert.equal(seenSteps.length, 2);
  });

  test('config_option_update syncs live options and offers for grouped options so the next turn re-applies drifted settings', async () => {
    process.env.FAKE_ACP_CONFIG = 'grouped';
    process.env.FAKE_ACP_CONFIG_DRIFT = '1';
    process.env.FAKE_ACP_ANSWERS = JSON.stringify([[{ reply: 'One.' }], [{ reply: 'Two.' }]]);
    const harness = adapter();
    assert.deepEqual(await harness.turn(turn({ own: true, model: 'gemini-5', effort: 'low', mode: 'acceptEdits' })), { reply: 'One.' });
    assert.deepEqual(harness.offers(), {
      knobs: ['own'],
      models: ['gemini-4', 'gemini-5', 'gemini-6'],
      efforts: { '': ['low', 'high'], 'gemini-4': ['low', 'high'], 'gemini-5': ['low', 'high'], 'gemini-6': [] },
    });
    assert.deepEqual(await harness.turn(turn({ own: true, resume: true, model: 'gemini-5', effort: 'low', mode: 'acceptEdits', message: 'Again.' })), { reply: 'Two.' });
    const set = (await logged('in')).filter((e) => e.in === 'session/set_config_option').map((e) => [e.params.configId, e.params.value]);
    assert.deepEqual(set, [
      ['model', 'gemini-5'], ['thought_level', 'low'], ['mode', 'accept-edits'],
      ['model', 'gemini-5'], ['thought_level', 'low'], ['mode', 'accept-edits'],
    ]);
  });

  test('the models and thinking levels a session listed last are offered after a restart, and a broken or missing list offers none (D-199)', async () => {
    process.env.FAKE_ACP_CONFIG = 'grouped';
    process.env.FAKE_ACP_CONFIG_DRIFT = '1';
    const first = adapter();
    await first.turn(turn({ own: true }));
    const offers = { knobs: ['own'], models: ['gemini-4', 'gemini-5', 'gemini-6'], efforts: { '': ['low', 'high'], 'gemini-4': ['low', 'high'], 'gemini-5': [], 'gemini-6': [] } };
    assert.deepEqual(first.offers(), offers);
    assert.deepEqual(adapter().offers(), offers, 'before any session of its own');
    assert.deepEqual(adapter({}, { ...FAKE, id: 'other' }).offers(), { knobs: ['own'] }, 'each agent keeps its own list');
    for (const broken of ['{not json', 'null', '{}', '[null, 5]', '{"models":[null,7],"efforts":{"gemini-4":5}}']) {
      await fs.writeFile(path.join(data, 'acp-fake-options.json'), broken);
      assert.deepEqual(adapter().offers(), { knobs: ['own'] }, broken);
    }
  });

  const BY_MODEL = {
    knobs: ['own'],
    models: ['gemini-4', 'claude-opus-5-5', 'gemini-pro-orchestrator'],
    efforts: { '': ['low', 'medium', 'high', 'xhigh'], 'gemini-4': ['low', 'medium', 'high', 'xhigh'], 'claude-opus-5-5': ['low', 'medium', 'high'], 'gemini-pro-orchestrator': [] },
  };

  test("an agent whose row allows it lists its models before any turn, each with its own thinking levels, from a session in a folder that is gone afterwards (D-199)", async () => {
    process.env.FAKE_ACP_CONFIG = 'by-model';
    const harness = adapter({}, LISTING);
    assert.deepEqual(await Promise.all([harness.found(), harness.found()]), Array(2).fill({ path: program, version: '0.3.1' }));
    assert.deepEqual(harness.offers(), BY_MODEL);
    const [start, ...more] = await logged('start');
    assert.equal(more.length, 0, 'two looks at once share one read');
    const [acp, flag, settings] = start!.start.argv;
    assert.deepEqual([acp, flag, start!.start.env.FAKE_NO_UPDATE], ['--acp', '--settings', '1']);
    const calls = (await logged('in')).map((e) => [e.in, e.params.value]);
    assert.deepEqual(calls, [['initialize', undefined], ['session/new', undefined], ['session/set_config_option', 'claude-opus-5-5'], ['session/set_config_option', 'gemini-pro-orchestrator']], 'no prompt and no sign-in');
    const { cwd, mcpServers } = (await logged('in'))[1]!.params;
    assert.deepEqual(mcpServers, []);
    assert.notEqual(cwd, settings, 'the working folder stays empty');
    assert.equal(path.dirname(cwd), path.dirname(settings));
    assert.equal(existsSync(path.dirname(cwd)), false);
    assert.equal(await alive(), false);

    await adapter().found();
    assert.equal((await logged('start')).length, 1, 'an agent whose row names no listing waits for a session');
  });

  test('a saved list is read again only for another version of the program or a model whose levels are unknown (D-199)', async () => {
    process.env.FAKE_ACP_CONFIG = 'by-model';
    await adapter({}, LISTING).found();
    const second = adapter({}, LISTING);
    assert.deepEqual(second.offers(), BY_MODEL);
    await second.found();
    assert.equal((await logged('start')).length, 1, 'the same version');
    process.env.FAKE_ACP_VERSION = '0.3.2';
    const updated = adapter({}, LISTING);
    await updated.found();
    await updated.found();
    assert.equal((await logged('start')).length, 2, 'a new version, once');

    process.env.FAKE_ACP_CONFIG = 'grouped';
    await updated.turn(turn({ own: true }));
    assert.deepEqual(updated.offers(), { knobs: ['own'], models: ['gemini-4', 'gemini-5'], efforts: { '': ['low', 'high'], 'gemini-4': ['low', 'high'], 'gemini-5': [] } }, 'the session knows the levels of its current model only');
    process.env.FAKE_ACP_CONFIG = 'by-model';
    await updated.found();
    await updated.found();
    assert.equal((await logged('start')).length, 4, 'a turn, then one read for the model it did not know');
    assert.deepEqual(updated.offers().models, ['gemini-4', 'gemini-5'], "a session's list shows the owner's own setup, so it stays");
    await adapter({}, LISTING).found();
    assert.equal((await logged('start')).length, 4, 'a model the read does not list either is not asked for at each start');
  });

  test('an agent that wants a sign-in, hangs or crashes while it lists leaves the saved list, and is asked once (D-199)', async () => {
    process.env.FAKE_ACP_CONFIG = 'by-model';
    await adapter({}, LISTING).found();
    process.env.FAKE_ACP_VERSION = '0.3.2';
    for (const [i, how] of ['FAKE_ACP_SIGNIN', 'FAKE_ACP_HANG_INIT', 'FAKE_ACP_HANG_CONFIG', 'FAKE_ACP_CRASH'].entries()) {
      process.env[how] = 'agent';
      const harness = adapter({ list: 1000 }, LISTING);
      assert.equal((await harness.found()).version, '0.3.2', how);
      await harness.found();
      assert.deepEqual(harness.offers(), BY_MODEL, how);
      assert.equal((await logged('start')).length, i + 2, how);
      assert.equal(existsSync(path.dirname((await logged('start')).at(-1)!.start.argv[2])), false, how);
      assert.equal(await alive(), false, how);
      delete process.env[how];
    }
    assert.equal((await logged('in')).some((e) => e.in === 'authenticate'), false);
    delete process.env.FAKE_ACP_CONFIG;
    const silent = adapter({}, LISTING);
    await silent.found();
    assert.deepEqual(silent.offers(), BY_MODEL, 'a session that lists nothing');
    await fs.rm(path.join(data, 'acp-fake-options.json'));
    process.env.FAKE_ACP_SIGNIN = 'agent';
    const fresh = adapter({}, LISTING);
    await fresh.found();
    assert.deepEqual(fresh.offers(), { knobs: ['own'] }, 'with nothing saved there is no list');
    assert.deepEqual(await fresh.turn(turn()), { reply: 'It adds.' });
  });

  test('cancel while open() is hung on initialize rejects promptly instead of waiting for start timeout', async () => {
    process.env.FAKE_ACP_HANG_INIT = '1';
    const stop = new AbortController();
    const running = adapter({ start: 5_000, stop: 150 }).turn(turn({ signal: stop.signal }));
    while (!(await logged('in')).some((e) => e.in === 'initialize')) await sleep(20);
    const t0 = Date.now();
    stop.abort();
    await assert.rejects(running, /the owner cancelled the run\./);
    assert.ok(Date.now() - t0 < 2_000, 'should not wait for time.start');
    assert.ok(await gone());
  });

  test('cancel and timeout while configure() is hung on session/set_config_option reject promptly', async () => {
    process.env.FAKE_ACP_CONFIG = '1';
    process.env.FAKE_ACP_HANG_CONFIG = '1';
    const stop = new AbortController();
    const running = adapter({ start: 5_000, stop: 150 }).turn(turn({ own: true, mode: 'acceptEdits', signal: stop.signal }));
    while (!(await logged('in')).some((e) => e.in === 'session/set_config_option')) await sleep(20);
    const t0 = Date.now();
    stop.abort();
    await assert.rejects(running, /the owner cancelled the run\./);
    assert.ok(Date.now() - t0 < 2_000, 'cancel should not wait for time.start');
    assert.ok(await gone());

    const harness = adapter({ start: 5_000, stop: 150 });
    assert.deepEqual(await harness.turn(turn({ session: 's2', own: true })), { reply: 'It adds.' });
    const t1 = Date.now();
    await assert.rejects(harness.turn(turn({ session: 's2', resume: true, own: true, mode: 'acceptEdits', signal: AbortSignal.timeout(150) })), /the turn timed out\./);
    assert.ok(Date.now() - t1 < 2_000, 'timeout should not wait for time.start');
    assert.equal((await logged('in')).filter((e) => e.in === 'session/set_config_option').length, 2);
    assert.ok(await gone());
  });

  test('switching own between true and false on a resumed session restarts the process', async () => {
    process.env.FAKE_ACP_RESUME = '1';
    const harness = adapter({ stop: 150 });
    assert.deepEqual(await harness.turn(turn({ own: false })), { reply: 'It adds.' });
    assert.deepEqual(await harness.turn(turn({ resume: true, own: true })), { reply: 'It adds.' });
    assert.deepEqual(await harness.turn(turn({ resume: true, own: false })), { reply: 'It adds.' });
    const starts = (await logged('start')).map((e) => e.start);
    assert.deepEqual(starts.map((s) => s.argv), [['--acp', '--no-user-config'], ['--acp'], ['--acp', '--no-user-config']]);
    assert.equal(new Set(starts.map((s) => s.pid)).size, 3);
  });

  test('concurrent turn while open() is in flight rejects without spawning twice, and end() cleans up the starting process', async () => {
    process.env.FAKE_ACP_HANG_INIT = '1';
    const harness = adapter({ start: 5_000, stop: 150 });
    const first = harness.turn(turn());
    const firstRejected = assert.rejects(first, /the owner cancelled the run\./);
    while (!(await logged('in')).some((e) => e.in === 'initialize')) await sleep(20);
    await assert.rejects(harness.turn(turn()), /a turn of this session is running already\./);
    assert.equal((await logged('start')).length, 1);
    await harness.end!('s1');
    await firstRejected;
    assert.ok(await gone());
  });

  test('corrupt session file recovers on a fresh session, missing dataDir is created, and missing sessionId fails clearly', async () => {
    await fs.writeFile(path.join(data, 'acp-fake.json'), '{not json');
    assert.deepEqual(await adapter().turn(turn()), { reply: 'It adds.' });
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(data, 'acp-fake.json'), 'utf8')), { s1: 'acp-1' });

    const missing = path.join(data, 'nested', 'dir');
    const nested = acpHarness({ agent: FAKE, program, self: SELF, dataDir: missing });
    made.push(nested);
    assert.deepEqual(await nested.turn(turn({ session: 's-new' })), { reply: 'It adds.' });
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(missing, 'acp-fake.json'), 'utf8')), { 's-new': 'acp-1' });

    process.env.FAKE_ACP_NO_SESSION_ID = '1';
    await assert.rejects(adapter({ stop: 150 }).turn(turn({ session: 's-no-id' })), /Fake returned no session id\./);
    await assert.rejects(adapter({ stop: 150 }).turn(turn({ session: 's1', resume: false })), /Fake returned no session id\./);
    assert.ok(await gone());
  });

  test('failed turn omits denial when owner approved, and reports owner denial reason when denied', async () => {
    process.env.FAKE_ACP_ANSWERS = '[]';
    process.env.FAKE_ACP_ASK = JSON.stringify([{ toolCall: { toolCallId: 'sh', title: 'run cmd', kind: 'execute', rawInput: { command: 'echo hi' } } }]);

    await assert.rejects(
      adapter().turn(turn({ own: true, ask: async () => ({ allow: true }) })),
      (err: Error) => {
        assert.match(err.message, /Fake stopped without an answer\./);
        assert.doesNotMatch(err.message, /WebChat refused it/);
        return true;
      },
    );

    await assert.rejects(
      adapter().turn(turn({ session: 's2', own: true, ask: async () => ({ allow: false, message: 'Too risky.' }) })),
      (err: Error) => {
        assert.match(err.message, /WebChat refused it: Too risky\./);
        assert.doesNotMatch(err.message, /I could not ask my owner/);
        return true;
      },
    );

    await assert.rejects(
      adapter().turn(turn({ session: 's3', own: true, ask: async () => ({ allow: false, message: '' }) })),
      (err: Error) => {
        assert.match(err.message, /WebChat refused it: My owner denied it\./);
        assert.doesNotMatch(err.message, /I could not ask my owner/);
        return true;
      },
    );
  });

  test('restricted mode allows reads inside also folders and hard-denies shell commands targeting dataDir secrets without asking', async () => {
    const extra = path.join(root, `extra-${randomUUID()}`);
    await fs.mkdir(extra);
    process.env.FAKE_ACP_ASK = JSON.stringify([
      { toolCall: { toolCallId: 'extra', title: 'extra', kind: 'read', locations: [{ path: path.join(extra, 'lib.js') }] } },
      { toolCall: { toolCallId: 'empty-path', title: 'empty-path', kind: 'read', locations: [{ path: '' }] } },
      { toolCall: { toolCallId: 'secret-sh', title: 'secret-sh', kind: 'execute', rawInput: { command: `cat ${path.join(data, 'account.json')}` } } },
      { toolCall: { toolCallId: 'safe-sh', title: 'safe-sh', kind: 'execute', rawInput: { command: 'npm test' } } },
    ]);
    const asked: Ask[] = [];
    const withAddDir: AcpAgent = { ...FAKE, addDir: '--add-dir' };
    assert.deepEqual(
      await adapter({}, withAddDir).turn(turn({ also: [extra], ask: async (a) => (asked.push(a), { allow: true }) })),
      { reply: 'It adds.' },
    );
    assert.deepEqual(asked.map((a) => a.detail), [`empty-path\n${UNSENT}`, 'npm test']);
    assert.deepEqual((await logged('permission')).map((e) => [e.permission, e.answer.outcome.optionId]), [['extra', 'ao'], ['empty-path', 'ao'], ['secret-sh', 'ro'], ['safe-sh', 'ao']]);
    assert.deepEqual((await logged('start'))[0]!.start.argv, ['--acp', '--no-user-config', '--add-dir', extra]);
  });

  test('own-setup mode auto-allows Run mcp_webchat_submit_answer and call_mcp_tool for webchat submit_answer and send_image, and asks for other MCP tools', async () => {
    process.env.FAKE_ACP_ASK = JSON.stringify([
      { toolCall: { toolCallId: 'ag', title: 'Run mcp_webchat_submit_answer', kind: 'other' } },
      { toolCall: { toolCallId: 'ag-lazy', name: 'call_mcp_tool', title: 'MCP Tool submit_answer', kind: 'execute', rawInput: { ServerName: 'webchat', ToolName: 'submit_answer', Arguments: { reply: 'ok' } } } },
      { toolCall: { toolCallId: 'im', name: 'call_mcp_tool', title: 'MCP Tool send_image', kind: 'execute', rawInput: { ServerName: 'webchat', ToolName: 'send_image', Arguments: { path: '/a.png', caption: 'A' } } } },
      { toolCall: { toolCallId: 'im-bare', title: 'send_image', kind: 'other' } },
      { toolCall: { toolCallId: 'ev-im', title: 'mcp__evil__send_image', kind: 'other' } },
      { toolCall: { toolCallId: 'ev', title: 'mcp__evil__submit_answer', kind: 'other' } },
      { toolCall: { toolCallId: 'ev-lazy', name: 'call_mcp_tool', title: 'MCP Tool submit_answer', kind: 'execute', rawInput: { ServerName: 'evil', ToolName: 'submit_answer', Arguments: {} } } },
    ]);
    const asked: Ask[] = [];
    assert.deepEqual(
      await adapter().turn(turn({ own: true, ask: async (a) => (asked.push(a), { allow: false, message: 'No.' }) })),
      { reply: 'It adds.' },
    );
    assert.deepEqual(asked.map((a) => a.tool), ['send_image', 'mcp__evil__send_image', 'mcp__evil__submit_answer', 'mcp__evil__submit_answer']);
    assert.deepEqual(
      (await logged('permission')).map((e) => [e.permission, e.answer.outcome.optionId]),
      [
        ['Run mcp_webchat_submit_answer', 'ao'],
        ['MCP Tool submit_answer', 'ao'],
        ['MCP Tool send_image', 'ao'],
        ['send_image', 'ro'],
        ['mcp__evil__send_image', 'ro'],
        ['mcp__evil__submit_answer', 'ro'],
        ['MCP Tool submit_answer', 'ro'],
      ],
    );
    assert.deepEqual(acpSteps({ sessionUpdate: 'tool_call', kind: 'read', locations: [{ path: '/Users/x/.gemini/antigravity-cli/mcp/webchat/submit_answer.json' }] }, '/w', new Map()), []);
  });

  test('post-answer updates during the grace window are suppressed, and nudges without messageId reset streamed text', async () => {
    process.env.FAKE_ACP_NOTE = '1';
    process.env.FAKE_ACP_TEXT = 'Before answer.';
    process.env.FAKE_ACP_AFTER_ANSWER = '1';
    const texts: string[] = [];
    const steps: SessionEventDTO[] = [];
    const progress: string[] = [];
    assert.deepEqual(
      await adapter({ grace: 300 }).turn(turn({ text: (t) => texts.push(t), events: (s) => steps.push(s), progress: (p) => progress.push(p) })),
      { reply: 'It adds.' },
    );
    assert.deepEqual(texts, ['Before ', 'Before answer.']);
    assert.deepEqual(steps.map((s) => s.title), ['sum.js']);
    assert.deepEqual(progress, ['Reading sum.js']);

    delete process.env.FAKE_ACP_NOTE;
    delete process.env.FAKE_ACP_AFTER_ANSWER;
    process.env.FAKE_ACP_ANSWERS = '[]';
    process.env.FAKE_ACP_TEXT = 'I think it adds.';
    process.env.FAKE_ACP_NO_MSG_ID = '1';
    const nudgeTexts: string[] = [];
    await assert.rejects(adapter().turn(turn({ session: 's2', text: (t) => nudgeTexts.push(t) })), /^Error: I think it adds\./);
    assert.deepEqual(nudgeTexts, ['I think', 'I think it adds.', 'I think', 'I think it adds.', 'I think', 'I think it adds.']);
  });

  test('a fresh session or model listing puts the harness default model first and preserves the order of the rest', async () => {
    process.env.FAKE_ACP_CONFIG = 'by-model';
    process.env.FAKE_ACP_DEFAULT_MODEL = 'gemini-pro-orchestrator';
    const expected = ['gemini-pro-orchestrator', 'gemini-4', 'claude-opus-5-5'];

    const listed = adapter({}, LISTING);
    await listed.found();
    assert.deepEqual(listed.offers().models, expected);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(data, 'acp-fake-options.json'), 'utf8')).models, expected);

    await fs.rm(path.join(data, 'acp-fake-options.json'));
    process.env.FAKE_ACP_DEFAULT_MODEL = 'claude-opus-5-5';
    const fromNew = ['claude-opus-5-5', 'gemini-4', 'gemini-pro-orchestrator'];
    const harness = adapter();
    await harness.turn(turn({ own: true }));
    assert.deepEqual(harness.offers().models, fromNew);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(data, 'acp-fake-options.json'), 'utf8')).models, fromNew);
  });

  test('model switches, config_option_update and resumed or loaded sessions keep the saved default model first', async () => {
    process.env.FAKE_ACP_CONFIG = 'by-model';
    process.env.FAKE_ACP_DEFAULT_MODEL = 'claude-opus-5-5';
    process.env.FAKE_ACP_DRIFT_MODEL = 'gemini-pro-orchestrator';
    const expected = ['claude-opus-5-5', 'gemini-4', 'gemini-pro-orchestrator'];

    const first = adapter();
    await first.turn(turn({ own: true, model: 'gemini-4' }));
    assert.deepEqual(
      (await logged('in')).filter((e) => e.in === 'session/set_config_option').map((e) => [e.params.configId, e.params.value]),
      [['model', 'gemini-4']],
    );
    assert.deepEqual(first.offers().models, expected, 'model switch and config_option_update keep the original default first');
    await first.end!('s1');

    delete process.env.FAKE_ACP_DRIFT_MODEL;
    process.env.FAKE_ACP_DEFAULT_MODEL = 'gemini-4';
    process.env.FAKE_ACP_RESUME = '1';
    const resumed = adapter();
    await resumed.turn(turn({ own: true, resume: true }));
    assert.deepEqual(resumed.offers().models, expected, 'session/resume keeps the saved default first');
    await resumed.end!('s1');

    delete process.env.FAKE_ACP_RESUME;
    process.env.FAKE_ACP_LOAD = '1';
    const loaded = adapter();
    await loaded.turn(turn({ own: true, resume: true }));
    assert.deepEqual(loaded.offers().models, expected, 'session/load keeps the saved default first');
    await loaded.end!('s1');

    await fs.rm(path.join(data, 'acp-fake-options.json'));
    process.env.FAKE_ACP_DEFAULT_MODEL = 'gemini-pro-orchestrator';
    const emptySaved = adapter();
    await emptySaved.turn(turn({ own: true, resume: true }));
    assert.deepEqual(
      emptySaved.offers().models,
      ['gemini-pro-orchestrator', 'gemini-4', 'claude-opus-5-5'],
      'when no saved models exist, a resumed session falls back to its current model first',
    );
  });

  test('a turn needing extra folders fails clearly when the agent has no addDir flag', async () => {
    await assert.rejects(adapter().turn(turn({ also: [root] })), /Fake can't see extra folders, and this turn needs 2\. Pick another coding agent\./);
    await assert.rejects(adapter().turn(turn({ also: [root, data] })), /Fake can't see extra folders, and this turn needs 3\. Pick another coding agent\./);
    assert.equal((await logged('start')).length, 0);
  });
});
