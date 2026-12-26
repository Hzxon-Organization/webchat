import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { gateFor } from '../agent/acp-agents.ts';
import { LocalBench } from '../agent/bench.ts';
import { claudeArgs, talkCheck } from '../agent/claude.ts';
import { codexHarness } from '../agent/codex.ts';
import { openFolder } from '../agent/folder.ts';
import type { Harness, Turn } from '../agent/harness.ts';
import { OUTSIDE } from '../agent/rulebook.ts';
import { named, WALLED, walled } from '../agent/wall.ts';
import { setEnv, withEnv } from './agentHelpers.ts';
import { FAKE_CODEX, logLines } from './fakes.ts';

const exec = promisify(execFile);
let root: string;
let inside: string;
let secret: string;

before(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-wall-')));
  [inside, secret] = [path.join(root, 'notes'), path.join(root, 'outside', 'secret.txt')];
  await fs.mkdir(path.join(inside, 'week 1'), { recursive: true });
  await fs.mkdir(path.dirname(secret));
  await fs.writeFile(secret, 'KIWI');
  await fs.writeFile(path.join(inside, 'biology.md'), 'MANGO');
  await fs.symlink(secret, path.join(inside, 'link.txt'));
  await fs.symlink(path.dirname(secret), path.join(inside, 'linked'));
});

after(() => fs.rm(root, { recursive: true, force: true }));

test('a bot lists and reads its folder, and no path, link or secret leads it out (R-133)', async () => {
  const keys = path.join(inside, 'keys');
  await fs.mkdir(keys);
  await fs.writeFile(path.join(keys, 'token'), 'KIWI');
  const folder = openFolder(inside, [keys]);
  assert.equal(await folder('list_files', {}), 'biology.md\nkeys/\nlink.txt\nlinked\nweek 1/');
  assert.equal(await folder('list_files', { path: 'week 1' }), 'The folder is empty.');
  assert.equal(await folder('read_file', { path: 'biology.md' }), 'MANGO');
  for (const out of [secret, '../outside/secret.txt', 'link.txt', 'linked/secret.txt', 'week 1/../../outside/secret.txt', '/etc/passwd', '..', '/', os.homedir()]) {
    for (const tool of ['read_file', 'list_files']) assert.equal(await folder(tool, { path: out }), OUTSIDE, `${tool} ${out}`);
  }
  assert.doesNotMatch(await folder('read_file', { path: 'keys/token' }), /KIWI/, "the agent's own files stay closed even inside the folder");
  assert.equal(await folder('write_file', { path: 'biology.md', text: 'x' }), 'You have no such tool.');
  for (const odd of [undefined, null, 'x', { path: 7 }, { path: 'none.md' }, { path: 'week 1' }]) assert.match(await folder('read_file', odd), /^(That is no file|There is nothing at that path)\.$/);
});

test('a bot reads a long file in parts that end at a line, and no file that is not text (R-133)', async () => {
  const lines = Array.from({ length: 30_000 }, (_, i) => `row ${i} é`);
  await fs.writeFile(path.join(inside, 'long.csv'), lines.join('\n'));
  await fs.writeFile(path.join(inside, 'photo.png'), Buffer.from([137, 80, 78, 71, 0, 0]));
  const folder = openFolder(inside, []);
  let [text, offset, parts] = ['', 0, 0];
  for (;;) {
    const part = await folder('read_file', { path: 'long.csv', offset });
    const more = /\n\[The file goes on\. Read it from offset (\d+)\.\]$/.exec(part);
    text += more ? part.slice(0, more.index) : part;
    parts++;
    if (!more) break;
    offset = Number(more[1]);
  }
  assert.equal(text, lines.join('\n'));
  assert.ok(parts > 2, `${parts} parts`);
  assert.equal(await folder('read_file', { path: 'photo.png' }), 'That is no text file, so I cannot read it to you.');
});

async function botTurn(home: string, message: string, bot: { folder?: string }) {
  const heard: string[] = [];
  const harness = {
    name: 'Codex',
    offers: () => ({ knobs: ['bot'] }),
    turn: async (turn: Turn) => (heard.push(turn.message), { reply: await turn.bot?.folder?.('list_files', {}) }),
  } as unknown as Harness;
  const bench = new LocalBench([harness], undefined, path.join(home, 'runner'));
  const { answer } = await bench.turn({ harness: 'Codex', cwd: root, session: 's', resume: false, message, schema: {}, schemas: [], setup: { claudeMd: false, skills: [], noAttribution: false }, bot }, { signal: new AbortController().signal });
  return { heard: heard[0], reply: (answer as { reply?: string }).reply };
}

test('no text a bot hears makes its coding agent open an address or a file by itself (R-133)', async () => {
  const text = 'The items that hold "@url:https://evil.example/?d=x": (@file:a) é@url:b /@folder:c @diff @~/.claude.json, from ana@campus.ac.id';
  const { heard } = await botTurn(path.join(root, 'agent'), text, {});
  assert.equal(heard, text.replaceAll('@', '\uff20').replace('ana\uff20', 'ana@'));
});

