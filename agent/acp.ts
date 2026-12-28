import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { readQuestions } from '../shared/e2ee.ts';
import { HARNESS_WARNING, LIMITS, type PermissionMode, type SessionAboutDTO, type SessionEventDTO } from '../shared/types.ts';
import type { AcpAgent } from './acp-agents.ts';
import { listenForAnswers, NoForm, noForm, replyOf, SOCKET_FOLDER } from './answer.ts';
import { strings } from './drafts.ts';
import { writeState, writeStateSync } from './pluginFiles.ts';
import { CANCELLED, cutStep, diffOf, doingOf, inputLines, isCredential, isSlashCommand, olderThan, planLine, questionText, REMINDERS, SANDBOX, secretDirs, shownPath, strayed, type Ask, type Harness, type Turn, type UsageNote } from './harness.ts';
import { Peer, RpcError } from './rpc.ts';
import { hold, IDLE_MS, Quiet, watchdog } from './runner.ts';
import { judge, shellPaths, toolName, type Action, type Verdict } from './rulebook.ts';
import { SessionTotals, turnNote } from './spend.ts';
import { named, selfFiles, walled } from './wall.ts';

const exec = promisify(execFile);

export const TIMING = {
  keep: 10 * 60_000,
  idle: IDLE_MS,
  start: 60_000,
  grace: 15_000,
  stop: 5_000,
  list: 10_000,
};

const running = new Set<ChildProcess>();
/** The settings folders that a running bot holds. */
const homes = new Set<string>();
process.on('exit', () => running.forEach((child) => child.kill()));

const stopped = (signal: AbortSignal) =>
  new Error(signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError' ? 'the turn timed out.' : CANCELLED);

const ended = (promise: Promise<unknown>, ms: number) =>
  new Promise<boolean>((resolve) => {
    const timer = setTimeout(resolve, ms, false);
    promise.then(() => resolve(true), () => resolve(true)).finally(() => clearTimeout(timer));
  });

interface ToolCall {
  name?: string;
  title?: string;
  kind?: Action['kind'];
  locations?: { path: string }[];
  content?: { type?: string; path?: string }[];
  rawInput?: Record<string, unknown>;
}

const recordOf = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined);

// Antigravity dispatches lazy MCP tools via `call_mcp_tool` with kind `execute` and ServerName/ToolName in rawInput.
function lazyOf({ name, rawInput }: ToolCall) {
  const { ServerName: server, ToolName: tool, Arguments: input } = recordOf(rawInput) ?? {};
  return name === 'call_mcp_tool' && typeof server === 'string' && typeof tool === 'string' ? { server, tool, input } : undefined;
}

function actionOf(call: ToolCall, cwd: string): Action {
  const input = recordOf(call.rawInput) ?? {};
  const locations = Array.isArray(call.locations) ? call.locations : [];
  const content = Array.isArray(call.content) ? call.content : [];
  const named = [input.path, input.file_path, input.filePath, ...(Array.isArray(input.paths) ? input.paths : [])];
  const raw = [
    ...locations.map((l) => (l && typeof l === 'object' ? l.path : undefined)),
    ...content.map((c) => (c && typeof c === 'object' ? c.path : undefined)),
    ...named,
  ].filter((p): p is string => typeof p === 'string' && p.length > 0);
  const fromShell = typeof input.command === 'string' ? shellPaths(input.command, cwd) : [];
  const lazy = lazyOf(call);
  return {
    tool: lazy ? `mcp__${lazy.server}__${lazy.tool}` : (typeof call.name === 'string' ? call.name : typeof call.title === 'string' ? call.title : undefined),
    kind: lazy ? 'other' : (call.kind ?? 'other'),
    paths: [...raw.map((p) => path.resolve(cwd, p)), ...fromShell],
  };
}

