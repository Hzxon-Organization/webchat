import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { promisify } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { LIMITS, type ModelSpend, type PermissionMode, type SessionAboutDTO, type SessionEventDTO, type TerminalSessionDTO, type TokenCounts } from '../shared/types.ts';
import { EFFORT_NAME, MODEL_NAME, readQuestions, SESSION_ID } from '../shared/e2ee.ts';
import { fits, NoForm, noForm, replyOf, wrongForm } from './answer.ts';
import { APPROVE_TOOL, openApprover, publishFolder, SEND_IMAGE, TOOL_TIMEOUT_MS, type Call } from './approve.ts';
import { FOLDER_TOOLS } from './folder.ts';
import { CANCELLED, cutStep, diffOf, doingOf, ForkRefused, inputLines, isCredential, lost, partialReply, olderThan, planLine, questionText, SANDBOX, secretDirs, shownPath, type Ask, type Harness, type Later, type Turn, type UsageNote } from './harness.ts';
import { sendImage } from './permits.ts';
import { line } from './plugin.ts';
import { readState, writeState } from './pluginFiles.ts';
import { shellPaths, within } from './rulebook.ts';
import { hold, IDLE_MS, keep, Quiet, watchdog, type Final } from './runner.ts';
import { costs, countOf, covers, minus, NONE, plus, sizeOf, SessionTotals, turnNote } from './spend.ts';
import { named, walled, type Wall } from './wall.ts';

const exec = promisify(execFile);

const REGISTRY = 'registry.npmjs.org';

// Claude Code adds it to its User-Agent. The docs name it only for the Agent SDK, and `claude -p` reads it too (2.1.358).
const CLIENT_APP = { CLAUDE_AGENT_SDK_CLIENT_APP: `webchat/${pkg.version}` };

const TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'WebSearch', 'WebFetch'];

export function claudeSettings({ secrets, npmCache, env, noAttribution }: { secrets: string[]; npmCache: string; env: NodeJS.ProcessEnv; noAttribution?: boolean }) {
  return {
    ...(noAttribution && { attribution: { commit: '', pr: '' } }),
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      filesystem: { denyRead: secrets, allowWrite: [npmCache] },
      network: { allowedDomains: [REGISTRY] },
      // Named one by one: CLAUDE_CODE_SUBPROCESS_ENV_SCRUB makes every sandboxed command ask first,
      // and nobody is there to answer.
      credentials: { envVars: Object.entries(env).filter(isCredential).map(([name]) => ({ name, mode: 'deny' })) },
    },
    permissions: { allow: ['WebSearch', 'WebFetch'], blockReadsOutsideWorkingDirectories: true },
    env: { npm_config_cache: npmCache, npm_config_userconfig: '/dev/null' },
  };
}

const botTools = ({ folder, web }: NonNullable<Turn['bot']>) => [...(web ? ['WebSearch'] : []), ...(folder ? FOLDER_TOOLS.map((tool) => `mcp__webchat__${tool.name}`) : [])];

