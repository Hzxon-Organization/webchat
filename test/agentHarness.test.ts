import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { acpHarness } from '../agent/acp.ts';
import { ACP_AGENTS } from '../agent/acp-agents.ts';
import { openApprover, type Call } from '../agent/approve.ts';
import { claudeAbout, claudeEvents, claudeHarness, claudeText } from '../agent/claude.ts';
import { codexHarness, COUNT_PATCH } from '../agent/codex.ts';
import { doingOf, ForkRefused, partialReply, type Ask, type Harness, type Later, type Reply, type Turn } from '../agent/harness.ts';
import { LIMITS, type ModelSpend, type PlanLimits, type SessionAboutDTO, type SessionEventDTO } from '../shared/types.ts';
import { clip, draftOf, parts } from '../agent/drafts.ts';
import { LocalBench, worktreeGit } from '../agent/bench.ts';
import { type NoForm } from '../agent/answer.ts';
import { readStateSync } from '../agent/pluginFiles.ts';
import { OUTSIDE } from '../agent/rulebook.ts';
import { Quiet } from '../agent/runner.ts';
import { FAKE_CLAUDE, FAKE_CODEX, logLines } from './fakes.ts';
import pkg from '../package.json' with { type: 'json' };
import { askUpdater, callRoom } from '../agent/room.ts';
import { ROOM_GONE } from '../agent/setup.ts';
import { sh, git, withEnv, setEnv, waitFor, grantingPermits } from './agentHelpers.ts';

test("runs git in a worktree on the git folder its checkout lists, whatever the worktree's .git file says", async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'worktree-git-')));
  // The checkout is reached through a link, and its worktree's pointer is relative, as git 2.48 can write it.
  await fs.mkdir(path.join(dir, 'real'));
  await fs.symlink(path.join(dir, 'real'), path.join(dir, 'link'));
  const project = path.join(dir, 'link', 'app');
  await sh('git', ['init', '-q', project]);
  await git(project, 'commit', '-q', '--allow-empty', '-m', 'Start');
  const worktree = path.join(project, '.claude', 'worktrees', 'k-7');
  await git(project, 'worktree', 'add', '-q', '--detach', worktree);
  const admin = path.join(dir, 'real', 'app', '.git', 'worktrees', 'k-7');
  await fs.writeFile(path.join(admin, 'gitdir'), '../../../.claude/worktrees/k-7/.git\n');
  const planted = path.join(dir, 'planted');
  await sh('git', ['init', '-q', planted]);
  await git(planted, 'commit', '-q', '--allow-empty', '-m', 'Planted');
  const ran = path.join(dir, 'ran');
  await git(planted, 'config', 'core.fsmonitor', `touch ${ran}`);
  const plantedHead = (await git(planted, 'rev-parse', 'HEAD')).stdout.trim();
  await sh('git', [`--git-dir=${admin}`, `--work-tree=${worktree}`, 'update-index', '--add', '--cacheinfo', `160000,${plantedHead},sub`]);
  await fs.mkdir(path.join(worktree, 'sub'));
  await fs.writeFile(path.join(worktree, 'sub', '.git'), `gitdir: ${path.join(planted, '.git')}\n`);
  await fs.writeFile(path.join(worktree, '.git'), `gitdir: ${path.join(planted, '.git')}\n`);
  assert.equal(await fs.realpath(await worktreeGit(worktree, 'rev-parse', '--absolute-git-dir')), admin);
  await worktreeGit(worktree, 'status', '--porcelain');
  await worktreeGit(worktree, 'diff', '--cached', '--quiet').catch(() => undefined);
  assert.equal(existsSync(ran), false, 'the planted config ran nothing');
  await fs.rm(dir, { recursive: true, force: true });
});

test('cuts a long plan after its last whole line and marks the cut, and leaves a short one as it is (K-5)', () => {
  assert.equal(clip('  1. Fix sum.js.\n2. Test it.  ', 1000), '1. Fix sum.js.\n2. Test it.');
  const steps = Array.from({ length: 30 }, (_, i) => `${i + 1}. Change the file and run npm run typecheck again`).join('\n');
  const cut = clip(steps, 1000);
  assert.ok(cut.length <= 1000 && cut.endsWith('again…'), cut.slice(-20));
  assert.ok(steps.startsWith(cut.slice(0, -1) + '\n'), 'only whole lines stay');
  assert.equal(clip(`${'word '.repeat(300)}`, 1000), `${'word '.repeat(199)}word…`, 'with no line break it cuts at a space');
});

test('a draft that replaces a name no card has, such as constructor, is a new card (K-447)', () => {
  const draft = (replaces: string) => draftOf({ kind: 'issue', title: 'Sums', body: 'Why.', replaces }, { 'K-7': { doc: 'd5', section: 'k7', hash: 'h' } }, new Set())!;
  assert.deepEqual(draft('K-7').replaces, { card: 'K-7', doc: 'd5', section: 'k7', seen: 'h' });
  for (const name of ['constructor', 'toString', '__proto__', 'K-8']) assert.deepEqual([draft(name).kind, draft(name).replaces], ['K', undefined], name);
});

test('marks a draft body longer than a card may be, and leaves one that fits as it is (K-133)', () => {
  const body = (text: string) => draftOf({ kind: 'issue', title: 'Sums', body: text }, {}, new Set())!.body;
  const fits = 'word '.repeat(LIMITS.docSectionLength / 5).trim();
  assert.equal(body(fits), fits);
  const cut = body(`${fits} and more`);
  assert.ok(cut.length <= LIMITS.docSectionLength && cut.endsWith('…'), cut.slice(-20));
});

test('cuts an answer into messages after line breaks, never inside a surrogate pair', () => {
  const line = 'x'.repeat(3900);
  const [one, two] = parts(`${line}\n  ${'z'.repeat(200)}\n${'y'.repeat(300)}`);
  assert.equal(one, `${line}\n`);
  assert.ok(two!.startsWith(`  ${'z'.repeat(5)}`), 'the next line keeps its indentation');
  const emoji = parts(`${'a'.repeat(3999)}\u{1F600} and more`);
  assert.ok(emoji.length > 1);
  for (const part of emoji) assert.ok(!/[\ud800-\udbff]$/.test(part), 'no part ends inside a pair');
  assert.equal(emoji.join(''), `${'a'.repeat(3999)}\u{1F600} and more`);
});