const UNSENT = 'WebChat cannot show what this call sends. An allow holds for this call alone.';
// Hermes 1.0.6 masks secrets and shortens a tool's input itself, in the text it sends as the command.
const PARTIAL = /\*\*\*|\[REDACTED|(?:\.\.\. \[arguments truncated\]|… \(\d+ chars\))$/;
// What Hermes sends as the command for a job, a plugin's rule, a protected file, the desktop or a spend limit. It leaves out some or all of the input.
// Only its description names a machine, as `[machine: …]`. A command that starts like that only looks like it.
const WORDED = /^(?:<|\W*machine\s*:|computer_use: |MCP tool '.*' on server )/i;
// Fields that change nothing of what a command does. Antigravity 1.6.1 also sends `BypassSandbox`, and older ones `Cwd`, which do.
const USUAL = ['command', 'CommandLine', 'description', 'toolSummary', 'WaitMsBeforeAsync', 'NotificationTimeoutSeconds'];

function cardOf(call: ToolCall, { tool = '', kind, paths }: Action): Pick<Ask, 'detail' | 'once'> {
  const input = recordOf(call.rawInput);
  // Hermes names a command `command`, and Antigravity `CommandLine`.
  const [command, second] = kind === 'execute' ? [input?.command, input?.CommandLine].filter((c): c is string => typeof c === 'string' && !!c) : [];
  if (command && !second && Object.keys(input!).every((key) => USUAL.includes(key))) {
    const about = typeof input!.description === 'string' ? input!.description : '';
    if (WORDED.test(command)) return { detail: [command, about, UNSENT].filter(Boolean).join('\n'), once: true };
    // Hermes names another machine only here.
    const machine = /^\[machine: .*?\]/.exec(about)?.[0];
    return { detail: [machine, command].filter(Boolean).join('\n'), ...(PARTIAL.test(command) && { once: true }) };
  }
  const lazy = lazyOf(call);
  const title = lazy ? `MCP server ${lazy.server}: ${lazy.tool}` : typeof call.title === 'string' && call.title ? call.title : tool;
  const files = ['edit', 'delete', 'move'].includes(kind) ? [...new Set(paths)] : [];
  const given = lazy ? recordOf(lazy.input) : input;
  const sent = kind === 'edit' && files.length ? '' : given && inputLines(given);
  return { detail: [title, ...files.filter((file) => !title.endsWith(` ${file}`)), sent ?? UNSENT].filter(Boolean).join('\n'), ...(sent === undefined && { once: true }) };
}

type Choice = { title: string };
interface Elicitation {
  message?: string;
  requestedSchema?: { properties?: Record<string, { title?: string; oneOf?: Choice[]; items?: { anyOf?: Choice[] } }> };
}

type OptionValue = { value?: unknown; name?: string };
type OptionGroup = { group?: string; name?: string; options?: OptionValue[] };
type ConfigOption = { id?: string; category?: string; currentValue?: unknown; options?: (OptionValue | OptionGroup)[] };
type Update = {
  sessionUpdate?: string;
  messageId?: string;
  toolCallId?: string;
  name?: string;
  kind?: Action['kind'];
  title?: string;
  status?: string;
  locations?: { path: string }[];
  content?: { text?: string } | { type?: string; path?: string; oldText?: string | null; newText?: string; content?: { text?: string } }[];
  entries?: { content?: string; status?: string }[];
  used?: number;
  size?: number;
  cost?: { amount?: unknown; currency?: unknown } | null;
  configOptions?: ConfigOption[];
  availableCommands?: { name?: string }[];
};

const flatOptions = (option?: ConfigOption): OptionValue[] =>
  (Array.isArray(option?.options) ? option.options : []).flatMap((entry) =>
    entry && typeof entry === 'object' && Array.isArray((entry as OptionGroup).options)
      ? (entry as OptionGroup).options!.filter((o): o is OptionValue => !!o && typeof o === 'object')
      : entry && typeof entry === 'object'
        ? [entry as OptionValue]
        : [],
  );

const modelOf = (options?: ConfigOption[]) => {
  const value = Array.isArray(options) ? options.find((o) => o?.category === 'model')?.currentValue : undefined;
  return typeof value === 'string' ? value : undefined;
};

const modeOf = (options?: ConfigOption[]) => {
  const option = Array.isArray(options) ? options.find((o) => o?.category === 'mode') : undefined;
  const name = flatOptions(option).find((o) => o.value === option?.currentValue)?.name;
  return typeof name === 'string' ? name : undefined;
};

const valuesOf = (options: ConfigOption[] | undefined, category: string) =>
  strings(flatOptions(Array.isArray(options) ? options.find((o) => o?.category === category) : undefined).map((o) => o.value));

const putFirst = (models: string[], preferred?: string) =>
  preferred && models.includes(preferred) ? [preferred, ...models.filter((m) => m !== preferred)] : models;

// ACP lists the thinking levels of the session's current model only.
const levelsOf = (options?: ConfigOption[]): Record<string, string[]> => {
  const [model, levels] = [modelOf(options), valuesOf(options, 'thought_level')];
  return { '': levels, ...(model && { [model]: levels }) };
};

const modeValue = (mode: PermissionMode) => mode.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

const configAbout = (options?: ConfigOption[]): SessionAboutDTO => {
  const [model, mode] = [modelOf(options), modeOf(options)];
  return { ...(model && { model }), ...(mode && { mode }) };
};

export function acpAbout(update: Update): SessionAboutDTO | undefined {
  if (update.sessionUpdate === 'usage_update') {
    const context = Number.isInteger(update.used) ? update.used : undefined;
    const window = Number.isInteger(update.size) && update.size! > 0 ? update.size : undefined;
    const usage: SessionAboutDTO = { ...(context !== undefined && { context }), ...(window !== undefined && { window }) };
    return Object.keys(usage).length ? usage : undefined;
  }
  const config = update.sessionUpdate === 'config_option_update' ? configAbout(update.configOptions) : {};
  if (Object.keys(config).length) return config;
  if (update.sessionUpdate === 'available_commands_update' && Array.isArray(update.availableCommands)) return { commands: update.availableCommands.map((c) => c?.name).filter((n): n is string => typeof n === 'string') };
}

const STEPS: Partial<Record<Action['kind'], SessionEventDTO['kind']>> = { read: 'read', search: 'search', execute: 'command', edit: 'edit', delete: 'edit', move: 'edit', fetch: 'tool', other: 'tool' };
// Antigravity puts this before a command's output.
const EXITED = /^(?:Duration: .+\n)?(?:Command exited with code 0\.\n|(Command exited with code \d+\.\n))\n(?:Command output:\n)?/;

const textOf = (content: Update['content']) =>
  (Array.isArray(content) ? content : [])
    .map((c) => (typeof c?.content?.text === 'string' ? c.content.text : ''))
    .join('\n')
    .trim();

export function acpSteps(update: Update, cwd: string, open: Map<string, SessionEventDTO>, asks?: string): SessionEventDTO[] {
  const at = Date.now();
  if (update.sessionUpdate === 'plan' && Array.isArray(update.entries)) {
    return [
      cutStep({
        kind: 'plan',
        title: 'Plan',
        detail: update.entries
          .filter((e): e is { content?: string; status?: string } => !!e && typeof e === 'object')
          .map((e) => planLine(e.status, typeof e.content === 'string' ? e.content : ''))
          .join('\n'),
        at,
      }),
    ];
  }
  if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return [];
  const where = Array.isArray(update.locations) && update.locations[0] && typeof update.locations[0] === 'object' && typeof update.locations[0].path === 'string' ? update.locations[0].path : undefined;
  const titleText = typeof update.title === 'string' ? update.title : '';
  const id = update.toolCallId ?? '';
  if (update.sessionUpdate === 'tool_call') {
    const kind = STEPS[update.name === 'call_mcp_tool' ? 'other' : (update.kind ?? 'other')];
    if (kind && !titleText.endsWith('submit_answer') && (!asks || update.name !== asks) && !(kind === 'read' && where && /[\\/]mcp[\\/]webchat[\\/](?:(?:submit_answer|send_image)\.json|instructions\.md)$/.test(where))) {
      // Hermes cuts the command in its title and starts the call's text with the whole one.
      const command = kind === 'command' && /^\$ ([^]+)/.exec(textOf(update.content))?.[1];
      const title = command || (where && (kind === 'read' || kind === 'edit' || !titleText) ? shownPath(cwd, where) : titleText);
      if (title) {
        const step = cutStep({ kind, title, at });
        if (kind !== 'command' && kind !== 'edit') return [step];
        open.set(id, step);
      }
    }
  }
  if (update.status !== 'completed' && update.status !== 'failed') return [];
  const held = open.get(id);
  open.delete(id);
  if (held?.kind === 'command') return [cutStep({ ...held, detail: textOf(update.content).replace(EXITED, '$1') || update.status })];
  if (update.status === 'failed') return [];
  const diffs = (Array.isArray(update.content) ? update.content : [])
    .filter((c): c is { type: 'diff'; path: string; oldText?: string | null; newText?: string } => !!c && typeof c === 'object' && c.type === 'diff' && typeof c.path === 'string')
    .map((c) => cutStep({ kind: 'edit', title: shownPath(cwd, c.path), detail: diffOf(typeof c.oldText === 'string' ? c.oldText : '', typeof c.newText === 'string' ? c.newText : ''), at }));
  if (diffs.length) return diffs;
  const title = where ? shownPath(cwd, where) : (held?.title ?? titleText);
  return title && (held || STEPS[update.kind ?? 'other'] === 'edit') ? [cutStep({ kind: 'edit', title, at })] : [];
}

const quoted = (words: string[]) => words.map((word) => `'${word.replaceAll("'", "'\\''")}'`).join(' ');

const WORDS: Partial<Record<Action['kind'], string>> = { read: 'Reading', edit: 'Editing', delete: 'Deleting', move: 'Moving', search: 'Searching', fetch: 'Reading the web', execute: 'Running a command' };

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
};