export function claudeArgs({ settings, session, resume, fork, schema, claudeMd, skills, mcp, own, talk, model, effort, mode, also = [], context = {}, bot }: { settings: string; session: string; resume: boolean; fork?: Turn['fork']; schema: object; claudeMd?: string; skills?: string; mcp?: string; own?: boolean; talk?: boolean; model?: string; effort?: string; mode?: PermissionMode; also?: string[]; context?: Turn['context'] & object; bot?: Turn['bot'] }) {
  const tail = [
    ...(model ? ['--model', model] : []),
    ...(effort ? ['--effort', effort] : []),
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--json-schema',
    JSON.stringify(schema),
    // `claude --help` leaves out `--resume-session-at`, which the Agent SDK documents as `resumeSessionAt`.
    ...(fork ? ['--resume', fork.session, '--fork-session', '--resume-session-at', fork.at] : []),
    resume ? '--resume' : '--session-id',
    session,
  ];
  const closed = ['-p', '--input-format', 'stream-json', '--restricted', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--permission-prompts', 'none', ...tail];
  if (talk) return [...closed, '--safe-mode', '--tools', ''];
  if (bot) {
    // `--safe-mode` drops the folder's MCP server too, so the owner's setup is left out by `--restricted` and an empty `--setting-sources`.
    const allowed = botTools(bot);
    return [...closed, '--setting-sources', '', '--tools', bot.web ? 'WebSearch' : '', ...(mcp ? ['--mcp-config', mcp] : []), ...(allowed.length ? ['--allowedTools', allowed.join(',')] : [])];
  }
  const asking = mcp ? ['--mcp-config', mcp, '--permission-prompt-tool', APPROVE_TOOL, '--disallowedTools', APPROVE_TOOL, '--allowedTools', SEND_IMAGE] : ['--permission-prompts', 'none'];
  const ownSettings = {
    // Claude Code 2.1.358 names no folder when it asks. With this, a `cd` holds only for the command it is in.
    // A settings file beats an environment variable, and `--settings` beats the project's and the owner's files.
    env: { CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1' },
    // Claude Code reads a folder in this setting, but takes skills, commands and agents only from a folder in --add-dir.
    ...(context.files && { permissions: { additionalDirectories: [context.files] } }),
  };
  const team = context.team ? ['--plugin-dir', context.team, '--add-dir', context.team] : [];
  if (own) return ['-p', '--input-format', 'stream-json', '--chrome', ...(mode ? ['--permission-mode', mode] : []), ...also.flatMap((dir) => ['--add-dir', dir]), '--settings', JSON.stringify(ownSettings), ...team, ...asking, ...tail];
  return [
    '-p',
    '--input-format',
    'stream-json',
    '--restricted',
    '--tools',
    [...TOOLS, ...(skills ? ['Skill'] : [])].join(','),
    '--settings',
    settings,
    ...(claudeMd ? ['--append-system-prompt-file', claudeMd] : []),
    ...(skills ? ['--plugin-dir', skills, '--add-dir', skills] : []),
    '--strict-mcp-config',
    '--permission-mode',
    'acceptEdits',
    ...asking,
    ...tail,
  ];
}

export function claudeResult(line: string): Final | undefined {
  if (!line.includes('"type":"result"')) return undefined;
  let event: { type?: string; subtype?: string; result?: string; is_error?: boolean; session_id?: string; structured_output?: unknown; origin?: { kind?: unknown } } | null;
  try {
    event = JSON.parse(line) as typeof event;
  } catch {
    return undefined;
  }
  if (event?.type !== 'result') return undefined;
  // Claude Code 2.1.358 ends a turn whose form it refused five times with this subtype and no `result` text, and one that never filled in the form as a `success`.
  const misfit = event.subtype === 'error_max_structured_output_retries';
  return { text: String(event.result ?? ''), error: event.is_error === true && !misfit, session: event.session_id, answer: event.structured_output, ...(misfit && { misfit }), ...(event.origin?.kind === 'task-notification' && { unprompted: true as const }) };
}

export function claudeUsage(line: string) {
  const event = JSON.parse(line) as { num_turns?: unknown; duration_ms?: unknown; total_cost_usd?: unknown; modelUsage?: Record<string, { inputTokens?: unknown; cacheCreationInputTokens?: unknown; cacheReadInputTokens?: unknown; outputTokens?: unknown } | undefined> };
  const models = Object.entries(event.modelUsage ?? {}).map(([model, u]) => ({ model, input: u?.inputTokens, cacheWrite: u?.cacheCreationInputTokens, cacheRead: u?.cacheReadInputTokens, output: u?.outputTokens }));
  return { turns: event.num_turns, ms: event.duration_ms, usd: event.total_cost_usd, models };
}

export function claudeSaid(line: string) {
  const { usage, modelUsage } = JSON.parse(line) as { usage?: Record<string, unknown>; modelUsage?: Record<string, Record<string, unknown> | undefined> };
  const own: TokenCounts = { input: countOf(usage?.input_tokens), output: countOf(usage?.output_tokens), cacheRead: countOf(usage?.cache_read_input_tokens), cacheWrite: countOf(usage?.cache_creation_input_tokens) };
  const total = Object.entries(modelUsage ?? {}).map(
    ([model, u]): ModelSpend => ({
      model,
      tokens: { input: countOf(u?.inputTokens), output: countOf(u?.outputTokens), cacheRead: countOf(u?.cacheReadInputTokens), cacheWrite: countOf(u?.cacheCreationInputTokens) },
      ...(typeof u?.costUSD === 'number' && { usd: u.costUSD }),
    }),
  );
  return { own, total: total.filter(costs) };
}

/**
 * A result's `modelUsage` runs over the whole session. Since 2.1.277 a process that resumes or forks a session goes on
 * from its earlier totals when the process before it exited normally, and starts at zero when it did not. A crashed one
 * can end with zeroed totals. `usage` covers the turn alone, without its subagents.
 */
export function claudeSpent({ own, total }: ReturnType<typeof claudeSaid>, last: ModelSpend[] | undefined, model: string): { models: ModelSpend[]; last?: ModelSpend[] } {
  if (!last || !total.length) return { models: [{ model, ...(sizeOf(own) && { tokens: own }) }], last: total.length ? total : last };
  const before = new Map(last.map((m) => [m.model, m]));
  const grown = total.map((m) => {
    const { tokens = NONE, usd = 0 } = before.get(m.model) ?? {};
    return { ...m, tokens: minus(m.tokens!, tokens), ...(m.usd !== undefined && { usd: Math.max(0, m.usd - usd) }) };
  });
  const goesOn = last.every((m) => total.some((t) => t.model === m.model)) && grown.every((m) => covers(m.tokens, NONE)) && covers(grown.map((m) => m.tokens).reduce(plus, NONE), own);
  return { models: goesOn ? grown.filter(costs) : total, last: total };
}

function claudeWords(output: string) {
  if (!output.includes('"type":"assistant"') || !output.includes('"type":"text"') || bySubagent(output)) return '';
  try {
    return resultText((JSON.parse(output) as { message?: { content?: unknown } }).message?.content).trim();
  } catch {
    return '';
  }
}

function claudePoint(output: string) {
  if (!output.includes('"type":"assistant"') || bySubagent(output)) return undefined;
  try {
    const event = JSON.parse(output) as { type?: string; uuid?: string };
    return event.type === 'assistant' ? event.uuid : undefined;
  } catch {
    return undefined;
  }
}

export function claudeCompacted(output: string) {
  if (!output.includes('"compact_boundary"')) return false;
  try {
    const event = JSON.parse(output) as { type?: string; subtype?: string };
    return event.type === 'system' && event.subtype === 'compact_boundary';
  } catch {
    return false;
  }
}

interface Block {
  type: string;
  text?: string;
  name?: string;
  input?: Record<string, unknown>;
}

export function claudeProgress(output: string, cwd: string): string | undefined {
  if (!output.includes('"type":"assistant"')) return undefined;
  let event: { type?: string; message?: { content?: Block[] } } | null;
  try {
    event = JSON.parse(output) as typeof event;
  } catch {
    return undefined;
  }
  if (event?.type !== 'assistant') return undefined;
  const block = event.message?.content?.at(-1);
  if (!block) return undefined;
  const input = block.input ?? {};
  const field = (name: string) => String(input[name] ?? '');
  const file = typeof input.file_path === 'string' ? path.relative(cwd, input.file_path) : '';
  const words: Record<string, string | undefined> = {
    Bash: typeof input.description === 'string' ? input.description : `Running ${field('command')}`,
    Read: `Reading ${file}`,
    Edit: `Editing ${file}`,
    Write: `Writing ${file}`,
    Glob: `Looking for ${field('pattern')}`,
    Grep: `Searching for ${field('pattern')}`,
    WebSearch: `Searching the web for ${field('query')}`,
    WebFetch: `Reading ${field('url')}`,
    Skill: `Using the ${field('skill')} skill`,
  };
  const said = block.type === 'tool_use' ? words[block.name ?? ''] : block.type === 'text' ? block.text?.trim().split('\n')[0] : undefined;
  return line(said, 200) || undefined;
}

function toolStep(name: string, input: Record<string, unknown>, cwd: string, at: number): SessionEventDTO {
  const field = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '');
  const file = field('file_path') && shownPath(cwd, field('file_path'));
  switch (name) {
    case 'Bash':
      if (input.run_in_background === true) return { kind: 'task', title: field('command'), ...(field('description') && { label: field('description') }), detail: 'Running in the background', at };
      return { kind: 'command', title: field('command'), ...(field('description') && { label: field('description') }), at };
    case 'Monitor':
      return { kind: 'task', title: field('command'), ...(field('description') && { label: field('description') }), detail: 'Watching in the background', at };
    case 'Read':
      return { kind: 'read', title: file, at };
    case 'WebFetch':
      return { kind: 'read', title: field('url'), at };
    case 'Glob':
    case 'Grep':
      return { kind: 'search', title: field('pattern'), at };
    case 'WebSearch':
      return { kind: 'search', title: field('query'), at };
    case 'Write':
      return { kind: 'edit', title: file, detail: field('content'), at };
    case 'Edit':
      return { kind: 'edit', title: file, detail: diffOf(field('old_string'), field('new_string')), at };
    case 'Skill':
      return { kind: 'tool', title: `Skill ${field('skill')}`, at };
    case 'TodoWrite': {
      const todos = Array.isArray(input.todos) ? (input.todos as Array<{ content?: unknown; status?: unknown }>) : [];
      return { kind: 'plan', title: 'Plan', detail: todos.map((t) => planLine(t.status, String(t.content ?? ''))).join('\n'), at };
    }
    default:
      return { kind: 'tool', title: name.replace(/^mcp__(.+?)__(.+)$/, '$2 ($1)'), detail: inputLines(input), at };
  }
}

const resultText = (content: unknown) =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((c: { text?: unknown }) => (typeof c?.text === 'string' ? c.text : '')).join('\n') : '';

const WORDS = '';

type Hunk = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] };

