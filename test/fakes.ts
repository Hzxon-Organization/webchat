import fs from 'node:fs/promises';

// On Linux a reader can see part of a line that another process is still appending.
export async function logLines<T>(file: string) {
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  return text.split('\n').slice(0, -1).map((line) => JSON.parse(line) as T);
}

export const FAKE_CLAUDE = `#!/bin/sh
":" //; case "$*" in --version*) echo "\${FAKE_CLAUDE_VERSION:-2.1.300} (Claude Code)"; exit 0;; "auth status") echo "{\\"loggedIn\\":true,\\"authMethod\\":\\"\${FAKE_CLAUDE_AUTH:-claude.ai}\\"}"; exit 0;; esac; exec node "$0" "$@"
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';
const args = process.argv.slice(2);
const env = (name) => {
  try {
    return JSON.parse(fs.readFileSync(process.env.FAKE_ENV_FILE, 'utf8'))[name];
  } catch {
    return process.env[name];
  }
};
// The owner's skills it got, as a plugin folder made for the session (R-039).
const plugin = args.includes('--plugin-dir') ? fs.readdirSync(args[args.indexOf('--plugin-dir') + 1], { recursive: true }).sort() : undefined;
const resume = args.includes('--resume');
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const id = flag('--session-id') ?? flag('--resume');
// What a session heard, one line for each turn, beside the log. A fork copies it up to the message it names, and writes to its own (R-39).
const kept = (session) => process.env.FAKE_CLAUDE_LOG + '.' + session;
const heard = resume && fs.existsSync(kept(flag('--resume'))) ? fs.readFileSync(kept(flag('--resume')), 'utf8').trim().split('\\n').map((l) => JSON.parse(l)) : [];
if (args.includes('--fork-session')) {
  if (env('FAKE_CLAUDE_FORK') === 'exit') process.exit(1);
  const at = heard.findIndex((turn) => turn.uuid === flag('--resume-session-at'));
  if (at < 0 || env('FAKE_CLAUDE_FORK') === 'refuse') {
    console.log(JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: id, errors: ['No message found with message.uuid of: ' + flag('--resume-session-at')] }));
    process.exit(1);
  }
  heard.splice(at + 1);
  fs.writeFileSync(kept(id), heard.map((turn) => JSON.stringify(turn) + '\\n').join(''));
}
const hear = (uuid, input) => {
  heard.push({ uuid, input });
  fs.appendFileSync(kept(id), JSON.stringify({ uuid, input }) + '\\n');
  return uuid;
};
// With FAKE_CLAUDE_USAGE, what each turn spends: [input, output, cache read, cache written, USD] by model, the main loop's first.
// As Claude Code since 2.1.277, the totals run over the session, and one that resumes goes on from them.
const spentFile = (session) => kept(session) + '.spent';
const spent = resume && fs.existsSync(spentFile(flag('--resume'))) ? JSON.parse(fs.readFileSync(spentFile(flag('--resume')), 'utf8')) : {};
const usage = () => {
  const turn = Object.entries(JSON.parse(env('FAKE_CLAUDE_USAGE') || '{}'));
  if (!turn.length) return {};
  for (const [model, counts] of turn) spent[model] = counts.map((n, i) => n + (spent[model]?.[i] ?? 0));
  fs.writeFileSync(spentFile(id), JSON.stringify(spent));
  const [input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens] = turn[0][1];
  return {
    usage: { input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens },
    total_cost_usd: Object.values(spent).reduce((sum, counts) => sum + counts[4], 0),
    modelUsage: Object.fromEntries(Object.entries(spent).map(([model, [inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens, costUSD]]) => [model, { inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens, costUSD, contextWindow: 200000 }])),
  };
};
let turns = 0;
let interrupted = false;
const lines = readline.createInterface({ input: process.stdin });
lines.on('line', (text) => (interrupted ||= JSON.parse(text).request?.subtype === 'interrupt' && env('FAKE_CLAUDE_INTERRUPT') !== 'deaf'));
for await (const text of lines) {
  const msg = JSON.parse(text);
  if (msg.request?.subtype === 'interrupt') {
    interrupted = false;
    continue;
  }
  if (msg.type === 'control_request' && msg.request?.subtype === 'initialize') {
    if (env('FAKE_CLAUDE_MODELS') === 'fail') process.exit(1);
    const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
    const models = env('FAKE_CLAUDE_MODELS')
      ? JSON.parse(env('FAKE_CLAUDE_MODELS'))
      : [
          { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', supportedEffortLevels: levels },
          { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', supportedEffortLevels: levels },
          { value: 'fable', resolvedModel: 'claude-fable-5-2', displayName: 'Fable 5.2', supportedEffortLevels: levels },
          { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5', supportedEffortLevels: levels },
          { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5', supportedEffortLevels: levels },
        ];
    console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { models } } }));
    continue;
  }
  const input = msg.message.content;
  fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args, input, app: process.env.CLAUDE_AGENT_SDK_CLIENT_APP, cwd: process.cwd(), plugin, session: id, resumed: resume, heard: heard.map((turn) => turn.input), turn: turns, pid: process.pid, mcp: args.includes('--mcp-config') ? JSON.parse(fs.readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')) : undefined }) + '\\n');
  while (env('FAKE_CLAUDE_GATE') && !fs.existsSync(env('FAKE_CLAUDE_GATE'))) await new Promise((resolve) => setTimeout(resolve, 20));
  const check = input.includes('Change and commit nothing in this turn');
  const reminded = input.includes('does not count yet');
  let allowed = true;
  const calls = env('FAKE_CLAUDE_ASK') && !check && !reminded && args.includes('--mcp-config') ? JSON.parse(env('FAKE_CLAUDE_ASK').replaceAll('$CWD', process.cwd())) : [];
  const webchat = async (name, given) => {
    const server = JSON.parse(fs.readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.webchat;
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: given } };
    const res = await fetch(server.url, { method: 'POST', headers: { ...server.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(body) });
    const sent = await res.text();
    return JSON.parse(sent.split('\\n').find((l) => l.startsWith('data: '))?.slice(6) ?? sent).result.content[0].text;
  };
  for (const call of calls) {
    const decision = JSON.parse(await webchat('approve', { tool_use_id: 'toolu_fake', ...call }));
    fs.appendFileSync(process.env.FAKE_CLAUDE_ASKED, JSON.stringify({ call, decision }) + '\\n');
    if (decision.behavior !== 'allow') allowed = false;
  }
  if (allowed && env('FAKE_CLAUDE_FILE') && !check) fs.writeFileSync(env('FAKE_CLAUDE_FILE'), 'done\\n');
  // As the stacked brief asks: merge the draft's branch under this one first.
  const under = /\`(origin\\/[^\`]+)\` is fetched/.exec(input)?.[1];
  if (under && allowed) execFileSync('git', ['-c', 'user.name=Fake', '-c', 'user.email=fake@example.com', 'merge', '-q', '--no-edit', under]);
  // A reminded turn redoes nothing: it commits only with "reminded", when the turn before it left the commit out (K-166).
  if ((reminded ? env('FAKE_CLAUDE_COMMIT') === 'reminded' : !['0', 'reminded'].includes(env('FAKE_CLAUDE_COMMIT'))) && !check && allowed) {
    const file = resume || turns > 0 ? 'sum.test.js' : 'sum.js';
    // A change of its own each turn, so a later round has something to commit.
    fs.writeFileSync(file, file + ' ' + Date.now() + '\\n');
    execFileSync('git', ['add', file]);
    execFileSync('git', ['-c', 'user.name=Fake', '-c', 'user.email=fake@example.com', 'commit', '-q', '-m', 'Change ' + file]);
  }
  // A turn that shows its steps (R-072): it thinks, reads a file, and runs a command with its output.
  if (env('FAKE_CLAUDE_STEPS') && !check) {
    const say = (type, content) => console.log(JSON.stringify({ type, message: { content } }));
    const part = (event) => console.log(JSON.stringify({ type: 'stream_event', event }));
    part({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } });
    part({ type: 'content_block_stop', index: 0 });
    say('assistant', [{ type: 'thinking', thinking: 'Where is the sum?\\nIn sum.js.' }]);
    say('assistant', [{ type: 'tool_use', id: 'read1', name: 'Read', input: { file_path: process.cwd() + '/sum.js' } }]);
    say('assistant', [{ type: 'tool_use', id: 'bash1', name: 'Bash', input: { command: 'npm test' } }]);
    say('user', [{ type: 'tool_result', tool_use_id: 'bash1', content: 'x'.repeat(5000) + '\\n1 passing' }]);
  }
  // A session that also says what it runs with, plans and edits (R-072), for trying the pane by hand.
  if (env('FAKE_CLAUDE_MORE') && !check) {
    const say = (type, content, extra = {}) => console.log(JSON.stringify({ type, message: { content, ...extra } }));
    console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-opus-5-5', plugins: [{ name: 'astryx' }, { name: 'caveman' }], skills: ['git-commit-message', 'apple-screenshot', 'astryx'], mcp_servers: [{ name: 'github', status: 'connected' }, { name: 'linear', status: 'connected' }] }));
    say('assistant', [{ type: 'tool_use', id: 'plan1', name: 'TodoWrite', input: { todos: [{ content: 'Read the board export code', status: 'completed' }, { content: 'Add the CSV button', status: 'in_progress' }, { content: 'Test with two rows', status: 'pending' }] } }]);
    say('assistant', [{ type: 'tool_use', id: 'edit1', name: 'Edit', input: { file_path: process.cwd() + '/client/board.ts', old_string: 'export {}', new_string: 'export { toCsv }' } }], { usage: { input_tokens: 1200, cache_read_input_tokens: 41000 } });
  }
  // How full the owner's plan is, in a turn that goes on (R-55).
  if (env('FAKE_CLAUDE_PLAN')) console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: JSON.parse(env('FAKE_CLAUDE_PLAN')) } }));
  // A turn that a used-up limit ends: the windows as Claude Code 2.1.337 sends them (D-190), and words of our own.
  if (env('FAKE_CLAUDE_LIMIT') && !check) {
    console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: JSON.parse(env('FAKE_CLAUDE_LIMIT')) } }));
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'The limit is used up.', session_id: id }));
    turns++;
    continue;
  }
  // A work turn its owner will stop: it says what it does, twice within a second, then holds.
  if (env('FAKE_CLAUDE_HOLD') && !check) {
    const use = (name, input) => console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: name, name, input }] } }));
    use('Bash', { command: 'npm test', description: 'Run the tests' });
    use('Edit', { file_path: process.cwd() + '/sum.js' });
    // A minute at most, so a test that fails before the stop leaves no process behind.
    const held = async () => {
      for (const until = Date.now() + 60_000; !interrupted && !fs.existsSync(env('FAKE_CLAUDE_HOLD')) && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 20));
    };
    await held();
    // An interrupt ends the hold as Claude Code 2.1.358 ends such a turn: each open call gets a result, then the turn (D-248).
    // With "own", it first ends a turn Claude Code started on its own. With "subagent", it ends that task too. With "late", the
    // answer was on its way. "deaf" never hears it.
    const aborted = (origin) => console.log(JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_tools', session_id: id, ...(origin && { origin }) }));
    if (interrupted && env('FAKE_CLAUDE_INTERRUPT') === 'own') {
      interrupted = false;
      aborted({ kind: 'task-notification' });
      console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: id }));
      await held();
    }
    if (interrupted && env('FAKE_CLAUDE_INTERRUPT') !== 'late') {
      if (env('FAKE_CLAUDE_INTERRUPT') === 'subagent') console.log(JSON.stringify({ type: 'system', subtype: 'background_tasks_changed', tasks: [] }));
      for (const tool of ['Bash', 'Edit']) console.log(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: tool, is_error: true, content: 'The tool use was rejected.' }] } }));
      aborted();
      turns++;
      continue;
    }
  }
  // Claude Code 2.1.358 asks before an MCP tool that no rule names, and in Plan mode before each one (R-129).
  for (const given of check ? [] : JSON.parse(env('FAKE_IMAGES') ?? '[]')) {
    const tool = 'mcp__webchat__send_image';
    const asks = !args.includes(tool) || args[args.indexOf('--permission-mode') + 1] === 'plan';
    const decision = asks ? JSON.parse(await webchat('approve', { tool_use_id: 'toolu_fake', tool_name: tool, input: given })) : { behavior: 'allow' };
    fs.appendFileSync(env('FAKE_IMAGES_LOG'), JSON.stringify(decision.behavior === 'allow' ? await webchat('send_image', given) : decision.message) + '\\n');
  }
  // A turn that starts a command in the background, as Claude Code 2.1.353 writes it (R-123).
  const later = env('FAKE_CLAUDE_LATER');
  const laterMs = Number(env('FAKE_CLAUDE_LATER_MS') ?? 100);
  if (later && !check) {
    console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'bg1', name: 'Bash', input: { command: 'npm test', description: 'Run the tests', run_in_background: true } }] } }));
    console.log(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'bg1', content: 'Command running in background with ID: b1. Output is being written to: /tmp/b1.output' }] } }));
    console.log(JSON.stringify({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'Run the tests' }] }));
  }
  // A first round that asks to read board items, answered by the round that gets them (D-176).
  const reading = env('FAKE_CLAUDE_READ') && !input.includes('The board items you asked for');
  // The wrong form a turn ends with until it is reminded; null is no form (K-166).
  const slip = !reminded && env(check ? 'FAKE_CLAUDE_CHECK_SLIP' : 'FAKE_CLAUDE_SLIP');
  const answer = reading
    ? JSON.parse(env('FAKE_CLAUDE_READ'))
    : slip
    ? JSON.parse(slip)
    : check
    ? JSON.parse(env('FAKE_CLAUDE_CHECK') ?? '{"outcome":"holds","note":"","sources":{"files":["sum.js"],"decisions":[],"cards":["K-7"],"pulls":[]}}')
    : env('FAKE_CLAUDE_ANSWER')
      ? JSON.parse(env('FAKE_CLAUDE_ANSWER'))
      : { outcome: 'done', note: 'Sums add up now.', title: 'Fix sums', body: 'Sums were off by one.', reply: allowed ? 'It adds.' : 'Denied.' };
  // A talk-only turn says it has no tool but its answer's, or with FAKE_CLAUDE_TALK_TOOLS, more (R-079).
  const talk = args.includes('--tools') && args[args.indexOf('--tools') + 1] === '';
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: id, ...(talk && { tools: ['StructuredOutput', ...(env('FAKE_CLAUDE_TALK_TOOLS') ? [env('FAKE_CLAUDE_TALK_TOOLS')] : [])], mcp_servers: [], skills: [], slash_commands: [], plugins: [{ name: 'builtin-one', path: 'builtin' }] }), ...(env('FAKE_CLAUDE_COMMANDS') && { slash_commands: env('FAKE_CLAUDE_COMMANDS').split(',') }) }));
  // The mark Claude Code's stream gives a compaction (K-122).
  if (env('FAKE_CLAUDE_COMPACT')) console.log(JSON.stringify({ type: 'system', subtype: 'compact_boundary', session_id: id, uuid: 'u', compact_metadata: { trigger: 'auto', pre_tokens: 900000 } }));
  // What a turn with no form says, in order. A null is where Claude Code 2.1.358 reminds the model itself, before it ends the turn as a success (K-167).
  const says = JSON.parse(env('FAKE_CLAUDE_SAYS') ?? '["Sums add up now.\\\\n\\\\nAll tests pass."]');
  const speak = () => says.forEach((text) => console.log(JSON.stringify(text === null
    ? { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[structured-output-enforce] You MUST call the StructuredOutput tool to complete this request. Call this tool now.' }] }, parent_tool_use_id: null, isSynthetic: true }
    : { type: 'assistant', uuid: hear(randomUUID(), input), message: { content: [{ type: 'text', text }] } })));
  // How Claude Code 2.1.358 ends a turn that never filled in its form, and with FAKE_CLAUDE_MISFIT, one whose form it refused five times (K-167).
  const formless = env('FAKE_CLAUDE_MISFIT') ? { subtype: 'error_max_structured_output_retries', is_error: true, errors: ['Failed to provide valid structured output after 5 attempts'] } : { subtype: 'success', is_error: false, result: says.at(-1) ?? '' };
  const failed = env('FAKE_CLAUDE_FAIL') && { subtype: 'success', is_error: true, result: env('FAKE_CLAUDE_FAIL') };
  if (answer === null || failed) {
    speak();
    console.log(JSON.stringify({ type: 'result', session_id: id, ...(failed || formless), ...usage() }));
    turns++;
    continue;
  }
  console.log(JSON.stringify({ type: 'assistant', uuid: hear(randomUUID(), input), message: { content: [{ type: 'tool_use', id: 'form', name: 'StructuredOutput', input: answer }] } }));
  if (env('FAKE_CLAUDE_SUBAGENT')) console.log(JSON.stringify({ type: 'assistant', uuid: randomUUID(), message: { content: [{ type: 'text', text: 'Read.' }] }, parent_tool_use_id: 'bg1' }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: id, structured_output: answer, ...(env('FAKE_CLAUDE_MORE') && { modelUsage: { 'claude-opus-5-5': { contextWindow: 200000 }, 'claude-haiku-5-5': { contextWindow: 1000000 } } }), ...usage() }));
  // A background command that ends after the answer, and the turn Claude Code starts on its own for it (R-123).
  // With "hold", that turn never ends. With "fail", it ends with an error. With "subagent", the line is a subagent's, which still works.
  if (later && !check) {
    const say = (line) => console.log(JSON.stringify(line));
    const ends = later !== 'hold' && later !== 'subagent';
    const unformed = { null: formless, fail: { subtype: 'success', is_error: true, result: says.at(-1) } }[later];
    setTimeout(() => {
      if (ends) say({ type: 'system', subtype: 'task_notification', task_id: 'b1', status: 'completed', output_file: '/tmp/b1.output', summary: 'Background command "Run the tests" completed (exit code 0)' });
      if (ends) say({ type: 'system', subtype: 'background_tasks_changed', tasks: [] });
      say({ type: 'assistant', uuid: ends ? hear(randomUUID(), 'its own turn') : randomUUID(), message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: process.cwd() + '/test.log' } }] }, ...(later === 'subagent' && { parent_tool_use_id: 'bg1' }) });
      if (unformed) speak();
      if (ends) say({ type: 'result', session_id: id, ...(unformed ?? { subtype: 'success', is_error: false, result: '', structured_output: JSON.parse(later) }), ...usage(), origin: { kind: 'task-notification' } });
    }, laterMs);
  }
  turns++;
}
`;