interface Listed {
  version?: unknown;
  models: string[];
  efforts: Record<string, string[]>;
}

const readListed = (file: string): Listed => {
  const { version, models, efforts } = Object(readJson(file)) as Record<string, unknown>;
  return { version, models: strings(models), efforts: Object.fromEntries(Object.entries(Object(efforts)).map(([model, levels]) => [model, strings(levels)])) };
};

interface Live {
  child: ChildProcess;
  peer: Peer;
  listener: Awaited<ReturnType<typeof listenForAnswers>>;
  exited: Promise<string>;
  gone: Promise<never>;
  acp: string;
  cwd: string;
  also: string;
  own: boolean;
  bot?: Turn['bot'];
  timer?: NodeJS.Timeout;
  closing?: Promise<void>;
  touch?: () => void;
  turn?: { progress?: (sentence: string) => void; events?: Turn['events']; about?: Turn['about']; text?: Turn['text']; ask?: Turn['ask']; cwd: string; also: string[]; own?: boolean; done: boolean; tries: string[][]; said?: boolean; writing?: { message?: string; thinking: boolean; text: string }; open: Map<string, SessionEventDTO>; doing?: string; denied?: string; calls: Map<string, Update>; fail?: (error: Error) => void; over: () => void; ended: Promise<void> };
  about: SessionAboutDTO;
  options?: ConfigOption[];
  sessionCost?: number;
  countedCost?: number;
}

const tell = (turn: NonNullable<Live['turn']>) => {
  const doing = doingOf(turn.open);
  if (doing !== turn.doing) turn.about?.({ doing: (turn.doing = doing) });
};

const holdLive = (live: Live, on: boolean) => {
  hold(live.child, on);
  const stderr = live.child.stderr as unknown as { ref?(): void; unref?(): void } | null;
  if (on) stderr?.ref?.();
  else stderr?.unref?.();
  live.listener.hold(on);
};

export interface AcpOptions {
  agent: AcpAgent;
  program: string;
  self: string[];
  dataDir: string;
  timing?: Partial<typeof TIMING>;
}