const hunks = (patch?: Hunk[]) =>
  Array.isArray(patch) && patch.length ? patch.map((h) => `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n${h.lines.join('\n')}`).join('\n') : undefined;

const bySubagent = (output: string) => output.includes('"parent_tool_use_id":"');

export function claudeEvents(output: string, cwd: string, open: Map<string, SessionEventDTO>, at = Date.now()): SessionEventDTO[] {
  const assistant = output.includes('"type":"assistant"');
  const notice = output.includes('"subtype":"task_notification"');
  if (!assistant && !notice && !(open.size && output.includes('"type":"user"'))) return [];
  let event: { type?: string; subtype?: string; summary?: unknown; tool_use_id?: unknown; skip_transcript?: unknown; message?: { content?: unknown }; tool_use_result?: { structuredPatch?: Hunk[] } } | null;
  try {
    event = JSON.parse(output) as typeof event;
  } catch {
    return [];
  }
  if (event?.type === 'system' && event.subtype === 'task_notification') return typeof event.summary === 'string' && event.skip_transcript !== true && !open.has(String(event.tool_use_id)) ? [cutStep({ kind: 'task', title: event.summary, at })] : [];
  const blocks = Array.isArray(event?.message?.content) ? (event.message.content as Array<Record<string, unknown>>) : [];
  const steps: SessionEventDTO[] = [];
  const said = event?.type === 'assistant';
  const own = said && !bySubagent(output);
  for (const block of blocks) {
    const words = typeof block.thinking === 'string' ? block.thinking : typeof block.text === 'string' ? block.text : '';
    const held = own && open.get(WORDS);
    if (held && block.type !== 'thinking') {
      if (block.type !== 'tool_use' || block.name !== 'StructuredOutput') steps.push(held);
      open.delete(WORDS);
    }
    if (own && (block.type === 'thinking' || block.type === 'text') && words.trim()) {
      const step: SessionEventDTO = { kind: block.type, title: words.trim().split('\n')[0]!, detail: words, at };
      if (block.type === 'text') open.set(WORDS, step);
      else steps.push(step);
    } else if (said && block.type === 'tool_use' && typeof block.id === 'string' && block.name !== 'StructuredOutput' && block.name !== 'AskUserQuestion') {
      const step = toolStep(String(block.name), (block.input ?? {}) as Record<string, unknown>, cwd, at);
      if (step.kind === 'command' || step.kind === 'edit') open.set(block.id, step);
      else steps.push(step);
    } else if (!said && block.type === 'tool_result' && open.has(String(block.tool_use_id))) {
      const step = open.get(String(block.tool_use_id))!;
      const detail = step.kind === 'edit' ? (hunks(event?.tool_use_result?.structuredPatch) ?? step.detail) : resultText(block.content);
      steps.push({ ...step, detail });
      open.delete(String(block.tool_use_id));
    }
  }
  return steps.map(cutStep);
}

export function claudeText(output: string, block: { kind?: 'thinking' | 'text' | 'answer'; json: string }): string | undefined {
  if (!output.startsWith('{"type":"stream_event"')) return undefined;
  let line: { parent_tool_use_id?: unknown; event?: { type?: string; content_block?: { type?: string; name?: string }; delta?: { text?: unknown; partial_json?: unknown } } } | null;
  try {
    line = JSON.parse(output) as typeof line;
  } catch {
    return undefined;
  }
  const event = line?.event;
  if (!event || line?.parent_tool_use_id) return undefined;
  if (event.type === 'content_block_start') {
    const started = event.content_block;
    block.kind = started?.type === 'text' || started?.type === 'thinking' ? started.type : started?.type === 'tool_use' && started.name === 'StructuredOutput' ? 'answer' : undefined;
    block.json = '';
    return block.kind === 'thinking' ? '' : undefined;
  }
  if (event.type === 'content_block_stop') return block.kind === 'text' || block.kind === 'thinking' ? ((block.kind = undefined), '') : undefined;
  const delta = block.kind === 'text' ? event.delta?.text : event.delta?.partial_json;
  if (event.type !== 'content_block_delta' || typeof delta !== 'string') return undefined;
  block.json += delta;
  return block.kind === 'text' ? block.json : partialReply(block.json);
}

const CLAUDE_MODES: Record<string, string> = { default: 'Default', acceptEdits: 'Accept edits', plan: 'Plan', auto: 'Auto', dontAsk: "Don't ask", bypassPermissions: 'Bypass permissions' };

const limitsNoted = new Set<string>();

function noteLimitsGone(windows: object | undefined) {
  const seen = windows && typeof windows === 'object' ? Object.keys(windows).sort().join(', ') : '';
  if (limitsNoted.has(seen)) return;
  limitsNoted.add(seen);
  console.error(`Claude Code's rate_limit_event has no usable five_hour or seven_day utilization (windows: ${seen || 'none'}), so the usage chip stays hidden (K-101).`);
}