export const FAKE_CODEX = `#!/bin/sh
":" //; case "$*" in --version*) echo "codex-cli 0.58.0"; exit 0;; "login status") echo "Logged in using ChatGPT"; [ -z "$FAKE_CODEX_SIGNED_OUT" ]; exit;; "features list") printf "%s\\n" "shell_tool  stable  true" "multi_agent  stable  true" "code_mode_host  under development  true" "web_search_request  removed  true" "apps  experimental  false"; exit 0;; esac; exec node "$0" "$@"
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';
const args = process.argv.slice(2);
const env = (name) => {
  try {
    return JSON.parse(fs.readFileSync(process.env.FAKE_ENV_FILE, 'utf8'))[name];
  } catch {
    return process.env[name];
  }
};
const log = (entry) => fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify(entry) + '\\n');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
const answers = new Map();
let next = 1000;
const ask = (method, params) => new Promise((resolve) => {
  answers.set(next, resolve);
  send({ id: next++, method, params });
});
let thread = '0199a213-81c0-7800-8aa1-bbab2a035a53';
// What a thread heard, as the stand-in for Claude Code keeps it.
const kept = (id) => process.env.FAKE_CODEX_LOG + '.' + id;
const heardIn = (id) => (fs.existsSync(kept(id)) ? fs.readFileSync(kept(id), 'utf8').trim().split('\\n').map((l) => JSON.parse(l)) : []);
// With FAKE_CODEX_USAGE, what each turn spends. As in Codex 0.180.0, the total runs over the thread, which says it again when it resumes.
const spentFile = (id) => kept(id) + '.spent';
const spentOn = (id) => (fs.existsSync(spentFile(id)) ? JSON.parse(fs.readFileSync(spentFile(id), 'utf8')) : undefined);
function spend(id, last) {
  const total = { ...spentOn(id)?.total };
  for (const [kind, count] of Object.entries(last)) total[kind] = (total[kind] ?? 0) + count;
  fs.writeFileSync(spentFile(id), JSON.stringify({ total, last, modelContextWindow: 200000 }));
}
const spentNote = (id, turnId) => ({ method: 'thread/tokenUsage/updated', params: { threadId: id, turnId, tokenUsage: spentOn(id) } });
let readOnly = false;
// The turn that FAKE_CODEX_HOLD keeps open, until that file exists or for a minute.
let held;
function hold(id, said) {
  const words = [];
  const item = (method, item) => send({ method, params: { threadId: thread, turnId: id, item } });
  const turn = {
    id,
    run: (command) => ['item/started', 'item/completed'].forEach((method) => item(method, { type: 'commandExecution', id: command, command, status: 'completed' })),
    say: () => item('item/completed', { type: 'agentMessage', id: 'm' + words.length, phase: 'final_answer', text: JSON.stringify({ ...JSON.parse(said), reply: [JSON.parse(said).reply, ...words].join(' Then: ') }) }),
    take(input) {
      words.push(input[0].text.split('\\n\\n').at(-1));
      ['item/started', 'item/completed'].forEach((method) => item(method, { type: 'userMessage', id: 'u' + words.length, clientId: null, content: input }));
    },
    end() {
      clearInterval(timer);
      held = undefined;
      if (words.length) turn.run('npm run build');
      turn.say();
      send({ method: 'turn/completed', params: { threadId: thread, turn: { id, status: 'completed' } } });
    },
  };
  const until = Date.now() + 60_000;
  const timer = setInterval(() => (!env('FAKE_CODEX_HOLD') || fs.existsSync(env('FAKE_CODEX_HOLD')) || Date.now() > until) && turn.end(), 20);
  turn.run('npm test');
  return turn;
}
// The hook that WebChat gives it counts a patch only once the thread trusts it, as in Codex 0.180.0.
const command = JSON.parse(/command=("(?:[^"\\\\]|\\\\.)*")/.exec(args.find((a) => a.startsWith('hooks.PermissionRequest=')))?.[1] ?? 'null');
let counts = false;
for await (const text of readline.createInterface({ input: process.stdin })) {
  const message = JSON.parse(text);
  if (message.method === undefined) {
    answers.get(message.id)?.(message.result ?? message.error);
    continue;
  }
  if (message.method === env('FAKE_CODEX_HANG')) log({ hung: message.method, pid: process.pid });
  else if (message.method === env('FAKE_CODEX_EXIT')) process.exit(3);
  else if (message.method === env('FAKE_CODEX_REFUSE')) send({ id: message.id, error: { code: -32603, message: 'Refused' } });
  else if (message.method === 'initialize') send({ id: message.id, result: { userAgent: 'fake', codexHome: '/tmp', platformFamily: 'unix', platformOs: 'macos' } });
  else if (message.method === 'model/list') send({ id: message.id, result: { data: process.env.FAKE_CODEX_NO_MODELS ? [] : [{ model: 'gpt-5.5-codex', hidden: false, isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }, { reasoningEffort: 'high' }, { reasoningEffort: 'xhigh' }] }, { model: 'gpt-5.5-mini', hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }, { reasoningEffort: 'high' }] }, { model: 'internal', hidden: true }], nextCursor: null } });
  // As Codex 0.150.0 checks it. Without FAKE_CODEX_LIMITS there is no plan, as with an API key.
  else if (message.method === 'account/rateLimits/read') send({ id: message.id, ...(env('FAKE_CODEX_LIMITS') && !message.params ? { result: JSON.parse(env('FAKE_CODEX_LIMITS')) } : { error: { code: -32600, message: 'chatgpt authentication required to read rate limits' } }) });
  else if (message.method === 'thread/list') {
    log({ method: message.method, params: message.params });
    // As Codex 0.180.0: with no source kinds it lists the interactive ones, and a thread only under the folder it started in.
    const { cwd, sourceKinds } = message.params;
    send({ id: message.id, result: { data: JSON.parse(env('FAKE_CODEX_THREADS') || '[]').filter((t) => (sourceKinds?.length ? sourceKinds : ['cli', 'vscode']).includes(t.source) && [cwd].flat().includes(t.cwd)), nextCursor: null } });
  }
  else if (message.method === 'thread/resume' && env('FAKE_CODEX_NO_ROLLOUT')) send({ id: message.id, error: { code: -32600, message: 'no rollout found for thread id ' + message.params.threadId } });
  else if (message.method === 'thread/start' || message.method === 'thread/resume') {
    thread = message.params.threadId ?? thread;
    readOnly = message.params.sandbox === 'read-only';
    counts = message.params.config?.['hooks.state']?.count?.trusted_hash === 'sha256:1';
    log({ method: message.method, args, params: message.params, cwd: process.cwd() });
    send({ id: message.id, result: { thread: { id: thread }, model: message.params.model ?? 'gpt-5.5-codex', ...(env('FAKE_CODEX_SANDBOX') && { sandbox: { type: env('FAKE_CODEX_SANDBOX') } }) } });
    if (message.method === 'thread/resume' && spentOn(thread)) send(spentNote(thread, 'turn-' + heardIn(thread).length));
  } else if (message.method === 'thread/fork') {
    const heard = heardIn(message.params.threadId);
    const at = heard.findIndex((turn) => turn.id === message.params.lastTurnId);
    log({ method: message.method, args, params: message.params, cwd: process.cwd() });
    if (at < 0) {
      send({ id: message.id, error: { code: -32600, message: 'turn not found: ' + message.params.lastTurnId } });
      continue;
    }
    thread = 'fork-' + randomUUID();
    fs.writeFileSync(kept(thread), heard.slice(0, at + 1).map((turn) => JSON.stringify(turn) + '\\n').join(''));
    send({ id: message.id, result: { thread: { id: thread, forkedFromId: message.params.threadId }, model: message.params.model ?? 'gpt-5.5-codex' } });
  } else if (message.method === 'skills/list') send({ id: message.id, result: { data: [{ cwd: process.cwd(), skills: [{ name: 'a', enabled: true }, { name: 'b', enabled: false }], errors: [] }] } });
  else if (message.method === 'hooks/list') send({ id: message.id, result: { data: [{ cwd: process.cwd(), hooks: [{ key: 'h', enabled: true, source: 'user' }, ...(command ? [{ key: 'count', enabled: true, source: 'sessionFlags', command, currentHash: 'sha256:1' }] : [])], warnings: [], errors: [] }] } });
  else if (message.method === 'mcpServerStatus/list') send({ id: message.id, result: { data: [{ name: 'github', runtimeStatus: message.params.threadId && args.includes('mcp_servers.github.enabled=false') ? 'disabled' : 'connected' }], nextCursor: null } });
  else if (message.method === 'turn/steer') {
    // As Codex 0.180.0 answers it (turn_steer_inner in its turn_processor.rs). With FAKE_CODEX_STEER, the turn ends just before the
    // order ("ended") or just before the answer to it ("late"), another turn runs ("other"), or the turn has written its answer ("answered").
    // "bare" and "stale" answer with no turn and with another one, which no Codex that WebChat knows does.
    const { threadId, expectedTurnId, input } = message.params;
    const how = env('FAKE_CODEX_STEER');
    log({ method: message.method, params: message.params });
    if (how === 'ended') held?.end();
    const running = how === 'other' ? 'turn-other' : held?.id;
    const refusal = !running ? 'no active turn to steer' : expectedTurnId !== running && 'expected active turn id \`' + expectedTurnId + '\` but found \`' + running + '\`';
    if (refusal || threadId !== thread) {
      send({ id: message.id, error: { code: -32600, message: refusal || 'thread not found: ' + threadId } });
      continue;
    }
    if (how === 'answered') held.say();
    held.take(input);
    if (how === 'late') held.end();
    send({ id: message.id, ...(how !== 'bare' && { result: { turnId: how === 'stale' ? 'turn-other' : running } }) });
  } else if (message.method === 'turn/start') {
    const heard = heardIn(message.params.threadId).map((turn) => turn.input);
    const turn = 'turn-' + (heard.length + 1);
    fs.appendFileSync(kept(message.params.threadId), JSON.stringify({ id: turn, input: message.params.input[0].text }) + '\\n');
    log({ method: message.method, input: message.params.input[0].text, heard, schema: message.params.outputSchema, thread: message.params.threadId, effort: message.params.effort, pid: process.pid });
    // As Claude's fake does: a check turn changes nothing; with FAKE_CODEX_FILE a work turn leaves that file uncommitted, as Codex's sandbox leaves its work.
    const check = message.params.input[0].text.includes('Change and commit nothing in this turn');
    if (env('FAKE_CODEX_FILE') && !check) fs.writeFileSync(env('FAKE_CODEX_FILE'), 'done\\n');
    const said = (check && env('FAKE_CODEX_CHECK')) || env('FAKE_CODEX_ANSWER') || '{"reply":"It adds.","drafts":null}';
    const started = { id: message.id, result: { turn: { id: turn } } };
    if (env('FAKE_CODEX_HOLD') && !check) {
      send(started);
      held = hold(turn, said);
      continue;
    }
    // With nothing to ask, the turn's answer, its message and its end go in one write, as Linux delivers
    // them in one read: the client must not drop an end that comes before it knows the turn's id.
    if (!env('FAKE_CODEX_ASK')) {
      const answer = { method: 'item/completed', params: { threadId: thread, turnId: turn, item: { type: 'agentMessage', id: 'm1', phase: 'final_answer', text: said } } };
      // What the session's details read: its plan, a file it changed and the context it sent.
      const plan = { method: 'turn/plan/updated', params: { threadId: thread, turnId: turn, explanation: null, plan: [{ step: 'Read', status: 'completed' }, { step: 'Fix', status: 'inProgress' }, { step: 'Test', status: 'pending' }] } };
      const edit = { method: 'item/completed', params: { threadId: thread, turnId: turn, item: { type: 'fileChange', id: 'f1', changes: [{ path: process.cwd() + '/sum.js', kind: { type: 'update' }, diff: '+ fixed' }], status: 'completed' } } };
      if (env('FAKE_CODEX_USAGE')) spend(thread, JSON.parse(env('FAKE_CODEX_USAGE')));
      const usage = env('FAKE_CODEX_USAGE') ? spentNote(thread, turn) : { method: 'thread/tokenUsage/updated', params: { threadId: thread, turnId: turn, tokenUsage: { last: { inputTokens: 12000 }, total: {}, modelContextWindow: null } } };
      const more = JSON.parse(env('FAKE_CODEX_MORE') || '[]').map(({ method, params, writes = {} }) => {
        for (const [file, text] of Object.entries(writes)) text === null ? fs.rmSync(file) : fs.writeFileSync(file, text);
        return { method, params: { threadId: thread, turnId: turn, ...params } };
      });
      const end = { method: 'turn/completed', params: { threadId: thread, turn: { id: turn, status: env('FAKE_CODEX_FAIL') ? 'failed' : 'completed', ...(env('FAKE_CODEX_FAIL') && { error: { message: env('FAKE_CODEX_FAIL') } }) } } };
      // The answer as Codex writes it, in two pieces, before the message that holds it whole.
      const delta = (piece) => ({ method: 'item/agentMessage/delta', params: { threadId: thread, turnId: turn, itemId: 'm1', delta: piece } });
      process.stdout.write([started, plan, ...(readOnly ? [] : [edit]), usage, ...more, delta(said.slice(0, 14)), delta(said.slice(14)), answer, end].map((m) => JSON.stringify(m)).join('\\n') + '\\n');
      continue;
    }
    send(started);
    // Not awaited: the client's answer is the next line, which this loop must go on to read.
    void (async () => {
    for (const request of env('FAKE_CODEX_ASK') ? JSON.parse(env('FAKE_CODEX_ASK')) : []) {
      if (request.method === 'item/fileChange/requestApproval') {
        const { params: { itemId: id }, changes, holds = changes.length, again = '' } = request;
        send({ method: 'item/started', params: { threadId: thread, turnId: turn, item: { type: 'fileChange', id, changes } } });
        if (counts && holds !== null) send({ method: 'hook/completed', params: { threadId: thread, turnId: turn, run: { id: 'permission-request:0:/<session-flags>/config.toml:' + id + again, source: 'sessionFlags', status: 'completed', entries: [{ kind: 'warning', text: String(holds) }] } } });
      }
      const answered = ask(request.method, { threadId: thread, turnId: turn, ...request.params }).then((decision) => log({ asked: request.method, decision }));
      // The client takes requests in order, so its answer to the second says that the one left open has reached its owner.
      await (request.left ? ask('left/open') : answered);
    }
    send({ method: 'item/completed', params: { threadId: thread, turnId: turn, item: { type: 'agentMessage', id: 'm1', phase: 'final_answer', text: said } } });
    send({ method: 'turn/completed', params: { threadId: thread, turn: { id: turn, status: env('FAKE_CODEX_FAIL') ? 'failed' : 'completed', ...(env('FAKE_CODEX_FAIL') && { error: { message: env('FAKE_CODEX_FAIL') } }) } } });
    })();
  } else if (message.id !== undefined) send({ id: message.id, error: { code: -32601, message: 'Method not found' } });
}
`;

export const FAKE_ACP = String.raw`#!/usr/bin/env node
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
  // What a turn costs in USD, or in FAKE_ACP_CURRENCY. The amount runs over the session, and starts at zero in each process.
  if (env.FAKE_ACP_COST) out({ method: 'session/update', params: { sessionId: 'acp-1', update: { sessionUpdate: 'usage_update', used: 41000, size: 200000, cost: { amount: prompts * Number(env.FAKE_ACP_COST), currency: env.FAKE_ACP_CURRENCY ?? 'USD' } } } });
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
