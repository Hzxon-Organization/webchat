import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { claudeHarness, onPath } from '../agent/claude.ts';
import { codexHarness, mcpServerNames } from '../agent/codex.ts';
import { searchDirs } from '../agent/harnesses.ts';
import { FAKE_CLAUDE, FAKE_CODEX, logLines } from './fakes.ts';

const SCHEMA = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };

test('Codex: a restricted run finds each MCP server of the config to turn off, in every form TOML has for one', () => {
  const forms: Record<string, string[]> = {
    '[mcp_servers.plain]\ncommand = "a"\n[mcp_servers.plain.env]\nA = "1"': ['plain'],
    '[ mcp_servers . spaced ]\ncommand = "a"': ['spaced'],
    "[mcp_servers.'literal']\ncommand = 'a'": ['literal'],
    '["mcp_servers"."odd.name"] # a comment\ncommand = "a"': ['odd.name'],
    'mcp_servers.dotted.command = "a"\nmcp_servers.dotted.args = ["-y"]': ['dotted'],
    '[mcp_servers]\ninline = { command = "a", args = ["b, c"] }\nkeyed.command = "d"': ['inline', 'keyed'],
    'mcp_servers = { first = { command = "a", env = { A = "1" } }, "second one" = { url = "b" } }': ['first', 'second one'],
    '# [mcp_servers.commented]\nnote = """\n[mcp_servers.quoted]\n"""\n[profiles.p]\nmcp_servers.nested.command = "a"': [],
  };
  for (const [config, names] of Object.entries(forms)) assert.deepEqual(mcpServerNames(config), names, config);
});

for (const [name, fake, harnessOf] of [['Codex', FAKE_CODEX, codexHarness], ['Claude Code', FAKE_CLAUDE, claudeHarness]] as const) {
  test(`${name}: a cancel while the process opens fails the turn before it starts`, async () => {
    const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-cancel-')));
    const [program, log] = [path.join(dir, 'harness'), path.join(dir, 'log')];
    await fs.writeFile(program, fake, { mode: 0o755 });
    Object.assign(process.env, { FAKE_CODEX_LOG: log, FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_COMMIT: '0', CODEX_HOME: path.join(dir, 'codex') });
    const harness = harnessOf(program, dir);
    try {
      const stop = new AbortController();
      const turn = harness.turn({ cwd: dir, session: 's-1', resume: false, message: 'Go', schema: SCHEMA, setup: {}, signal: stop.signal });
      stop.abort();
      await assert.rejects(turn, /the owner cancelled the run/);
      const turns = (await logLines<object>(log)).filter((entry) => 'input' in entry);
      assert.deepEqual(turns, [], 'no turn reached the harness');
    } finally {
      await harness.end?.();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
}

test('Claude Code: a turn its timeout cuts says so, never that the owner cancelled it', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-timeout-')));
  const program = path.join(dir, 'harness');
  await fs.writeFile(program, FAKE_CLAUDE, { mode: 0o755 });
  Object.assign(process.env, { FAKE_CLAUDE_LOG: path.join(dir, 'log'), FAKE_CLAUDE_COMMIT: '0' });
  const harness = claudeHarness(program, dir);
  try {
    const stop = new AbortController();
    const turn = harness.turn({ cwd: dir, session: 's-1', resume: false, message: 'Go', schema: SCHEMA, setup: {}, signal: stop.signal });
    stop.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    await assert.rejects(turn, /the turn timed out/);
  } finally {
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

const MESSAGES_CODEX = String.raw`#!/usr/bin/env node
import readline from 'node:readline';
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');
for await (const line of readline.createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') send({ id, result: {} });
  else if (method === 'thread/start') send({ id, result: { thread: { id: 'thread-1' } } });
  else if (method === 'turn/start') {
    send({ id, result: { turn: { id: 'turn-1' } } });
    for (const { threadId = 'thread-1', ...item } of JSON.parse(process.env.FAKE_CODEX_MESSAGES)) send({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', ...item } } });
    send({ method: 'turn/completed', params: { turn: { id: 'turn-1', status: 'completed' } } });
  }
}
`;

test("Codex: a turn's answer is its last message, or the one Codex marks final", async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-phase-')));
  const program = path.join(dir, 'codex');
  await fs.writeFile(program, MESSAGES_CODEX, { mode: 0o755 });
  process.env.CODEX_HOME = path.join(dir, 'home');
  const harness = codexHarness(program, dir);
  const ask = (session: string, messages: object[]) => {
    process.env.FAKE_CODEX_MESSAGES = JSON.stringify(messages);
    return harness.turn({ cwd: dir, session, resume: false, message: 'What does sum.js do?', schema: SCHEMA, setup: {}, signal: new AbortController().signal });
  };
  try {
    assert.deepEqual(await ask('s-1', [{ text: 'I will read sum.js first.' }, { text: '{"reply":"It adds."}' }]), { reply: 'It adds.' }, 'with no phase, the last');
    assert.deepEqual(await ask('s-2', [{ phase: 'commentary', text: 'Reading.' }, { phase: 'final_answer', text: '{"reply":"Marked."}' }, { text: 'Done.' }]), { reply: 'Marked.' }, 'the final one, whatever comes after it');
    assert.deepEqual(await ask('s-3', [{ text: '{"reply":"Its own."}' }, { threadId: 'child', phase: 'final_answer', text: 'The subagent is done.' }]), { reply: 'Its own.' }, "never a subagent's");
  } finally {
    delete process.env.FAKE_CODEX_MESSAGES;
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("the finder looks in the newest nvm Node's bin, by version number, not by name", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-nvm-'));
  const nvm = path.join(home, '.nvm', 'versions', 'node');
  for (const version of ['v9.11.2', 'v20.9.0', 'v20.11.1']) await fs.mkdir(path.join(nvm, version, 'bin'), { recursive: true });
  try {
    const nvmDirs = (await searchDirs(home)).filter((dir) => dir.startsWith(nvm));
    assert.deepEqual(nvmDirs, [path.join(nvm, 'v20.11.1', 'bin')]);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('on Windows the finder takes the .exe, never the scripts npm installs, which need a shell (K-307)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-exe-'));
  const [npm, bin] = [path.join(dir, 'npm'), path.join(dir, 'bin')];
  const program = path.join(bin, 'codex.exe');
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  for (const file of [path.join(npm, 'codex'), path.join(npm, 'codex.cmd'), program]) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '', { mode: 0o755 });
  }
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  try {
    assert.equal(await onPath('codex', [bin]), program);
    assert.equal(await onPath('codex', [npm, bin]), program);
  } finally {
    Object.defineProperty(process, 'platform', platform);
    await fs.rm(dir, { recursive: true, force: true });
  }
});