export function claudeAbout(output: string, model = ''): SessionAboutDTO | undefined {
  if (!output.includes('"subtype":"init"') && !output.includes('"subtype":"status"') && !output.includes('"subtype":"background_tasks_changed"') && !output.includes('"rate_limit_event"') && !(output.includes('"type":"assistant"') && output.includes('"usage"')) && !(output.includes('"type":"result"') && output.includes('"contextWindow"'))) return undefined;
  let event: { type?: string; subtype?: string; model?: unknown; permissionMode?: unknown; plugins?: unknown; skills?: unknown; mcp_servers?: unknown; slash_commands?: unknown; tasks?: Array<{ description?: unknown; ambient?: unknown }>; message?: { usage?: Record<string, unknown> }; modelUsage?: Record<string, { contextWindow?: unknown } | undefined>; rate_limit_info?: { unifiedWindows?: Record<string, { utilization?: unknown; resetsAt?: unknown } | undefined> } } | null;
  try {
    event = JSON.parse(output) as typeof event;
  } catch {
    return undefined;
  }
  const list = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : undefined);
  const mode = CLAUDE_MODES[String(event?.permissionMode)];
  if (event?.type === 'system' && event.subtype === 'status') return mode ? { mode } : undefined;
  if (event?.type === 'system' && event.subtype === 'init') {
    const [plugins, skills] = [list(event.plugins), list(event.skills)];
    const mcp = list(event.mcp_servers)?.map((s) => String((s as { name?: unknown })?.name ?? '')).filter(Boolean);
    const commands = [...(list(event.slash_commands) ?? []), ...(skills ?? [])].filter((c): c is string => typeof c === 'string');
    return { ...(typeof event.model === 'string' && { model: event.model }), ...(mode && { mode }), ...(plugins && { plugins: plugins.length }), ...(skills && { skills: skills.length }), ...(mcp && { mcp }), ...(commands.length && { commands: [...new Set(commands)] }) };
  }
  if (event?.type === 'system' && event.subtype === 'background_tasks_changed') {
    return { tasks: (Array.isArray(event.tasks) ? event.tasks : []).flatMap((t) => (typeof t?.description === 'string' && t.ambient !== true ? [t.description.slice(0, LIMITS.eventTitleLength)] : [])) };
  }
  if (event?.type === 'rate_limit_event') {
    const windows = event.rate_limit_info?.unifiedWindows;
    const named = { session: windows?.five_hour, week: windows?.seven_day, fable: windows?.seven_day_overage_included };
    const pick = (read: (w: { utilization?: unknown; resetsAt?: unknown }) => number | undefined) =>
      Object.fromEntries(Object.entries(named).flatMap(([key, w]) => (w && read(w) !== undefined ? [[key, read(w)]] : [])));
    const limits = pick((w) => (typeof w.utilization === 'number' && w.utilization >= 0 ? Math.min(100, Math.round(w.utilization * 100)) : undefined));
    const ends = pick((w) => (Number.isInteger(w.resetsAt) && (w.resetsAt as number) > 0 ? (w.resetsAt as number) : undefined));
    if (!('session' in limits) && !('week' in limits)) noteLimitsGone(windows);
    return Object.keys(limits).length ? { limits, ...(Object.keys(ends).length && { ends }) } : undefined;
  }
  if (event?.type === 'result') {
    const own = event.modelUsage?.[model];
    const sizes = (own ? [own] : Object.values(event.modelUsage ?? {})).map((m) => m?.contextWindow).filter((n): n is number => Number.isInteger(n) && (n as number) > 0);
    return sizes.length ? { window: Math.max(...sizes) } : undefined;
  }
  const usage = event?.type === 'assistant' && !bySubagent(output) ? event.message?.usage : undefined;
  if (!usage) return undefined;
  const tokens = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].reduce((sum, key) => sum + (Number.isInteger(usage[key]) ? (usage[key] as number) : 0), 0);
  return tokens ? { context: tokens } : undefined;
}

/** Whether Claude Code's `init` line offers a turn no more than its answer and what a bot was given. */
export function talkCheck(output: string, bot: Turn['bot'] = {}): true | string | undefined {
  if (!output.includes('"subtype":"init"')) return undefined;
  let event: { type?: string; subtype?: string; tools?: unknown; mcp_servers?: unknown; skills?: unknown; slash_commands?: unknown; plugins?: unknown } | null;
  try {
    event = JSON.parse(output) as typeof event;
  } catch {
    return undefined;
  }
  if (event?.type !== 'system' || event.subtype !== 'init') return undefined;
  const { tools, mcp_servers: mcp = [], skills = [], slash_commands: commands = [], plugins = [] } = event;
  if (![tools, mcp, skills, commands, plugins].every(Array.isArray)) return 'Claude Code did not say what this turn may use.';
  const given = ['StructuredOutput', ...botTools(bot)];
  const extra = [
    ...(tools as unknown[]).filter((t) => !given.includes(String(t))),
    ...(mcp as unknown[]).map((s) => (s as { name?: unknown })?.name).filter((name) => !(bot.folder && name === 'webchat')),
    ...(skills as unknown[]),
    ...(commands as unknown[]),
    ...(plugins as Array<{ name?: unknown; path?: unknown }>).filter((p) => p?.path !== 'builtin').map((p) => p?.name),
  ];
  return extra.length ? `Claude Code offered this turn more than it was given: ${extra.map(String).join(', ').slice(0, 300)}.` : true;
}

const ASK_KINDS: Record<string, Ask['kind']> = { Bash: 'execute', Edit: 'edit', MultiEdit: 'edit', Write: 'edit', NotebookEdit: 'edit', Read: 'read', Glob: 'read', Grep: 'read', WebFetch: 'fetch', WebSearch: 'fetch' };

export function claudeAsk({ tool_name: tool, input }: Call, cwd: string, auto = false): Ask {
  if (tool === 'ExitPlanMode' && typeof input.plan === 'string') return { tool, kind: 'switch_mode', paths: [], detail: '', plan: input.plan, auto };
  const questions = tool === 'AskUserQuestion' && Array.isArray(input.questions) ? readQuestions(input.questions.map((q: { multiSelect?: unknown }) => ({ ...q, multi: q.multiSelect }))) : undefined;
  if (questions) return { tool, kind: 'other', paths: [], detail: questionText(questions), questions };
  const kind = ASK_KINDS[tool] ?? 'other';
  const text = (name: string) => (typeof input[name] === 'string' ? (input[name] as string) : undefined);
  const named = Object.entries(input)
    .filter(([name]) => /paths?$/i.test(name))
    .flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
    .filter((p): p is string => typeof p === 'string' && !!p);
  const paths = [...named.map((p) => path.resolve(cwd, p)), ...shellPaths(text('command') ?? '', cwd)];
  const target = text('command') ?? named[0] ?? text('url') ?? text('query') ?? text('pattern') ?? '';
  const url = text('url');
  const command = input.dangerouslyDisableSandbox ? `Claude Code may run this outside its sandbox:\n${target}` : target;
  return { tool, kind, paths, urls: url ? [url] : [], detail: kind === 'execute' ? command : kind === 'other' ? `${tool} ${JSON.stringify(input)}` : `${tool} ${target}` };
}

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; enum?: unknown[] };

export function mergeSchemas(schemas: Schema[]): Schema {
  if (schemas.length === 1) return schemas[0]!;
  const properties: Record<string, Schema> = {};
  for (const { properties: own = {} } of schemas) {
    for (const [name, property] of Object.entries(own)) {
      const seen = properties[name];
      properties[name] = seen?.enum && property.enum ? { ...seen, enum: [...new Set([...seen.enum, ...property.enum])] } : (seen ?? property);
    }
  }
  const required = (schemas[0]!.required ?? []).filter((name) => schemas.every((s) => s.required?.includes(name)));
  return { type: 'object', properties, ...(required.length && { required }) };
}

export const CLAUDE_KEEP_MS = 10 * 60_000;

interface Live {
  child: ChildProcess;
  key: string;
  session: string;
  turn?: { ask?: Turn['ask']; shot?: Turn['shot']; cwd: string; mode?: PermissionMode; line: (line: string, said: string) => void; fail: (error: Error) => void };
  timer?: NodeJS.Timeout;
  approver?: Awaited<ReturnType<typeof openApprover>>;
  later?: (note: Later) => void;
  real: string;
  open: Map<string, SessionEventDTO>;
  tries: string[][];
  at?: string;
  forking?: boolean;
  model?: string;
  tasks?: boolean;
  unprompted?: { over: Promise<void>; done: () => void };
  since?: number;
  spoke?: boolean;
  quiet?: Quiet;
  ephemeral: boolean;
  last?: ModelSpend[];
}

