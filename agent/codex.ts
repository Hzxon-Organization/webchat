import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual, promisify } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { readPlanLimits, readQuestions, readTerminalSessions } from '../shared/e2ee.ts';
import type { AgentQuestion, PlanLimits, SessionAboutDTO, SessionEventDTO, TokenCounts } from '../shared/types.ts';
import { fits, NoForm, noForm, wrongForm } from './answer.ts';
import { publishFolder } from './approve.ts';
import { CANCELLED, cutStep, doingOf, ForkRefused, inputLines, lost, partialReply, planLine, questionText, shownPath, strayed, type Ask, type Harness, type Turn, type UsageNote } from './harness.ts';
import { fitsCard } from './permits.ts';
import { readStateSync, writeStateSync } from './pluginFiles.ts';
import { Peer, RpcError } from './rpc.ts';
import { real, shellPaths } from './rulebook.ts';
import { hold, IDLE_MS, keep, Quiet, watchdog } from './runner.ts';
import { countOf, covers, minus, NONE, plus, sizeOf, SessionTotals, turnNote } from './spend.ts';
import { named, walled } from './wall.ts';

const exec = promisify(execFile);

export const CODEX_KEEP_MS = 10 * 60_000;

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; items?: Schema };

/**
 * The schema as OpenAI's strict structured output takes it: every property required, the optional
 * ones nullable, and no others.
 */
function strictSchema(schema: Schema): object {
  if (schema.type === 'array' && schema.items) return { ...schema, items: strictSchema(schema.items) };
  if (schema.type !== 'object' || !schema.properties) return schema;
  const required = new Set(schema.required);
  const properties = Object.entries(schema.properties).map(([name, s]) => [name, required.has(name) ? strictSchema(s) : { anyOf: [strictSchema(s), { type: 'null' }] }]);
  return { ...schema, properties: Object.fromEntries(properties), required: Object.keys(schema.properties), additionalProperties: false };
}