export function acpHarness({ agent, program, self, dataDir, timing }: AcpOptions): Harness {
  const time = { ...TIMING, ...timing };
  const { name } = agent;
  const file = path.join(dataDir, `acp-${agent.id}.json`);
  const optionsFile = path.join(dataDir, `acp-${agent.id}-options.json`);
  const totals = new SessionTotals<number>(path.join(dataDir, `acp-${agent.id}-costs.json`));
  let hear: ((note: UsageNote) => void) | undefined;
  const lives = new Map<string, Live>();
  const busy = new Set<string>();
  const opening = new Map<string, { promise: Promise<Live>; stop: () => void }>();
  let listed = readListed(optionsFile);
  let fromSession = false;
  let asked: string | undefined;
  let listing: Promise<void> | undefined;
  const save = (next: Listed) => {
    listed = next;
    mkdirSync(dataDir, { recursive: true });
    writeStateSync(optionsFile, JSON.stringify(listed));
  };
  const see = (options?: ConfigOption[], fresh = false) => {
    if (!options) return;
    fromSession = true;
    const found = valuesOf(options, 'model');
    const kept = listed.models[0];
    const preferred = !fresh && kept && found.includes(kept) ? kept : modelOf(options);
    save({ ...listed, models: putFirst(found, preferred), efforts: { ...listed.efforts, ...levelsOf(options) } });
  };
  const sessions = (): Record<string, string> => {
    const parsed = readJson(file);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  };
  let version: Promise<string | undefined> | undefined;
  const versionOf = () => (version ??= exec(program, agent.version ?? ['--version'], { timeout: 10_000 }).then((r) => /\d+(\.\d+)+[\w.-]*/.exec(r.stdout)?.[0], () => undefined));

  const environment = (own?: boolean) =>
    own
      ? process.env
      : {
          ...Object.fromEntries(Object.entries(process.env).filter((entry) => !isCredential(entry) || agent.login?.includes(entry[0]))),
          ...agent.isolation?.env,
        };

  function close(live: Live) {
    return (live.closing ??= (async () => {
      clearTimeout(live.timer);
      live.timer = undefined;
      try {
        live.child.stdin?.end();
        if (!(await ended(live.exited, time.stop))) {
          live.child.kill('SIGTERM');
          if (!(await ended(live.exited, Math.min(time.stop, 1000)))) live.child.kill('SIGKILL');
        }
      } finally {
        for (const [session, other] of lives) if (other === live) lives.delete(session);
        await live.listener.close().catch(() => undefined);
      }
    })());
  }

  async function permission(live: Live, params?: { toolCall?: ToolCall; options?: { optionId: string; kind: string }[] }) {
    const cancelled = { outcome: { outcome: 'cancelled' } };
    const { turn } = live;
    const call = params?.toolCall;
    if (!turn || turn.done || !call || typeof call !== 'object') return cancelled;
    try {
      const action = actionOf(call, turn.cwd);
      const name = toolName(action.tool);
      // A server of the owner's own can have a `send_image` too, and an agent may name a tool without its server.
      const ours = (name === 'submit_answer' || (action.tool !== name && live.listener.tools.some((tool) => tool.name === name))) && (action.kind === 'other' || action.kind === 'think');
      const decide = (): Verdict => {
        if (ours) return { allow: true };
        if (live.bot) return { allow: false, why: 'This bot was not given that tool.' };
        if (turn.own) return { allow: false, ask: true, why: 'I could not ask my owner about it in this run.' };
        return judge(action, { folders: [turn.cwd, ...turn.also], secrets: secretDirs(dataDir), tools: [] });
      };
      const verdict = decide();
      let allow = verdict.allow;
      if (!verdict.allow) {
        let askedOwner = false;
        let denyMessage = '';
        if (verdict.ask && turn.ask) {
          askedOwner = true;
          const reply = await Promise.race([turn.ask({ ...action, ...cardOf(call, action) }).catch(turn.fail!), turn.ended]);
          if (!reply) return cancelled;
          allow = reply.allow;
          if (!reply.allow) denyMessage = reply.message;
        }
        if (!allow) turn.denied = askedOwner ? denyMessage || 'My owner denied it.' : verdict.why;
      }
      const options = Array.isArray(params.options) ? params.options : [];
      const option = options.find((o) => o && o.kind === (allow ? 'allow_once' : 'reject_once'));
      return option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : cancelled;
    } catch {
      return cancelled;
    }
  }

  async function question({ turn }: Live, { message = '', requestedSchema }: Elicitation) {
    if (!turn?.ask || turn.done) return { action: 'decline' };
    const properties = requestedSchema?.properties ?? {};
    // Antigravity 1.6.2 names a question's choices `q1` and the user's own words `q1_other`, and tells its model both in one line, joined with commas.
    const ids = Object.keys(properties).filter((id) => !id.endsWith('_other'));
    const given = ids.map((id) => {
      const { title = '', oneOf, items } = properties[id]!;
      return { header: '', question: title, options: (oneOf ?? items?.anyOf ?? []).map((choice) => ({ label: choice.title, description: '' })), ...(items && { multi: true as const }) };
    });
    const detail = questionText(given) || message;
    const questions = detail.length <= LIMITS.messageLength && ids.every((id) => `${id}_other` in properties) ? readQuestions(given) : undefined;
    const asked = turn.ask({ tool: agent.asks, kind: 'other', paths: [], detail, ...(questions ? { questions } : { unshown: true }) });
    const reply = await Promise.race([asked.catch(turn.fail!), turn.ended]);
    if (!reply) return { action: 'cancel' };
    return reply.allow ? { action: 'accept', content: Object.fromEntries(ids.map((id, i) => [`${id}_other`, reply.answers![i]])) } : { action: 'decline' };
  }

  function onRequest(live: Live, method: string, params: any) {
    if (method === 'session/request_permission') return permission(live, params);
    if (method === 'elicitation/create' && live.own && agent.asks) return question(live, params);
    return Promise.reject(new RpcError(-32601, `${method} is not offered.`));
  }

  function count(live: Live, { session, quiet }: Turn, since: number, failed: boolean) {
    const { sessionCost: cost, countedCost: counted } = live;
    const usd = cost === undefined || counted === undefined ? undefined : cost >= counted ? cost - counted : cost;
    live.countedCost = cost ?? counted;
    if (cost !== undefined && !live.bot) totals.keep([[session, cost]]);
    if (!failed || usd) hear?.(turnNote(since, [{ model: live.about.model ?? '', ...(usd !== undefined && { usd }) }], quiet));
  }

  function onNote(live: Live, method: string, params?: { update?: Update }) {
    const { turn } = live;
    const update = params?.update;
    if (method !== 'session/update' || !update || typeof update !== 'object') return;
    if (update.sessionUpdate === 'config_option_update' && Array.isArray(update.configOptions)) {
      live.options = update.configOptions;
      see(update.configOptions);
    }
    if (update.sessionUpdate === 'usage_update' && update.cost?.currency === 'USD' && typeof update.cost.amount === 'number') live.sessionCost = update.cost.amount;
    const more = acpAbout(update);
    if (more) {
      live.about = { ...live.about, ...more };
      turn?.about?.(more);
    }
    if (!turn || turn.done) return;
    if (live.bot && update.toolCallId) {
      const call = { ...turn.calls.get(update.toolCallId), ...update };
      turn.calls.set(update.toolCallId, call);
      const { tool, kind } = actionOf(call as ToolCall, turn.cwd);
      const given = kind === 'other' || kind === 'think' || tool === 'call_mcp_tool' || (live.bot.web && tool?.startsWith(agent.bot!.search));
      if (call.status === 'completed' && !given) turn.fail?.(strayed(name, String(call.title ?? tool ?? kind)));
    }
    if (turn.events) {
      for (const step of acpSteps(update, turn.cwd, turn.open, agent.asks)) turn.events(step);
      tell(turn);
    }
    const thinking = update.sessionUpdate === 'agent_thought_chunk';
    const chunk = ((update.sessionUpdate === 'agent_message_chunk' || thinking) && !Array.isArray(update.content) && typeof update.content?.text === 'string' && update.content.text) || '';
    if (update.sessionUpdate === 'agent_message_chunk' && chunk) {
      const texts = turn.tries.at(-1)!;
      if (turn.said) texts.push(chunk);
      else texts[texts.length - 1] += chunk;
      turn.said = false;
    }
    if (update.sessionUpdate === 'tool_call') {
      turn.said = true;
      if (turn.writing?.thinking) turn.text?.('', false);
      turn.writing = undefined;
    }
    if (chunk && turn.text) {
      if (!turn.writing || turn.writing.message !== update.messageId || turn.writing.thinking !== thinking) turn.writing = { message: update.messageId, thinking, text: '' };
      turn.writing.text += chunk;
      turn.text(turn.writing.text, thinking);
    }
    const word = update.kind && WORDS[update.kind];
    if (update.sessionUpdate === 'tool_call' && word) {
      // Hermes reports the path its tool was given, which may be relative to the working folder.
      const loc = Array.isArray(update.locations) && update.locations[0] && typeof update.locations[0] === 'object' ? update.locations[0].path : undefined;
      const where = typeof loc === 'string' ? path.relative(turn.cwd, path.resolve(turn.cwd, loc)) : undefined;
      turn.progress?.(where ? `${word} ${where}` : word);
    }
  }

  /** Starts the agent for a bot: with settings written anew in a folder of its own, behind the wall. */
  async function startBot({ web }: NonNullable<Turn['bot']>) {
    const bot = agent.bot!;
    const old = olderThan(name, await versionOf(), bot.min);
    if (old) throw new Error(old);
    const base = path.join(dataDir, `${agent.id}-bot${web ? '-web' : ''}`);
    let [home, n] = [base, 1];
    while (homes.has(home)) home = `${base}-${++n}`;
    homes.add(home);
    const fill = (text: string) => text.replaceAll('{data}', home);
    // In the desktop app this program is the app's Electron, which only that variable runs as Node (D-224).
    const gate = `${process.versions.electron ? 'ELECTRON_RUN_AS_NODE=1 ' : ''}${quoted([...self, 'gate', ...(web ? ['web'] : [])])}`;
    // A program that lasts keeps the wall of the home's first bot, so every bot of a home works in one folder.
    const [tmp, work] = [path.join(home, 'tmp'), path.join(home, 'work')];
    try {
      if (!bot.lasts) await fs.rm(home, { recursive: true, force: true });
      for (const dir of [home, tmp, work]) await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      const { files, program: own = program, reads = [] } = await bot.prepare({ program, gate, web });
      for (const [name, text] of Object.entries(files)) {
        await fs.mkdir(path.dirname(path.join(home, name)), { recursive: true });
        await writeState(path.join(home, name), text);
      }
      const [command, args] = await walled(own, [...agent.args, ...bot.args.map(fill)], {
        reads: [...selfFiles(), ...reads],
        writes: [home],
        sockets: named(os.tmpdir(), `${SOCKET_FOLDER}[^/]+`),
      });
      const env = Object.fromEntries(Object.entries(bot.env).map(([key, value]) => [key, fill(value)]));
      return { work, child: spawn(command, args, { cwd: work, env: { ...environment(), ...env, TMPDIR: tmp }, stdio: ['pipe', 'pipe', 'pipe'] }).on('close', () => homes.delete(home)) };
    } catch (error) {
      homes.delete(home);
      throw error;
    }
  }

  async function open(t: Turn, signal: AbortSignal): Promise<Live> {
    if (signal.aborted) throw stopped(signal);
    const listener = await listenForAnswers(t.schema, t.bot);
    if (signal.aborted) {
      await listener.close();
      throw stopped(signal);
    }
    const startChild = () => {
      const home = path.join(dataDir, agent.id);
      const isolation = t.own ? [] : (agent.isolation?.args ?? []).map((arg) => arg.replaceAll('{data}', home));
      if (isolation.some((arg) => arg.includes(home))) mkdirSync(home, { recursive: true });
      const folders = (t.also ?? []).flatMap((dir) => [agent.addDir!, dir]);
      return spawn(program, [...agent.args, ...isolation, ...folders], { cwd: t.cwd, env: { ...environment(t.own), WEBCHAT_SESSION: t.session }, stdio: ['pipe', 'pipe', 'pipe'] });
    };
    let started: { child: ReturnType<typeof startChild>; work: string };
    try {
      started = t.bot ? await startBot(t.bot) : { child: startChild(), work: t.cwd };
    } catch (error) {
      await listener.close().catch(() => undefined);
      throw error;
    }
    const { child, work } = started;
    running.add(child);
    let stderr = '';
    child.stderr.on('data', (data: Buffer) => (stderr = (stderr + data).slice(-2000))).on('error', () => undefined);
    const exited = new Promise<string>((resolve) => {
      child.on('error', (error) => {
        running.delete(child);
        resolve(`${name} did not start: ${error.message}`);
      });
      child.on('close', (code, sig) => {
        running.delete(child);
        const how = code !== null ? `code ${code}` : `signal ${sig ?? 'unknown'}`;
        resolve(`${name} exited with ${how}${stderr.trim() ? `: ${stderr.trim().slice(-300)}` : ''}.`);
      });
    });
    const gone = exited.then((why) => {
      throw new Error(why);
    });
    gone.catch(() => undefined);
    const peer = new Peer({ input: child.stdout, output: child.stdin, handle: (method, params) => onRequest(live, method, params), notified: (method, params) => onNote(live, method, params) });
    exited.then((why) => {
      peer.fail(new Error(why));
      void close(live);
    });
    const live: Live = { child, peer, listener, exited, gone, acp: '', cwd: t.cwd, also: JSON.stringify(t.also ?? []), own: !!t.own, bot: t.bot, about: {} };
    child.stdout.on('data', () => live.touch?.());
    let startTimer: NodeJS.Timeout | undefined;
    const start = new Promise<never>((_, reject) => {
      startTimer = setTimeout(reject, time.start, new Error(`${name} did not start in ACP mode. Check that "${path.basename(program)} ${agent.args.join(' ')}" runs on its own.`)).unref();
    });
    start.catch(() => undefined);
    let onAbort!: () => void;
    const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', (onAbort = () => reject(stopped(signal))), { once: true }));
    aborted.catch(() => undefined);
    try {
      if (signal.aborted) throw stopped(signal);
      await Promise.race([setup(live, t, work), gone, start, aborted]);
    } catch (error) {
      await close(live);
      throw error;
    } finally {
      clearTimeout(startTimer);
      signal.removeEventListener('abort', onAbort);
    }
    return live;
  }

  async function initialize(peer: Peer, asks = false) {
    const init = await peer.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, ...(asks && { elicitation: { form: {} } }) },
      clientInfo: { name: 'webchat', title: 'WebChat agent', version: pkg.version },
    });
    if (init.protocolVersion !== 1) throw new Error(`${name} speaks ACP version ${init.protocolVersion}, and I speak 1.`);
    return init;
  }

  async function list({ args, env }: NonNullable<AcpAgent['listing']>, version?: string) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-models-'));
    const [cwd, settings] = [path.join(dir, 'work'), path.join(dir, 'settings')];
    mkdirSync(cwd);
    mkdirSync(settings);
    const child = spawn(program, [...agent.args, ...args.map((arg) => arg.replaceAll('{data}', settings))], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'], timeout: time.list, killSignal: 'SIGKILL' });
    running.add(child);
    const peer = new Peer({ input: child.stdout, output: child.stdin });
    const exited = new Promise((resolve) => child.on('error', resolve).on('exit', resolve)).then(() => {
      running.delete(child);
      peer.fail(new Error(`${name} ended before it listed its models.`));
    });
    try {
      await initialize(peer);
      const { sessionId, configOptions } = await peer.request<{ sessionId: string; configOptions?: ConfigOption[] }>('session/new', { cwd, mcpServers: [] });
      const found = putFirst(valuesOf(configOptions, 'model'), modelOf(configOptions));
      if (!found.length) return;
      const efforts = levelsOf(configOptions);
      const configId = configOptions!.find((o) => o?.category === 'model')!.id;
      for (const value of found.filter((m) => m !== modelOf(configOptions))) {
        const result = await peer.request<{ configOptions?: ConfigOption[] }>('session/set_config_option', { sessionId, configId, value });
        efforts[value] = valuesOf(result.configOptions, 'thought_level');
      }
      const models = fromSession ? listed.models : found;
      save({ version, models, efforts: { ...Object.fromEntries(models.map((m) => [m, []])), ...listed.efforts, ...efforts } });
    } finally {
      child.kill();
      await exited;
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  async function listOnce(version?: string) {
    const unknown = String(listed.models.filter((m) => !listed.efforts[m]));
    if (!agent.listing || (listed.version === version && !unknown)) return;
    if (asked !== unknown) {
      asked = unknown;
      listing = list(agent.listing, version).catch(() => undefined);
    }
    await listing;
  }

  async function setup(live: Live, { session, resume, bot }: Turn, cwd: string) {
    const init = await initialize(live.peer, live.own && !!agent.asks);
    const mcpServers = [{ name: 'webchat', command: self[0], args: [...self.slice(1), 'answer'], env: live.listener.env }];
    const stored = sessions()[session];
    let method = 'session/new';
    let params: object = { cwd, mcpServers };
    const can = init.agentCapabilities;
    const resumes = !!(can?.sessionCapabilities?.resume || can?.loadSession);
    let goesOn = resume === 'maybe' ? !!stored && resumes : resume;
    if (goesOn) {
      if (!stored) throw new Error('I no longer have that session.');
      if (!resumes) throw new Error(`${name} cannot resume a session.`);
      method = can.sessionCapabilities?.resume ? 'session/resume' : 'session/load';
      params = { sessionId: stored, cwd, mcpServers };
    }
    const open = async (): Promise<{ sessionId?: string; configOptions?: ConfigOption[] } | undefined> => {
      try {
        return await live.peer.request(method, params);
      } catch (error) {
        // -32000: it wants a sign-in.
        if (!(error instanceof RpcError && error.code === -32000)) throw error;
        const methodId = (init.authMethods as { id: string; type?: string }[] | undefined)?.find((m) => !m.type || m.type === 'agent')?.id;
        if (!methodId) throw new Error(`${name} needs you to sign in: run ${path.basename(program)} on your machine once.`);
        await live.peer.request('authenticate', { methodId });
        return live.peer.request(method, params);
      }
    };
    const result = await open().catch((error: unknown) => {
      if (resume !== 'maybe' || !goesOn || !(error instanceof RpcError)) throw error;
      [goesOn, method, params] = [false, 'session/new', { cwd, mcpServers }];
      return open();
    });
    live.acp = goesOn ? (result?.sessionId ?? stored) : (result?.sessionId ?? '');
    if (typeof live.acp !== 'string' || !live.acp) throw new Error(`${name} returned no session id.`);
    const options = Array.isArray(result?.configOptions) ? result.configOptions : undefined;
    live.options = options;
    see(options, !goesOn);
    live.about = { ...live.about, ...configAbout(options) };
    live.countedCost = goesOn ? (live.sessionCost ?? totals.get(session)) : 0;
    if (!goesOn && !bot) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeStateSync(file, JSON.stringify({ ...sessions(), [session]: live.acp }));
    }
  }

  async function configure(live: Live, t: Turn) {
    if (!t.own && !t.bot) return;
    if (t.signal.aborted) throw stopped(t.signal);
    const wanted: [string, string | undefined][] = [['model', t.model], ['thought_level', t.effort], ['mode', t.mode && modeValue(t.mode)]];
    let timer: NodeJS.Timeout | undefined;
    const timed = new Promise<never>((_, reject) => {
      timer = setTimeout(reject, time.start, new Error(`${name} did not answer a configuration request.`)).unref();
    });
    timed.catch(() => undefined);
    let onAbort!: () => void;
    const aborted = new Promise<never>((_, reject) => t.signal.addEventListener('abort', (onAbort = () => reject(stopped(t.signal))), { once: true }));
    aborted.catch(() => undefined);
    try {
      for (const [category, value] of wanted) {
        if (t.signal.aborted) throw stopped(t.signal);
        const option = live.options?.find((o) => o?.category === category);
        if (!value || !option?.id || option.currentValue === value || !valuesOf(live.options, category).includes(value)) continue;
        const result = await Promise.race([
          live.peer.request<{ configOptions?: ConfigOption[] }>('session/set_config_option', { sessionId: live.acp, configId: option.id, value }),
          live.gone,
          aborted,
          timed,
        ]);
        const next = Array.isArray(result?.configOptions) ? result.configOptions : undefined;
        live.options = next ?? live.options;
        see(next);
      }
      live.about = { ...live.about, ...configAbout(live.options) };
    } finally {
      clearTimeout(timer);
      t.signal.removeEventListener('abort', onAbort);
    }
  }

  const choosing = `To let your owner choose before you go on, call ${agent.asks} and wait, however long it takes. WebChat shows at most four questions in a call, each with two to four options, and skips the rest. A choice that can wait until your owner is back goes in the "options" of your answer, if it has them.`;
  const brief = ({ schema, own, ask }: Turn) =>
    `End this turn by calling the submit_answer tool of the webchat MCP server once, with an answer shaped like this JSON schema: ${JSON.stringify(schema)}. Write no answer as text.${own ? '' : ' Stay in the working folder and run no shell commands.'}${own && ask && agent.asks ? ` ${choosing}` : ''}\n\n`;

  async function converse(live: Live, t: Turn, turn: NonNullable<Live['turn']>) {
    let left = t.reminders ?? REMINDERS;
    const remind = () => {
      if (left <= 0) return false;
      left--;
      t.reminded?.();
      return true;
    };
    const answered = live.listener.ask(t.schema, remind, t.shot);
    let got: { value: unknown } | undefined;
    answered.then((value) => ((got = { value }), (turn.done = true), turn.over()), () => undefined);
    let dog!: ReturnType<typeof watchdog>;
    const stalled = new Promise<never>((_, reject) => {
      dog = watchdog(time.idle, t.quiet ?? new Quiet(), () => reject(new Error(`the agent printed nothing for ${Math.round(time.idle / 60_000)} minutes.`)));
      live.touch = dog.arm;
    });
    const broken = new Promise<never>((_, reject) => (turn.fail = reject));
    broken.catch(() => undefined);
    let onAbort!: () => void;
    const aborted = new Promise<never>((_, reject) => t.signal.addEventListener('abort', (onAbort = () => (turn.over(), reject(stopped(t.signal)))), { once: true }));
    stalled.catch(() => undefined);
    aborted.catch(() => undefined);
    try {
      let text = isSlashCommand(t.message) ? `${t.message}\n\n${brief(t).trimEnd()}` : brief(t) + t.message;
      for (;;) {
        if (t.signal.aborted) throw stopped(t.signal);
        const prompt = live.peer.request<{ stopReason?: string }>('session/prompt', { sessionId: live.acp, prompt: [{ type: 'text', text }] });
        prompt.catch(() => undefined);
        const result = await Promise.race([prompt, answered, live.gone, aborted, stalled, broken]);
        if (got) {
          if (!(await ended(prompt, time.grace))) {
            live.peer.notify('session/cancel', { sessionId: live.acp });
            if (!(await ended(prompt, time.stop))) await close(live);
          }
          return got.value;
        }
        const stop = (result as { stopReason?: string })?.stopReason;
        if (stop === 'end_turn' && remind()) {
          text = 'You ended your turn without calling submit_answer. Call it now with your answer.';
          turn.writing = undefined;
          turn.tries.push(['']);
          continue;
        }
        if (stop === 'cancelled') throw new Error(CANCELLED);
        const said = replyOf(turn.tries);
        const why = stop === 'end_turn' ? said.slice(-500) : `${name} stopped: ${stop}.`;
        const denied = turn.denied && `WebChat refused it: ${turn.denied}`;
        const message = [why || `${name} stopped without an answer.`, denied].filter(Boolean).join(' ');
        throw stop === 'end_turn' ? noForm(message, [said, denied].filter(Boolean).join('\n\n'), said) : new Error(message);
      }
    } finally {
      dog.stop();
      live.touch = undefined;
      t.signal.removeEventListener('abort', onAbort);
      live.listener.rest();
    }
  }

  return {
    name,
    asks: true,
    async refusal() {
      if (!program) return `I cannot find ${name} on this machine.`;
      const old = olderThan(name, await versionOf(), agent.min);
      if (old) return old;
    },
    async warning() {
      return SANDBOX.on ? HARNESS_WARNING[name] : undefined;
    },
    offers: () => {
      const { models } = listed;
      const efforts = Object.fromEntries(['', ...models].map((m) => [m, listed.efforts[m] ?? []]));
      return { knobs: ['own', ...(agent.attended ? ['attended'] : agent.bot ? ['bot'] : [])], ...(models.length && { models }), ...(Object.values(efforts).some((levels) => levels.length) && { efforts }) };
    },
    async found({ skipModels } = {}) {
      if (!program) return {};
      const version = await versionOf();
      if (!skipModels && !olderThan(name, version, agent.min)) await listOnce(version);
      return { path: program, version };
    },
    async apply() {},
    meter: (listener) => void (hear = listener),
    async turn(t) {
      if (t.signal.aborted) throw stopped(t.signal);
      const unsafe = !t.own && agent.refuseFiles?.find((file) => existsSync(path.join(t.cwd, file)));
      if (unsafe) throw new Error(`${name} would run the commands in ${unsafe} outside its sandbox, so I do not run it in a folder that has one. Remove it, or pick another coding agent.`);
      if (t.also?.length && !agent.addDir) throw new Error(`${name} can't see extra folders, and this turn needs ${t.also.length + 1}. Pick another coding agent.`);
      if (busy.has(t.session) || lives.get(t.session)?.turn) throw new Error('a turn of this session is running already.');
      busy.add(t.session);
      let existing = lives.get(t.session);
      try {
        const replace = existing && (existing.closing || !t.resume || existing.cwd !== t.cwd || existing.also !== JSON.stringify(t.also ?? []) || existing.own !== !!t.own);
        let live: Live;
        if (existing && !replace) {
          clearTimeout(existing.timer);
          existing.timer = undefined;
          live = existing;
        } else {
          const controller = new AbortController();
          const signal = AbortSignal.any([t.signal, controller.signal]);
          const pending = (async () => {
            if (existing) await close(existing);
            return open(t, signal);
          })();
          opening.set(t.session, { promise: pending, stop: () => controller.abort() });
          try {
            live = await pending;
          } finally {
            if (opening.get(t.session)?.promise === pending) opening.delete(t.session);
          }
          if (controller.signal.aborted) {
            await close(live);
            throw new Error(CANCELLED);
          }
          lives.set(t.session, live);
        }
        holdLive(live, true);
        let over!: () => void;
        const ended = new Promise<void>((resolve) => (over = resolve));
        const turn = (live.turn = { over, ended, progress: t.progress, events: t.events, about: t.about, text: t.text, ask: t.ask, cwd: t.cwd, also: t.also ?? [], own: t.own, done: false, tries: [['']], open: new Map(), calls: new Map() });
        const since = performance.now();
        let failed = false;
        try {
          await configure(live, t);
          t.about?.(live.about);
          return await converse(live, t, turn);
        } catch (error) {
          failed = !(error instanceof NoForm);
          live.peer.notify('session/cancel', { sessionId: live.acp });
          over();
          const answerWritten = new Promise(setImmediate);
          await answerWritten;
          await close(live);
          throw error;
        } finally {
          count(live, t, since, failed);
          if (t.events) {
            for (const step of turn.open.values()) if (step.kind === 'command') t.events(step);
            turn.open.clear();
            tell(turn);
          }
          live.turn = undefined;
          if (lives.get(t.session) === live && !live.closing) {
            holdLive(live, false);
            live.timer = setTimeout(() => void close(live), time.keep).unref();
          }
        }
      } finally {
        busy.delete(t.session);
      }
    },
    async end(session) {
      const match = (id: string) => !session || id === session;
      const closing = [...lives].filter(([id]) => match(id)).map(([, live]) => close(live));
      const starting = [...opening]
        .filter(([id]) => match(id))
        .map(([, entry]) => {
          entry.stop();
          return entry.promise.then((live) => close(live), () => undefined);
        });
      await Promise.all([...closing, ...starting]);
    },
  };
}