const laterOf = (result: Final, reply: string, at?: string): Later =>
  result.error || !result.answer ? { kind: 'failed', why: result.text.trim().slice(0, 500) || 'Claude stopped without an answer.', ...(!result.error && !result.misfit && { reply, at }) } : { kind: 'answer', answer: result.answer, at };

const claudeHome = () => process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');

const botWall = (cwd: string, mcp?: string): Wall => ({
  reads: [path.join(process.env.CLAUDE_CONFIG_DIR ?? os.homedir(), '.claude.json'), ...(mcp ? [mcp] : [])],
  writes: [cwd],
  // Where Claude Code 2.1.358 locks and keeps its sign-in: a refresh it cannot store would sign the owner out.
  keeps: [named(claudeHome(), '\\.(credentials|oauth_refresh|storage-write)[^/]*')],
});

export const claudeSecrets = (dataDir: string) => [...secretDirs(dataDir), path.join(claudeHome(), 'session-env')];

export const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5'];

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const CLAUDE_EFFORTS = Object.fromEntries(['', ...CLAUDE_MODELS].map((model) => [model, LEVELS]));

const CLAUDE_PER_USE = ['api_key', 'api_key_helper', 'third_party'];

export const CLAUDE_MIN_VERSION = '2.1.259';

interface ClaudeModelEntry {
  value?: unknown;
  resolvedModel?: unknown;
  supportedEffortLevels?: unknown;
  supportsAutoMode?: unknown;
}

type ClaudeModels = { models: string[]; efforts?: Record<string, string[]>; manual?: string[] };

export function parseClaudeModels(raw: unknown): ClaudeModels | undefined {
  if (!Array.isArray(raw)) return undefined;
  const models: string[] = [];
  const seen = new Set<string>();
  const efforts: Record<string, string[]> = {};
  let fallback: string[] | undefined;
  const manual: string[] = [];
  let knowsAuto = false;
  const levelsOf = (list: unknown) =>
    Array.isArray(list) ? [...new Set(list.filter((e): e is string => typeof e === 'string' && EFFORT_NAME.test(e)))].slice(0, 10) : [];
  for (const item of raw as Array<ClaudeModelEntry | null>) {
    if (!item || typeof item !== 'object') continue;
    const levels = levelsOf(item.supportedEffortLevels);
    if (item.value === 'default' && !fallback && levels.length) fallback = levels;
    const id = typeof item.resolvedModel === 'string' ? item.resolvedModel : typeof item.value === 'string' && item.value !== 'default' ? item.value : undefined;
    if (!id || !MODEL_NAME.test(id) || seen.has(id) || models.length >= 20) continue;
    if (item.supportsAutoMode === true) knowsAuto = true;
    else manual.push(id);
    seen.add(id);
    models.push(id);
    if (levels.length) efforts[id] = levels;
  }
  if (!models.length) return undefined;
  const defaultEfforts = fallback ?? efforts[models[0]!];
  if (defaultEfforts?.length) efforts[''] = defaultEfforts;
  return { models, ...(Object.keys(efforts).length && { efforts }), ...(knowsAuto && manual.length && { manual }) };
}

const CLAUDE_PROBE_ARGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--restricted', '--safe-mode', '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--permission-prompts', 'none'];