const TOML_KEY = /[\w-]+|"(?:[^"\\]|\\.)*"|'[^']*'/g;
const TOML_PATH = `(?:${TOML_KEY.source})(?:\\s*\\.\\s*(?:${TOML_KEY.source}))*`;
const TOML_HEADER = new RegExp(`^\\s*\\[\\[?\\s*(${TOML_PATH})\\s*\\]\\]?\\s*$`);
const TOML_PAIR = new RegExp(`^\\s*(${TOML_PATH})\\s*=(.*)$`);
const tomlKeys = (dotted: string) => [...dotted.matchAll(TOML_KEY)].map(([key]) => key.replace(/^(["'])([\s\S]*)\1$/, '$2'));

function inlineKeys(value: string) {
  const keys: string[] = [];
  let depth = 0;
  let next = false;
  for (const [token] of value.matchAll(new RegExp(`${TOML_KEY.source}|\\S`, 'g'))) {
    if (next) keys.push(...tomlKeys(token));
    next = false;
    if (token === '{' || token === '[') next = ++depth === 1 && token === '{';
    else if (token === '}' || token === ']') depth--;
    else if (token === ',') next = depth === 1;
  }
  return keys;
}

export function mcpServerNames(config: string) {
  const names = new Set<string>();
  let table: string[] = [];
  for (const raw of config.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, '""').split('\n')) {
    const line = raw.replace(/("(?:[^"\\]|\\.)*"|'[^']*')|#.*/g, (_, quoted?: string) => quoted ?? '');
    const header = TOML_HEADER.exec(line);
    const pair = TOML_PAIR.exec(line);
    if (header) table = tomlKeys(header[1]!);
    const key = header ? table : pair ? [...table, ...tomlKeys(pair[1]!)] : [];
    if (key[0] !== 'mcp_servers') continue;
    for (const name of key.length > 1 ? [key[1]!] : pair ? inlineKeys(pair[2]!) : []) names.add(name);
  }
  return [...names];
}

/**
 * `-c` overrides merge into the owner's config and never replace it, so each server is turned off by
 * name. The owner's execpolicy `.rules` cannot be turned off from app-server and keep applying.
 */
export const codexArgs = (servers: string[]) => [
  'app-server',
  '-c',
  'shell_environment_policy.inherit="core"',
  '-c',
  'features.hooks=false',
  ...servers.flatMap((name) => ['-c', `mcp_servers.${/^[\w-]+$/.test(name) ? name : JSON.stringify(name)}.enabled=false`]),
];

const BOT_SERVER = 'webchat_bot';
const BOT_TOKEN = 'WEBCHAT_BOT_TOKEN';
// Codex 0.180.0 calls no MCP server's tool without it.
const KEPT_FEATURE = 'code_mode_host';

/** A bot's Codex: its own tools are features, so all that are on go off, but for the patch tool, whose writes the read-only sandbox refuses. */
async function botArgs(program: string, servers: string[], cwd: string, { web }: NonNullable<Turn['bot']>, folder?: { url: string }) {
  const { stdout } = await exec(program, ['features', 'list'], { timeout: 10_000 });
  const on = [...stdout.matchAll(/^(\S+) +(.*?) +true *$/gm)].filter(([, name, stage]) => name !== KEPT_FEATURE && stage !== 'removed');
  const settings = {
    web_search: web ? '"cached"' : '"disabled"',
    // A model can bring subagents of its own, which no feature turns off.
    'agents.enabled': 'false',
    project_doc_max_bytes: '0',
    notify: '[]',
    'history.persistence': '"none"',
    sqlite_home: JSON.stringify(path.join(cwd, 'state')),
    ...(folder && { [`mcp_servers.${BOT_SERVER}`]: `{url="${folder.url}",bearer_token_env_var="${BOT_TOKEN}"}` }),
  };
  return [...codexArgs(servers), ...on.flatMap(([, name]) => ['--disable', name!]), ...Object.entries(settings).flatMap(([key, value]) => ['-c', `${key}=${value}`]), '--log-dir', path.join(cwd, 'log')];
}

const botWall = (home: string, cwd: string) => ({
  reads: ['config.toml', 'models_cache.json'].map((name) => path.join(home, name)),
  writes: [cwd],
  // Where Codex 0.180.0 locks and replaces its sign-in, and what it writes at each start.
  keeps: [named(home, '(auth\\.json|\\.auth-[^/]+|auth\\.json\\.lock|auth\\.lock|installation_id|tmp)')],
});

async function askOnce<T>(program: string, servers: string[], ask: (peer: Peer) => Promise<T>) {
  const child = spawn(program, codexArgs(servers), { stdio: ['pipe', 'pipe', 'ignore'] });
  const peer = new Peer({ input: child.stdout, output: child.stdin });
  const timer = setTimeout(() => child.kill(), 10_000);
  const fail = () => peer.fail(new Error('Codex ended before it answered.'));
  child.on('error', fail).on('close', fail);
  try {
    await peer.request('initialize', { clientInfo: { name: 'webchat', title: 'WebChat agent', version: pkg.version } });
    peer.notify('initialized');
    return await ask(peer);
  } finally {
    clearTimeout(timer);
    child.kill();
  }
}

interface Window {
  usedPercent: number;
  windowDurationMins?: number | null;
  resetsAt?: number | null;
}

interface RateLimits {
  limitId?: string | null;
  primary?: Window | null;
  secondary?: Window | null;
}

// Codex 0.180.0 also reports the quota of single models, each under a limit id of its own.
const ofPlan = (limits?: RateLimits | null) => ((limits?.limitId ?? 'codex') === 'codex' ? limits : undefined);

// Codex 0.150.0 refuses this request with params.
const readLimits = async (peer: Peer) => {
  const { rateLimits, rateLimitsByLimitId } = await peer.request<{ rateLimits?: RateLimits; rateLimitsByLimitId?: Record<string, RateLimits> | null }>('account/rateLimits/read');
  return ofPlan(rateLimits) ?? Object.values(rateLimitsByLimitId ?? {}).find(ofPlan);
};

/** `account/rateLimits/updated` names only what changed. */
function merged(held: RateLimits, said: RateLimits): RateLimits {
  const window = (old?: Window | null, next?: Window | null) => {
    const ends = next?.resetsAt ?? old?.resetsAt;
    return next ? { ...next, windowDurationMins: next.windowDurationMins ?? old?.windowDurationMins, resetsAt: next.resetsAt ?? (ends && ends * 1000 > Date.now() ? ends : undefined) } : old;
  };
  return { primary: window(held.primary, said.primary), secondary: window(held.secondary, said.secondary) };
}

const notReset = (window?: Window | null) => (window?.resetsAt && window.resetsAt * 1000 <= Date.now() ? undefined : window);

const LENGTHS = { session: 5 * 60, week: 7 * 24 * 60 };
const lengthsNoted = new Set<number>();

function windowOf(place: 'session' | 'week', minutes?: number | null) {
  if (!minutes) return place;
  const name = (['session', 'week'] as const).find((n) => Math.abs(minutes - LENGTHS[n]) <= LENGTHS[n] * 0.05);
  if (!name && !lengthsNoted.has(minutes)) {
    lengthsNoted.add(minutes);
    console.error(`Codex reports a limit over ${minutes} minutes, which is neither its session nor its week, so I do not show it (R-55).`);
  }
  return name;
}

function planOf({ primary, secondary }: RateLimits): PlanLimits | undefined {
  const windows = ([['week', secondary], ['session', primary]] as const).flatMap(([place, w]) => {
    const name = w && windowOf(place, w.windowDurationMins);
    return name ? [[name, w] as const] : [];
  });
  return readPlanLimits({
    limits: Object.fromEntries(windows.map(([name, w]) => [name, Math.min(100, Math.max(0, Math.round(w.usedPercent)))])),
    ends: Object.fromEntries(windows.map(([name, w]) => [name, w.resetsAt])),
  });
}

interface Spent {
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens?: number;
}

// Codex counts what came from the cache, and what went into it, as input too.
const tokensOf = (said: Spent = {}): TokenCounts => {
  const [cacheRead, cacheWrite] = [countOf(said.cachedInputTokens), countOf(said.cacheWriteInputTokens)];
  return { input: Math.max(0, countOf(said.inputTokens) - cacheRead - cacheWrite), output: countOf(said.outputTokens), cacheRead, cacheWrite };
};

async function look(program: string, servers: string[], limitsMs: number) {
  const { data, limits } = await askOnce(program, servers, async (peer) => {
    const list = peer.request<{ data: { model: string; hidden?: boolean; isDefault?: boolean; supportedReasoningEfforts?: { reasoningEffort: string }[] }[] }>('model/list', {});
    const read = Promise.race([readLimits(peer), sleep(limitsMs, undefined, { ref: false })]).catch(() => undefined);
    return { ...(await list), limits: await read };
  });
  const shown = data.filter((m) => !m.hidden);
  const efforts = (m: (typeof shown)[number]) => (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort);
  const fallback = shown.find((m) => m.isDefault);
  return { models: shown.map((m) => m.model), efforts: Object.fromEntries([...shown.map((m) => [m.model, efforts(m)]), ...(fallback ? [['', efforts(fallback)]] : [])]), limits };
}

/** A request that an older Codex may not know. */
const askCodex = <T>(peer: Peer, method: string, params: object) =>
  peer.request<T>(method, params).catch((error: unknown) => {
    if (!(error instanceof RpcError)) throw error;
  });

interface Hook {
  key: string;
  enabled: boolean;
  source: string;
  command?: string | null;
  currentHash: string;
}

const OPERATION = '[*] (Add File|Delete File|Update File|Environment ID):';
// Codex 0.180.0 runs a hook in the session's shell, which is PowerShell on Windows.
export const COUNT_PATCH =
  process.platform === 'win32'
    ? `@{systemMessage=[string][regex]::Matches([string]::Join(' ',@($input)),'${OPERATION}').Count}|ConvertTo-Json -Compress`
    : `LC_ALL=C /usr/bin/awk '{ n += gsub(/${OPERATION}/, "") } END { printf "{\\"systemMessage\\":\\"%d\\"}", n }'`;
// Codex 0.180.0 runs this hook just before it asks, with the whole patch as it will write it.
const PATCH_HOOK = `hooks.PermissionRequest=[{matcher="apply_patch",hooks=[{type="command",command=${JSON.stringify(COUNT_PATCH)}}]}]`;

/** Codex runs a hook only once its hash is trusted. */
async function trustCount(peer: Peer, cwd: string) {
  const listed = await askCodex<{ data: { hooks: Hook[] }[] }>(peer, 'hooks/list', { cwds: [cwd] });
  const ours = (listed?.data ?? []).flatMap((e) => e.hooks).filter((h) => h.source === 'sessionFlags' && h.command === COUNT_PATCH);
  return { 'hooks.state': Object.fromEntries(ours.map((h) => [h.key, { trusted_hash: h.currentHash }])) };
}

async function codexAbout(peer: Peer, threadId: string, cwd: string, own: boolean): Promise<SessionAboutDTO> {
  const [skills, hooks, mcp] = await Promise.all([
    askCodex<{ data: { skills: { enabled: boolean }[] }[] }>(peer, 'skills/list', { cwds: [cwd] }),
    own ? askCodex<{ data: { hooks: Hook[] }[] }>(peer, 'hooks/list', { threadId }) : { data: [] },
    askCodex<{ data: { name: string; runtimeStatus: string | null }[] }>(peer, 'mcpServerStatus/list', { threadId, detail: 'toolsAndAuthOnly' }),
  ]);
  const enabled = (lists?: { enabled: boolean }[][]) => lists && lists.flat().filter((x) => x.enabled).length;
  return {
    ...(skills && { skills: enabled(skills.data.map((e) => e.skills)) }),
    ...(hooks && { hooks: enabled(hooks.data.map((e) => e.hooks.filter((h) => h.source !== 'sessionFlags'))) }),
    ...(mcp && { mcp: mcp.data.filter((s) => s.runtimeStatus !== 'disabled').map((s) => s.name) }),
  };
}

const CODEX_MODES: Record<string, string> = { readOnly: 'Read Only', workspaceWrite: 'Default', dangerFullAccess: 'Full Access' };

interface Change {
  path: string;
  kind: { type: string; move_path?: string | null };
  diff: string;
}

interface Item {
  type?: string;
  id: string;
  startedAtMs?: number;
  text?: string;
  phase?: string;
  changes?: Change[];
  command?: string;
  aggregatedOutput?: string | null;
  status?: string;
  server?: string;
  tool?: string;
  arguments?: object | null;
  query?: string;
  summary?: string[];
  content?: string[];
}

const OTHER_TOOLS = ['collabAgentToolCall', 'dynamicToolCall', 'imageGeneration', 'imageView'];

/** The tool an ended item used that its bot was not given. */
const strayTool = ({ type, status, server, command, tool }: Item, web?: boolean) => {
  if (type === 'commandExecution') return status !== 'declined' && scriptOf(command ?? '');
  if (type === 'fileChange') return status === 'completed' && 'apply_patch';
  if (type === 'mcpToolCall') return server !== BOT_SERVER && `${tool} (${server})`;
  if (type === 'webSearch') return !web && 'web search';
  return OTHER_TOOLS.includes(type ?? '') && type;
};

/** Whether a file's text is what an update's diff leaves: each hunk's new lines where they belong. */
function follows(text: string, diff: string) {
  const lines = text.split(/(?<=\n)/);
  let [old, at, sign] = [0, 0, ' '];
  for (const line of diff.split('\n')) {
    // Codex 0.180.0 can write a wrong new line number in a hunk's header, so only the old one counts.
    const start = /^@@ -(\d+)/.exec(line)?.[1];
    if (start) {
      const from = Math.max(Number(start) - 1, 0);
      at += from - old;
      old = from;
    } else if (/^[ +-]/.test(line)) {
      sign = line[0]!;
      if (sign !== '+') old++;
      if (sign !== '-' && lines[at++] !== `${line.slice(1)}\n`) return false;
    }
  }
  // A hunk closes with a line that stays, unless it reaches the file's end.
  return sign === ' ' || !lines[at];
}

const PATCHED_BYTES = 10_000_000;
// Linux dates a write by its last clock tick, up to 10 ms back.
const TICK_MS = 10;

/** Whether a patch that Codex ended as failed or declined wrote this file of it: the item names them all. */
function wrote(cwd: string, { path: named, kind, diff }: Change, since = Infinity) {
  try {
    const gone = !lstatSync(path.resolve(cwd, named), { throwIfNoEntry: false });
    if (kind.type === 'delete' || (kind.move_path && !gone)) return gone;
    const file = path.resolve(cwd, kind.move_path ?? named);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > PATCHED_BYTES || stat.mtimeMs < since - TICK_MS) return false;
    const text = readFileSync(file, 'utf8');
    return kind.type === 'add' ? text === diff : diff !== '' && follows(text, diff);
  } catch {
    return false;
  }
}

const SHELL = /^\S*\b(?:ba|z)?sh -l?c /;
const QUOTED = /'([^']*)'?|"((?:\\[^]|[^"\\])*)"?/g;