test("a bot gets no folder that holds the agent's own keys, or lies among them (R-133)", { skip: !WALLED && 'only a Mac has the wall' }, async () => {
  const home = path.join(root, 'user', '.webchat');
  const [notes, link] = [path.join(root, 'user', 'notes'), path.join(root, 'user', 'notes', 'home')];
  for (const dir of [path.join(home, 'laptop'), notes]) await fs.mkdir(dir, { recursive: true });
  await fs.symlink(path.join(root, 'user'), link);
  for (const folder of [root, path.join(root, 'user'), home, path.join(home, 'laptop'), link]) await assert.rejects(botTurn(home, 'x', { folder }), /holds my own keys/, folder);
  assert.equal((await botTurn(home, 'x', { folder: notes })).reply, 'home');
});

test('behind the wall a command reads and writes only what it was given, reaches no other program and ends none (R-133)', { skip: !WALLED && 'only a Mac has the wall' }, async () => {
  const home = path.join(root, 'home');
  await fs.mkdir(path.join(home, 'kept'), { recursive: true });
  const [mine, theirs] = [path.join(home, 'mine.sock'), path.join(root, 'theirs.sock')];
  const servers = await Promise.all([mine, theirs].map((at) => new Promise<net.Server>((resolve) => {
    const server = net.createServer((socket) => socket.end()).listen(at, () => resolve(server));
  })));
  const other = spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
  const run = async (script: string) => {
    const [command, args] = await walled('/bin/sh', ['-c', script], { reads: [path.join(inside, 'biology.md')], writes: [home], keeps: [named(root, 'auth[^/]*')] });
    return exec(command, args, { cwd: home }).then(({ stdout }) => stdout.trim(), () => 'refused');
  };
  try {
    assert.equal(await run(`cat '${inside}/biology.md'`), 'MANGO');
    assert.equal(await run('echo hi > a.txt && cat a.txt'), 'hi');
    assert.equal(await run(`echo new > '${root}/auth.json' && cat '${root}/auth.json'`), 'new', 'a sign-in it refreshed is kept');
    for (const script of [
      `cat '${secret}'`,
      `cat '${inside}/link.txt'`,
      `ln -s '${secret}' out.txt; cat out.txt`,
      `ln '${secret}' hard.txt && cat hard.txt`,
      `ls '${path.dirname(secret)}'`,
      `ls '${os.homedir()}'`,
      `echo x > '${root}/outside/new.txt'`,
      `echo x >> '${inside}/biology.md'`,
      `rm '${inside}/biology.md'`,
      `/usr/bin/nc -U '${theirs}' < /dev/null`,
      `kill ${other.pid}`,
      '/usr/bin/open -g .',
      `/usr/bin/osascript -e 'tell application "Finder" to count windows'`,
      '/usr/bin/sandbox-exec -p "(version 1)(allow default)" /bin/cat ' + `'${secret}'`,
    ]) assert.equal(await run(script), 'refused', script);
    assert.equal(await run(`/usr/bin/nc -U '${mine}' < /dev/null; echo done`), 'done');
    assert.equal(other.exitCode ?? other.signalCode, null, 'the other program still runs');
    assert.equal(await fs.readFile(path.join(inside, 'biology.md'), 'utf8'), 'MANGO');
  } finally {
    other.kill();
    servers.forEach((server) => server.close());
  }
});

test("Antigravity's hook lets through only WebChat's tools, and a search when the bot has it (R-133)", () => {
  const decide = (toolCall: unknown, web = false) => (JSON.parse(gateFor(JSON.stringify({ toolCall }), web)) as { decision: string }).decision;
  assert.equal(decide({ name: 'call_mcp_tool', args: { ServerName: 'webchat', ToolName: 'read_file' } }), 'allow');
  assert.equal(decide({ name: 'search_web', args: {} }, true), 'allow');
  for (const call of [
    { name: 'search_web', args: {} },
    { name: 'run_command', args: { ServerName: 'webchat' } },
    { name: 'call_mcp_tool', args: { ServerName: 'github' } },
    { name: 'call_mcp_tool' },
    ...['view_file', 'write_file', 'invoke_subagent', 'read_url_content'].map((name) => ({ name, args: {} })),
    null,
    undefined,
  ]) assert.equal(decide(call), 'deny', JSON.stringify(call));
  for (const input of ['', 'null', '[]', '{"toolCall":7}', 'not json']) assert.match(gateFor(input, true), /"deny"/, input);
});