async function listClaudeModels(program: string) {
  const child = spawn(program, CLAUDE_PROBE_ARGS, { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ...CLIENT_APP } });
  const lines = readline.createInterface({ input: child.stdout });
  const requestId = 'webchat-models';
  return new Promise<ClaudeModels | undefined>((resolve) => {
    let settled = false;
    const finish = (result?: ClaudeModels) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      lines.close();
      child.kill();
      resolve(result);
    };
    const timer = setTimeout(() => finish(), 10_000).unref();
    child.on('error', () => finish()).on('close', () => finish());
    child.stdin.on('error', () => finish());
    lines.on('error', () => finish()).on('line', (text) => {
      if (!text.includes('"control_response"')) return;
      try {
        const msg = JSON.parse(text) as { type?: string; response?: { subtype?: string; request_id?: string; response?: { models?: unknown } } };
        if (msg.type === 'control_response' && msg.response?.request_id === requestId) {
          finish(msg.response.subtype === 'success' ? parseClaudeModels(msg.response.response?.models) : undefined);
        }
      } catch {}
    });
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: requestId, request: { subtype: 'initialize' } })}\n`);
  });
}

export function claudeHarness(program: string, dataDir: string): Harness {
  const secrets = claudeSecrets(dataDir);
  const settings = path.join(dataDir, 'laptop', 'claude.json');
  const npmCache = path.join(os.tmpdir(), 'webchat-npm', 'laptop');
  let version: Promise<string | undefined> | undefined;
  const versionOf = () => (version ??= exec(program, ['--version'], { timeout: 10_000 }).then((r) => /^\d[\w.-]*/.exec(r.stdout.trim())?.[0], () => undefined));
  let listed: ClaudeModels | undefined;
  const lives = new Map<string, Live>();
  const totals = new SessionTotals<ModelSpend[]>(path.join(dataDir, 'laptop', 'claude-totals.json'));
  let hear: ((note: UsageNote) => void) | undefined;
  let attribution = false;
  const writeSettings = async () => {
    await fs.mkdir(path.dirname(settings), { recursive: true });
    await writeState(settings, JSON.stringify(claudeSettings({ secrets, npmCache, env: process.env, noAttribution: attribution })));
  };
  const approveDir = path.join(dataDir, 'laptop', 'approve');

  const closing = new Set<Promise<void>>();

  // Claude Code refuses `--session-id` for an id in use, and `--resume` finds a session kept for another folder.
  async function kept(session: string) {
    const projects = path.join(claudeHome(), 'projects');
    const folders = await fs.readdir(projects).catch(() => [] as string[]);
    return (await Promise.all(folders.map((dir) => fs.access(path.join(projects, dir, `${session}.jsonl`)).then(() => true, () => false)))).includes(true);
  }

  function close(live: Live, why = 'I stopped, as you asked.') {
    clearTimeout(live.timer);
    if (lives.get(live.session) === live) lives.delete(live.session);
    if (live.unprompted) live.later?.({ kind: 'failed', why });
    live.unprompted?.done();
    if (live.tasks) live.later?.({ kind: 'about', about: { tasks: [] } });
    Object.assign(live, { later: undefined, unprompted: undefined, tasks: false });
    live.child.kill();
    const done = Promise.resolve(live.approver?.close()).finally(() => closing.delete(done));
    closing.add(done);
    return done;
  }

  // Claude Code starts a turn of its own when a background task ends or a Monitor sees an event.
  const planNext = { mode: CLAUDE_MODES.plan };
  const speaks = (output: string) => !bySubagent(output) && (output.startsWith('{"type":"stream_event"') || output.startsWith('{"type":"assistant"'));

  function count(live: Live, output: string, failed: boolean) {
    const { models, last } = claudeSpent(claudeSaid(output), live.last, live.model ?? '');
    live.last = last;
    if (last && !live.ephemeral) totals.keep([[live.session, last]]);
    if (!failed || models.some(costs)) hear?.(turnNote(live.since ?? performance.now(), models, live.quiet));
    Object.assign(live, { since: undefined, spoke: false, quiet: undefined });
  }

  function heard(live: Live, output: string) {
    const { limits, ends } = (output.includes('"rate_limit_event"') && claudeAbout(output)) || {};
    if (limits) hear?.({ kind: 'plan', plan: { limits, ...(ends && { ends }) } });
    if (speaks(output)) {
      live.since ??= performance.now();
      live.spoke = true;
    }
    if (output.includes('"subtype":"background_tasks_changed"')) live.tasks = !!claudeAbout(output)?.tasks?.length;
    if (output.includes('"subtype":"init"')) {
      live.model = claudeAbout(output)?.model ?? live.model;
      live.forking = false;
    }
    live.at = claudePoint(output) ?? live.at;
    const words = claudeWords(output);
    if (words) live.tries.at(-1)!.push(words);
    // How Claude Code 2.1.358 itself reminds a turn that ends with no StructuredOutput call, once.
    if (output.includes('"text":"[structured-output-enforce]')) live.tries.push([]);
    const result = claudeResult(output);
    const said = result ? replyOf(live.tries) || result.text.trim() : '';
    if (result) {
      live.tries = [[]];
      live.open.delete(WORDS);
      console.error(`webchat-usage ${JSON.stringify({ session: live.session, ...claudeUsage(output) })}`);
      count(live, output, result.error);
    }
    if (live.turn && !result?.unprompted) return live.turn.line(output, said);
    if (!live.later) return idle(live);
    if (!live.unprompted && speaks(output)) {
      let done!: () => void;
      const over = new Promise<void>((resolve) => (done = resolve));
      live.unprompted = { over, done };
      live.later({ kind: 'began' });
    }
    for (const event of claudeEvents(output, live.real, live.open)) live.later({ kind: 'event', event });
    const about = claudeAbout(output, live.model);
    if (about) live.later({ kind: 'about', about });
    if (result) {
      if (!live.key) live.later({ kind: 'about', about: planNext });
      live.later(laterOf(result, said, live.at));
      live.unprompted?.done();
      live.unprompted = undefined;
    }
    idle(live);
  }

  function idle(live: Live) {
    clearTimeout(live.timer);
    const waits = !!live.turn || !!live.unprompted || (!!live.later && !!live.tasks);
    hold(live.child, waits);
    if (!waits) live.timer = setTimeout(() => void close(live), CLAUDE_KEEP_MS).unref();
  }

  async function open(t: Turn, schema: Schema, key: string): Promise<Live> {
    const resume = typeof t.resume === 'string' ? await kept(t.session) : t.resume;
    if (t.resume === 'terminal' && !resume) throw new Error(lost('Claude Code'));
    const live = { key, session: t.session, real: realpathSync(t.cwd), open: new Map(), tries: [[]] as string[][], ephemeral: !!t.bot || !!t.talk, last: resume ? totals.get(t.session) : t.fork ? undefined : [] } as Live;
    live.approver = t.ask
      ? await openApprover(approveDir, async (call) => {
          const turn = live.turn;
          if (!turn?.ask) return { allow: false, message: 'No question is open.' };
          const planning = turn.mode === 'plan';
          const ask = claudeAsk(call, turn.cwd, planning && !listed?.manual?.includes(live.model ?? ''));
          const reply = await turn.ask(ask).catch((error: unknown) => {
            turn.fail(error as Error);
            throw error;
          });
          // Claude Code reads the answers from the call's own input, which an allow hands back.
          if (reply.allow && reply.answers) call.input.answers = Object.fromEntries(ask.questions!.map((q, i) => [q.question, reply.answers![i]]));
          if (!reply.allow || !planning || call.tool_name !== 'ExitPlanMode') return reply;
          // Claude Code leaves plan mode for as long as this process lives.
          live.key = '';
          return ask.auto ? { ...reply, setMode: 'auto' } : reply;
        }, {
          image: (given) => sendImage(live.turn?.shot, given),
          ...(t.lab && {
            start: (command: string) => (live.turn ? t.lab!.start(command, live.turn.cwd) : Promise.reject(new Error('No turn runs.'))),
            browser: t.lab.mcpServer(t.cwd),
          }),
        })
      : t.bot?.folder && (await publishFolder(approveDir, t.bot.folder));
    live.forking = !resume && !!t.fork;
    const args = claudeArgs({ settings, session: t.session, resume, fork: resume ? undefined : t.fork, schema, claudeMd: t.setup.instructions, skills: t.setup.skills && path.dirname(t.setup.skills), mcp: live.approver?.file, own: t.own, talk: t.talk, model: t.model, effort: t.effort, mode: t.own ? t.mode : undefined, also: t.own ? t.also : undefined, context: t.own ? t.context : undefined, bot: t.bot });
    const [command, given] = t.bot ? await walled(program, args, botWall(t.cwd, live.approver?.file)) : [program, args];
    const child = (live.child = spawn(command, given, { cwd: t.cwd, stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, ...CLIENT_APP, WEBCHAT_SESSION: t.session, ...(live.approver && { MCP_TOOL_TIMEOUT: String(TOOL_TIMEOUT_MS) }), ...(t.bot && { TMPDIR: t.cwd, CLAUDE_CODE_TMPDIR: t.cwd, MCP_CONNECTION_NONBLOCKING: '0' }) } }));
    keep(child);
    child.stdin.on('error', () => undefined);
    readline.createInterface({ input: child.stdout }).on('line', (output) => heard(live, output)).on('error', () => undefined);
    child.on('error', (error) => live.turn?.fail(error));
    child.on('close', (code) => {
      live.turn?.fail(live.forking ? new ForkRefused() : new Error(`the agent exited with code ${code} and no result.`));
      if (live.spoke) hear?.(turnNote(live.since!, [{ model: live.model ?? '' }], live.quiet));
      void close(live, 'Claude Code closed on your machine before it answered.');
    });
    return live;
  }

  function converse(live: Live, t: Turn) {
    return new Promise<unknown>((resolve, reject) => {
      let done = false;
      let talking = !t.talk && !t.bot;
      const block: Parameters<typeof claudeText>[1] = { json: '' };
      let shown = '';
      let thinking = false;
      let doing: string | undefined;
      const tell = (now: string) => now !== doing && t.about?.({ doing: (doing = now) });
      const dog = watchdog(IDLE_MS, t.quiet ?? new Quiet(), () => finish(new Error(`the agent printed nothing for ${IDLE_MS / 60_000} minutes.`)));
      const timedOut = () => t.signal.reason instanceof DOMException && t.signal.reason.name === 'TimeoutError';
      const stopped = () => new Error(timedOut() ? 'the turn timed out.' : CANCELLED);
      const keeps = () => !!t.later && !timedOut();
      let deadline: NodeJS.Timeout | undefined;
      const interrupt = () => live.child.stdin!.write(`${JSON.stringify({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } })}\n`);
      const onAbort = () => {
        if (!keeps()) return finish(stopped());
        deadline = setTimeout(() => finish(stopped()), 5_000);
        interrupt();
      };
      function finish(error?: Error, answer?: unknown) {
        if (done) return;
        done = true;
        dog.stop();
        clearTimeout(deadline);
        if (doing) tell('');
        if (!live.key) t.about?.(planNext);
        t.signal.removeEventListener('abort', onAbort);
        live.turn = undefined;
        if (error && !(error instanceof NoForm)) void close(live);
        else idle(live);
        if (t.signal.aborted) reject(stopped());
        else if (error) reject(error);
        else resolve(answer);
      }
      if (t.signal.aborted) return finish(keeps() ? undefined : stopped());
      t.signal.addEventListener('abort', onAbort, { once: true });
      live.turn = {
        ask: t.ask,
        shot: t.shot,
        cwd: t.cwd,
        mode: t.mode,
        fail: finish,
        line(output, said) {
          dog.arm();
          if (!talking) {
            const checked = talkCheck(output, t.bot);
            if (typeof checked === 'string') return finish(new Error(checked));
            talking = checked === true;
          }
          if (t.events) {
            for (const step of claudeEvents(output, live.real, live.open)) if (!t.signal.aborted) t.events(step);
            tell(doingOf(live.open));
          }
          const text = t.text && claudeText(output, block);
          const now = block.kind === 'thinking';
          if (text !== undefined && (text !== shown || thinking !== now)) t.text!((shown = text), (thinking = now));
          if (claudeCompacted(output)) t.compacted?.();
          const about = t.about && claudeAbout(output, live.model);
          if (about) t.about!(about);
          const result = claudeResult(output);
          if (t.signal.aborted) {
            if (result) finish();
            // An interrupt ends the turn that runs, which can be one Claude Code started on its own before this one.
            else if (output.includes('"subtype":"init"')) interrupt();
            return;
          }
          if (result && !talking) return finish(new Error('Claude Code did not say what this turn may use.'));
          if (!result) {
            const said = t.progress && claudeProgress(output, t.cwd);
            if (said) t.progress!(said);
            return;
          }
          // Claude Code says that it cannot fork, or resume, before its `init` line.
          if (live.forking) return finish(new ForkRefused());
          if (live.at && !result.error) t.point?.(live.at);
          const problem = result.error || !result.answer ? undefined : fits(t.schema, result.answer);
          const message = result.text.trim().slice(0, 500) || 'Claude stopped without an answer.';
          if (result.error) finish(new Error(message));
          else if (!result.answer) finish(noForm(message, said, result.misfit ? '' : said));
          else if (problem) finish(wrongForm('Claude’s answer', problem, result.answer));
          else finish(undefined, result.answer);
        },
      };
      hold(live.child, true);
      const fresh = `\n\nAnswer this message only: write the structured answer afresh, and keep nothing of an earlier answer.${(t.schemas?.length ?? 1) > 1 ? ` It must fit this schema: ${JSON.stringify(t.schema)}` : ''}`;
      Object.assign(live, { since: performance.now(), quiet: t.quiet });
      live.child.stdin!.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: t.message + fresh } })}\n`);
    });
  }

  return {
    name: 'Claude Code',
    asks: true,
    secrets,
    async refusal() {
      if (process.platform === 'win32') return 'Claude Code’s sandbox does not run on Windows, so I cannot work here. It runs in WSL2.';
      if (!program) return 'I cannot find Claude Code on this machine.';
      return olderThan('Claude Code', await versionOf(), CLAUDE_MIN_VERSION);
    },
    warning: async () => ((await fs.access(settings).then(() => true, () => false)) ? sandboxProblem(path.join(os.homedir(), 'WebChat'), secrets, restrictedSettings(settings)) : undefined),
    sandboxed: async () => !(await sandboxProblem(path.join(os.homedir(), 'WebChat'), secrets, restrictedSettings(settings))),
    offers: () => ({
      instructions: path.join(claudeHome(), 'CLAUDE.md'),
      skills: path.join(claudeHome(), 'skills'),
      knobs: [...(SANDBOX.on ? ['claudeMd', 'skills', 'noAttribution'] : []), 'own', 'talk', 'bot', 'sessions', 'limits'],
      models: listed?.models ?? CLAUDE_MODELS,
      ...(listed ? listed.efforts && { efforts: listed.efforts } : { efforts: CLAUDE_EFFORTS }),
      team: true,
    }),
    async found({ skipModels } = {}) {
      if (!program) return {};
      // `auth status` prints its JSON and exits 1 when signed out.
      const [status, ver, probed] = await Promise.all([
        exec(program, ['auth', 'status'], { timeout: 10_000 }).then((r) => r.stdout, (e: { stdout?: string }) => e.stdout ?? ''),
        versionOf(),
        skipModels ? undefined : listClaudeModels(program).catch(() => undefined),
      ]);
      if (!skipModels) listed = probed;
      const loggedIn = /"loggedIn":\s*(true|false)/.exec(status)?.[1];
      const method = /"authMethod":\s*"([^"]*)"/.exec(status)?.[1];
      return { path: program, version: ver, ...(loggedIn && { signedIn: loggedIn === 'true' }), ...(method && { subscription: !CLAUDE_PER_USE.includes(method) }) };
    },
    async apply({ noAttribution }) {
      attribution = !!noAttribution;
      await fs.mkdir(npmCache, { recursive: true });
      if (!lives.size) await fs.rm(approveDir, { recursive: true, force: true });
      await writeSettings();
    },
    async turn(t) {
      const busy = lives.get(t.session)?.unprompted;
      if (busy) await Promise.race([busy.over, new Promise((resolve) => t.signal.addEventListener('abort', resolve, { once: true }))]);
      if (t.signal.aborted) throw new Error(CANCELLED);
      t.about?.({ hooks: t.own ? await hookCount(t.cwd) : 0 });
      const schema = mergeSchemas((t.schemas ?? [t.schema]) as Schema[]);
      const key = JSON.stringify([t.cwd, t.also, t.context, !!t.ask, t.setup, schema, t.lab?.proxy, !!t.own, !!t.talk, t.bot && botTools(t.bot), t.model, t.effort, t.mode]);
      let live = lives.get(t.session);
      if (live?.turn) throw new Error('a turn of this session is running already.');
      if (live && (!t.resume || live.key !== key)) {
        await close(live);
        live = undefined;
      }
      if (live) clearTimeout(live.timer);
      else {
        await writeSettings();
        lives.set(t.session, (live = await open(t, schema, key)));
      }
      live.later = t.later;
      return converse(live, t);
    },
    meter: (listener) => void (hear = listener),
    async sessions(cwd) {
      return claudeSessions(path.join(claudeHome(), 'projects', (await fs.realpath(cwd)).replace(/[^a-zA-Z0-9]/g, '-')));
    },
    async end(session) {
      await Promise.all([...[...lives].filter(([id]) => !session || id === session).map(([, live]) => close(live)), ...closing]);
    },
  };
}