// Codex joins the shell, its flag and the script into one line, each part quoted by Rust's shlex.
const scriptOf = (command: string) =>
  SHELL.test(command) ? command.replace(SHELL, '').replace(QUOTED, (_, single?: string, double?: string) => single ?? double!.replace(/\\([^])/g, '$1')) : command;

interface Field {
  type?: string;
  title?: string | null;
  description?: string | null;
  oneOf?: { const: string; title: string }[];
  enum?: string[];
  enumNames?: string[] | null;
}

interface Elicitation {
  serverName: string;
  mode: string;
  message: string;
  url?: string;
  requestedSchema?: { properties: Record<string, Field> };
  // Codex sends its own approval of a tool call as a form with no fields, and the call's input here.
  _meta?: { tool_params?: object } | null;
}

const YES_NO = [{ const: true, title: 'Yes' }, { const: false, title: 'No' }];
const choicesOf = (f: Field) => (f.type === 'boolean' ? YES_NO : (f.oneOf ?? f.enum?.map((value, i) => ({ const: value, title: f.enumNames?.[i] ?? value })) ?? []));

interface OwnQuestion extends Omit<AgentQuestion, 'options'> {
  id: string;
  isOther: boolean;
  isSecret: boolean;
  options: AgentQuestion['options'] | null;
}

interface Access {
  threadId: string;
  environmentId: string | null;
  reason: string | null;
  permissions: {
    network: { enabled: boolean | null } | null;
    fileSystem: { read: string[] | null; write: string[] | null; entries?: { path: { type: string; path?: string }; access: string }[] } | null;
  };
}