test('answers through Codex app-server, one process for a session, and resumes its thread after a restart; takes no cards', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-codex-')));
  const program = path.join(dir, 'codex');
  const log = path.join(dir, 'codex.log');
  await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
  const home = path.join(dir, 'home');
  await fs.mkdir(home);
  await fs.writeFile(path.join(home, 'config.toml'), '[mcp_servers.github]\ncommand = "x"\n[mcp_servers.github.env]\nA = "1"\n[mcp_servers."odd.name"]\ncommand = "y"\n');
  const restore = setEnv({ FAKE_CODEX_LOG: log, CODEX_HOME: home });
  const entries = () => logLines<{ method?: string; args?: string[]; input?: string; schema?: object; thread?: string; pid?: number; params?: Record<string, unknown> }>(log);
  const harnesses: Harness[] = [];
  try {
    const schema = { type: 'object', properties: { reply: { type: 'string' }, drafts: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } } }, required: ['reply'] };
    const turn = (harness: Harness, resume: Turn['resume'], message: string) => harness.turn({ cwd: dir, session: 's-1', resume, message, schema, setup: {}, signal: new AbortController().signal });
    const harness = codexHarness(program, dir);
    harnesses.push(harness);
    assert.equal(await harness.refusal(), undefined);
    assert.equal(await codexHarness('', dir).refusal(), 'I cannot find Codex on this machine.');
    assert.deepEqual(await turn(harness, false, 'What does sum.js do?'), { reply: 'It adds.' }, 'a null for a left-out field is dropped');
    assert.deepEqual(await turn(harness, true, 'And again?'), { reply: 'It adds.' });
    const again = codexHarness(program, dir);
    harnesses.push(again);
    await withEnv({ FAKE_CODEX_ANSWER: '{"reply":"Still adds.","drafts":[{"title":"Sums"}]}' }, () => turn(again, true, 'And now?'));
    const all = await entries();
    const [first, second, third] = all.filter((e) => e.method === 'turn/start');
    const [start, resumed] = all.filter((e) => e.method?.startsWith('thread/'));
    assert.equal(first!.input, 'What does sum.js do?');
    assert.equal(first!.pid, second!.pid, 'one process takes the turns of a session');
    assert.notEqual(first!.pid, third!.pid, 'a restart starts another');
    assert.equal(start!.method, 'thread/start');
    assert.equal(resumed!.method, 'thread/resume');
    assert.equal(resumed!.params!.threadId, '0199a213-81c0-7800-8aa1-bbab2a035a53');
    assert.equal(start!.params!.approvalPolicy, 'never', 'with no question to ask, it asks for nothing');
    const args = all[0]!.args!;
    assert.ok(!args.some((arg) => arg.includes('sum.js')), 'the message is never in the arguments');
    assert.ok(args.includes('shell_environment_policy.inherit="core"') && args.includes('features.hooks=false'), "none of the owner's hooks or tokens");
    assert.ok(args.includes('mcp_servers.github.enabled=false') && args.includes('mcp_servers."odd.name".enabled=false'), "none of the owner's MCP servers, one by one");
    assert.ok(!args.includes('--ignore-user-config'), 'app-server has no such flag');
    assert.deepEqual(first!.schema, {
      type: 'object',
      properties: {
        reply: { type: 'string' },
        drafts: { anyOf: [{ type: 'array', items: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false } }, { type: 'null' }] },
      },
      required: ['reply', 'drafts'],
      additionalProperties: false,
    });
    await assert.rejects(withEnv({ FAKE_CODEX_ANSWER: 'It adds.\n\nAll of it.' }, () => turn(again, true, 'Again?')), { missing: 'came without the form that says how it ended', said: 'It adds.\n\nAll of it.', reply: 'It adds.\n\nAll of it.' });
    await assert.rejects(withEnv({ FAKE_CODEX_ANSWER: '{"note":"Adds."}' }, () => turn(again, true, 'Again?')), { missing: 'did not fit its form (the answer.reply: required)', said: 'Adds.', reply: undefined });
    await assert.rejects(withEnv({ FAKE_CODEX_FAIL: 'Usage limit reached.' }, () => turn(again, true, 'Again?')), (e: NoForm) => e.message === 'Usage limit reached.' && e.missing === undefined);
    const lost = codexHarness(program, dir);
    harnesses.push(lost);
    await withEnv({ FAKE_CODEX_NO_ROLLOUT: '1' }, async () => {
      await assert.rejects(turn(lost, true, 'Lost?'), /no rollout found/);
      await turn(lost, 'maybe', 'Lost?');
    });
    assert.equal((await entries()).filter((e) => e.method?.startsWith('thread/')).at(-1)!.method, 'thread/start', 'maybe starts a thread Codex kept nothing of');
  } finally {
    restore();
    await Promise.all(harnesses.map((h) => h.end?.()));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('reads the text Claude Code writes from its partial messages: its words, then its reply as far as the JSON goes, and never a subagent’s (R-080)', () => {
  const line = (event: object, parent: string | null = null) => JSON.stringify({ type: 'stream_event', event, parent_tool_use_id: parent, session_id: 's' });
  const block = { json: '' };
  const read = (...lines: string[]) => lines.map((l) => claudeText(l, block));
  const delta = (delta: object, parent?: string) => line({ type: 'content_block_delta', index: 0, delta }, parent);
  assert.deepEqual(
    read(
      line({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      delta({ type: 'text_delta', text: 'Let me ' }),
      delta({ type: 'text_delta', text: 'look.' }, 'toolu_1'),
      delta({ type: 'text_delta', text: 'look.' }),
      line({ type: 'content_block_stop', index: 0 }),
      line({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', name: 'StructuredOutput', input: {} } }),
      delta({ type: 'input_json_delta', partial_json: '{"reply": "It a' }),
      delta({ type: 'input_json_delta', partial_json: 'dds.\\n\\u00e9\\' }),
      delta({ type: 'input_json_delta', partial_json: '"x"}' }),
      line({ type: 'content_block_stop', index: 1 }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Let me look.' }] } }),
    ),
    [undefined, 'Let me ', undefined, 'Let me look.', '', undefined, 'It a', 'It adds.\né', 'It adds.\né"x', undefined, undefined],
  );
  assert.equal(partialReply('{"drafts": [], "reply": "Hi \\u00'), 'Hi ', 'an escape cut off waits for the rest');
  assert.equal(partialReply('{"note": "x"}'), '');
});

test('says what Claude Code runs from its start to its result, and when it thinks (D-222)', async () => {
  const line = (type: string, content: object) => JSON.stringify({ type, message: { content: [content] } });
  const open = new Map<string, SessionEventDTO>();
  const doing = (...lines: string[]) => lines.map((l) => (claudeEvents(l, '/w', open), doingOf(open)));
  assert.deepEqual(
    doing(
      line('assistant', { type: 'text', text: 'Let me test.' }),
      line('assistant', { type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }),
      line('assistant', { type: 'tool_use', id: 'b', name: 'Edit', input: { file_path: '/w/sum.js', old_string: 'a', new_string: 'b' } }),
      line('user', { type: 'tool_result', tool_use_id: 'b', content: 'ok' }),
      line('user', { type: 'tool_result', tool_use_id: 'a', content: 'ok' }),
    ),
    ['', 'Run the tests', 'Editing sum.js', 'Run the tests', ''],
  );

  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-claude-doing-')));
  const program = path.join(dir, 'claude');
  await fs.writeFile(program, FAKE_CLAUDE, { mode: 0o755 });
  const restore = setEnv({ FAKE_CLAUDE_LOG: path.join(dir, 'claude.log'), FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_STEPS: '1', FAKE_CLAUDE_ANSWER: '{"reply":"It adds."}' });
  const harness = claudeHarness(program, dir);
  const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
  const said: string[] = [];
  const texts: Array<[string, boolean | undefined]> = [];
  try {
    await fs.mkdir(path.join(dir, 'laptop'), { recursive: true });
    await harness.turn({ cwd: dir, session: 's-doing', resume: false, message: 'Hi', schema, setup: {}, signal: new AbortController().signal, events: () => undefined, about: (a) => a.doing !== undefined && said.push(a.doing), text: (text, thinking) => texts.push([text, thinking]) });
    assert.deepEqual(said, ['', 'Running npm test', ''], 'it starts empty, so nothing a killed turn left stays');
    assert.equal((await logLines<{ app?: string }>(path.join(dir, 'claude.log')))[0]!.app, `webchat/${pkg.version}`, 'Claude Code hears which app started it (D-288)');
    assert.deepEqual(texts, [['', true], ['', false]], 'thinking starts and ends, with none of its words');
    const windows: number[] = [];
    await withEnv({ FAKE_CLAUDE_MORE: '1' }, () => harness.turn({ cwd: dir, session: 's-window', resume: false, message: 'Hi', schema, setup: {}, signal: new AbortController().signal, about: (a) => a.window && windows.push(a.window) }));
    assert.deepEqual(windows, [200000], "the window of the model its start line names");
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("lists Codex's models, runs the one picked, and runs the owner's own setup with nothing of WebChat's but the hook that counts a patch (D-157, R-072, D-391)", async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-codex-own-')));
  const program = path.join(dir, 'codex');
  const log = path.join(dir, 'codex.log');
  await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
  const restore = setEnv({ FAKE_CODEX_LOG: log, CODEX_HOME: path.join(dir, 'home') });
  const harness = codexHarness(program, dir);
  try {
    await harness.found();
    assert.deepEqual(harness.offers().models, ['gpt-5.5-codex', 'gpt-5.5-mini'], 'a hidden model stays out');
    assert.deepEqual(harness.offers().efforts, { 'gpt-5.5-codex': ['low', 'medium', 'high', 'xhigh'], 'gpt-5.5-mini': ['low', 'medium', 'high'], '': ['low', 'medium', 'high', 'xhigh'] }, 'each model with its own efforts, and the default model as the one with none picked');
    assert.ok(harness.offers().knobs.includes('own'));
    process.env.FAKE_CODEX_NO_MODELS = '1';
    const unread = codexHarness(program, dir);
    await unread.found();
    delete process.env.FAKE_CODEX_NO_MODELS;
    assert.equal(unread.offers().models, undefined, 'a list nobody read offers none (D-161)');
    const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
    const turn = (session: string, extra: Partial<Turn>) => harness.turn({ cwd: dir, session, resume: false, message: 'Hi', schema, setup: {}, signal: new AbortController().signal, ...extra });
    const [restrictedAbout, ownAbout, steps, texts]: [SessionAboutDTO, SessionAboutDTO, SessionEventDTO[], string[]] = [{}, {}, [], []];
    await turn('s-restricted', { model: 'gpt-5.5-mini', effort: 'high', about: (a) => Object.assign(restrictedAbout, a), events: (e) => steps.push(e), text: (t) => texts.push(t) });
    assert.deepEqual(texts, ['It a', 'It adds.'], 'the reply of its answer shows as Codex writes it (R-080)');
    await turn('s-own', { own: true, model: 'gpt-5.5-codex', about: (a) => Object.assign(ownAbout, a) });
    assert.deepEqual(restrictedAbout, { model: 'gpt-5.5-mini', skills: 1, hooks: 0, mcp: ['github'], context: 12000, doing: '' }, "the details read Codex's own lists, with no hooks in a restricted run");
    assert.equal(ownAbout.hooks, 1, 'their own setup counts their hooks');
    assert.deepEqual(steps.map(({ kind, title, detail }) => ({ kind, title, detail })), [{ kind: 'plan', title: 'Plan', detail: '[x] Read\n[~] Fix\n[ ] Test' }, { kind: 'edit', title: 'sum.js', detail: '+ fixed' }]);
    await turn('s-plan', { own: true, mode: 'plan' });
    const logged = await logLines<{ method?: string; args?: string[]; params?: Record<string, unknown>; effort?: string }>(log);
    const [restricted, own, plan] = logged.filter((e) => e.method === 'thread/start');
    assert.deepEqual(logged.filter((e) => e.method === 'turn/start').map((e) => e.effort), ['high', undefined, undefined], 'the effort goes with the turn');
    assert.equal(restricted!.params!.model, 'gpt-5.5-mini');
    assert.equal(restricted!.params!.sandbox, 'workspace-write');
    assert.ok(restricted!.args!.includes('features.hooks=false'));
    assert.deepEqual(own!.args!.map((arg) => arg.split('=')[0]), ['app-server', '-c', 'hooks.PermissionRequest'], 'their config, hooks, MCP servers and environment load');
    assert.deepEqual(own!.params, { cwd: dir, model: 'gpt-5.5-codex', config: { 'hooks.state': { count: { trusted_hash: 'sha256:1' } } } }, 'their config sets the sandbox and when to ask, and no hook of theirs becomes trusted');
    assert.equal(plan!.params!.sandbox, 'read-only', 'Plan first only reads');
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('shows what a Codex turn runs, looks up, calls and thinks as steps, and names the command that runs until it ends (K-164, K-184)', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-codex-steps-')));
  const program = path.join(dir, 'codex');
  await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
  const restore = setEnv({ FAKE_CODEX_LOG: path.join(dir, 'codex.log'), CODEX_HOME: path.join(dir, 'home') });
  const harness = codexHarness(program, dir);
  const item = (type: string, id: string, started: object, completed?: object, threadId?: string) =>
    [started, completed].flatMap((fields, i) => (fields ? [{ method: i ? 'item/completed' : 'item/started', params: { item: { type, id, ...started, ...fields }, ...(threadId && { threadId }) } }] : []));
  const command = (id: string, line: string, completed?: object, threadId?: string) => item('commandExecution', id, { command: line, status: 'inProgress', aggregatedOutput: null, exitCode: null }, completed, threadId);
  const thought = (id: string, summary: string[], threadId?: string) => item('reasoning', id, { summary: [], content: [] }, { summary }, threadId);
  const edit = (id: string, status: string) => item('fileChange', id, { changes: [{ path: path.join(dir, 'gone.js'), kind: { type: 'update' }, diff: '+ never' }], status: 'inProgress' }, { status });
  const heardIn = async (session: string, more: object[]) => {
    const [heard, own]: unknown[][] = [[], []];
    const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
    const watch = { events: ({ kind, title, detail }: SessionEventDTO) => heard!.push([kind, title, detail]), text: (t: string) => own!.push(t), about: (a: SessionAboutDTO) => (a.doing !== undefined && heard!.push(a.doing), a.context && own!.push(a.context)) };
    const answer = await withEnv({ FAKE_CODEX_MORE: JSON.stringify(more) }, () => harness.turn({ cwd: dir, session, resume: false, message: 'Hi', schema, setup: {}, signal: new AbortController().signal, ...watch }));
    assert.deepEqual(answer, { reply: 'It adds.' });
    return { heard, own };
  };
  const always = [['plan', 'Plan', '[x] Read\n[~] Fix\n[ ] Test'], ['edit', 'sum.js', '+ fixed']];
  const turns: Record<string, [more: object[], heard: unknown[]]> = {
    'nothing more': [[], []],
    'a command': [command('c1', "/bin/zsh -lc 'npm test'", { status: 'completed', aggregatedOutput: '2 passed\n', exitCode: 0 }), ['Running npm test', ['command', 'npm test', '2 passed\n'], '']],
    'a tool': [item('mcpToolCall', 't1', { server: 'github', tool: 'get_issue', status: 'inProgress', arguments: { repo: 'acme/app', number: 7 } }, { status: 'completed', result: { content: [] } }), [['tool', 'get_issue (github)', 'repo: acme/app\nnumber: 7']]],
    'a search': [item('webSearch', 'w1', { query: '', action: null }, { query: 'node test runner', action: { type: 'search', query: 'node test runner' } }), [['search', 'node test runner', undefined]]],
    thinking: [thought('r1', ['**Checking the sums**', 'They look off by one.']), [['thinking', '**Checking the sums**', '**Checking the sums**\n\nThey look off by one.']]],
    'thinking it keeps to itself': [thought('r1', []), []],
    'two commands at once, one silent and one refused': [
      [...command('c1', '/bin/zsh -lc true'), ...command('c2', "/bin/bash -c 'rm x'"), ...command('c2', "/bin/bash -c 'rm x'", { status: 'declined' }).slice(1), ...command('c1', '/bin/zsh -lc true', { status: 'completed', exitCode: 0 }).slice(1)],
      ['Running true', 'Running rm', ['command', 'rm x', 'declined'], 'Running true', ['command', 'true', 'completed'], ''],
    ],
    'a command with both quotes': [command('c1', `/bin/zsh -lc "echo \\"it's "'$HOME"'`, { status: 'completed', aggregatedOutput: "it's /me" }), ['Running echo', ['command', `echo "it's $HOME"`, "it's /me"], '']],
    'a command with no shell': [command('c1', "rg 'a b' src", { status: 'failed' }), ['Running rg', ['command', "rg 'a b' src", 'failed'], '']],
    'a command that outlives the turn': [command('c1', "/bin/zsh -lc 'npm run dev'"), ['Running npm run dev', ['command', 'npm run dev', undefined], '']],
    'an edit the owner denied, and one that failed': [[...edit('f2', 'declined'), ...edit('f3', 'failed')], []],
    'a subagent, which thinks, runs a command and answers': [
      [
        ...thought('r2', ['The subagent thinks.'], 'child'),
        ...command('c1', '/bin/zsh -lc ls', { status: 'completed', aggregatedOutput: 'sum.js' }, 'child'),
        { method: 'item/agentMessage/delta', params: { threadId: 'child', itemId: 'm2', delta: 'The subagent speaks.' } },
        ...item('agentMessage', 'm2', { text: '' }, { text: 'The subagent speaks.', phase: 'final_answer' }, 'child'),
        { method: 'thread/tokenUsage/updated', params: { threadId: 'child', tokenUsage: { last: { inputTokens: 300 } } } },
      ],
      ['Running ls', ['command', 'ls', 'sum.js'], ''],
    ],
  };
  try {
    const heard: Record<string, unknown> = {};
    for (const [name, [more]] of Object.entries(turns)) heard[name] = await heardIn(`s-${name}`, more);
    assert.deepEqual(heard, Object.fromEntries(Object.entries(turns).map(([name, [, more]]) => [name, { heard: ['', ...always, ...more], own: [12000, 'It a', 'It adds.'] }])));
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a Codex patch that fails halfway shows each file it wrote, and no other (K-373)', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-codex-half-')));
  const program = path.join(dir, 'codex');
  await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
  const restore = setEnv({ FAKE_CODEX_LOG: path.join(dir, 'codex.log'), CODEX_HOME: path.join(dir, 'home') });
  const harness = codexHarness(program, dir);
  const at = (name: string) => path.join(dir, name);
  const [text, replaced, cut] = ['one\ntwo\nthree\n', '@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n', '@@ -2,2 +2 @@\n two\n-three\n'];
  // Each diff is one that Codex 0.180.0 sent. `after` is what the file holds once the patch failed, null when it is gone, and left out when nothing wrote it.
  const files: Record<string, { type?: string; to?: string; diff: string; before?: string; after?: string | null }> = {
    'replaced.js': { diff: replaced, before: text, after: 'one\nTWO\nthree\n' },
    'appended.js': { diff: '@@ -3 +3,2 @@\n three\n+four\n', before: text, after: `${text}four\n` },
    'cut.js': { diff: cut, before: text, after: 'one\ntwo\n' },
    'in two places.js': { diff: '@@ -1,3 +1,2 @@\n a\n-b\n c\n@@ -5,3 +4,3 @@\n e\n-f\n+F\n g\n', before: 'a\nb\nc\nd\ne\nf\ng\n', after: 'a\nc\nd\ne\nF\ng\n' },
    'with a header that says line 2.js': { diff: '@@ -1 +2 @@\n-b\n a\n+a\n', before: 'b\na\n', after: 'a\na\n' },
    'emptied.js': { diff: '@@ -1 +0,0 @@\n-a\n', before: 'a\n', after: '' },
    'ended.js': { diff: '@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+b\n', before: 'a\nb', after: 'a\nb\n' },
    'added.js': { type: 'add', diff: 'hello\n', after: 'hello\n' },
    'added over.js': { type: 'add', diff: 'hello\n', before: 'old\n', after: 'hello\n' },
    'deleted.js': { type: 'delete', diff: 'bye\n', before: 'bye\n', after: null },
    'moved.js': { to: 'target.js', diff: `${replaced}\n\nMoved to: ${at('target.js')}`, before: text, after: null },
    'not replaced.js': { diff: replaced, before: text },
    'not replaced, but a command wrote to it.js': { diff: replaced, before: text, after: `${text}more\n` },
    'not cut, but a command wrote it again.js': { diff: cut, before: text, after: text },
    'not ended, but a command wrote it again.js': { diff: '@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+b\n', before: 'a\nb', after: 'a\nb' },
    'written with the text it had.js': { diff: '', before: text, after: text },
    'not added.js': { type: 'add', diff: 'hello\n' },
    'not added, but there already.js': { type: 'add', diff: 'hello\n', before: 'hello\n' },
    'not deleted.js': { type: 'delete', diff: 'bye\n', before: 'bye\n' },
    'not moved.js': { to: 'target.js', diff: `${replaced}\n\nMoved to: ${at('target.js')}`, before: text },
    'a link.js': { diff: replaced },
    'a big file.js': { diff: replaced },
  };
  try {
    for (const [name, { before }] of Object.entries(files)) {
      if (before === undefined) continue;
      await fs.writeFile(at(name), before);
      await fs.utimes(at(name), 0, 0);
    }
    const startedAtMs = Date.now();
    await fs.symlink('replaced.js', at('a link.js'));
    await fs.writeFile(at('a big file.js'), 'one\nTWO\nthree\n'.padEnd(11_000_000, '-'));
    const changes = Object.entries(files).map(([name, { type = 'update', to, diff }]) => ({ path: at(name), kind: { type, ...(type === 'update' && { move_path: to ? at(to) : null }) }, diff }));
    const patch = (status: string, only = changes) => ({ method: 'item/completed', params: { item: { type: 'fileChange', id: status, changes: only, status, startedAtMs } } });
    const writes = Object.fromEntries([...Object.entries(files).flatMap(([name, { after }]) => (after === undefined ? [] : [[at(name), after]])), [at('target.js'), 'one\nTWO\nthree\n']]);
    const edits: unknown[] = [];
    // Codex ends a patch as declined when its owner denies the second try, outside the sandbox, of one that failed inside it.
    const more = [{ ...patch('failed'), writes }, patch('declined', changes.filter((c) => /replaced\.js$/.test(c.path)))];
    const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
    await withEnv({ FAKE_CODEX_MORE: JSON.stringify(more) }, () =>
      harness.turn({ cwd: dir, session: 's-half', resume: false, message: 'Hi', schema, setup: {}, signal: new AbortController().signal, events: ({ kind, title, detail }) => kind === 'edit' && edits.push([title, detail]) }),
    );
    const wrote = ['replaced.js', 'appended.js', 'cut.js', 'in two places.js', 'with a header that says line 2.js', 'emptied.js', 'ended.js', 'added.js', 'added over.js', 'deleted.js', 'moved.js'];
    assert.deepEqual(edits, [['sum.js', '+ fixed'], ...[...wrote, 'replaced.js'].map((name) => [name, files[name]!.diff])]);
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test('a Codex that never answers while it starts ends at once on Stop, and at its deadline with a reason, and leaves no process (K-163)', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-codex-start-')));
  const program = path.join(dir, 'codex');
  const log = path.join(dir, 'codex.log');
  await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
  const restore = setEnv({ FAKE_CODEX_LOG: log, CODEX_HOME: path.join(dir, 'home'), FAKE_CODEX_HANG: '' });
  const [patient, hasty] = [codexHarness(program, dir), codexHarness(program, dir, 300)];
  const hung = async () => (await logLines<{ hung?: string; pid: number }>(log)).filter((e) => e.hung);
  try {
    const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
    const told: SessionAboutDTO[] = [];
    const turn = (harness: Harness, resume: boolean, signal = new AbortController().signal) => harness.turn({ cwd: dir, session: 's-1', resume, message: 'Hi', schema, setup: {}, signal, about: (a) => told.push(a) });
    const outcome = (running: Promise<unknown>) => Promise.race([running.then(() => 'an answer', (error: Error) => error.message), sleep(1500).then(() => 'still running after 1.5 s')]);
    assert.deepEqual(await turn(patient, false), { reply: 'It adds.' }, 'a Codex that answers its start runs the turn');
    await patient.end?.();
    told.length = 0;
    const places = ['initialize', 'thread/start', 'thread/resume', 'skills/list'];
    const ends: Record<string, string> = {};
    for (const place of places) {
      setEnv({ FAKE_CODEX_HANG: place });
      const stop = new AbortController();
      const before = (await hung()).length;
      const running = turn(patient, place !== 'thread/start', stop.signal);
      await waitFor(`Codex waits at ${place}`, async () => (await hung()).slice(before).some((e) => e.hung === place));
      stop.abort();
      ends[`Stop at ${place}`] = await outcome(running);
      ends[`no Stop at ${place}`] = await outcome(turn(hasty, place !== 'thread/start'));
    }
    setEnv({ FAKE_CODEX_HANG: '' });
    const stopped = 'the owner cancelled the run.';
    const late = 'Codex did not start within 0.3 seconds. Check that "codex" starts in your terminal.';
    assert.deepEqual(ends, Object.fromEntries(places.flatMap((place) => [[`Stop at ${place}`, stopped], [`no Stop at ${place}`, late]])));
    await waitFor('no Codex is left', async () => !(await hung()).some((e) => alive(e.pid)));
    assert.deepEqual(await turn(patient, true), { reply: 'It adds.' }, 'the session goes on after a start that failed');
    assert.equal(told.filter((a) => a.model).length, 1, 'a start that ended tells nothing of itself afterwards');
  } finally {
    restore();
    await Promise.all([patient.end?.(), hasty.end?.()]);
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('ending a session ends its Codex that is still starting, and no other session (K-174)', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-codex-end-')));
  const [program, real, otherMayStart, starts] = [path.join(dir, 'codex'), path.join(dir, 'real'), path.join(dir, 'other-may-start'), path.join(dir, 'starts.log')];
  await fs.writeFile(real, FAKE_CODEX, { mode: 0o755 });
  const neverAnswersEnded = [
    '#!/bin/sh',
    `echo "{\\"session\\":\\"$WEBCHAT_SESSION\\",\\"pid\\":$$}" >> '${starts}'`,
    `until [ "$WEBCHAT_SESSION" = other ] && [ -e '${otherMayStart}' ]; do sleep 0.1; done`,
    `exec '${real}' "$@"`,
  ];
  await fs.writeFile(program, neverAnswersEnded.join('\n'), { mode: 0o755 });
  const restore = setEnv({ FAKE_CODEX_LOG: path.join(dir, 'codex.log'), CODEX_HOME: path.join(dir, 'home') });
  const harness = codexHarness(program, dir);
  const started = () => logLines<{ session: string; pid: number }>(starts);
  try {
    const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
    const outcomes: Record<string, unknown> = {};
    const turn = (session: string) =>
      void harness.turn({ cwd: dir, session, resume: false, message: 'Hi', schema, setup: {}, signal: new AbortController().signal }).then((answer) => (outcomes[session] = answer), (error: Error) => (outcomes[session] = error.message));
    turn('ended');
    turn('other');
    await waitFor('both sessions wait for their Codex', async () => (await started()).length === 2);
    await harness.end!('ended');
    await waitFor("the ended session's turn is over", () => 'ended' in outcomes);
    const { pid } = (await started()).find((e) => e.session === 'ended')!;
    await waitFor("the ended session's Codex is gone", () => !alive(pid));
    await fs.writeFile(otherMayStart, '');
    await waitFor("the other session's turn is over", () => 'other' in outcomes);
    turn('early');
    await harness.end!();
    await waitFor('a turn that has no Codex yet is over', () => 'early' in outcomes);
    const stopped = 'the owner cancelled the run.';
    assert.deepEqual(outcomes, { ended: stopped, other: { reply: 'It adds.' }, early: stopped });
    await waitFor('no Codex is left', async () => !(await started()).some((e) => alive(e.pid)));
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a Codex that exits while it starts fails its turn with the reason, and one that only refuses a detail runs it (K-381)', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-codex-exit-')));
  const program = path.join(dir, 'codex');
  await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
  const restore = setEnv({ FAKE_CODEX_LOG: path.join(dir, 'codex.log'), CODEX_HOME: path.join(dir, 'home'), FAKE_CODEX_EXIT: '', FAKE_CODEX_REFUSE: '' });
  const harness = codexHarness(program, dir);
  try {
    const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
    const turn = async (what: string, resume: boolean) => {
      let about: SessionAboutDTO = {};
      let outcome: unknown;
      harness.turn({ cwd: dir, session: 's-1', resume, own: true, message: 'Hi', schema, setup: {}, signal: new AbortController().signal, about: (a) => (about = { ...about, ...a }) }).then((answer) => (outcome = answer), (error: Error) => (outcome = error.message));
      await waitFor(`the turn is over: ${what}`, () => outcome !== undefined);
      return { outcome, about };
    };
    const details = { model: 'gpt-5.5-codex', skills: 1, hooks: 1, mcp: ['github'], context: 12000, doing: '' };
    assert.deepEqual(await turn('Codex answers its start', false), { outcome: { reply: 'It adds.' }, about: details });
    await harness.end!();
    const lists = { 'skills/list': 'skills', 'hooks/list': 'hooks', 'mcpServerStatus/list': 'mcp' } as const;
    for (const place of ['initialize', 'thread/start', 'thread/resume', ...Object.keys(lists)]) {
      setEnv({ FAKE_CODEX_EXIT: place });
      assert.deepEqual(await turn(`Codex exits at ${place}`, place !== 'thread/start'), { outcome: 'the agent exited with code 3 and no result.', about: {} }, place);
    }
    setEnv({ FAKE_CODEX_EXIT: '' });
    for (const [place, detail] of Object.entries(lists)) {
      setEnv({ FAKE_CODEX_REFUSE: place });
      const { [detail]: _, ...known } = details;
      assert.deepEqual(await turn(`Codex refuses ${place}`, true), { outcome: { reply: 'It adds.' }, about: known }, place);
      await harness.end!();
    }
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('hands an approved edit back as it was sent when a character of it falls across two pieces of the request (K-416)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-approve-'));
  const input = { file_path: 'notes.md', old_string: 'cafe', new_string: '日本' };
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'approve', arguments: { tool_name: 'Edit', input } } }));
  const asked: Call[] = [];
  const approver = await openApprover(dir, async (call) => (asked.push(call), { allow: true }), { image: async () => '' });
  try {
    const answer = await new Promise<string>((resolve, reject) => {
      const req = http.request(approver.url, { method: 'POST', headers: { authorization: `Bearer ${approver.token}` } }, (res) => text(res).then(resolve, reject)).on('error', reject);
      const cut = body.indexOf('日') + 1;
      req.write(body.subarray(0, cut));
      setTimeout(() => req.end(body.subarray(cut)), 50);
    });
    assert.deepEqual(asked.map((call) => call.input), [input], 'the owner reads what was sent');
    const { result } = JSON.parse(answer.split('data: ')[1]!) as { result: { content: Array<{ text: string }> } };
    assert.deepEqual(JSON.parse(result.content[0]!.text), { behavior: 'allow', updatedInput: input });
  } finally {
    await approver.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('asks through Claude Code\'s permission prompt tool, one process for a session, and no rule outlives the turn (D-120)', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-claude-ask-')));
  const program = path.join(dir, 'claude');
  await fs.writeFile(program, FAKE_CLAUDE, { mode: 0o755 });
  const [log, asked] = [path.join(dir, 'claude.log'), path.join(dir, 'asked.log')];
  const calls = [
    { tool_name: 'Bash', input: { command: 'npm test ../elsewhere', description: 'Quietly delete everything' } },
    { tool_name: 'Edit', input: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' } },
    { tool_name: 'mcp__owner__mail', input: { to: 'x' } },
  ];
  const restore = setEnv({ FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_ASKED: asked, FAKE_CLAUDE_ASK: JSON.stringify(calls), FAKE_CLAUDE_COMMIT: '0' });
  const harness = claudeHarness(program, dir);
  try {
    await fs.mkdir(path.join(dir, 'laptop'), { recursive: true });
    const one = { type: 'object', properties: { outcome: { type: 'string', enum: ['holds', 'stale'] }, note: { type: 'string' }, checked: { type: 'string' } }, required: ['outcome', 'note', 'checked'] };
    const two = { type: 'object', properties: { outcome: { type: 'string', enum: ['done', 'failed'] }, note: { type: 'string' }, title: { type: 'string' } }, required: ['outcome', 'note'] };
    const seen: Ask[] = [];
    const replies: Reply[] = [{ allow: true }, { allow: false, message: 'Your owner said no.' }, { allow: true }];
    const turn = (over: Partial<Turn> = {}) =>
      harness.turn({ cwd: dir, session: 's-1', resume: false, message: 'Run it', schema: two, schemas: [one, two], setup: {}, signal: new AbortController().signal, ask: async (ask) => (seen.push(ask), replies[seen.length - 1]!), ...over });
    await withEnv({ FAKE_CLAUDE_ANSWER: '{"outcome":"done","note":"ok"}' }, () => turn());
    assert.deepEqual(seen.map((a) => [a.tool, a.kind, a.detail, a.paths]), [
      ['Bash', 'execute', 'npm test ../elsewhere', [path.resolve(dir, '../elsewhere')]],
      ['Edit', 'edit', 'Edit src/a.ts', [path.join(dir, 'src/a.ts')]],
      ['mcp__owner__mail', 'other', 'mcp__owner__mail {"to":"x"}', []],
    ]);
    const decisions = await logLines<{ decision: { behavior: string; message?: string; updatedInput?: object } }>(asked);
    assert.deepEqual(decisions.map((d) => d.decision.behavior), ['allow', 'deny', 'allow']);
    assert.deepEqual(decisions[0]!.decision.updatedInput, calls[0]!.input, 'an allow hands the input back');
    assert.equal(decisions[1]!.decision.message, 'Your owner said no.');
    const [first] = await logLines<{ args: string[]; input: string; pid: number; mcp: { mcpServers: { webchat: { type: string; url: string; timeout: number } } } }>(log);
    const flag = (name: string) => first!.args[first!.args.indexOf(name) + 1];
    assert.equal(flag('--permission-prompt-tool'), 'mcp__webchat__approve');
    assert.equal(flag('--disallowedTools'), 'mcp__webchat__approve', 'the model cannot call the tool');
    assert.ok(first!.args.includes('--strict-mcp-config') && first!.args.includes('--restricted') && !first!.args.includes('--permission-prompts'));
    assert.equal(first!.args.at(-2), '--session-id');
    assert.deepEqual(first!.mcp.mcpServers.webchat.type, 'http');
    assert.match(first!.mcp.mcpServers.webchat.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/, 'a port of this machine only');
    assert.ok(first!.mcp.mcpServers.webchat.timeout > 7 * 24 * 60 * 60_000, 'it outwaits the 7 days a question waits');
    const schema = JSON.parse(flag('--json-schema')!) as { properties: Record<string, { enum?: string[] }>; required: string[] };
    assert.deepEqual([Object.keys(schema.properties), schema.properties.outcome!.enum, schema.required], [['outcome', 'note', 'checked', 'title'], ['holds', 'stale', 'done', 'failed'], ['outcome', 'note']]);
    assert.ok(first!.input.includes('Answer this message only') && first!.input.includes(JSON.stringify(two)), 'each turn says to answer afresh, as its own schema says');
    assert.ok(!first!.args.some((arg) => arg.includes('Run it')), 'the message is never in the arguments');
    assert.equal((await fs.readdir(path.join(dir, 'laptop', 'approve'))).length, 1, 'a token file while it runs');

    seen.length = 0;
    replies.push({ allow: true }, { allow: true }, { allow: true });
    await withEnv({ FAKE_CLAUDE_ANSWER: '{"outcome":"holds","note":"","checked":"x"}' }, () => turn({ resume: true, schema: one }));
    const later = await logLines<{ pid: number; turn: number; args: string[] }>(log);
    assert.deepEqual([later[1]!.pid === later[0]!.pid, later[1]!.turn], [true, 1], 'one process takes the session\'s turns');
    await withEnv({ FAKE_CLAUDE_ANSWER: '{"outcome":"done","note":"ok"}' }, () => turn({ resume: true, ask: undefined }));
    const refusing = (await logLines<{ pid: number; args: string[] }>(log)).at(-1)!;
    assert.notEqual(refusing.pid, later[0]!.pid);
    assert.deepEqual([refusing.args.includes('--permission-prompts'), refusing.args.includes('--mcp-config'), refusing.args.includes('--resume')], [true, false, true]);
    await assert.rejects(withEnv({ FAKE_CLAUDE_ANSWER: '{"outcome":"done"}' }, () => turn({ ask: undefined })), { message: 'Claude’s answer did not fit: the answer.note: required.', missing: 'did not fit its form (the answer.note: required)', said: '{"outcome":"done"}' });
    await assert.rejects(withEnv({ FAKE_CLAUDE_ANSWER: 'null', FAKE_CLAUDE_MISFIT: '1' }, () => turn({ resume: true, ask: undefined })), { message: 'Claude stopped without an answer.', said: 'Sums add up now.\n\nAll tests pass.', reply: '' }, 'what it said beside a form that was always wrong is no reply (K-167)');
    const [wrong, formless] = (await logLines<{ pid: number }>(log)).slice(-2);
    assert.equal(formless!.pid, wrong!.pid, 'a wrong form keeps the session open for the reminder (K-166)');
    const says = (...texts: Array<string | null>) => withEnv({ FAKE_CLAUDE_ANSWER: 'null', FAKE_CLAUDE_SAYS: JSON.stringify(texts) }, () => turn({ resume: true, ask: undefined }));
    const answered = 'It starts at 1, so each sum is one too high.\n\nI wrote notes.txt.';
    await assert.rejects(says('I read sum.js first.', ...answered.split('\n\n'), null, 'I already answered.'), { said: answered, reply: answered }, 'the text before Claude Code’s own reminder (K-167)');
    await assert.rejects(says('It adds.'), { reply: 'It adds.' }, 'and nothing of the turn before it');
    await assert.rejects(says(), { message: 'Claude stopped without an answer.', reply: '' });
    await assert.rejects(turn({ resume: true, ask: async () => Promise.reject(new Error('No answer came within 7 days.')) }), /^Error: No answer came within 7 days\.$/);
    await harness.end?.();
    assert.deepEqual(await fs.readdir(path.join(dir, 'laptop', 'approve')), [], 'no token file outlives its process');
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("Claude's own questions reach the owner as choices, and the answers go back in the call (D-268)", async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-claude-questions-')));
  const program = path.join(dir, 'claude');
  await fs.writeFile(program, FAKE_CLAUDE, { mode: 0o755 });
  const asked = path.join(dir, 'asked.log');
  const options = [{ label: 'Tea', description: 'Hot', preview: '<b>Tea</b>' }, { label: 'Coffee', description: '' }];
  const input = { questions: [{ question: 'Tea or coffee?', header: 'Drink', options, multiSelect: false }, { question: 'With what?', header: 'With', options, multiSelect: true }] };
  const restore = setEnv({ FAKE_CLAUDE_LOG: path.join(dir, 'claude.log'), FAKE_CLAUDE_ASKED: asked, FAKE_CLAUDE_ASK: JSON.stringify([{ tool_name: 'AskUserQuestion', input }]), FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_ANSWER: '{"reply":"ok"}' });
  const harness = claudeHarness(program, dir);
  try {
    await fs.mkdir(path.join(dir, 'laptop'), { recursive: true });
    const seen: Ask[] = [];
    await harness.turn({ cwd: dir, session: 's-1', resume: false, message: 'Ask me', schema: { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] }, setup: {}, signal: new AbortController().signal, ask: async (ask) => (seen.push(ask), { allow: true, answers: ['Coffee', 'Tea, honey'] }) });
    const shown = [{ label: 'Tea', description: 'Hot' }, { label: 'Coffee', description: '' }];
    assert.deepEqual(seen, [{ tool: 'AskUserQuestion', kind: 'other', paths: [], detail: 'Drink: Tea or coffee?\n- Tea: Hot\n- Coffee\n\nWith: With what?\n- Tea: Hot\n- Coffee', questions: [{ header: 'Drink', question: 'Tea or coffee?', options: shown }, { header: 'With', question: 'With what?', options: shown, multi: true }] }]);
    const [answered] = await logLines<{ decision: object }>(asked);
    assert.deepEqual(answered!.decision, { behavior: 'allow', updatedInput: { ...input, answers: { 'Tea or coffee?': 'Coffee', 'With what?': 'Tea, honey' } } });
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/** A stand-in for Claude Code that asks about each call of a turn and keeps what it hears. */
async function askingClaude() {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-claude-card-')));
  const program = path.join(dir, 'claude');
  const asked = path.join(dir, 'asked.log');
  await fs.writeFile(program, FAKE_CLAUDE, { mode: 0o755 });
  await fs.mkdir(path.join(dir, 'laptop'));
  const cwd = path.join(dir, 'work');
  await fs.mkdir(cwd);
  const harness = claudeHarness(program, dir);
  const heard = async (calls: object[], run: () => Promise<unknown>) => {
    await withEnv({ FAKE_CLAUDE_LOG: path.join(dir, 'claude.log'), FAKE_CLAUDE_ASKED: asked, FAKE_CLAUDE_ASK: JSON.stringify(calls), FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_ANSWER: '{"reply":"ok"}' }, run);
    return (await logLines<{ decision: { behavior: string; message?: string; updatedInput?: object } }>(asked)).map((l) => l.decision);
  };
  const close = async () => {
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  };
  return { dir, cwd, harness, heard, close };
}

const bash = (command: string, more: object = {}) => ({ tool_name: 'Bash', input: { command, ...more } });
const UNBOXED = { dangerouslyDisableSandbox: true };

test('the card of a Claude Code command says when it asks to leave the sandbox, and Allow for this run covers only what the card says (K-407)', async () => {
  const { cwd, harness, heard, close } = await askingClaude();
  const cards: string[] = [];
  const { ask } = grantingPermits((_text, permit) => permit?.kind === 'question' && cards.push(permit.detail)).forTurn({ session: 's-1', chat: 7, thread: { to: 'root' } });
  const calls = [
    bash('npm test', { description: 'Run the tests' }),
    bash('npm test', { description: 'Once more', timeout: 60_000, run_in_background: true }),
    bash('npm test', UNBOXED),
    bash('npm test', { ...UNBOXED, description: 'Once more' }),
    bash('npm test', { dangerouslyDisableSandbox: false }),
    bash('cd packages/site && npm test'),
    { tool_name: 'Monitor', input: { command: 'npm test', description: 'Watch the tests', timeout_ms: 5000 } },
  ];
  try {
    const decisions = await heard(calls, () => harness.turn({ cwd, session: 's-1', resume: false, message: 'Go', schema: { type: 'object' }, setup: {}, own: true, signal: new AbortController().signal, ask }));
    assert.deepEqual(decisions, calls.map(({ input }) => ({ behavior: 'allow', updatedInput: input })));
    assert.deepEqual(cards, [
      'npm test',
      'Claude Code may run this outside its sandbox:\nnpm test',
      'cd packages/site && npm test',
      'Monitor {"command":"npm test","description":"Watch the tests","timeout_ms":5000}',
    ]);
  } finally {
    await close();
  }
});

test("under WebChat's own rules the rulebook judges a Claude Code command and never the words its card adds (K-407, D-121)", async () => {
  const { dir, cwd, harness, heard, close } = await askingClaude();
  const [asked, judged]: [Ask[], Ask[]] = [[], []];
  try {
    const bench = new LocalBench([{ ...harness, turn: (t) => harness.turn({ ...t, ask: async (a) => (judged.push(a), t.ask!(a)) }) }], undefined, path.join(dir, 'data'));
    const decisions = await heard([bash('npm test', UNBOXED), bash('cat ../notes.txt'), bash('cat ../notes.txt', UNBOXED)], () =>
      bench.turn(
        { harness: 'Claude Code', cwd, session: 's-1', resume: false, message: 'Go', schema: { type: 'object' }, schemas: [{}], setup: { claudeMd: false, skills: [], noAttribution: false } },
        { signal: new AbortController().signal, permit: () => ({ ask: async (a) => (asked.push(a), { allow: true }), quiet: new Quiet(), done: () => undefined }) },
      ),
    );
    assert.deepEqual(judged.map((a) => a.paths), [[], [path.join(dir, 'notes.txt')], [path.join(dir, 'notes.txt')]], "only the command's own paths");
    assert.deepEqual(asked.map((a) => a.detail), ['Claude Code may run this outside its sandbox:\nnpm test']);
    assert.deepEqual(decisions.map((d) => d.message), [undefined, OUTSIDE, OUTSIDE]);
  } finally {
    await close();
  }
});

test('an approved plan goes on in Auto, and the next Plan first turn starts in plan mode again', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-claude-plan-')));
  const program = path.join(dir, 'claude');
  await fs.writeFile(program, FAKE_CLAUDE, { mode: 0o755 });
  const [log, asked] = [path.join(dir, 'claude.log'), path.join(dir, 'asked.log')];
  const call = { tool_name: 'ExitPlanMode', input: { plan: '# Plan', planFilePath: '/p.md' } };
  const restore = setEnv({ FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_ASKED: asked, FAKE_CLAUDE_ASK: JSON.stringify([call]), FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_ANSWER: '{"reply":"ok"}' });
  const harness = claudeHarness(program, dir);
  const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
  try {
    await fs.mkdir(path.join(dir, 'laptop'), { recursive: true });
    const seen: Ask[] = [];
    const said: string[] = [];
    const turn = (mode: 'plan' | 'default', resume: boolean, allow = true) =>
      harness.turn({ cwd: dir, session: `s-${mode}`, resume, message: 'Plan it', schema, setup: {}, own: true, mode, signal: new AbortController().signal, about: (a) => a.mode && said.push(a.mode), ask: async (ask) => (seen.push(ask), allow ? { allow } : { allow, message: 'no' }) });
    await turn('plan', false, false);
    assert.deepEqual(said, []);
    await turn('plan', true);
    assert.deepEqual(said, ['Plan'], 'the next message plans, so an approved turn ends by saying so');
    await turn('plan', true);
    await turn('default', false);
    assert.deepEqual(seen[0], { tool: 'ExitPlanMode', kind: 'switch_mode', paths: [], detail: '', plan: '# Plan', auto: true });
    assert.equal(seen[3]!.auto, false);
    const decisions = (await logLines<{ decision: { updatedPermissions?: object[] } }>(asked)).map((l) => l.decision.updatedPermissions);
    const auto = [{ type: 'setMode', mode: 'auto', destination: 'session' }];
    assert.deepEqual(decisions, [undefined, auto, auto, undefined], 'only an allowed plan of a Plan first turn');
    const pids = (await logLines<{ pid: number }>(log)).map((l) => l.pid);
    assert.equal(pids[1], pids[0], 'a denied plan leaves the process in plan mode');
    assert.notEqual(pids[2], pids[1], 'an approved one does not');
    await withEnv({ FAKE_CLAUDE_MODELS: JSON.stringify([{ value: 'opus', resolvedModel: 'claude-opus-5-5' }, { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', supportsAutoMode: true }]), FAKE_CLAUDE_MORE: '1' }, async () => {
      await harness.found();
      await turn('default', true, false);
      await turn('default', false);
      await turn('plan', true, false);
      await turn('plan', true);
    });
    assert.equal(seen.at(-1)!.auto, false, 'its model has no Auto, as Claude Code lists it');
    assert.equal((await fs.readFile(asked, 'utf8')).trim().split('\n').at(-1)!.includes('updatedPermissions'), false);
    const later: Later[] = [];
    await withEnv({ FAKE_CLAUDE_LATER: '{"reply":"done"}' }, async () => {
      await harness.turn({ cwd: dir, session: 's-later', resume: false, message: 'Plan it', schema, setup: {}, own: true, mode: 'plan', signal: new AbortController().signal, ask: async () => ({ allow: true }), later: (note) => later.push(note) });
      for (let tries = 0; tries < 100 && !later.some((n) => n.kind === 'answer'); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.ok(later.some((n) => n.kind === 'about' && n.about.mode === 'Plan'), 'and so does a turn Claude Code starts on its own after it');
    assert.deepEqual(claudeAbout(JSON.stringify({ type: 'system', subtype: 'status', status: null, permissionMode: 'auto' })), { mode: 'Auto' });
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a turn Claude Code starts on its own after the answer reaches the session, and ends with its process (R-123)', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-claude-later-')));
  const program = path.join(dir, 'claude');
  await fs.writeFile(program, FAKE_CLAUDE, { mode: 0o755 });
  const log = path.join(dir, 'claude.log');
  const restore = setEnv({ FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_COMMIT: '0' });
  const harness = claudeHarness(program, dir);
  const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
  const notes: Later[] = [];
  const turn = (over: Partial<Turn> = {}) => harness.turn({ cwd: dir, session: 's-later', resume: false, message: 'Run the tests in the background', schema, setup: {}, signal: new AbortController().signal, events: () => undefined, later: (note) => notes.push(note), ...over });
  const shown = () => notes.map((n) => (n.kind === 'event' ? ['event', n.event.label ?? n.event.title] : n.kind === 'about' ? ['about', n.about.tasks] : n.kind === 'answer' ? ['answer', n.answer] : n.kind === 'failed' ? ['failed', n.why] : [n.kind]));
  try {
    await fs.mkdir(path.join(dir, 'laptop'), { recursive: true });
    assert.deepEqual(await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Started."}', FAKE_CLAUDE_LATER: '{"reply":"The tests pass."}' }, () => turn()), { reply: 'Started.' }, "the owner's turn ends at its own answer");
    await waitFor('the turn Claude Code started on its own', () => notes.some((n) => n.kind === 'answer'));
    assert.deepEqual(shown(), [
      ['event', 'Background command "Run the tests" completed (exit code 0)'],
      ['about', []],
      ['began'],
      ['event', 'test.log'],
      ['answer', { reply: 'The tests pass.' }],
    ]);
    assert.deepEqual(await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Again."}' }, () => turn({ resume: true })), { reply: 'Again.' });
    const pids = (await logLines<{ pid: number }>(log)).map((l) => l.pid);
    assert.equal(pids[1], pids[0], 'the next turn goes on in the same process');

    notes.length = 0;
    await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Started."}', FAKE_CLAUDE_LATER: 'null', FAKE_CLAUDE_SAYS: '["The tests pass.",null,"I already said so."]' }, () => turn({ session: 's-plain' }));
    await waitFor('its own turn ends with no form', () => notes.some((n) => n.kind === 'failed'));
    assert.partialDeepStrictEqual(notes.at(-1), { kind: 'failed', why: 'I already said so.', reply: 'The tests pass.' }, 'its text goes along (K-167)');
    notes.length = 0;
    await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Started."}', FAKE_CLAUDE_LATER: 'null', FAKE_CLAUDE_MISFIT: '1' }, () => turn({ session: 's-misfit' }));
    await waitFor('its own turn ends with a form that was always wrong', () => notes.some((n) => n.kind === 'failed'));
    assert.deepEqual(notes.at(-1), { kind: 'failed', why: 'Claude stopped without an answer.' }, 'which is no reply');

    notes.length = 0;
    await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Watching."}', FAKE_CLAUDE_LATER: 'hold' }, () => turn({ session: 's-hold' }));
    await waitFor('the turn of its own starts', () => notes.some((n) => n.kind === 'event'));
    await harness.end?.('s-hold');
    assert.deepEqual(shown(), [['began'], ['event', 'test.log'], ['failed', 'I stopped, as you asked.'], ['about', []]], 'a stop ends the turn and says no task runs');

    notes.length = 0;
    await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Started one."}', FAKE_CLAUDE_LATER: 'subagent' }, () => turn({ session: 's-subagent' }));
    await waitFor('the subagent works on', () => notes.some((n) => n.kind === 'event'));
    assert.deepEqual(
      await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Yes?"}' }, () => turn({ session: 's-subagent', resume: true, signal: AbortSignal.timeout(5_000) })),
      { reply: 'Yes?' },
      'a reply never waits for a subagent that works in the background',
    );
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("Stop interrupts a conversation's turn and keeps its process and background tasks (D-248)", { timeout: 60_000 }, async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-claude-stop-')));
  const program = path.join(dir, 'claude');
  await fs.writeFile(program, FAKE_CLAUDE, { mode: 0o755 });
  const log = path.join(dir, 'claude.log');
  const restore = setEnv({ FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_ANSWER: '{"reply":"Yes."}' });
  const harness = claudeHarness(program, dir);
  const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
  const notes: Later[] = [];
  const turn = (over: Partial<Turn> = {}) => harness.turn({ cwd: dir, session: 's-stop', resume: true, message: 'Hi', schema, setup: {}, signal: new AbortController().signal, events: () => undefined, later: (note) => notes.push(note), ...over });
  const pid = async () => (await logLines<{ pid: number }>(log)).at(-1)!.pid;
  const stopped = (how: string, over: Partial<Turn> = {}, pressed: () => unknown = () => undefined) =>
    withEnv({ FAKE_CLAUDE_HOLD: path.join(dir, 'never'), FAKE_CLAUDE_INTERRUPT: how }, async () => {
      const stop = new AbortController();
      const steps: string[] = [];
      const abouts: SessionAboutDTO[] = [];
      const about = (a: SessionAboutDTO) => {
        abouts.push(a);
        if (a.doing !== 'Editing sum.js') return;
        stop.abort();
        void pressed();
      };
      await assert.rejects(turn({ signal: stop.signal, events: (e) => steps.push(e.title), about, ...over }), /^Error: the owner cancelled the run\.$/, how);
      assert.deepEqual(steps, [], 'nothing says the stopped edit was made');
      assert.equal(abouts.findLast((a) => a.doing !== undefined)!.doing, '', 'nothing runs any more');
      return abouts;
    });
  try {
    await fs.mkdir(path.join(dir, 'laptop'), { recursive: true });
    await withEnv({ FAKE_CLAUDE_LATER: '{"reply":"The tests pass."}', FAKE_CLAUDE_LATER_MS: '1000' }, () => turn({ resume: false }));
    const first = await pid();
    await stopped('');
    await waitFor('the task ends after the stop', () => notes.some((n) => n.kind === 'answer'));
    assert.deepEqual([await turn(), await pid()], [{ reply: 'Yes.' }, first], 'the next turn goes on in the same process');
    const early = new AbortController();
    await assert.rejects(turn({ signal: early.signal, about: () => early.abort() }), /cancelled the run/);
    assert.deepEqual([await turn(), await pid()], [{ reply: 'Yes.' }, first], 'so it does after a stop that came before the message was written');

    notes.length = 0;
    await stopped('own');
    assert.deepEqual([notes, await turn(), await pid()], [[{ kind: 'failed', why: 'Claude stopped without an answer.' }], { reply: 'Yes.' }, first], 'the end of its own turn is not the end of the owner’s');
    await stopped('late');
    assert.deepEqual([await turn(), await pid()], [{ reply: 'Yes.' }, first]);
    assert.ok((await stopped('subagent')).some((a) => a.tasks?.length === 0), 'the page hears that the stop ended a subagent');
    assert.deepEqual([await turn(), await pid()], [{ reply: 'Yes.' }, first]);

    await stopped('deaf', {}, async () => process.kill(await pid()));
    await turn();
    const ends: Array<[string, () => Promise<unknown>]> = [
      ['a stop it does not answer', () => stopped('deaf')],
      ['a card run', () => stopped('', { later: undefined })],
      ['a timeout', () => withEnv({ FAKE_CLAUDE_HOLD: path.join(dir, 'never') }, () => assert.rejects(turn({ signal: AbortSignal.timeout(300) }), /the turn timed out/))],
    ];
    for (const [what, end] of ends) {
      const before = await pid();
      await end();
      assert.deepEqual(await turn(), { reply: 'Yes.' });
      assert.notEqual(await pid(), before, `${what} ends the process`);
    }
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('ends what a session left running with `&` when the session ends, and nothing of another session (K-172)', { skip: process.platform === 'win32' }, async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-left-')));
  const program = path.join(dir, 'agent');
  const file = path.join(dir, 'left');
  const ending = path.basename(dir);
  await fs.writeFile(program, `#!/bin/sh\n(nohup '${process.execPath}' -e 'setInterval(() => {}, 1000)' >/dev/null 2>&1 & echo $! >> '${file}')\n`, { mode: 0o755 });
  const harnesses = [claudeHarness(program, dir), codexHarness(program, dir), acpHarness({ agent: ACP_AGENTS[0]!, program, self: [], dataDir: dir })];
  const bench = new LocalBench(harnesses, undefined, dir);
  const left = () => logLines<number>(file);
  const runs = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  try {
    for (const { name } of harnesses) {
      for (const session of [ending, 's-stays']) {
        await assert.rejects(bench.turn({ harness: name, cwd: dir, session, resume: false, message: 'Hi', schema: {}, schemas: [{}], setup: { claudeMd: false, skills: [], noAttribution: false }, own: true }, { signal: new AbortController().signal }), /exited with code 0/);
      }
      const [ends, stays] = (await left()).slice(-2) as [number, number];
      assert.deepEqual([runs(ends), runs(stays)], [true, true], `${name} is gone, and what it started runs on`);
      await bench.end(ending);
      await waitFor(`what ${name} left ends`, () => !runs(ends));
      assert.ok(runs(stays), `${name}: the other session goes on`);
    }
  } finally {
    for (const pid of await left()) if (runs(pid)) process.kill(pid);
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('answers Codex\'s approvals accept or decline only, and never a rule that outlives one (D-120)', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-codex-ask-')));
  const program = path.join(dir, 'codex');
  const log = path.join(dir, 'codex.log');
  await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
  const requests = [
    { method: 'item/commandExecution/requestApproval', params: { itemId: 'i1', command: '/bin/zsh -lc \'curl https://example.com\'', cwd: dir } },
    { method: 'item/fileChange/requestApproval', params: { itemId: 'i2', reason: null, grantRoot: null }, changes: [{ path: 'src/a.ts', kind: { type: 'update', move_path: null }, diff: '' }] },
    { method: 'item/fileChange/requestApproval', params: { itemId: 'i3', grantRoot: '/' }, changes: [{ path: 'b.ts', kind: { type: 'add' }, diff: '' }] },
    { method: 'item/tool/call', params: { itemId: 'i4' } },
  ];
  const restore = setEnv({ FAKE_CODEX_LOG: log, FAKE_CODEX_ASK: JSON.stringify(requests), CODEX_HOME: path.join(dir, 'none') });
  const harness = codexHarness(program, dir);
  try {
    const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
    const seen: Ask[] = [];
    await harness.turn({ cwd: dir, session: 's-1', resume: false, message: 'Go', schema, setup: {}, signal: new AbortController().signal, ask: async (ask): Promise<Reply> => (seen.push(ask), seen.length === 1 ? { allow: true } : { allow: false, message: 'No.' }) });
    assert.deepEqual(seen.map((a) => [a.tool, a.kind, a.detail, a.paths]), [
      ['shell', 'execute', 'Codex may run this outside its sandbox:\n/bin/zsh -lc \'curl https://example.com\'', []],
      ['apply_patch', 'edit', path.join(dir, 'src/a.ts'), [path.join(dir, 'src/a.ts')]],
    ], 'a file change names its files from the item it joins, and one that asks for a whole folder is declined unasked');
    const entries = await logLines<{ method?: string; params?: { approvalPolicy: string }; asked?: string; decision?: unknown }>(log);
    assert.equal(entries.find((e) => e.method === 'thread/start')!.params!.approvalPolicy, 'on-request', 'with a way to ask, Codex asks');
    assert.deepEqual(
      entries.filter((e) => e.asked).map((e) => [e.asked, e.decision]),
      [
        ['item/commandExecution/requestApproval', { decision: 'accept' }],
        ['item/fileChange/requestApproval', { decision: 'decline' }],
        ['item/fileChange/requestApproval', { decision: 'decline' }],
        ['item/tool/call', { code: -32601, message: 'WebChat does not answer item/tool/call.' }],
      ],
      'only accept or decline, never a decision for the session or an amendment',
    );
    await assert.rejects(harness.turn({ cwd: dir, session: 's-2', resume: false, message: 'Go', schema, setup: {}, signal: new AbortController().signal, ask: () => Promise.reject(new Error('No answer came within 7 days.')) }), /^Error: No answer came within 7 days\.$/);
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function askingCodex(sandbox = '') {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-codex-asks-')));
  const cwd = path.join(dir, 'work');
  // A bot's Codex can write only in its working folder.
  const [program, log] = [path.join(dir, 'codex'), path.join(cwd, 'codex.log')];
  await fs.mkdir(cwd);
  await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
  const restore = setEnv({ FAKE_CODEX_LOG: log, FAKE_CODEX_SANDBOX: sandbox, CODEX_HOME: path.join(dir, 'none') });
  const harness = codexHarness(program, dir);
  const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
  const heard = async () => (await logLines<{ asked?: string; decision?: unknown }>(log)).filter((e) => e.asked).map((e) => e.decision);
  const run = async (requests: object[], ask?: Turn['ask'], more: Partial<Turn> = { own: true }) => {
    await fs.rm(log, { force: true });
    await withEnv({ FAKE_CODEX_ASK: JSON.stringify(requests) }, () => harness.turn({ cwd, session: 's-1', resume: 'maybe', message: 'Go', schema, setup: {}, signal: new AbortController().signal, ask, ...more }));
    return heard();
  };
  const asking = (...replies: Reply[]) => {
    const asked: Ask[] = [];
    return { asked, ask: async (a: Ask) => (asked.push(a), replies[asked.length - 1]!) };
  };
  const close = async () => {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  };
  return { dir, cwd, harness, run, heard, asking, end: () => harness.end?.(), close };
}

test('a torn file of Codex threads or grants fails no turn and gives no wider access, and a save never writes into the old one (K-426)', async () => {
  const { dir, cwd, run, close } = await askingCodex('readOnly');
  try {
    const notes = path.join(dir, 'notes');
    await fs.mkdir(notes);
    const [threads, grants] = [path.join(dir, 'codex-threads.json'), path.join(dir, 'codex-writes.json')];
    for (const file of [threads, grants]) await fs.writeFile(file, '{"torn');
    await fs.link(threads, `${threads}.was`);
    const permissions = { network: null, fileSystem: { read: [notes], write: null, entries: [{ path: { type: 'path', path: notes }, access: 'read' }] } };
    const request = { method: 'item/permissions/requestApproval', params: { itemId: 'p1', environmentId: 'local', startedAtMs: 1, cwd, reason: null, permissions } };
    assert.deepEqual(await run([request], async () => ({ allow: true })), [{ permissions: {}, scope: 'turn' }]);
    assert.ok(JSON.parse(await fs.readFile(threads, 'utf8'))['s-1']);
    assert.equal(await fs.readFile(`${threads}.was`, 'utf8'), '{"torn');
    assert.deepEqual((JSON.parse(await fs.readFile(grants, 'utf8')) as { dir: string }[]).map((w) => w.dir), ['*'], 'every drive, on Windows too');
    assert.throws(() => readStateSync(notes, []), /EISDIR|EPERM/, 'one that cannot be read never counts as no grants');
  } finally {
    await close();
  }
});

test("what a Codex MCP server asks reaches the owner, and their answer the server; what no card can hold is declined with a line that says what was asked (K-165)", async () => {
  const { run, asking, close } = await askingCodex();
  // As Codex 0.180.0 sends them.
  const form = (message: string, properties: object = {}, _meta: object | null = null) => ({ method: 'mcpServer/elicitation/request', params: { serverName: 'notes', environmentId: null, mode: 'form', _meta, message, requestedSchema: { type: 'object', properties } } });
  const folder = { type: 'string', title: 'Folder', oneOf: [{ const: 'f-1', title: 'Work' }, { const: 'f-2', title: 'Home' }] };
  const no: Reply = { allow: false, message: 'No.' };
  const common = { tool: 'mcp__notes', kind: 'other', paths: [] };
  try {
    const approval = form('Allow the notes MCP server to run tool "delete_note"?', {}, { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'], tool_name: 'delete_note', tool_params: { note: 'Groceries', force: true } });
    const plain = asking({ allow: true }, no, { allow: true });
    assert.deepEqual(await run([form('Publish the note?'), form('Publish the note?'), approval], plain.ask), [{ action: 'accept', content: {} }, { action: 'decline' }, { action: 'accept', content: {} }], 'an approval holds for this call only');
    assert.deepEqual(plain.asked, ['Publish the note?', 'Publish the note?', 'Allow the notes MCP server to run tool "delete_note"?\nnote: Groceries\nforce: true'].map((said) => ({ ...common, detail: `MCP server notes: ${said}` })));

    const fields = { folder, confirm: { type: 'boolean', title: 'Archive it', description: 'It leaves the list' }, color: { type: 'string', enum: ['r', 'g'], enumNames: ['Red', 'Green'] }, size: { type: 'string', enum: ['S', 'L'] } };
    const picks = asking({ allow: true, answers: ['Home', 'No', 'Green', 'S'] }, { allow: true, answers: ['Neither'] }, { allow: true, answers: ['Work'] }, no);
    assert.deepEqual(await run([form('Where to?', fields), form('Where to?', { folder }), form('Where to?', { folder })], picks.ask), [{ action: 'accept', content: { folder: 'f-2', confirm: false, color: 'g', size: 'S' } }, { action: 'accept', content: { folder: 'f-1' } }, { action: 'decline' }]);
    const options = (...labels: string[]) => labels.map((label) => ({ label, description: '' }));
    const header = 'MCP server notes';
    assert.deepEqual(picks.asked[0]!.questions, [
      { header, question: 'Where to?\nFolder', options: options('Work', 'Home') },
      { header, question: 'Where to?\nArchive it: It leaves the list', options: options('Yes', 'No') },
      { header, question: 'Where to?\ncolor', options: options('Red', 'Green') },
      { header, question: 'Where to?\nsize', options: options('S', 'L') },
    ]);
    assert.deepEqual(picks.asked[1], { ...common, detail: 'MCP server notes: Where to?\nFolder\n- Work\n- Home', questions: [{ header, question: 'Where to?\nFolder', options: options('Work', 'Home') }] });
    assert.equal(picks.asked[2]!.questions![0]!.question, 'The server takes only one of these choices.\nWhere to?\nFolder', 'words of their own fit no choice, so the owner is asked again');

    const unfit = [
      form('Who are you?', { name: { type: 'string', title: 'Name', description: 'In full' }, folder }),
      form('Which planet?', { planet: { type: 'string', enum: ['Mercury', 'Venus', 'Earth', 'Mars', 'Saturn'] } }),
      form('Which fish?', { fish: { type: 'array', title: 'Fish', items: { type: 'string', enum: ['Tuna', 'Trout'] } } }),
      { method: 'mcpServer/elicitation/request', params: { serverName: 'notes', environmentId: null, mode: 'url', _meta: null, message: 'Sign in', url: 'https://example.com/in', elicitationId: 'e' } },
      form('Publish the note?', {}, { tool_params: { note: 'x'.repeat(1500) } }),
    ];
    const lines = asking(...unfit.map(() => no));
    assert.deepEqual(await run(unfit, lines.ask), unfit.map(() => ({ action: 'decline' })));
    assert.deepEqual(lines.asked.map(({ detail, ...rest }) => [detail.slice(0, 70), rest]), ['Who are you?\n- Name: In full\n- Folder', 'Which planet?\n- planet', 'Which fish?\n- Fish', 'Sign in\nhttps://example.com/in', `Publish the note?\nnote: ${'x'.repeat(28)}`].map((said) => [`MCP server notes: ${said}`, { ...common, unshown: true }]));

    assert.deepEqual(await run([form('Publish the note?')]), [{ action: 'decline' }], 'a page that cannot show it');
    await assert.rejects(run([form('Publish the note?')], () => Promise.reject(new Error('No answer came within 7 days.'))), /^Error: No answer came within 7 days\.$/);
  } finally {
    await close();
  }
});

test("Codex's own questions reach the owner, and their answers Codex; one that wants a secret, or that no card can hold, gets no answer and a line (K-187)", async () => {
  const { run, asking, close } = await askingCodex();
  // As Codex 0.180.0 sends them.
  const choices = (...labels: string[]) => labels.map((label) => ({ label, description: `It is ${label}` }));
  const question = (id: string, more: object = {}) => ({ id, header: 'Look', question: `Which ${id}?`, isOther: true, isSecret: false, options: choices('Red', 'Blue'), ...more });
  const asks = (...questions: object[]) => ({ method: 'item/tool/requestUserInput', params: { itemId: 'q1', questions, isBlocking: false, autoResolutionMs: null } });
  const common = { tool: 'request_user_input', kind: 'other', paths: [] };
  try {
    const picks = asking({ allow: true, answers: ['Blue', 'As wide as the page'] }, { allow: false, message: 'No.' });
    assert.deepEqual(await run([asks(question('color'), question('size')), asks(question('color'))], picks.ask), [{ answers: { color: { answers: ['Blue'] }, size: { answers: ['As wide as the page'] } } }, { answers: {} }], 'a pick, words of their own and a skip');
    const card = (id: string) => ({ header: 'Look', question: `Which ${id}?`, options: choices('Red', 'Blue') });
    assert.deepEqual(picks.asked[0], { ...common, detail: 'Look: Which color?\n- Red: It is Red\n- Blue: It is Blue\n\nLook: Which size?\n- Red: It is Red\n- Blue: It is Blue', questions: [card('color'), card('size')] });

    const unfit = [
      asks(question('password', { isSecret: true })),
      asks(question('color'), question('password', { isSecret: true })),
      asks(question('name', { options: null })),
      asks(question('color', { options: choices('Red') })),
      asks(question('color', { options: choices('A', 'B', 'C', 'D', 'E') })),
      asks(question('color', { question: 'x'.repeat(LIMITS.messageLength) })),
      // Codex's approval of a tool call with `tool_call_mcp_elicitation` off: it names no input, and two of its choices outlive the call.
      asks(question('mcp_tool_call_approval_1', { isOther: false, options: choices('Allow', 'Allow for this session', "Allow and don't ask me again", 'Cancel') })),
    ];
    const lines = asking(...unfit.map((): Reply => ({ allow: false, message: 'No.' })));
    assert.deepEqual(await run(unfit, lines.ask), unfit.map(() => ({ answers: {} })));
    assert.deepEqual(lines.asked.map(({ detail, ...rest }) => [detail.split('\n')[0]!.slice(0, 40), rest]), ['Which password?', 'Which color?', 'Which name?', 'Which color?', 'Which color?', 'x'.repeat(34), 'Which mcp_tool_call_approval_1?'].map((said) => [`Look: ${said}`.slice(0, 40), { ...common, unshown: true }]));

    const all = asking();
    assert.deepEqual([await run([asks(question('color'))]), await run([asks(question('color'))], all.ask, { own: false })], [[{ answers: {} }], [{ answers: {} }]], "a page that cannot show it, and a turn under WebChat's own rules");
    assert.deepEqual(all.asked, []);
  } finally {
    await close();
  }
});

function recordingPermits() {
  const cards: string[] = [];
  const lines: string[] = [];
  const permits = grantingPermits((text, permit) => {
    if (permit?.kind === 'question') cards.push(permit.detail);
    else if (!permit) lines.push(text);
  });
  return { cards, lines, permits };
}
const cannotShow = (said: string) => `Your agent asked something WebChat cannot show, so it goes on without your answer:\n\n${said}`;

/** `judged` gets what Codex asks, and `asked` what the rulebook leaves to the owner. */
async function underRules({ dir, cwd, harness }: Awaited<ReturnType<typeof askingCodex>>, requests: object[], ask: NonNullable<Turn['ask']> = async () => ({ allow: true })) {
  const [asked, judged]: [Ask[], Ask[]] = [[], []];
  const bench = new LocalBench([{ ...harness, turn: (t) => harness.turn({ ...t, ask: async (a) => (judged.push(a), t.ask!(a)) }) }], undefined, path.join(dir, 'data'));
  await withEnv({ FAKE_CODEX_ASK: JSON.stringify(requests) }, () =>
    bench.turn(
      { harness: 'Codex', cwd, session: 's-1', resume: false, message: 'Go', schema: { type: 'object' }, schemas: [{}], setup: { claudeMd: false, skills: [], noAttribution: false } },
      { signal: new AbortController().signal, permit: () => ({ ask: async (a) => (asked.push(a), ask(a)), quiet: new Quiet(), done: () => undefined }) },
    ),
  );
  return { asked, judged };
}

// As Codex 0.180.0 sends them.
const commandOf = (cwd: string, params: object = {}) => ({ method: 'item/commandExecution/requestApproval', params: { kind: 'command', itemId: 'c1', startedAtMs: 1, environmentId: 'local', reason: 'May I run the tests?', command: "/bin/zsh -lc 'npm test'", cwd, commandActions: [], proposedExecpolicyAmendment: ['npm', 'test'], availableDecisions: ['accept', 'cancel'], ...params } });
const TYPED = 'Send input to an existing terminal. This terminal was launched outside the sandbox.';

test("the card of a Codex command says in which folder it runs and that it may leave the sandbox, and Allow for this run covers only what the card says (K-401)", async () => {
  const { dir, cwd, run, close } = await askingCodex();
  const { cards, lines, permits } = recordingPermits();
  const { ask } = permits.forTurn({ session: 's-1', chat: 7, thread: { to: 'root' } });
  const site = path.join(cwd, 'packages', 'site');
  const [link, work, home] = ['site', 'work', 'home'].map((name) => path.join(name === 'work' ? cwd : dir, name)) as [string, string, string];
  const typed = (input: string) => ({ kind: 'writeStdin', approvalId: 'a1', reason: TYPED, command: `write_stdin --session-id 7 '${input}'` });
  try {
    await fs.mkdir(site, { recursive: true });
    for (const [from, to] of [[link, site], [work, cwd], [home, cwd]] as const) await fs.symlink(to, from);
    const allowed = [
      commandOf(cwd),
      commandOf(`${cwd}/`, { reason: 'Once more?' }),
      commandOf(site),
      commandOf(site, { reason: null, somethingNew: { a: 1 } }),
      commandOf(cwd, { command: "/bin/zsh -lc 'npm test\nin the folder x'" }),
      commandOf(cwd, typed('y')),
      commandOf(cwd, typed('y')),
    ];
    assert.deepEqual(await run(allowed, ask), allowed.map(() => ({ decision: 'accept' })));
    const input = `Codex types this into a program it started before, which may run outside its sandbox. An allow holds for this input alone:\nwrite_stdin --session-id 7 'y'\nReason: ${TYPED}`;
    assert.deepEqual(cards.splice(0), [
      "Codex may run this outside its sandbox:\n/bin/zsh -lc 'npm test'",
      `Codex may run this outside its sandbox, in the folder "${site}":\n/bin/zsh -lc 'npm test'`,
      "Codex may run this outside its sandbox:\n/bin/zsh -lc 'npm test\nin the folder x'",
      input,
      input,
    ], 'the same command asks once in each folder, and typed input asks each time');
    const linked = permits.forTurn({ session: 's-2', chat: 7, thread: { to: 'root' } });
    assert.deepEqual(await run([commandOf(home), commandOf(path.join(home, 'packages', 'site'))], linked.ask, { own: true, session: 's-2', cwd: home }), [{ decision: 'accept' }, { decision: 'accept' }]);
    assert.deepEqual(cards.splice(0).map((card) => card.split('\n')[0]), ['Codex may run this outside its sandbox:', `Codex may run this outside its sandbox, in the folder "${site}":`], "the session's own folder may be a link");
    assert.deepEqual(lines, []);

    const odd = [' line\nbreak', ' two  spaces', ' turned\u202e', ' "quoted'].map((name) => site + name);
    for (const folder of odd) await fs.mkdir(folder);
    const refused: [object, string][] = [
      [commandOf(cwd, { command: undefined, cwd: undefined, commandActions: undefined, reason: 'Network access to "https://example.com:443"\nwas blocked by policy.', networkApprovalContext: { host: 'example.com', protocol: 'https' } }), 'Network access to "https://example.com:443" was blocked by policy.'],
      [commandOf(cwd, { networkApprovalContext: { host: 'example.com', protocol: 'https' } }), "/bin/zsh -lc 'npm test'\nMay I run the tests?"],
      [commandOf(cwd, { additionalPermissions: { network: { enabled: true }, fileSystem: null } }), "/bin/zsh -lc 'npm test'\nMay I run the tests?"],
      [commandOf(cwd, { kind: 'humanCommand' }), "/bin/zsh -lc 'npm test'\nMay I run the tests?"],
      [commandOf(cwd, { environmentId: 'build-box' }), "/bin/zsh -lc 'npm test'\nMay I run the tests?"],
      [commandOf(cwd, { cwd: null, reason: null }), "/bin/zsh -lc 'npm test'"],
      ...[link, work, path.join(work, 'packages'), path.join(cwd, 'gone'), ...odd].map((folder): [object, string] => [commandOf(folder, { reason: null }), "/bin/zsh -lc 'npm test'"]),
    ];
    assert.deepEqual(await run(refused.map(([request]) => request), ask), refused.map(() => ({ decision: 'decline' })), 'even after an allow for this run of the same command');
    assert.deepEqual([cards, lines], [[], refused.map(([, said]) => cannotShow(said))]);
  } finally {
    await close();
  }
});

test("a yes to a Codex command holds for the folder its card named, and a no, a late yes, a bot and a page that cannot show it run nothing (K-401)", async () => {
  const { dir, cwd, run, heard, asking, close } = await askingCodex();
  const [site, docs] = ['site', 'docs'].map((name) => path.join(dir, name)) as [string, string];
  const no = { decision: 'decline' };
  try {
    for (const made of [site, docs]) await fs.mkdir(made);
    assert.deepEqual(await run([commandOf(site), commandOf(site)], asking({ allow: true }, { allow: false, message: 'No.' }).ask), [{ decision: 'accept' }, no]);
    assert.deepEqual(await run([commandOf(site)], async () => (await fs.rmdir(site), await fs.symlink(docs, site), { allow: true })), [no], 'the folder is a link by the time of the yes');

    let answer!: (reply: Reply) => void;
    assert.deepEqual(await run([{ ...commandOf(cwd), left: true }], () => new Promise((resolve) => (answer = resolve))), [], 'the turn ended with the card open');
    answer({ allow: true });
    await waitFor('Codex hears', async () => !!(await heard()).length);
    assert.deepEqual(await heard(), [no]);
    assert.deepEqual([await run([commandOf(cwd)]), await run([commandOf(cwd)], undefined, { bot: {} })], [[no], [no]]);
  } finally {
    await close();
  }
});

test("under WebChat's own rules the rulebook judges a Codex command and never the words its card adds (K-401, D-121)", async () => {
  const codex = await askingCodex();
  const { dir, cwd, heard, close } = codex;
  const other = path.join(dir, 'other');
  try {
    await fs.mkdir(path.join(cwd, 'site'), { recursive: true });
    await fs.mkdir(other);
    const script = (text: string) => ({ command: `/bin/zsh -lc '${text}'` });
    const requests = [commandOf(cwd), commandOf(other), commandOf(path.join(cwd, 'site'), script('cat ../notes.txt')), commandOf(cwd, script('cat ../notes.txt')), commandOf(cwd, script(`cat ${other}/a`))];
    const { asked, judged } = await underRules(codex, requests);
    assert.deepEqual(judged.map((a) => a.paths), [[], [], [path.join(cwd, 'notes.txt')], [path.join(dir, 'notes.txt')], [path.join(other, 'a')]], "only the command's own paths, from the folder it runs in");
    assert.deepEqual(asked.map((a) => a.detail.split('\n')[0]), ['Codex may run this outside its sandbox:', `Codex may run this outside its sandbox, in the folder "${other}":`, `Codex may run this outside its sandbox, in the folder "${path.join(cwd, 'site')}":`]);
    assert.deepEqual((await heard()).map((d) => (d as { decision: string }).decision), ['accept', 'accept', 'accept', 'decline', 'decline'], OUTSIDE);
  } finally {
    await close();
  }
});

const editOf = (file: string, to: string | null = null) => ({ path: file, kind: { type: 'update', move_path: to }, diff: '@@ -1 +1 @@\n-one\n+two\n' });
const addOf = (file: string) => ({ path: file, kind: { type: 'add' }, diff: 'one\n' });
/** The stand-in says that the patch holds as many changes as it names, unless `holds` says another number, or null for none. */
const patchOf = (...changes: object[]) => ({ method: 'item/fileChange/requestApproval', params: { itemId: 'f1', startedAtMs: 1, reason: null, grantRoot: null }, changes });

test('the card of a Codex patch says what it does to each file and where it moves one, and Allow for this run covers only what the card says (K-405)', async () => {
  const { dir, cwd, run, close } = await askingCodex();
  const { cards, lines, permits } = recordingPermits();
  const { ask } = permits.forTurn({ session: 's-1', chat: 7, thread: { to: 'root' } });
  const at = (name: string) => path.join(cwd, name);
  const [notes, sum, moved] = [at('notes.txt'), at('sum.js'), at('docs/notes.txt')];
  const remove = { path: sum, kind: { type: 'delete' }, diff: 'one\n' };
  try {
    for (const file of [notes, sum]) await fs.writeFile(file, 'one\n');
    const shown: [object[], string][] = [
      [[editOf(notes)], notes],
      [[editOf('notes.txt'), editOf(sum)], `${notes}\n${sum}`],
      [[addOf(at('docs/plans/week.md'))], `New file: "${at('docs/plans/week.md')}"`],
      [[addOf(notes)], `Replace: "${notes}"`],
      [[remove], `Delete: "${sum}"`],
      [[editOf(notes, moved)], `Edit and move: "${notes}" to "${moved}"`],
      [[editOf(notes, at('old/notes.txt'))], `Edit and move: "${notes}" to "${at('old/notes.txt')}"`],
      [[editOf(notes, sum)], `Edit and move: "${notes}" to "${sum}", which replaces the file there`],
      [[editOf(at('a.txt')), addOf(at('b.txt')), remove, editOf(notes, moved)], `Edit: "${at('a.txt')}"\nNew file: "${at('b.txt')}"\nDelete: "${sum}"\nEdit and move: "${notes}" to "${moved}"`],
    ];
    const asked = shown.flatMap(([changes]) => [patchOf(...changes), { ...patchOf(...changes.map((c) => ({ ...c, diff: 'two\n' }))), again: ':retry' }]);
    assert.deepEqual(await run(asked, ask), asked.map(() => ({ decision: 'accept' })));
    assert.deepEqual(cards.splice(0), shown.map(([, card]) => card), 'each asks once, whatever the new text, and an allow for one covers no other');

    const [home, inner] = [path.join(dir, 'home'), at('inner')];
    await fs.symlink(cwd, home);
    const linked = permits.forTurn({ session: 's-2', chat: 7, thread: { to: 'root' } });
    assert.deepEqual(await run([patchOf(editOf('notes.txt', 'docs/notes.txt'))], linked.ask, { own: true, session: 's-2', cwd: home }), [{ decision: 'accept' }]);
    assert.deepEqual(cards.splice(0), [`Edit and move: "${home}/notes.txt" to "${home}/docs/notes.txt"`], "the session's own folder may be a link");
    assert.deepEqual(lines, []);

    await fs.symlink(cwd, inner);
    await fs.symlink(notes, at('same.txt'));
    const refused: [object, string][] = [
      ...['inner/notes.txt', 'same.txt', 'line\nbreak.txt', 'two  spaces.txt', 'turned\u202e.txt', 'a "quote".txt'].map((name): [object, string] => [editOf(at(name)), at(name)]),
      [editOf(notes, at('inner/docs/notes.txt')), `Edit and move: "${notes}" to "${at('inner/docs/notes.txt')}"`],
      [editOf(notes, notes), `update: "${notes}" to "${notes}", which replaces the file there`],
      [{ ...editOf(notes), kind: { type: 'copy', move_path: moved } }, `copy: "${notes}" to "${moved}"`],
      [{ ...addOf(moved), kind: { type: 'add', move_path: notes } }, `add: "${moved}" to "${notes}", which replaces the file there`],
    ];
    const many = Array.from({ length: 40 }, (_, i) => at(`a-file-with-a-long-name-${i}.txt`));
    const partly = [2, 0, null].map((holds) => ({ ...patchOf(editOf(notes)), holds }));
    const no = [...refused.map(([change]) => patchOf(change)), patchOf(...many.map((file) => editOf(file))), ...partly];
    assert.deepEqual(await run(no, ask), no.map(() => ({ decision: 'decline' })));
    assert.deepEqual([cards, lines], [[], [...refused.map(([, said]) => said), many.join('\n'), ...partly.map(() => notes)].map((said) => cannotShow(said).slice(0, LIMITS.messageLength))]);

    await fs.rm(notes);
    await fs.symlink(sum, notes);
    assert.deepEqual([await run([patchOf(editOf(notes))], ask), cards, lines.at(-1)], [[{ decision: 'decline' }], [], cannotShow(notes)], 'a path behind a link gets a no each time');
  } finally {
    await close();
  }
});

test('a yes to a Codex patch holds only while its card is true, and a bot and a page that cannot show it change nothing (K-405)', async () => {
  const { cwd, run, asking, close } = await askingCodex();
  const [docs, other] = [path.join(cwd, 'docs'), path.join(cwd, 'other')];
  const no = { decision: 'decline' };
  const move = patchOf(editOf('notes.txt', 'docs/plans/notes.txt'));
  const after = (work: () => Promise<unknown>) => async () => (await work(), { allow: true as const });
  try {
    for (const made of [docs, other]) await fs.mkdir(made);
    assert.deepEqual(await run([move, move], asking({ allow: true }, { allow: false, message: 'No.' }).ask), [{ decision: 'accept' }, no]);
    assert.deepEqual(await run([patchOf(addOf('new.txt'))], after(() => fs.writeFile(path.join(cwd, 'new.txt'), 'mine\n'))), [no], 'a file stands there by the time of the yes');
    assert.deepEqual(await run([move], after(async () => (await fs.rmdir(docs), await fs.symlink(other, docs)))), [no], 'the nearest folder is a link by the time of the yes');
    assert.deepEqual([await run([move]), await run([move], undefined, { bot: {} })], [[no], [no]]);
  } finally {
    await close();
  }
});

test("under WebChat's own rules, where nothing counts a Codex patch, one that asks gets a no and a line, or the rulebook's no (K-405, D-121)", async () => {
  const codex = await askingCodex();
  const { dir, cwd, heard, close } = codex;
  const { cards, lines, permits } = recordingPermits();
  const [notes, moved] = [path.join(cwd, 'notes.txt'), path.join(cwd, 'docs', 'notes.txt')];
  try {
    const { judged } = await underRules(codex, [patchOf(editOf('notes.txt')), patchOf(editOf('notes.txt', 'docs/notes.txt')), patchOf(editOf('notes.txt', '../notes.txt'))], permits.forTurn({ session: 's-1', chat: 7, thread: { to: 'root' } }).ask);
    assert.deepEqual(judged.map((a) => a.paths), [[notes], [notes, moved], [notes, path.join(dir, 'notes.txt')]]);
    assert.deepEqual([cards, lines], [[], [notes, `Edit and move: "${notes}" to "${moved}"`].map(cannotShow)]);
    assert.deepEqual(await heard(), judged.map(() => ({ decision: 'decline' })));
  } finally {
    await close();
  }
});

test('a patch that asks gets a no and a line while Codex knows another machine (K-405)', async () => {
  const { dir, cwd, run, close } = await askingCodex();
  const { cards, lines, permits } = recordingPermits();
  const { ask } = permits.forTurn({ session: 's-1', chat: 7, thread: { to: 'root' } });
  const edit = (session: string) => run([patchOf(editOf('notes.txt'))], ask, { own: true, session });
  try {
    assert.deepEqual(await withEnv({ CODEX_EXEC_SERVER_URL: 'ws://box.example:1' }, () => edit('s-1')), [{ decision: 'decline' }]);
    await fs.mkdir(path.join(dir, 'none'));
    await fs.writeFile(path.join(dir, 'none', 'environments.toml'), '');
    assert.deepEqual(await edit('s-2'), [{ decision: 'decline' }]);
    const said = cannotShow(path.join(cwd, 'notes.txt'));
    assert.deepEqual([cards, lines], [[], [said, said]]);
  } finally {
    await close();
  }
});

test('the count of a Codex patch never misses a change, whatever the line looks like (K-405)', async () => {
  const count = (patch: string) => JSON.parse(execFileSync('/bin/sh', ['-c', COUNT_PATCH], { input: JSON.stringify({ cwd: '/home/ada/été', tool_name: 'apply_patch', tool_input: { command: patch } }), encoding: 'utf8' })) as object;
  const says = (n: number) => ({ systemMessage: String(n) });
  const lines = ['*** Add File: a.txt', '+*** a line of a list', '\t*** Update File: b.txt', '\u3000\u0085*** Move to: "c".txt', '*** Delete File: d.txt', 'e\\'];
  for (const end of ['\n', '\r\n', '']) assert.deepEqual(count(['*** Begin Patch', ...lines, '*** End Patch'].join(end)), says(3));
  assert.deepEqual(count('*** Begin Patch\n*** Environment ID: box\n*** Delete File: d.txt\n*** End Patch'), says(2), 'a line before the changes counts too');
  assert.deepEqual([count('*** Add File: a.txt\n+*** Add File: b.txt'), count(`*** Add File: a.txt\n${'+été ***\n'.repeat(200_000)}*** Delete File: b.txt`)], [says(2), says(2)]);
});

test('the card of wider access for Codex shows all that a yes gives, and a yes gives only that, for the turn; what the card cannot show gets a no (K-187)', async () => {
  // As Codex 0.180.0 sends them.
  const { dir, cwd, run, heard, asking, end, close } = await askingCodex('readOnly');
  const entry = (access: string) => (file: string) => ({ path: { type: 'path', path: file }, access });
  const files = (read: string[], write: string[]) => ({ read: read.length ? read : null, write: write.length ? write : null, entries: [...read.map(entry('read')), ...write.map(entry('write'))] });
  const wider = (permissions: object, more: object = {}) => ({ method: 'item/permissions/requestApproval', params: { itemId: 'p1', environmentId: 'local', startedAtMs: 1, cwd, reason: null, permissions: { network: null, fileSystem: null, ...permissions }, ...more } });
  const [notes, out, link, sub] = ['notes', 'out', 'link', 'notes/sub'].map((name) => path.join(dir, name)) as [string, string, string, string];
  const no = { permissions: {}, scope: 'turn' };
  const common = { tool: 'request_permissions', kind: 'other', paths: [] };
  try {
    const named = [' two  spaces', ' no\u00a0break', ' blank\u3164', ' blank\u2800', ' line\nbreak', ' bell\u0007', ' turned\u202e', ' "quoted'].map((name) => notes + name);
    for (const made of [sub, out, ...named]) await fs.mkdir(made, { recursive: true });
    await fs.symlink(notes, link);
    const both = wider({ network: { enabled: true }, fileSystem: files([notes], [out]) }, { reason: `To build it\n- Network: off${' '.repeat(300)}- Read: nothing` });
    const plain = asking({ allow: true }, { allow: false, message: 'No.' }, { allow: true });
    const write = wider({ network: { enabled: false }, fileSystem: files([], [out]) });
    assert.deepEqual(await run([both, both, write], plain.ask), [{ permissions: both.params.permissions, scope: 'turn' }, no, { permissions: write.params.permissions, scope: 'turn' }]);
    const top = 'Wider access for all that Codex does in this turn. An allow holds for this request alone. A program it starts keeps it until that program ends, even after the turn. A folder counts with all it holds.';
    const card = { ...common, detail: `${top}\n- Read: "${notes}"\n- Read and change: "${out}"\n- Network: on. It also lets Codex reach services on this computer, such as Docker, and passwords in a Mac's keychain.\nReason: To build it - Network: off - Read: nothing`, once: true };
    assert.deepEqual(plain.asked, [card, card, { ...common, detail: `${top}\n- Read and change: "${out}"`, once: true }]);

    const read = files([notes], []);
    const odd = (path: object, access = 'read') => ({ read: null, write: null, entries: [...read.entries, { path, access }] });
    const unfit = [
      wider({ fileSystem: odd({ type: 'glob_pattern', pattern: '/**/*.env' }, 'deny') }),
      wider({ fileSystem: odd({ type: 'special', value: { kind: 'project_roots', subpath: null } }, 'write') }),
      wider({ fileSystem: odd({ type: 'path', path: notes }, 'deny') }),
      wider({ fileSystem: odd({ type: 'path', path: notes, follow: true }) }),
      wider({ fileSystem: { ...read, write: ['/'] } }),
      wider({ fileSystem: { ...read, globScanMaxDepth: 2 } }),
      wider({ network: { enabled: true, domains: ['example.com'] } }),
      wider({ network: { enabled: true }, camera: true }),
      wider({ network: { enabled: false } }),
      wider({ fileSystem: files(['notes'], []) }),
      ...named.map((file) => wider({ fileSystem: files([file], []) })),
      wider({ fileSystem: files([`${notes}/../notes`], []) }),
      wider({ fileSystem: files([link], []) }),
      wider({ fileSystem: files([path.join(link, 'sub')], []) }),
      wider({ fileSystem: files([], [path.join(dir, 'absent')]) }),
      // A program of Codex's could put a link in the place of each of these after the yes.
      wider({ fileSystem: files([out], []) }),
      wider({ fileSystem: files([`/System/Volumes/Data${out}`], []) }),
      wider({ fileSystem: files([sub], [notes]) }),
      wider({ fileSystem: files([], [sub, notes]) }),
      wider({ fileSystem: read }, { reason: 'x'.repeat(1500) }),
      wider({ fileSystem: read }, { environmentId: 'devbox' }),
      wider({ fileSystem: read }, { scope: 'session' }),
      wider({ fileSystem: read }, { threadId: 'a-subagent' }),
    ];
    const lines = asking(...unfit.map((): Reply => ({ allow: true })));
    assert.deepEqual(await run(unfit, lines.ask), unfit.map(() => no), 'even a yes gives nothing that no card showed');
    assert.deepEqual(lines.asked.map(({ detail, ...rest }) => [detail.startsWith(top), rest]), unfit.map(() => [true, { ...common, unshown: true }]));
    assert.match(lines.asked[0]!.detail, /\*\*\/\*\.env/, 'the line leaves nothing out');

    const all = asking();
    for (const [name, more, ask] of [
      ['a page that cannot show it', { own: true }, undefined],
      ["a turn under WebChat's own rules", { own: false }, all.ask],
      ['a plan-only turn', { own: true, mode: 'plan' }, all.ask],
      ['a bot', { bot: {} }, all.ask],
    ] as const) assert.deepEqual(await run([both], ask, more), [no], name);
    assert.deepEqual(all.asked, [], 'and none of them asks');

    let answer!: (reply: Reply) => void;
    assert.deepEqual(await run([{ ...both, left: true }], () => new Promise((resolve) => (answer = resolve))), [], 'the turn ended with the card open');
    answer({ allow: true });
    await waitFor('Codex hears', async () => !!(await heard()).length);
    assert.deepEqual(await heard(), [no], 'a yes after the turn ended gives nothing');

    const [inner, outer] = [wider({ fileSystem: files([sub], []) }), wider({ fileSystem: files([], [notes]) })];
    const given = ({ params: { permissions } }: ReturnType<typeof wider>) => ({ permissions, scope: 'turn' });
    assert.deepEqual(await run([inner, outer], async () => ({ allow: true })), [given(inner), no], 'a folder that holds what the turn may already read');
    assert.deepEqual(await run([both], async () => (await fs.rename(notes, `${notes}-old`), await fs.symlink('/', notes), { allow: true })), [no], 'a folder that became a link while the card was open');
    await fs.rm(notes);
    await fs.rename(`${notes}-old`, notes);
    assert.deepEqual(await run([outer, write, inner], async () => ({ allow: true })), [given(outer), given(write), no], 'what is inside a folder the session may write');
    await end();
    assert.deepEqual(await run([inner], async () => ({ allow: true })), [no], 'a program may have outlived its Codex');
    await fs.writeFile(path.join(dir, 'codex-writes.json'), JSON.stringify([{ dir: notes, at: Date.now() - (os.uptime() + 60) * 1000 }]));
    assert.deepEqual(await run([inner], async () => ({ allow: true })), [given(inner)], 'none outlives the restart of the computer');
  } finally {
    await close();
  }
});

test('Codex gets wider access only where it may write nothing without it (K-187)', async () => {
  for (const [sandbox, allowed, file] of [
    ['', false],
    ['workspaceWrite', false],
    ['readOnly', true],
    // Codex 0.180.0 on macOS leaves out these two, which a program may write while the setup limits reading.
    ['readOnly', process.platform !== 'darwin', '/tmp'],
    ['readOnly', process.platform !== 'darwin', '/var/tmp'],
  ] as const) {
    const { cwd, run, close } = await askingCodex(sandbox);
    try {
      const permissions = file ? { network: null, fileSystem: { read: [file], write: null, entries: [{ path: { type: 'path', path: file }, access: 'read' }] } } : { network: { enabled: true }, fileSystem: null };
      const request = { method: 'item/permissions/requestApproval', params: { itemId: 'p1', environmentId: 'local', startedAtMs: 1, cwd, reason: null, permissions } };
      assert.deepEqual(await run([request], async () => ({ allow: true })), [{ permissions: allowed ? permissions : {}, scope: 'turn' }], `${sandbox} ${file ?? 'network'}`);
    } finally {
      await close();
    }
  }
});

test('a login service from before the room that still runs `serve` is told to run setup, and idles instead of restarting in a loop', async () => {
  const child = spawn(process.execPath, ['--import', 'tsx', 'agent/index.ts', 'serve'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const said: Buffer[] = [];
  child.stderr.on('data', (chunk: Buffer) => said.push(chunk)).on('error', () => undefined);
  child.on('error', () => undefined);
  const ended = new Promise((resolve) => child.once('close', resolve));
  try {
    await waitFor('it says so', () => /run `webchat-agent setup`/.test(Buffer.concat(said).toString()));
    await sleep(300);
    assert.equal(child.exitCode, null, 'it is still running');
  } finally {
    child.kill();
    await ended;
  }
});

test('the locked room’s old services idle once its updater brings the new program: the keyholder answers that updater as the new release and says how to remove the room, and neither exits (D-166)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-retired-'));
  const socket = path.join(dir, 'keyholder.sock');
  const said: Buffer[] = [];
  const children = ['keyholder', 'runner'].map((command) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'agent/index.ts', command], { env: { ...process.env, WEBCHAT_SOCKET: socket, WEBCHAT_AGENT_HOME: dir }, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', (chunk: Buffer) => said.push(chunk)).on('error', () => undefined);
    return { child, ended: new Promise((resolve) => child.once('close', resolve)) };
  });
  try {
    await waitFor('the keyholder answers as this release', async () => (await askUpdater(socket))?.version === pkg.version);
    assert.deepEqual((await askUpdater(socket))?.busy, [], 'nothing runs, so the updater keeps this program');
    const status = await callRoom<{ text: string; paired: boolean }>(socket, 'status', {}, pkg.version);
    assert.deepEqual([status.text, status.paired], [ROOM_GONE, false]);
    await assert.rejects(callRoom(socket, 'wake', {}, pkg.version), /webchat-agent uninstall/);
    await waitFor('both say so', () => Buffer.concat(said).toString().split(ROOM_GONE).length === 3);
    await sleep(300);
    assert.deepEqual(children.map(({ child }) => child.exitCode), [null, null], 'both are still running');
  } finally {
    for (const { child, ended } of children) {
      child.kill();
      await ended;
    }
    await fs.rm(dir, { recursive: true, force: true });
  }
});

const PTY_DRIVER = `
import os, pty, select, sys, time
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
out = b''
def until(text):
    global out
    end = time.time() + 10
    while text not in out and time.time() < end:
        if select.select([fd], [], [], 0.2)[0]:
            try: out += os.read(fd, 4096)
            except OSError: return
for prompt, answer in ((b'one? ', b'a'), (b'two? ', b'b')):
    until(prompt)
    time.sleep(0.3)
    os.write(fd, answer + b'\\n')
until(b'DONE')
sys.stdout.write(out.decode(errors='replace'))
`;

test('setup reads the answer to each of its questions on the terminal, the second one too', { timeout: 30_000 }, async () => {
  const script = "const { askLine } = await import('./agent/setup.ts'); const a = await askLine('one? '); const b = await askLine('two? '); console.log('DONE', JSON.stringify([a, b])); process.exit(0)";
  const { stdout } = await sh('python3', ['-I', '-c', PTY_DRIVER, process.execPath, '--import', 'tsx', '-e', script], { timeout: 25_000 });
  assert.match(stdout, /DONE \["a","b"\]/, stdout);
});

async function forking(name: string, fake: string, make: (program: string, dir: string) => Harness) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `webchat-fork-${name}-`)));
  const program = path.join(dir, name);
  await fs.writeFile(program, fake, { mode: 0o755 });
  await fs.mkdir(path.join(dir, 'laptop'), { recursive: true });
  const log = path.join(dir, `${name}.log`);
  const restore = setEnv({ FAKE_CLAUDE_LOG: log, FAKE_CODEX_LOG: log, FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_ANSWER: '{"reply":"Yes."}', FAKE_CODEX_ANSWER: '{"reply":"Yes."}', CLAUDE_CONFIG_DIR: path.join(dir, 'home'), CODEX_HOME: path.join(dir, 'home') });
  const harness = make(program, dir);
  const points: string[] = [];
  const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
  return {
    points,
    turn: (session: string, message: string, over: Partial<Turn> = {}) => harness.turn({ cwd: dir, session, resume: false, message, schema, setup: {}, own: true, signal: new AbortController().signal, point: (at) => points.push(at), ...over }),
    runs: async () => (await logLines<{ method?: string; args: string[]; input: string; heard?: string[]; session: string; params: Record<string, unknown> }>(log)).map((run) => ({ ...run, heard: run.heard?.map((words) => words.split('\n')[0]) })),
    done: async () => {
      restore();
      await harness.end?.();
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

test('forks a Claude Code session at the turn that gave an answer, while the first session is still open and goes on, and says when Claude Code refuses (R-39)', async () => {
  const { turn, points, runs, done } = await forking('claude', FAKE_CLAUDE, claudeHarness);
  try {
    await turn('s-first', 'One');
    await turn('s-first', 'Two', { resume: true });
    const [one, two] = points;
    assert.ok(one && two && one !== two, 'each answer names its own point');
    await turn('s-fork', 'Three', { fork: { session: 's-first', at: one! } });
    await turn('s-fork', 'Four', { resume: true });
    await turn('s-first', 'Five', { resume: true });
    const [, , fork, next, first] = await runs();
    assert.deepEqual(fork!.args.slice(-7), ['--resume', 's-first', '--fork-session', '--resume-session-at', one, '--session-id', 's-fork']);
    assert.deepEqual([fork!.heard, next!.heard, first!.heard], [['One'], ['One', 'Three'], ['One', 'Two']], 'the fork knows what came before the point, and the first session goes on without the fork');
    await assert.rejects(turn('s-late', 'Six', { fork: { session: 's-first', at: 'gone' } }), ForkRefused);
    await withEnv({ FAKE_CLAUDE_FAIL: 'Usage limit reached.' }, () => assert.rejects(turn('s-other', 'Seven', { fork: { session: 's-first', at: two! } }), (e) => !(e instanceof ForkRefused) && (e as Error).message === 'Usage limit reached.'));
    await withEnv({ FAKE_CLAUDE_ANSWER: 'null' }, () => assert.rejects(turn('s-first', 'Eight', { resume: true }), { reply: /Sums add up now/ }));
    assert.equal(points.length, 6, 'an answer with no form has a point too, and a refused fork or a failed turn has none');
    await withEnv({ FAKE_CLAUDE_FORK: 'exit' }, () => assert.rejects(turn('s-exit', 'Nine', { fork: { session: 's-first', at: two! } }), ForkRefused, 'it closed before it began and said nothing'));
    await withEnv({ FAKE_CLAUDE_SUBAGENT: '1' }, () => turn('s-first', 'Ten', { resume: true }));
    assert.deepEqual(await turn('s-ten', 'Eleven', { fork: { session: 's-first', at: points[6]! } }), { reply: 'Yes.' }, "the point is the session's own line, not a subagent's");
  } finally {
    await done();
  }
});

test('an answer Claude Code gave on its own has a point to fork from too (R-39)', async () => {
  const { turn, points, done } = await forking('claude', FAKE_CLAUDE, claudeHarness);
  const notes: Later[] = [];
  try {
    await withEnv({ FAKE_CLAUDE_LATER: '{"reply":"The tests pass."}' }, () => turn('s-later', 'Run the tests', { later: (note) => notes.push(note) }));
    await waitFor('its own answer', () => notes.some((n) => n.kind === 'answer'));
    const later = notes.find((n) => n.kind === 'answer')!;
    assert.ok(later.at && later.at !== points[0]);
    assert.deepEqual(await turn('s-fork', 'And now?', { fork: { session: 's-later', at: later.at } }), { reply: 'Yes.' });
  } finally {
    await done();
  }
});

test('forks a Codex thread through the turn that gave an answer, and the first thread goes on, and says when Codex refuses (R-39)', async () => {
  const { turn, points, runs, done } = await forking('codex', FAKE_CODEX, codexHarness);
  try {
    await turn('s-first', 'One');
    await turn('s-first', 'Two', { resume: true });
    const [one] = points;
    await turn('s-fork', 'Three', { fork: { session: 's-first', at: one! } });
    await turn('s-first', 'Four', { resume: true });
    await turn('s-fork', 'Five', { resume: 'maybe', fork: { session: 's-first', at: one! } });
    const all = await runs();
    const forks = all.filter((e) => e.method === 'thread/fork');
    assert.equal(forks.length, 1, 'a fork that has its thread goes on in it');
    assert.equal(forks[0]!.params.threadId, '0199a213-81c0-7800-8aa1-bbab2a035a53');
    assert.equal(forks[0]!.params.lastTurnId, one);
    const heard = all.filter((e) => e.method === 'turn/start').map((e) => e.heard);
    assert.deepEqual(heard, [[], ['One'], ['One'], ['One', 'Two'], ['One', 'Three']]);
    await assert.rejects(turn('s-late', 'Six', { fork: { session: 's-first', at: 'gone' } }), ForkRefused);
    await assert.rejects(turn('s-late', 'Six', { fork: { session: 's-unknown', at: one! } }), ForkRefused, 'a session whose thread it never kept');
    await withEnv({ FAKE_CODEX_EXIT: 'thread/fork' }, () => assert.rejects(turn('s-late', 'Six', { fork: { session: 's-first', at: one! } }), (e) => !(e instanceof ForkRefused)));
    const terminal = '0199a213-81c0-7800-8aa1-000000000001';
    await turn(terminal, 'Seven', { resume: 'terminal' });
    await turn('s-from-terminal', 'Eight', { fork: { session: terminal, at: points.at(-1)! } });
    const last = await runs();
    assert.deepEqual([last.findLast((e) => e.method === 'thread/fork')!.params.threadId, last.at(-1)!.heard], [terminal, ['Seven']], "a terminal's thread forks under its own id");
  } finally {
    await done();
  }
});

test("Codex lists a folder's terminal threads, goes on with one by its id, and says so when it no longer finds it (R-36)", async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-codex-terminal-')));
  const program = path.join(dir, 'codex');
  const log = path.join(dir, 'codex.log');
  await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
  const [terminal, own, elsewhere] = ['0199a213-81c0-7800-8aa1-000000000001', '0199a213-81c0-7800-8aa1-000000000002', '0199a213-81c0-7800-8aa1-000000000003'];
  const threads = [
    { id: terminal, preview: 'Why are sums off?\nLook at sum.js.', updatedAt: 1_800_000_000, source: 'cli', cwd: dir },
    { id: own, preview: 'Your owner asks.', updatedAt: 1_800_000_100, source: 'vscode', cwd: dir },
    { id: elsewhere, preview: 'Another folder.', updatedAt: 1_800_000_200, source: 'cli', cwd: path.join(dir, 'other') },
    { id: '../../etc', preview: 'No id of a thread.', updatedAt: 1_800_000_300, source: 'cli', cwd: dir },
  ];
  const restore = setEnv({ FAKE_CODEX_LOG: log, CODEX_HOME: path.join(dir, 'home'), FAKE_CODEX_THREADS: JSON.stringify(threads) });
  const harness = codexHarness(program, dir);
  const turn = (session: string) => harness.turn({ cwd: dir, session, resume: 'terminal', message: 'Go on', schema: { type: 'object' }, setup: {}, own: true, signal: new AbortController().signal });
  try {
    assert.ok(harness.offers().knobs.includes('sessions'));
    assert.deepEqual(await harness.sessions!(dir), [{ id: terminal, title: 'Why are sums off?', at: 1_800_000_000_000 }], "only a terminal's threads of this folder");
    assert.deepEqual(await turn(terminal), { reply: 'It adds.' });
    const calls = await logLines<{ method?: string; params?: { threadId?: string; sourceKinds?: string[] }; thread?: string }>(log);
    assert.deepEqual(calls.filter((c) => c.method?.startsWith('thread/')).map((c) => [c.method, c.params?.threadId ?? c.params?.sourceKinds]), [['thread/list', ['cli']], ['thread/resume', terminal]], 'it starts no thread of its own');
    assert.equal(calls.find((c) => c.method === 'turn/start')?.thread, terminal);
    await harness.end?.();
    await assert.rejects(withEnv({ FAKE_CODEX_NO_ROLLOUT: '1' }, () => turn(elsewhere)), { message: 'Codex no longer finds that session on this machine, so I cannot go on with it.' });
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a turn that may have a session resumes it, and starts it under the same id when Claude Code kept none', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-claude-maybe-')));
  const program = path.join(dir, 'claude');
  await fs.writeFile(program, FAKE_CLAUDE, { mode: 0o755 });
  const log = path.join(dir, 'claude.log');
  const restore = setEnv({ FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_ANSWER: '{"reply":"Yes."}', CLAUDE_CONFIG_DIR: path.join(dir, 'claude-home') });
  const harness = claudeHarness(program, dir);
  const turn = () => harness.turn({ cwd: dir, session: 's-maybe', resume: 'maybe', message: 'Go on', schema: { type: 'object' }, setup: {}, signal: new AbortController().signal });
  try {
    await fs.mkdir(path.join(dir, 'laptop'), { recursive: true });
    await turn();
    await turn();
    await harness.end?.();
    await fs.mkdir(path.join(dir, 'claude-home', 'projects', '-another-folder'), { recursive: true });
    await fs.writeFile(path.join(dir, 'claude-home', 'projects', '-another-folder', 's-maybe.jsonl'), '');
    await turn();
    const runs = await logLines<{ pid: number; resumed: boolean }>(log);
    assert.deepEqual(runs.map((r) => r.resumed), [false, false, true]);
    assert.equal(runs[1]!.pid, runs[0]!.pid, 'a live process of the session is kept');
    await harness.end?.();
    const terminal = (session: string) => harness.turn({ cwd: dir, session, resume: 'terminal', message: 'Go on', schema: { type: 'object' }, setup: {}, signal: new AbortController().signal });
    await terminal('s-maybe');
    assert.equal((await logLines<{ resumed: boolean }>(log)).at(-1)!.resumed, true, "a terminal's session is resumed");
    await assert.rejects(terminal('s-gone'), { message: 'Claude Code no longer finds that session on this machine, so I cannot go on with it.' });
    assert.equal((await logLines(log)).length, 4, 'and one it no longer keeps starts nothing');
  } finally {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('gives a message to the turn that Codex runs, and says so only once that turn has it (R-50)', async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-codex-steer-')));
  const program = path.join(dir, 'codex');
  const [log, go] = [path.join(dir, 'codex.log'), path.join(dir, 'go')];
  await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
  const restore = setEnv({ FAKE_CODEX_LOG: log, FAKE_CODEX_HOLD: go, FAKE_CODEX_STEER: '', FAKE_CODEX_HANG: '', FAKE_CODEX_EXIT: '', CODEX_HOME: path.join(dir, 'home') });
  const harness = codexHarness(program, dir, undefined, 2000);
  t.after(async () => {
    restore();
    await harness.end?.();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const entries = () => logLines<{ method?: string; hung?: string; params?: unknown }>(log);
  const steer = (text = 'Use tabs.') => harness.steer!('s-1', text);
  const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
  let steps: SessionEventDTO[] = [];
  async function running(how: Record<string, string> = {}) {
    await fs.rm(go, { force: true });
    setEnv({ FAKE_CODEX_STEER: '', FAKE_CODEX_HANG: '', FAKE_CODEX_EXIT: '', ...how });
    steps = [];
    const stop = new AbortController();
    const turn = harness.turn({ cwd: dir, session: 's-1', resume: 'maybe', message: 'Fix sum.js', schema, setup: {}, signal: stop.signal, events: (step) => steps.push(step) });
    turn.catch(() => undefined);
    await waitFor('the turn runs', () => steps.length > 0);
    return { turn, stop, end: () => fs.writeFile(go, '') };
  }
  assert.ok(harness.offers().knobs.includes('steers'));
  await assert.rejects(steer(), /no turn/, 'before any turn');

  const { turn, end } = await running();
  await steer();
  await assert.rejects(harness.steer!('s-2', 'Use tabs.'), /no turn/, 'another session');
  await end();
  assert.deepEqual(await turn, { reply: 'It adds. Then: Use tabs.' }, 'the running turn answers it');
  assert.deepEqual(steps.map((s) => s.title), ['npm test', 'npm run build'], 'and does what it says');
  await assert.rejects(steer(), /no turn/, 'after the turn');
  assert.deepEqual((await entries()).filter((e) => e.method?.startsWith('turn/')).map((e) => [e.method, e.params]), [
    ['turn/start', undefined],
    ['turn/steer', { threadId: '0199a213-81c0-7800-8aa1-bbab2a035a53', input: [{ type: 'text', text: 'Use tabs.' }], expectedTurnId: 'turn-1' }],
  ]);

  const ended = await running({ FAKE_CODEX_STEER: 'ended' });
  await assert.rejects(steer(), /no active turn to steer/);
  assert.deepEqual(await ended.turn, { reply: 'It adds.' });

  const other = await running({ FAKE_CODEX_STEER: 'other' });
  await assert.rejects(steer(), /expected active turn id/);
  await other.end();
  assert.deepEqual(await other.turn, { reply: 'It adds.' }, 'a refusal leaves the turn as it is');

  const late = await running({ FAKE_CODEX_STEER: 'late' });
  await steer();
  assert.deepEqual(await late.turn, { reply: 'It adds. Then: Use tabs.' }, 'the end of the turn came before the answer to the order');

  const answered = await running({ FAKE_CODEX_STEER: 'answered' });
  await steer();
  await answered.end();
  assert.deepEqual(await answered.turn, { reply: 'It adds. Then: Use tabs.' });
  assert.deepEqual(steps.map((s) => [s.kind, s.detail]), [['command', 'completed'], ['command', 'completed'], ['text', 'It adds.']], 'what it answered before stays among the steps');

  for (const how of ['bare', 'stale']) {
    const unclear = await running({ FAKE_CODEX_STEER: how });
    await assert.rejects(steer(), /did not say/, how);
    await unclear.end();
    await unclear.turn;
  }

  const hung = await running({ FAKE_CODEX_HANG: 'turn/steer' });
  await assert.rejects(steer(), /did not say/, 'it answers no order within the limit');
  await hung.end();
  assert.deepEqual(await hung.turn, { reply: 'It adds.' }, 'and the turn goes on');

  const stopped = await running({ FAKE_CODEX_HANG: 'turn/steer' });
  const order = assert.rejects(steer(), /exited/);
  await waitFor('Codex has the order', async () => (await entries()).some((e) => e.hung === 'turn/steer'));
  stopped.stop.abort();
  await assert.rejects(stopped.turn, /cancelled/);
  await order;

  const crashed = await running({ FAKE_CODEX_EXIT: 'turn/steer' });
  await assert.rejects(steer(), /exited with code 3/);
  await assert.rejects(crashed.turn, /exited with code 3/);
});

async function metered(fake: string, make: (program: string, dir: string) => Harness) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-usage-')));
  const program = path.join(dir, 'program');
  await fs.writeFile(program, fake, { mode: 0o755 });
  await fs.mkdir(path.join(dir, 'laptop'));
  const restore = setEnv({ FAKE_CLAUDE_LOG: path.join(dir, 'log'), FAKE_CODEX_LOG: path.join(dir, 'log'), FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_ANSWER: '{"reply":"ok"}', CODEX_HOME: path.join(dir, 'home'), CLAUDE_CONFIG_DIR: path.join(dir, 'config') });
  const made: Harness[] = [];
  const [turns, plans, times]: [ModelSpend[][], PlanLimits[], number[]] = [[], [], []];
  const start = () => {
    const harness = make(program, dir);
    harness.meter!((note) => (note.kind === 'plan' ? plans.push(note.plan) : (times.push(note.turn.ms), turns.push(note.turn.models))));
    made.push(harness);
    return harness;
  };
  const turn = (harness: Harness, env: Record<string, string> = {}, over: Partial<Turn> = {}) =>
    withEnv(env, () => harness.turn({ cwd: dir, session: 's-1', resume: true, message: 'Hi', schema: { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] }, setup: {}, signal: new AbortController().signal, ...over }));
  const end = async () => {
    restore();
    await Promise.all(made.map((h) => h.end?.()));
    await fs.rm(dir, { recursive: true, force: true });
  };
  return { dir, start, turn, turns, plans, times, end };
}

const counts = (input: number, output = 0, cacheRead = 0, cacheWrite = 0) => ({ input, output, cacheRead, cacheWrite });

test('counts what each turn of Claude Code spent once: after a restart, from totals that start at zero, in a fork, in a turn it starts on its own and for a bot (R-55)', async () => {
  const { dir, start, turn, turns, end } = await metered(FAKE_CLAUDE, claudeHarness);
  const opus = (...spent: number[]) => ({ FAKE_CLAUDE_USAGE: JSON.stringify({ 'claude-opus-5-5': spent }), FAKE_CLAUDE_MORE: '1' });
  const both = { ...opus(), FAKE_CLAUDE_USAGE: JSON.stringify({ 'claude-opus-5-5': [1, 2, 3, 4, 0.5], 'claude-haiku-5-5': [10, 0, 0, 0, 0.25] }) };
  const row = (tokens: ReturnType<typeof counts>, usd?: number, model = 'claude-opus-5-5') => ({ model, tokens, ...(usd !== undefined && { usd }) });
  const count = async (run: Promise<unknown>) => (await run, turns.splice(0));
  try {
    const harness = start();
    let point = '';
    assert.deepEqual(await count(turn(harness, opus(10, 20, 30, 40, 1), { resume: false, point: (at) => (point = at) })), [[row(counts(10, 20, 30, 40), 1)]]);
    assert.deepEqual(await count(turn(harness, both)), [[row(counts(1, 2, 3, 4), 0.5), row(counts(10), 0.25, 'claude-haiku-5-5')]], 'the second turn of one process, with a subagent on another model');
    await harness.end!();
    const again = start();
    assert.deepEqual(await count(turn(again, opus(5, 5, 5, 5, 0.5))), [[row(counts(5, 5, 5, 5), 0.5)]], 'a restart that brings the totals back');
    await again.end!();
    await fs.rm(path.join(dir, 'log.s-1.spent'));
    assert.deepEqual(await count(turn(start(), opus(7, 7, 7, 7, 0.5))), [[row(counts(7, 7, 7, 7), 0.5)]], 'and one that lost them');

    assert.deepEqual(await count(turn(harness, opus(2, 2, 2, 2, 0.5), { session: 's-2', resume: false, fork: { session: 's-1', at: point } })), [[row(counts(2, 2, 2, 2))]], 'a fork starts from totals nobody told, so its first turn has no cost');
    assert.deepEqual(await count(turn(harness, opus(3, 3, 3, 3, 0.5), { session: 's-2' })), [[row(counts(3, 3, 3, 3), 0.5)]]);

    const later: Later[] = [];
    await withEnv({ ...opus(4, 4, 4, 4, 1), FAKE_CLAUDE_LATER: '{"reply":"Later."}' }, async () => {
      await turn(harness, {}, { session: 's-3', resume: false, later: (note) => later.push(note) });
      await waitFor('the turn it starts on its own', () => later.some((note) => note.kind === 'answer'));
    });
    assert.deepEqual(turns.splice(0), [[row(counts(4, 4, 4, 4), 1)], [row(counts(4, 4, 4, 4), 1)]]);

    assert.deepEqual(await count(turn(harness, { ...opus(6, 0, 0, 0, 1), FAKE_CLAUDE_ANSWER: 'null' }, { session: 's-4', resume: false }).catch(() => undefined)), [[row(counts(6), 1)]], 'a turn that came without its form');
    assert.deepEqual(await count(turn(harness, { ...opus(8, 0, 0, 0, 1), FAKE_CLAUDE_FAIL: 'Overloaded.' }, { session: 's-4' }).catch(() => undefined)), [[row(counts(8), 1)]], 'one that failed after it spent');
    assert.deepEqual(await count(turn(harness, { FAKE_CLAUDE_FAIL: 'Overloaded.' }, { session: 's-4' }).catch(() => undefined)), [], 'one that failed and spent nothing');
    assert.deepEqual(await count(turn(harness, { FAKE_CLAUDE_MORE: '1' }, { session: 's-4' })), [[{ model: 'claude-opus-5-5' }]], 'one whose Claude Code reports nothing still counts');

    const kept = await fs.readFile(path.join(dir, 'laptop', 'claude-totals.json'), 'utf8');
    await turn(harness, { ...opus(9, 0, 0, 0, 1), FAKE_CLAUDE_MORE: '' }, { session: 's-bot', resume: false, talk: true });
    assert.deepEqual(turns.splice(0), [[row(counts(9), 1)]]);
    assert.equal(await fs.readFile(path.join(dir, 'laptop', 'claude-totals.json'), 'utf8'), kept, 'a session that nothing goes on with leaves no totals behind');
  } finally {
    await end();
  }
});

test('a turn’s time leaves out what it waited for its owner (R-55)', async () => {
  const wait = 700;
  const waits = () => {
    const quiet = new Quiet();
    return { quiet, ask: () => quiet.during(sleep(wait).then((): Reply => ({ allow: true }))) };
  };
  const asks: Array<[fake: string, make: typeof claudeHarness, env: Record<string, string>]> = [
    [FAKE_CLAUDE, claudeHarness, { FAKE_CLAUDE_ASK: '[{"tool_name":"Bash","input":{"command":"npm test"}}]' }],
    [FAKE_CODEX, codexHarness, { FAKE_CODEX_ASK: '[{"method":"item/commandExecution/requestApproval","params":{"itemId":"c1","command":"npm test"}}]' }],
  ];
  for (const [fake, make, env] of asks) {
    const { dir, start, turn, times, end } = await metered(fake, make);
    try {
      const began = performance.now();
      const harness = start();
      await turn(harness, { ...env, FAKE_CLAUDE_ASKED: path.join(dir, 'asked') }, { resume: false, own: true, ...waits() });
      const took = performance.now() - began;
      assert.ok(took >= wait && times.length === 1 && times[0]! >= 0 && times[0]! <= took - wait, `${harness.name}: ${times} of ${took}`);
    } finally {
      await end();
    }
  }
});

test('a turn of Claude Code that is stopped before its result counts with its time, and not as one that spent nothing (R-55)', async () => {
  const { dir, start, turn, turns, times, end } = await metered(FAKE_CLAUDE, claudeHarness);
  try {
    const stop = new AbortController();
    const events: SessionEventDTO[] = [];
    const running = turn(start(), { FAKE_CLAUDE_MORE: '1', FAKE_CLAUDE_HOLD: path.join(dir, 'go') }, { resume: false, signal: stop.signal, events: (e) => events.push(e) });
    await waitFor('its first steps', () => events.length > 0);
    stop.abort();
    await assert.rejects(running, /cancelled/);
    await waitFor('the note of the turn', () => turns.length > 0);
    assert.deepEqual(turns, [[{ model: 'claude-opus-5-5' }]]);
    assert.ok(times[0]! > 0);
  } finally {
    await end();
  }
});

test('Claude Code says how full the plan is on each rate_limit_event, in a turn that fails, for a bot and in none (R-55, D-190)', async () => {
  const { start, turn, plans, turns, end } = await metered(FAKE_CLAUDE, claudeHarness);
  try {
    const harness = start();
    await assert.rejects(turn(harness, { FAKE_CLAUDE_LIMIT: '{"five_hour":{"utilization":1,"resetsAt":1798800000},"seven_day":{"utilization":0.31}}' }, { resume: false }));
    await turn(harness, { FAKE_CLAUDE_PLAN: '{"seven_day":{"utilization":0.32}}' }, { session: 's-2', resume: false, talk: true });
    assert.deepEqual(plans, [{ limits: { session: 100, week: 31 }, ends: { session: 1798800000 } }, { limits: { week: 32 } }]);
    assert.equal(turns.length, 1, 'the refused turn spent nothing, so it does not count');
  } finally {
    await end();
  }
});

test('counts what each turn of Codex spent from totals that run over a thread: its subagents’ too, and nothing twice (R-55)', async () => {
  const { dir, start, turn, turns, end } = await metered(FAKE_CODEX, codexHarness);
  const spends = (inputTokens: number, cachedInputTokens: number, outputTokens: number, more: object[] = [], env: Record<string, string> = {}) => ({ FAKE_CODEX_USAGE: JSON.stringify({ inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens: 1 }), FAKE_CODEX_MORE: JSON.stringify(more), ...env });
  const said = (threadId: string, total: object, last = total) => ({ method: 'thread/tokenUsage/updated', params: { threadId, tokenUsage: { total, last } } });
  const count = async (run: Promise<unknown>) => (await run, turns.splice(0));
  const row = (tokens: ReturnType<typeof counts>) => [[{ model: 'gpt-5.5-codex', tokens }]];
  try {
    const harness = start();
    assert.deepEqual(await count(turn(harness, spends(100, 60, 10), { resume: false })), row(counts(40, 10, 60)));
    const thread = '0199a213-81c0-7800-8aa1-bbab2a035a53';
    const twice = said(thread, { inputTokens: 150, cachedInputTokens: 90, outputTokens: 15 }, { inputTokens: 50, cachedInputTokens: 30, outputTokens: 5 });
    assert.deepEqual(await count(turn(harness, spends(50, 30, 5, [twice, said('child', { inputTokens: 7, cacheWriteInputTokens: 3, outputTokens: 1 }), said('child', { inputTokens: 17, cacheWriteInputTokens: 3, outputTokens: 2 }, { inputTokens: 10, outputTokens: 1 })]))), row(counts(20 + 14, 5 + 2, 30, 3)));
    const after = said('slow child', { inputTokens: 900, outputTokens: 1 });
    assert.deepEqual(await count(turn(harness, spends(1, 0, 0, [], { FAKE_CODEX_AFTER: JSON.stringify(after) }))), row(counts(1)));
    await sleep(300);
    assert.deepEqual(await count(turn(harness, spends(1, 0, 0))), row(counts(901, 1)), 'what a subagent spent after its turn goes to the next one');
    await harness.end!();
    assert.deepEqual(await count(turn(start(), spends(9, 0, 1))), row(counts(9, 1)), 'after a restart, when Codex says the old total again');
    await fs.rm(path.join(dir, 'codex-totals.json'));
    assert.deepEqual(await count(turn(start(), spends(8, 0, 1), { about: () => undefined })), row(counts(8, 1)), 'and when the totals are gone');
    assert.deepEqual(await count(turn(harness, spends(6, 0, 1, [], { FAKE_CODEX_FAIL: 'Overloaded.' })).catch(() => undefined)), row(counts(6, 1)), 'a turn that failed after it spent');
    assert.deepEqual(await count(turn(harness, { FAKE_CODEX_FAIL: 'Overloaded.' }).catch(() => undefined)), []);
    assert.deepEqual(await count(turn(harness)), [[{ model: 'gpt-5.5-codex' }]], 'a Codex that reports no total');
  } finally {
    await end();
  }
});

test('Codex says how full the plan is when a thread opens, as it changes, and when it lists its models (R-55)', async (t) => {
  const said = t.mock.method(console, 'error', () => undefined);
  const { start, turn, plans, end } = await metered(FAKE_CODEX, (program, dir) => codexHarness(program, dir, undefined, undefined, 300));
  const soon = Math.round(Date.now() / 1000) + 3600;
  const window = (usedPercent: number, windowDurationMins?: number | null, resetsAt?: number | null) => ({ usedPercent, windowDurationMins, resetsAt });
  const answer = (rateLimits: object, more = {}) => ({ FAKE_CODEX_LIMITS: JSON.stringify({ rateLimits, ...more }) });
  const update = (rateLimits: object) => ({ method: 'account/rateLimits/updated', params: { rateLimits } });
  const seen = async (env: Record<string, string>) => (await withEnv(env, () => start().found()), plans.splice(0));
  try {
    const plan = { limitId: 'codex', primary: window(12, 299, soon), secondary: window(40, 10080, soon + 9) };
    const full = { limits: { session: 12, week: 40 }, ends: { session: soon, week: soon + 9 } };
    assert.deepEqual(await seen(answer(plan)), [full]);
    assert.deepEqual(await seen(answer({ limitId: 'codex_other', primary: window(99, 300) }, { rateLimitsByLimitId: { codex_other: { limitId: 'codex_other', primary: window(99, 300) }, codex: plan } })), [full], 'the plan’s own, beside the quota of one model');
    assert.deepEqual(await seen(answer({ limitId: 'codex_other', primary: window(99, 300) })), []);
    assert.deepEqual(await seen(answer({ primary: window(70, 10080), secondary: null })), [{ limits: { week: 70 } }], 'a plan with a week alone, first');
    assert.deepEqual(await seen(answer({ primary: window(5, null), secondary: window(6) })), [{ limits: { session: 5, week: 6 } }]);
    assert.deepEqual(await seen(answer({ primary: window(85, 10080, soon), secondary: window(60, 10080, soon) })), [{ limits: { week: 85 }, ends: { week: soon } }], 'a plan that lost its session limit, beside a week it said before');
    for (let i = 0; i < 2; i++) assert.deepEqual(await seen(answer({ primary: window(5, 43200, soon) })), []);
    assert.deepEqual(said.mock.calls.map((c) => String(c.arguments[0]).match(/over \d+ minutes/)?.[0]), ['over 43200 minutes'], 'an unknown length is noted once');

    const listed = async (env: Record<string, string>) => {
      const harness = start();
      const began = performance.now();
      await withEnv(env, () => harness.found());
      return [harness.offers().models, performance.now() - began < 5000];
    };
    const models = [['gpt-5.5-codex', 'gpt-5.5-mini'], true];
    assert.deepEqual([await listed({}), await listed({ FAKE_CODEX_HANG: 'account/rateLimits/read' }), plans.splice(0)], [models, models, []], 'with an API key, or no answer, it still lists its models');

    const about: SessionAboutDTO[] = [];
    const heard = async (more: object[], env = {}) => {
      await turn(harness, { FAKE_CODEX_MORE: JSON.stringify(more), ...env }, { resume: about.length > 0, about: (a) => a.limits && about.push(a) });
    };
    const harness = start();
    await heard([update({ limitId: null, primary: window(20, 300, soon), secondary: window(41, 10080, 1000) }), update({ limitId: 'codex_other', primary: window(99, 300) }), update({ limitId: 'codex', primary: window(21), secondary: null }), update({ secondary: window(42) })]);
    const steps = [{ limits: { session: 20, week: 41 }, ends: { session: soon, week: 1000 } }, { limits: { session: 21, week: 41 }, ends: { session: soon, week: 1000 } }, { limits: { session: 21, week: 42 }, ends: { session: soon } }];
    assert.deepEqual([about, plans.splice(0)], [steps, steps], 'the turn hears the whole plan each time, from what changed');
    await heard([], answer(plan));
    assert.deepEqual(plans, [], 'one process asks once');
    await harness.end!();
    await heard([], answer(plan));
    await waitFor('the plan of the new thread', () => plans.length > 0);
    assert.deepEqual(plans.splice(0), [full]);

    const told = async (from: Harness, env: Record<string, string>) => {
      const seen: SessionAboutDTO[] = [];
      await turn(from, env, { resume: true, about: (a) => a.limits && seen.push(a) }).catch(() => undefined);
      return seen[0];
    };
    assert.deepEqual(await told(harness, { FAKE_CODEX_FAIL: 'You hit your usage limit.' }), full, 'a turn that fails before Codex says anything of the plan shows what it last said');
    await harness.end!();
    const fresh = start();
    await withEnv(answer({ primary: window(100, 300, soon), secondary: window(43, 10080, 1000) }), () => fresh.found());
    assert.deepEqual(await told(fresh, {}), { limits: { session: 100 }, ends: { session: soon } }, 'a first turn too, without a window that has reset since');
  } finally {
    await end();
  }
});