async function hookCount(cwd: string) {
  const read = async (file: string): Promise<Record<string, Array<{ hooks?: unknown[] }>>> => {
    try {
      return (JSON.parse(await fs.readFile(file, 'utf8')) as { hooks?: Record<string, Array<{ hooks?: unknown[] }>> }).hooks ?? {};
    } catch {
      return {};
    }
  };
  const files = [path.join(claudeHome(), 'settings.json'), path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json')];
  return (await Promise.all(files.map(read))).flatMap((hooks) => Object.values(hooks)).flat().reduce((n, m) => n + (Array.isArray(m?.hooks) ? m.hooks.length : 0), 0);
}

export async function claudeSessions(dir: string, max = 10) {
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith('.jsonl') && SESSION_ID.test(n.slice(0, -6)));
  const dated = await Promise.all(names.map(async (name) => ({ name, at: (await fs.stat(path.join(dir, name))).mtimeMs })));
  const read = async ({ name, at }: { name: string; at: number }): Promise<TerminalSessionDTO[]> => {
    const file = await fs.open(path.join(dir, name));
    const { buffer, bytesRead } = await file.read({ buffer: Buffer.alloc(64 * 1024) }).finally(() => file.close());
    let from: string | undefined;
    const said = buffer
      .subarray(0, bytesRead)
      .toString('utf8')
      .split('\n')
      .map((l) => {
        try {
          const e = JSON.parse(l) as { type?: string; isMeta?: boolean; entrypoint?: string; message?: { content?: unknown } };
          from ??= e.entrypoint;
          const c = e.type === 'user' && !e.isMeta ? e.message?.content : undefined;
          return typeof c === 'string' ? c : Array.isArray(c) ? (c.find((b: { type?: string }) => b?.type === 'text') as { text?: string } | undefined)?.text : undefined;
        } catch {
          return undefined;
        }
      })
      .find((t) => t?.trim() && !t.startsWith('<'));
    // Claude Code 2.1.358 writes `cli` in a session that a terminal started, and `sdk-cli` in one that `claude -p` started.
    return said && from === 'cli' ? [{ id: name.slice(0, -6), title: said.trim().split('\n')[0]!.slice(0, LIMITS.eventTitleLength), at: Math.round(at) }] : [];
  };
  const found: TerminalSessionDTO[] = [];
  for (const entry of dated.sort((a, b) => b.at - a.at)) if (found.length < max) found.push(...(await read(entry)));
  return found;
}