const ACCESS_FIELDS = ['threadId', 'turnId', 'itemId', 'environmentId', 'startedAtMs', 'cwd', 'reason', 'permissions'];

// U+2800 looks like a space, though it is not one.
const oneLine = (text: string) => text.replace(/[\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]+/gu, ' ');

const fitsLine = (file: string) => oneLine(file) === file && !file.includes('"');

// Codex 0.180.0 opens the target of a link. macOS keeps /tmp, /var and /etc as links into /private.
const isPlain = (file: string) => existsSync(file) && [file, `/private${file}`].includes(real(file)) && fitsLine(file);

/** The session's own folder may be a link, and what it holds may not. */
const fromReal = (home: string, file: string) => (file.startsWith(home + path.sep) ? real(home) + file.slice(home.length) : file);

// macOS shows each folder a second time under /System/Volumes/Data, which `real` keeps.
const idOf = (file: string) => {
  const at = statSync(file, { bigint: true, throwIfNoEntry: false });
  return at && `${at.dev}:${at.ino}`;
};
const inside = (file: string, dir: string): boolean => idOf(file) === idOf(dir) || (path.dirname(file) !== file && inside(path.dirname(file), dir));

// On macOS, a program of Codex 0.180.0 may write these two while the setup limits reading, and Codex still calls it read-only.
const SCRATCH = process.platform === 'darwin' ? ['/tmp', '/var/tmp'] : [];

interface CommandRequest {
  kind?: string;
  command?: string | null;
  cwd?: string | null;
  reason?: string | null;
  environmentId?: string | null;
  networkApprovalContext?: object | null;
  additionalPermissions?: object | null;
}

function commandAsk({ kind = 'command', command, cwd, reason, environmentId, networkApprovalContext, additionalPermissions }: CommandRequest, home: string): Ask {
  const folder = cwd ? path.resolve(cwd) : '';
  const own = [home, real(home)].includes(folder);
  // Codex 0.180.0 looks the folder up again when it starts the command, and a link may lead elsewhere by then.
  const plain = own || isPlain(fromReal(home, folder));
  const typed = kind === 'writeStdin';
  const ask = { tool: 'shell', kind: 'execute' as const, paths: shellPaths(command ?? '', folder || home) };
  // Codex leaves the command out of a request for a network address.
  const shown = command && plain && (typed || kind === 'command') && (environmentId ?? 'local') === 'local' && !networkApprovalContext && !additionalPermissions;
  if (!shown) return { ...ask, detail: [command, reason && oneLine(reason)].filter(Boolean).join('\n'), unshown: true };
  // Codex 0.180.0 writes this reason itself. A command's is the model's.
  if (typed) return { ...ask, detail: `Codex types this into a program it started before, which may run outside its sandbox. An allow holds for this input alone:\n${command}${reason ? `\nReason: ${oneLine(reason)}` : ''}`, once: true };
  // Codex 0.180.0 also asks before an `rm -f` that stays in its sandbox, and does not say which of the two a request is.
  return { ...ask, detail: `Codex may run this outside its sandbox${own ? '' : `, in the folder "${real(folder)}"`}:\n${command}` };
}

/** `holds`: how many operations the whole patch has, if its hook said so. */
function patchAsk(changes: Omit<Change, 'diff'>[], holds: number | undefined, home: string): Ask {
  const files = changes.map(({ path: named, kind: { type, move_path: target } }) => {
    const file = path.resolve(home, named);
    const to = target ? path.resolve(home, target) : '';
    const stays = existsSync(to) && idOf(to) === idOf(file);
    // Codex 0.180.0 overwrites a file that stands where it adds or moves one.
    const words: Record<string, string> = stays ? {} : to ? { update: 'Edit and move' } : { add: existsSync(file) ? 'Replace' : 'New file', delete: 'Delete', update: 'Edit' };
    return { file, to, type, does: words[type] };
  });
  const onlyEdits = files.every(({ does }) => does === 'Edit');
  const lines = files.map(({ file, to, type, does = type }) => {
    if (onlyEdits) return file;
    if (!to) return `${does}: "${file}"`;
    return `${does}: "${file}" to "${to}"${existsSync(to) ? ', which replaces the file there' : ''}`;
  });
  const paths = files.flatMap(({ file, to }) => (to ? [file, to] : [file]));
  // On Windows `relative` takes a name in another letter case as the same.
  const direct = paths.map((file) => fromReal(home, file)).every((file) => [file, `/private${file}`].some((same) => !path.relative(same, real(file))));
  const detail = lines.join('\n');
  const shown = holds === changes.length && files.every(({ does }) => does) && direct && paths.every(fitsLine) && fitsCard({ detail });
  return { tool: 'apply_patch', kind: 'edit', paths, detail, ...(!shown && { unshown: true }) };
}

type Completed = { turn?: { id?: string; status?: string; error?: { message?: string } } };

interface Live {
  child: ChildProcess;
  peer: Peer;
  folder?: { close(): Promise<void> };
  session: string;
  key: string;
  thread: string;
  /** What a file change does, by item id: its approval request does not say. */
  changes: Map<string, Omit<Change, 'diff'>[]>;
  /** How many operations the whole patch has, by the same id. */
  holds: Map<string, number>;
  /** Codex may write no folder without a grant. */
  readOnly?: boolean;
  /** `given`: the paths that got wider access in this turn. */
  turn?: { id?: string; cwd: string; about?: Turn['about']; ask?: Turn['ask']; own?: boolean; mode?: Turn['mode']; given: string[]; note: (method: string, params: any) => void; fail: (error: Error) => void };
  timer?: NodeJS.Timeout;
  model: string;
  began?: boolean;
  threadTotals: Map<string, TokenCounts>;
  spent: TokenCounts;
}

const ANYWHERE = '*';