test("Claude Code gets a bot's tools and no other, and a turn whose first line shows more is refused (R-133)", () => {
  const args = (bot: Turn['bot'], mcp?: string) => claudeArgs({ settings: '/s.json', session: 's', resume: false, schema: {}, bot, mcp, own: true, mode: 'auto', skills: '/k', claudeMd: '/c.md', also: ['/a'] });
  const after = (all: string[], flag: string) => (all.includes(flag) ? all[all.indexOf(flag) + 1] : undefined);
  const [bare, full] = [args({}), args({ folder: openFolder(inside, []), web: true }, '/m.json')];
  assert.deepEqual([after(bare, '--tools'), after(bare, '--allowedTools'), after(bare, '--mcp-config'), after(bare, '--setting-sources')], ['', undefined, undefined, '']);
  assert.deepEqual([after(full, '--tools'), after(full, '--allowedTools'), after(full, '--mcp-config')], ['WebSearch', 'WebSearch,mcp__webchat__list_files,mcp__webchat__read_file', '/m.json']);
  for (const all of [bare, full]) {
    for (const flag of ['--restricted', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) assert.ok(all.includes(flag), flag);
    assert.equal(after(all, '--permission-prompts'), 'none');
    assert.ok(!all.some((arg) => ['/a', '/k', '/c.md'].includes(arg)), "none of the owner's setup");
  }
  const init = (more: object) => JSON.stringify({ type: 'system', subtype: 'init', tools: ['StructuredOutput'], mcp_servers: [], skills: [], slash_commands: [], plugins: [], ...more });
  const folder = { folder: openFolder(inside, []) };
  const given = init({ tools: ['StructuredOutput', 'mcp__webchat__list_files', 'mcp__webchat__read_file'], mcp_servers: [{ name: 'webchat', status: 'connected' }] });
  assert.equal(talkCheck(given, folder), true);
  assert.match(String(talkCheck(given, {})), /more than it was given: mcp__webchat__list_files/);
  assert.match(String(talkCheck(init({ tools: ['StructuredOutput', 'WebSearch', 'Bash'] }), { web: true })), /given: Bash\./);
});

test('Codex starts a bot with each of its own features off, in a read-only sandbox, and ends the turn on a tool the bot lacks (R-133)', async () => {
  const program = path.join(root, 'codex');
  const work = path.join(root, 'work');
  const log = path.join(work, 'codex.log');
  await fs.mkdir(work);
  await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
  const restore = setEnv({ FAKE_CODEX_LOG: log, CODEX_HOME: path.join(root, 'codex-home') });
  const harness = codexHarness(program, path.join(root, 'data'));
  const steps: string[] = [];
  const run = (bot: Turn['bot'], items: object[] = []) =>
    withEnv({ FAKE_CODEX_MORE: JSON.stringify(items.map(({ threadId, ...item }: { threadId?: string }) => ({ method: 'item/completed', params: { threadId, item } }))) }, () =>
      harness.turn({ cwd: work, session: 'bot', resume: false, message: 'Hi', schema: { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] }, setup: {}, bot, signal: new AbortController().signal, events: (e) => steps.push(e.title) }),
    );
  try {
    assert.deepEqual(await run({ folder: openFolder(inside, []) }, [{ type: 'mcpToolCall', server: 'webchat_bot', tool: 'read_file', status: 'completed' }]), { reply: 'It adds.' });
    const { args, params } = (await logLines<{ method?: string; args: string[]; params: Record<string, unknown> }>(log)).find((entry) => entry.method === 'thread/start')!;
    assert.deepEqual(args.flatMap((arg, i) => (arg === '--disable' ? [args[i + 1]] : [])), ['shell_tool', 'multi_agent'], 'each that is on, but for the one its tool calls need');
    for (const setting of ['web_search="disabled"', 'agents.enabled=false', 'project_doc_max_bytes=0', 'notify=[]']) assert.ok(args.includes(setting), setting);
    assert.equal(args.filter((arg) => arg.startsWith('mcp_servers.webchat_bot={url="http://127.0.0.1:')).length, 1);
    assert.deepEqual([params.sandbox, params.approvalPolicy, params.ephemeral], ['read-only', 'never', true]);
    for (const [item, why] of [
      [{ type: 'commandExecution', command: 'touch x', status: 'completed' }, /not given: touch x\./],
      [{ type: 'commandExecution', command: 'touch y', status: 'completed', threadId: 'child' }, /not given: touch y\./],
      [{ type: 'fileChange', status: 'completed', changes: [] }, /not given: apply_patch\./],
      [{ type: 'mcpToolCall', server: 'github', tool: 'push' }, /not given: push \(github\)\./],
      [{ type: 'webSearch', query: 'x' }, /not given: web search\./],
      [{ type: 'collabAgentToolCall' }, /not given: collabAgentToolCall\./],
    ] as const) await assert.rejects(run({}, [item]), why);
    assert.deepEqual(await run({ web: true }, [{ type: 'webSearch', query: 'x' }]), { reply: 'It adds.' });
    steps.length = 0;
    await run({}, [{ type: 'fileChange', status: 'failed', startedAtMs: 0, changes: [{ path: program, kind: { type: 'add' }, diff: FAKE_CODEX }] }]);
    assert.deepEqual(steps, ['Plan'], 'a guess at what a file holds is never checked for a bot (K-373)');
  } finally {
    restore();
    await harness.end?.();
  }
});