export const pathDirs = () => (process.env.PATH ?? '').split(path.delimiter).filter((d) => path.isAbsolute(d));

export async function onPath(name: string, dirs = pathDirs()) {
  for (const dir of dirs) {
    const file = path.join(dir, process.platform === 'win32' ? `${name}.exe` : name);
    if (await fs.access(file, constants.X_OK).then(() => true, () => false)) return file;
  }
  return '';
}

interface Settings {
  sandbox?: { enabled?: boolean; failIfUnavailable?: boolean; allowUnsandboxedCommands?: boolean; excludedCommands?: string[]; filesystem?: { denyRead?: string[]; allowRead?: string[] } };
  permissions?: { blockReadsOutsideWorkingDirectories?: boolean };
}

type SettingsFile = [file: string, base: string];

const MANAGED =
  process.platform === 'darwin'
    ? '/Library/Application Support/ClaudeCode/managed-settings.json'
    : process.platform === 'win32'
      ? 'C:\\Program Files\\ClaudeCode\\managed-settings.json'
      : '/etc/claude-code/managed-settings.json';

export const restrictedSettings = (file: string): SettingsFile[] => [
  [MANAGED, path.dirname(MANAGED)],
  [file, path.dirname(file)],
];

export async function sandboxProblem(projectDir: string, secrets: string[], sources: SettingsFile[]) {
  const home = os.homedir();
  const settings: Array<{ base: string; json: Settings }> = [];
  for (const [file, base] of sources) {
    const json = await readState<Settings | null>(file, {}, null);
    if (!json) return `${file} is not valid JSON, so I cannot tell what Claude Code’s sandbox keeps from my shell.`;
    settings.push({ base, json });
  }
  const first = <T>(pick: (s: Settings) => T | undefined) => settings.map((s) => pick(s.json)).find((value) => value !== undefined);
  if (first((s) => s.sandbox?.enabled) !== true) return 'Claude Code’s managed settings turn its sandbox off on my machine.';
  const resolve = (base: string, rule: string) => (rule === '~' || rule.startsWith('~/') ? path.join(home, rule.slice(1)) : path.resolve(base, rule));
  const rules = settings.flatMap(({ base, json }) => [
    ...(json.sandbox?.filesystem?.denyRead ?? []).map((rule) => ({ dir: resolve(base, rule), deny: true })),
    ...(json.sandbox?.filesystem?.allowRead ?? []).map((rule) => ({ dir: resolve(base, rule), deny: false })),
  ]);
  const outsideBlocked = first((s) => s.permissions?.blockReadsOutsideWorkingDirectories) === true;
  for (const secret of secrets) {
    const rule = rules.filter((r) => within(secret, r.dir)).sort((a, b) => b.dir.length - a.dir.length || Number(b.deny) - Number(a.deny))[0];
    if (rule ? !rule.deny : !(outsideBlocked && !within(secret, projectDir))) {
      return `My sandboxed shell could read ${secret}, as Claude Code’s managed settings allow.`;
    }
  }
  if (first((s) => s.sandbox?.failIfUnavailable) !== true) return 'Claude Code’s managed settings would let my shell run unsandboxed if its sandbox failed to start.';
  if (first((s) => s.sandbox?.allowUnsandboxedCommands) !== false || settings.some((s) => s.json.sandbox?.excludedCommands?.length)) return 'Claude Code’s managed settings let my shell run commands outside its sandbox.';
}