export function codexHarness(program: string, dataDir: string, startMs = 60_000, steerMs = 10_000, limitsMs = 5_000): Harness {
  const home = process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
  const file = path.join(dataDir, 'codex-threads.json');
  const grants = path.join(dataDir, 'codex-writes.json');
  // A program that got write access may outlive its Codex and this agent, but not the restart of the computer.
  // What a torn file held is unknown, so it counts as the whole disk until the computer restarts.
  const writes = (): { dir: string; at: number }[] => {
    let held = readStateSync<{ dir: string; at: number }[] | null>(grants, [], null);
    if (!held) writeStateSync(grants, JSON.stringify((held = [{ dir: ANYWHERE, at: Date.now() }])));
    return held.filter((w) => w.at > Date.now() - os.uptime() * 1000);
  };
  let threads: Record<string, string> | undefined;
  const lives = new Map<string, Live>();
  const opening = new Map<AbortController, string>();
  let models: string[] | undefined;
  let efforts: Record<string, string[]> | undefined;
  const totals = new SessionTotals<TokenCounts>(path.join(dataDir, 'codex-totals.json'));
  let hear: ((note: UsageNote) => void) | undefined;
  let limits: RateLimits = {};

  function limited(said: RateLimits, live?: Live) {
    limits = said;
    const plan = planOf(limits);
    if (!plan) return;
    hear?.({ kind: 'plan', plan });
    live?.turn?.about?.(plan);
  }

  // Codex 0.180.0 says a thread's total again when it resumes it, and when only the limits changed.
  function spend(live: Live, thread: string, total: TokenCounts, last: TokenCounts) {
    if (!sizeOf(total)) return;
    const known = live.threadTotals.get(thread) ?? totals.get(thread);
    const before = !live.began ? total : known && covers(total, known) ? known : minus(total, last);
    live.threadTotals.set(thread, total);
    live.spent = plus(live.spent, minus(total, before));
  }

  async function close(live: Live) {
    clearTimeout(live.timer);
    if (lives.get(live.session) === live) lives.delete(live.session);
    live.child.kill();
    await live.folder?.close();
  }

  async function open(t: Turn, key: string): Promise<Live> {
    const servers = mcpServerNames(await fs.readFile(path.join(home, 'config.toml'), 'utf8').catch(() => ''));
    // Codex 0.180.0 knows other machines from this file or these variables.
    const alone = !existsSync(path.join(home, 'environments.toml')) && !Object.keys(process.env).some((name) => name.startsWith('CODEX_EXEC_SERVER_'));
    const folder = t.bot?.folder && (await publishFolder(path.join(dataDir, 'laptop', 'approve'), t.bot.folder));
    const botCommand = async (bot: NonNullable<Turn['bot']>) => walled(program, await botArgs(program, servers, t.cwd, bot, folder), botWall(home, t.cwd));
    const [command, args] = t.bot
      ? await botCommand(t.bot).catch(async (error: unknown) => {
          await folder?.close();
          throw error;
        })
      : [program, t.own ? ['app-server', ...(alone ? ['-c', PATCH_HOOK] : [])] : codexArgs(servers)];
    const child = spawn(command, args, { cwd: t.cwd, env: { ...process.env, WEBCHAT_SESSION: t.session, ...(t.bot && { TMPDIR: t.cwd }), ...(folder && { [BOT_TOKEN]: folder.token }) }, stdio: ['pipe', 'pipe', 'inherit'] });
    keep(child);
    const live = { child, folder, session: t.session, key, changes: new Map(), holds: new Map(), model: '', threadTotals: new Map(), spent: NONE } as Live;
    live.peer = new Peer({
      input: child.stdout,
      output: child.stdin,
      handle: (method, params) => {
        if (method === 'mcpServer/elicitation/request') return question(live, params);
        if (method === 'item/tool/requestUserInput') return ownQuestion(live, params);
        if (method === 'item/permissions/requestApproval') return access(live, params);
        return approval(live, method, params);
      },
      notified: (method, params) => {
        if (method === 'item/started' && params.item?.type === 'fileChange') live.changes.set(params.item.id, (params.item.changes ?? []).map((c: Change) => ({ path: c.path, kind: c.kind })));
        // The hook's name ends with the item's id, and with `:retry` for a second question.
        if (method === 'hook/completed' && params.run?.source === 'sessionFlags') live.holds.set(params.run.id.replace(/^.*config\.toml:|:retry$/g, ''), Number(params.run.entries[0]?.text));
        if (method === 'thread/tokenUsage/updated') spend(live, params.threadId, tokensOf(params.tokenUsage?.total), tokensOf(params.tokenUsage?.last));
        const changed = method === 'account/rateLimits/updated' && ofPlan(params.rateLimits);
        if (changed) limited(merged(limits, changed), live);
        live.turn?.note(method, params);
      },
    });
    child.on('error', (error) => live.turn?.fail(error));
    child.on('close', (code) => {
      live.peer.fail(new Error(`the agent exited with code ${code} and no result.`));
      live.turn?.fail(new Error(`the agent exited with code ${code} and no result.`));
      void close(live);
    });
    const stop = AbortSignal.any([t.signal, AbortSignal.timeout(startMs)]);
    const stopped = () => new Error(t.signal.aborted ? CANCELLED : `Codex did not start within ${startMs / 1000} seconds. Check that "codex" starts in your terminal.`);
    const handshake = async () => {
      await live.peer.request('initialize', { clientInfo: { name: 'webchat', title: 'WebChat agent', version: pkg.version } });
      live.peer.notify('initialized');
      threads ??= readStateSync<Record<string, string>>(file, {});
      const settings = {
        cwd: t.cwd,
        ...(t.model && { model: t.model }),
        ...(t.bot ? { approvalPolicy: 'never', sandbox: 'read-only', ephemeral: true } : t.own ? t.mode === 'plan' && { sandbox: 'read-only' } : { approvalPolicy: t.ask ? 'on-request' : 'never', sandbox: 'workspace-write' }),
        config: { ...(t.also?.length && { sandbox_workspace_write: { writable_roots: t.also } }), ...(t.own && (await trustCount(live.peer, t.cwd))) },
      };
      const stored = t.resume ? (threads[t.session] ?? (t.resume === 'terminal' ? t.session : undefined)) : undefined;
      const request = (method: string, params: object) => live.peer.request<{ thread: { id: string }; model?: string; sandbox?: { type?: string } }>(method, params);
      const start = async () => {
        if (!t.fork) return request('thread/start', settings);
        const from = threads![t.fork.session];
        if (!from) throw new ForkRefused();
        return request('thread/fork', { threadId: from, lastTurnId: t.fork.at, ...settings }).catch((error: Error) => {
          throw error instanceof RpcError ? new ForkRefused(error.message) : error;
        });
      };
      // Codex keeps nothing of a thread before its first turn, and refuses to resume it.
      const opened = !stored
        ? await start()
        : await request('thread/resume', { threadId: stored, ...settings }).catch((error: Error) => {
            if (t.resume === true || !error.message.includes('no rollout found')) throw error;
            if (t.resume === 'terminal') throw new Error(lost('Codex'));
            return start();
          });
      live.thread = opened.thread.id;
      live.model = opened.model ?? '';
      live.readOnly = opened.sandbox?.type === 'readOnly';
      const mode = CODEX_MODES[opened.sandbox?.type ?? ''];
      const lists = t.about && (await codexAbout(live.peer, live.thread, t.cwd, !!t.own));
      if (stop.aborted) return;
      t.about?.({ ...(opened.model && { model: opened.model }), ...(mode && { mode }), ...lists });
      if (!t.bot && threads[t.session] !== live.thread) {
        threads[t.session] = live.thread;
        writeStateSync(file, JSON.stringify(threads));
      }
    };
    try {
      await Promise.race([handshake(), new Promise<never>((_, reject) => (stop.aborted ? reject(stopped()) : stop.addEventListener('abort', () => reject(stopped()))))]);
    } catch (error) {
      await close(live);
      throw error;
    }
    return live;
  }

  const askOwner = async (live: Live, turn: NonNullable<Live['turn']>, ask: Ask) => {
    const reply = await turn.ask!(ask).catch((error: unknown) => turn.fail(error as Error));
    return reply?.allow && live.turn === turn ? reply : { allow: false as const };
  };

  async function question(live: Live, params: Elicitation, note = ''): Promise<object> {
    const { turn } = live;
    if (!turn?.ask) return { action: 'decline' };
    const { serverName, mode, message, url, requestedSchema, _meta } = params;
    const header = `MCP server ${serverName}`;
    const fields = Object.entries(requestedSchema?.properties ?? {}).map(([id, f]) => ({ id, name: [f.title ?? id, f.description].filter(Boolean).join(': '), choices: choicesOf(f) }));
    const questions = readQuestions(fields.map((f) => ({ header, question: [note, message, f.name].filter(Boolean).join('\n'), options: f.choices.map((c) => ({ label: c.title, description: '' })) })));
    const detail = questions ? questionText(questions) : [`${header}: ${message}`, url, inputLines(_meta?.tool_params ?? {}), ...fields.map((f) => `- ${f.name}`)].filter(Boolean).join('\n');
    const fit = (questions || (mode === 'form' && !fields.length)) && fitsCard({ detail, questions });
    const reply = await askOwner(live, turn, { tool: `mcp__${serverName}`, kind: 'other', paths: [], detail, ...(fit ? questions && { questions } : { unshown: true }) });
    if (!reply.allow) return { action: 'decline' };
    const picked = fields.map((f, i) => f.choices.find((c) => c.title === reply.answers![i]));
    if (picked.includes(undefined)) return question(live, params, 'The server takes only one of these choices.');
    return { action: 'accept', content: Object.fromEntries(fields.map((f, i) => [f.id, picked[i]!.const])) };
  }

  async function ownQuestion(live: Live, { questions: given }: { questions: OwnQuestion[] }) {
    const none = { answers: {} };
    const { turn } = live;
    if (!turn?.ask || !turn.own) return none;
    const detail = questionText(given.map((q) => ({ ...q, options: q.options ?? [] })));
    // Codex 0.180.0 sets `isOther` on each question of its model. Its own approval of an MCP tool lacks it, names no input and offers to allow the tool for good.
    const questions = given.every((q) => q.isOther && q.isSecret === false) ? readQuestions(given) : undefined;
    const reply = await askOwner(live, turn, { tool: 'request_user_input', kind: 'other', paths: [], detail, ...(questions && fitsCard({ detail, questions }) ? { questions } : { unshown: true }) });
    return reply.allow ? { answers: Object.fromEntries(given.map((q, i) => [q.id, { answers: [reply.answers![i]] }])) } : none;
  }

  async function access(live: Live, params: Access) {
    const none = { permissions: {}, scope: 'turn' };
    const { turn } = live;
    if (!turn?.ask || !turn.own || turn.mode === 'plan') return none;
    const { threadId, environmentId, reason, permissions } = params;
    const { network, fileSystem } = permissions;
    const pathsTo = (mode: string) => (fileSystem?.entries ?? []).flatMap((e) => (e.access === mode && e.path.path ? [e.path.path] : []));
    const entries = (files: string[], mode: string) => files.map((file) => ({ path: { type: 'path', path: file }, access: mode }));
    const [read, write, on] = [pathsTo('read'), pathsTo('write'), network?.enabled === true];
    const known = isDeepStrictEqual(permissions, {
      network: network && { enabled: on },
      fileSystem: fileSystem && { read: read.length ? read : null, write: write.length ? write : null, entries: [...entries(read, 'read'), ...entries(write, 'write')] },
    });
    // The network of Codex 0.180.0 holds local sockets, and on macOS the service of the keychain.
    const lines = known ? [...read.map((file) => `- Read: "${file}"`), ...write.map((file) => `- Read and change: "${file}"`), ...(on ? ["- Network: on. It also lets Codex reach services on this computer, such as Docker, and passwords in a Mac's keychain."] : [])] : [inputLines(permissions)];
    const detail = ['Wider access for all that Codex does in this turn. An allow holds for this request alone. A program it starts keeps it until that program ends, even after the turn. A folder counts with all it holds.', ...lines, ...(reason ? [`Reason: ${oneLine(reason)}`] : [])].join('\n');
    // Codex 0.180.0 looks each path up again for every command, so a program that may write the folder it is in could put a link there after the yes.
    const fixed = () =>
      [...read, ...write].every(isPlain) &&
      ![...SCRATCH, ...writes().map((w) => w.dir)].some((dir) => [...read, ...write.map((file) => path.dirname(file))].some((file) => dir === ANYWHERE || inside(file, dir))) &&
      !write.some((dir) => [...read, ...write, ...turn.given].some((file) => inside(path.dirname(file), dir)));
    // With a folder it may write, Codex 0.180.0 takes more from a yes than the request names. A subagent has a turn of its own, which can outlast this one.
    const whole = known && live.readOnly && lines.length > 0 && threadId === live.thread && environmentId === 'local' && Object.keys(params).every((key) => ACCESS_FIELDS.includes(key)) && fitsCard({ detail }) && fixed();
    const reply = await askOwner(live, turn, { tool: 'request_permissions', kind: 'other', paths: [], detail, ...(whole ? { once: true } : { unshown: true }) });
    if (!whole || !reply.allow || !fixed()) return none;
    if (write.length) writeStateSync(grants, JSON.stringify([...writes(), ...write.map((dir) => ({ dir, at: Date.now() }))]));
    turn.given.push(...read, ...write);
    return { permissions, scope: 'turn' };
  }

  async function approval(live: Live, method: string, params: CommandRequest & { itemId?: string; grantRoot?: string | null }) {
    if (method !== 'item/commandExecution/requestApproval' && method !== 'item/fileChange/requestApproval') throw new Error(`WebChat does not answer ${method}.`);
    const turn = live.turn;
    const decline = { decision: 'decline' };
    if (!turn?.ask) return decline;
    const command = method === 'item/commandExecution/requestApproval';
    const changes = live.changes.get(params.itemId ?? '') ?? [];
    if (!command && (params.grantRoot || !changes.length)) return decline;
    const look = () => (command ? commandAsk(params, turn.cwd) : patchAsk(changes, live.holds.get(params.itemId ?? ''), turn.cwd));
    const ask = look();
    const reply = await askOwner(live, turn, ask);
    // A folder may have become a link by the time of the yes, and a file may stand where there was none.
    return { decision: reply.allow && isDeepStrictEqual(look(), ask) ? 'accept' : 'decline' };
  }

  function converse(live: Live, t: Turn) {
    return new Promise<unknown>((resolve, reject) => {
      const since = performance.now();
      let done = false;
      let text = '';
      let final = false;
      let writing = { item: '', text: '' };
      let early: Completed | undefined;
      const open = new Map<string, SessionEventDTO>();
      let doing: string | undefined;
      const tell = (now: string) => now !== doing && t.about?.({ doing: (doing = now) });
      const dog = watchdog(IDLE_MS, t.quiet ?? new Quiet(), () => finish(new Error(`the agent printed nothing for ${IDLE_MS / 60_000} minutes.`)));
      const onAbort = () => finish(new Error(CANCELLED));
      function finish(error?: Error, answer?: unknown) {
        if (done) return;
        done = true;
        dog.stop();
        for (const step of open.values()) t.events?.(step);
        tell('');
        t.signal.removeEventListener('abort', onAbort);
        live.turn = undefined;
        const failed = error && !(error instanceof NoForm);
        const { spent } = live;
        live.spent = NONE;
        if (!t.bot && live.threadTotals.size) totals.keep(live.threadTotals);
        if (!failed || sizeOf(spent)) hear?.(turnNote(since, [{ model: live.model, ...(sizeOf(spent) && { tokens: spent }) }], t.quiet));
        if (failed) void close(live);
        else {
          hold(live.child, false);
          live.timer = setTimeout(() => void close(live), CODEX_KEEP_MS).unref();
        }
        if (error) reject(error);
        else resolve(answer);
      }
      if (t.signal.aborted) return finish(new Error(CANCELLED));
      t.signal.addEventListener('abort', onAbort, { once: true });
      tell('');
      const turn: NonNullable<Live['turn']> = (live.turn = {
        cwd: t.cwd,
        about: t.about,
        ask: t.ask,
        own: t.own,
        mode: t.mode,
        given: [],
        fail: finish,
        note(method, params: Completed & { threadId?: string; itemId?: string; delta?: string; item?: Item; plan?: { step: string; status: string }[]; tokenUsage?: { last?: { inputTokens?: number } } }) {
          dog.arm();
          const at = Date.now();
          const own = params.threadId === live.thread;
          if (method === 'turn/plan/updated' && params.plan) t.events?.(cutStep({ kind: 'plan', title: 'Plan', detail: params.plan.map((s) => planLine(s.status, s.step)).join('\n'), at }));
          if (method === 'item/completed' && params.item?.type === 'fileChange') {
            const { status, changes = [], startedAtMs } = params.item;
            const made = changes.filter((change) => status === 'completed' || (!t.bot && wrote(t.cwd, change, startedAtMs)));
            for (const change of made) t.events?.(cutStep({ kind: 'edit', title: shownPath(t.cwd, change.path), detail: change.diff, at }));
          }
          const stray = t.bot && method === 'item/completed' && params.item && strayTool(params.item, t.bot.web);
          if (stray) return finish(strayed('Codex', stray));
          if (method === 'item/started' && params.item) begun(params.item, at);
          if (method === 'item/completed' && params.item) ended(params.item, at, own);
          if (own && method === 'item/agentMessage/delta' && t.text && typeof params.delta === 'string') {
            if (params.itemId !== writing.item) writing = { item: String(params.itemId), text: '' };
            writing.text += params.delta;
            t.text(writing.text.trimStart().startsWith('{') ? partialReply(writing.text) : writing.text);
          }
          if (own && method === 'thread/tokenUsage/updated' && params.tokenUsage?.last?.inputTokens) t.about?.({ context: params.tokenUsage.last.inputTokens });
          if (own && method === 'item/completed' && params.item?.type === 'agentMessage' && (params.item.phase === 'final_answer' || !final)) {
            // A turn that takes a message after it wrote its answer writes another one.
            const before = final && (partialReply(text) || text);
            if (before) t.events?.(cutStep({ kind: 'text', title: before.split('\n')[0]!, detail: before, at }));
            text = params.item.text ?? '';
            final = params.item.phase === 'final_answer';
          }
          if (method !== 'turn/completed') return;
          // The end can come in the same read as turn/start's answer, before that answer names the turn.
          if (turn.id === undefined) return void (early = params);
          if (params.turn?.id === turn.id) complete(params);
        },
      });
      function begun(item: Item, at: number) {
        if (item.type === 'mcpToolCall') t.events?.(cutStep({ kind: 'tool', title: `${item.tool} (${item.server})`, detail: inputLines(item.arguments ?? {}), at }));
        if (item.type !== 'commandExecution') return;
        open.set(item.id, cutStep({ kind: 'command', title: scriptOf(item.command ?? ''), at }));
        tell(doingOf(open));
      }
      function ended(item: Item, at: number, own: boolean) {
        const command = open.get(item.id);
        if (command) {
          open.delete(item.id);
          t.events?.(cutStep({ ...command, detail: item.aggregatedOutput || item.status }));
          tell(doingOf(open));
        }
        // Its query is empty until the search ends.
        if (item.type === 'webSearch' && item.query) t.events?.(cutStep({ kind: 'search', title: item.query, at }));
        const thought = item.type === 'reasoning' && own ? (item.summary?.length ? item.summary : (item.content ?? [])).join('\n\n').trim() : '';
        if (thought) t.events?.(cutStep({ kind: 'thinking', title: thought.split('\n')[0]!, detail: thought, at }));
      }
      function complete(params: Completed) {
        if (params.turn?.status === 'failed') return finish(new Error(params.turn.error?.message || 'Codex stopped without an answer.'));
        if (params.turn?.status === 'interrupted') return finish(new Error(CANCELLED));
        t.point?.(turn.id!);
        try {
          const answer = JSON.parse(text, (_key, value: unknown) => (value === null ? undefined : value)) as unknown;
          const problem = fits(t.schema, answer);
          if (problem) finish(wrongForm('Codex’s answer', problem, answer));
          else finish(undefined, answer);
        } catch {
          finish(noForm(text.trim().slice(0, 500) || 'Codex stopped without an answer.', text.trim()));
        }
      }
      const known = planOf({ primary: notReset(limits.primary), secondary: notReset(limits.secondary) });
      if (known) t.about?.(known);
      hold(live.child, true);
      live.peer
        .request<{ turn: { id: string } }>('turn/start', { threadId: live.thread, input: [{ type: 'text', text: t.message }], outputSchema: strictSchema(t.schema as Schema), ...(t.effort && { effort: t.effort }) })
        .then((started) => {
          turn.id = started.turn.id;
          if (early?.turn?.id === turn.id) complete(early);
        }, finish);
      // With an API key there is no plan, and Codex refuses.
      if (!live.began) void readLimits(live.peer).then((said) => said && limited(said, live), () => undefined);
      live.began = true;
    });
  }

  return {
    name: 'Codex',
    asks: true,
    // Its workspace-write sandbox keeps `.git` and the git folder read-only (codex-rs/core/README.md).
    commits: false,
    async refusal() {
      if (!program) return 'I cannot find Codex on this machine.';
    },
    // Codex reads both on every turn, whatever the owner chose: its config has no switch for them.
    offers: () => ({ instructions: path.join(home, 'AGENTS.md'), skills: path.join(os.homedir(), '.agents', 'skills'), knobs: ['own', 'bot', 'sessions', 'steers', 'limits'], ...(models?.length && { models }), ...(efforts && { efforts }) }),
    async found({ skipModels } = {}) {
      if (!program) return {};
      const [version, signedIn, listed] = await Promise.all([
        exec(program, ['--version'], { timeout: 10_000 }).then((r) => /\d[\w.-]*/.exec(r.stdout)?.[0], () => undefined),
        // It exits 0 when credentials are present.
        exec(program, ['login', 'status'], { timeout: 10_000 }).then(() => true, () => false),
        skipModels ? undefined : fs.readFile(path.join(home, 'config.toml'), 'utf8').catch(() => '').then((config) => look(program, mcpServerNames(config), limitsMs)).catch(() => undefined),
      ]);
      if (!skipModels) {
        models = listed?.models;
        efforts = listed?.efforts;
        if (listed?.limits) limited(listed.limits);
      }
      return { path: program, version, signedIn };
    },
    async apply() {},
    meter: (listener) => void (hear = listener),
    async turn(t) {
      if (t.signal.aborted) throw new Error(CANCELLED);
      const key = JSON.stringify([t.cwd, t.also, !!t.ask, !!t.own, t.bot && [!!t.bot.folder, !!t.bot.web], t.model, t.mode]);
      let live = lives.get(t.session);
      if (live?.turn) throw new Error('a turn of this session is running already.');
      if (live && (!t.resume || live.key !== key)) {
        await close(live);
        live = undefined;
      }
      if (live) clearTimeout(live.timer);
      else {
        const ended = new AbortController();
        t = { ...t, signal: AbortSignal.any([t.signal, ended.signal]) };
        opening.set(ended, t.session);
        try {
          lives.set(t.session, (live = await open(t, key)));
        } finally {
          opening.delete(ended);
        }
      }
      return converse(live, t);
    },
    async sessions(cwd) {
      const servers = mcpServerNames(await fs.readFile(path.join(home, 'config.toml'), 'utf8').catch(() => ''));
      // Codex 0.180.0 keeps `cli` for a thread that its terminal started, and gives one of WebChat's `vscode`.
      const { data } = await askOnce(program, servers, async (peer) => peer.request<{ data: { id: string; preview: string; updatedAt: number }[] }>('thread/list', { cwd: await fs.realpath(cwd), sourceKinds: ['cli'], sortKey: 'updated_at', limit: 10 }));
      return readTerminalSessions(data.flatMap((t) => (t.preview.trim() ? [{ id: t.id, title: t.preview.trim().split('\n')[0], at: t.updatedAt * 1000 }] : [])));
    },
    async steer(session, text) {
      const live = lives.get(session);
      const expectedTurnId = live?.turn?.id;
      if (!live || !expectedTurnId) throw new Error('Codex runs no turn of this session.');
      // Codex 0.180.0 answers with the turn's id once that turn holds the message, and refuses when another one runs.
      const order = live.peer.request('turn/steer', { threadId: live.thread, input: [{ type: 'text', text }], expectedTurnId });
      const answer = await Promise.race([order, sleep(steerMs, undefined, { ref: false })]);
      if (answer?.turnId !== expectedTurnId) throw new Error('Codex did not say that its turn has the message.');
    },
    async end(session) {
      for (const [ended, id] of opening) if (!session || id === session) ended.abort();
      await Promise.all([...lives].filter(([id]) => !session || id === session).map(([, live]) => close(live)));
    },
  };
}
