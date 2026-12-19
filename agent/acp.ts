import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { HARNESS_WARNING, type PermissionMode, type SessionAboutDTO, type SessionEventDTO } from '../shared/types.ts';
import type { AcpAgent } from './acp-agents.ts';
import { listenForAnswers } from './answer.ts';
import { CANCELLED, cutStep, diffOf, isCredential, olderThan, planLine, SANDBOX, secretDirs, shownPath, type Harness, type Turn } from './harness.ts';
import { Peer, RpcError } from './rpc.ts';
import { IDLE_MS, Quiet, watchdog } from './runner.ts';
import { judge, toolName, type Action } from './rulebook.ts';

const exec = promisify(execFile);

export const TIMING = {
  keep: 10 * 60_000,
  idle: IDLE_MS,
  start: 60_000,
  grace: 15_000,
  stop: 5_000,
};

const NUDGES = 2;

const running = new Set<ChildProcess>();
process.on('exit', () => running.forEach((child) => child.kill()));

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

function actionOf(call: ToolCall, cwd: string): Action {
  const input = call.rawInput ?? {};
  const named = [input.path, input.file_path, input.filePath, ...(Array.isArray(input.paths) ? input.paths : [])];
  const paths = [...(call.locations ?? []).map((l) => l.path), ...(call.content ?? []).map((c) => c.path), ...named].filter((p): p is string => typeof p === 'string');
  return { tool: call.name ?? call.title, kind: call.kind ?? 'other', paths: paths.map((p) => path.resolve(cwd, p)) };
}

type ConfigOption = { id?: string; category?: string; currentValue?: unknown; options?: { value?: unknown; name?: string }[] };
type Update = {
  sessionUpdate?: string;
  messageId?: string;
  kind?: Action['kind'];
  title?: string;
  status?: string;
  locations?: { path: string }[];
  content?: { text?: string } | { type?: string; path?: string; oldText?: string | null; newText?: string }[];
  entries?: { content?: string; status?: string }[];
  used?: number;
  configOptions?: ConfigOption[];
  availableCommands?: { name?: string }[];
};

const modelOf = (options?: ConfigOption[]) => {
  const value = options?.find((o) => o.category === 'model')?.currentValue;
  return typeof value === 'string' ? value : undefined;
};

const modeOf = (options?: ConfigOption[]) => {
  const option = options?.find((o) => o.category === 'mode');
  const name = option?.options?.find((o) => o.value === option.currentValue)?.name;
  return typeof name === 'string' ? name : undefined;
};

const valuesOf = (options: ConfigOption[] | undefined, category: string) =>
  (options?.find((o) => o.category === category)?.options ?? []).map((o) => o.value).filter((v): v is string => typeof v === 'string');

const modeValue = (mode: PermissionMode) => mode.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

const configAbout = (options?: ConfigOption[]): SessionAboutDTO => {
  const [model, mode] = [modelOf(options), modeOf(options)];
  return { ...(model && { model }), ...(mode && { mode }) };
};

export function acpAbout(update: Update): SessionAboutDTO | undefined {
  if (update.sessionUpdate === 'usage_update' && Number.isInteger(update.used)) return { context: update.used! };
  const config = update.sessionUpdate === 'config_option_update' ? configAbout(update.configOptions) : {};
  if (Object.keys(config).length) return config;
  if (update.sessionUpdate === 'available_commands_update' && Array.isArray(update.availableCommands)) return { commands: update.availableCommands.map((c) => c.name).filter((n): n is string => typeof n === 'string') };
}

const STEPS: Partial<Record<Action['kind'], SessionEventDTO['kind']>> = { read: 'read', search: 'search', execute: 'command', fetch: 'tool', other: 'tool' };

export function acpSteps(update: Update, cwd: string): SessionEventDTO[] {
  const at = Date.now();
  if (update.sessionUpdate === 'plan' && Array.isArray(update.entries)) return [cutStep({ kind: 'plan', title: 'Plan', detail: update.entries.map((e) => planLine(e.status, e.content ?? '')).join('\n'), at })];
  const kind = update.sessionUpdate === 'tool_call' && update.kind && STEPS[update.kind];
  if (kind && !update.title?.endsWith('submit_answer')) {
    const where = update.locations?.[0]?.path;
    return [cutStep({ kind, title: where ? shownPath(cwd, path.resolve(cwd, where)) : (update.title ?? ''), at })];
  }
  if ((update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') || update.status !== 'completed' || !Array.isArray(update.content)) return [];
  return update.content.filter((c) => c.type === 'diff' && c.path).map((c) => cutStep({ kind: 'edit', title: shownPath(cwd, c.path!), detail: diffOf(c.oldText ?? '', c.newText ?? ''), at }));
}

const WORDS: Partial<Record<Action['kind'], string>> = { read: 'Reading', edit: 'Editing', delete: 'Deleting', move: 'Moving', search: 'Searching', fetch: 'Reading the web', execute: 'Running a command' };

interface Live {
  child: ChildProcess;
  peer: Peer;
  listener: Awaited<ReturnType<typeof listenForAnswers>>;
  exited: Promise<string>;
  gone: Promise<never>;
  acp: string;
  cwd: string;
  also: string;
  timer?: NodeJS.Timeout;
  touch?: () => void;
  turn?: { progress?: (sentence: string) => void; events?: Turn['events']; about?: Turn['about']; text?: Turn['text']; ask?: Turn['ask']; cwd: string; own?: boolean; done: boolean; last: string; writing?: { message?: string; thinking: boolean; text: string }; denied?: string; fail?: (error: Error) => void };
  about: SessionAboutDTO;
  options?: ConfigOption[];
}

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
  const lives = new Map<string, Live>();
  let seen: ConfigOption[] | undefined;
  const sessions = () => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : {});
  let version: Promise<string | undefined> | undefined;
  const versionOf = () => (version ??= exec(program, agent.version ?? ['--version'], { timeout: 10_000 }).then((r) => /\d+(\.\d+)+[\w.-]*/.exec(r.stdout)?.[0], () => undefined));

  const environment = (own?: boolean) =>
    own
      ? process.env
      : {
          ...Object.fromEntries(Object.entries(process.env).filter((entry) => !isCredential(entry) || agent.login?.includes(entry[0]))),
          ...agent.isolation?.env,
        };

  async function close(live: Live) {
    clearTimeout(live.timer);
    for (const [session, other] of lives) if (other === live) lives.delete(session);
    live.child.stdin?.end();
    if (!(await ended(live.exited, time.stop))) live.child.kill();
    await live.listener.close();
  }

  async function permission(live: Live, params: { toolCall: ToolCall; options?: { optionId: string; kind: string }[] }) {
    const cancelled = { outcome: { outcome: 'cancelled' } };
    const { turn } = live;
    if (!turn || turn.done) return cancelled;
    const action = actionOf(params.toolCall, turn.cwd);
    const verdict = turn.own
      ? { allow: toolName(action.tool) === 'submit_answer' && (action.kind === 'other' || action.kind === 'think'), ask: true, why: 'I could not ask my owner about it in this run.' }
      : judge(action, { folders: [turn.cwd], secrets: secretDirs(dataDir), tools: ['submit_answer'] });
    let allow = verdict.allow;
    if (!verdict.allow) {
      turn.denied = verdict.why;
      if (verdict.ask && turn.ask) {
        const call = params.toolCall;
        const detail = String(call.rawInput?.command ?? call.title ?? action.paths.join('\n'));
        const reply = await turn.ask({ ...action, detail }).catch((error: unknown) => {
          turn.fail?.(error as Error);
          return { allow: false as const, message: '' };
        });
        allow = reply.allow;
      }
    }
    const option = params.options?.find((o) => o.kind === (allow ? 'allow_once' : 'reject_once'));
    return option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : cancelled;
  }

  function onRequest(live: Live, method: string, params: any) {
    if (method === 'session/request_permission') return permission(live, params);
    return Promise.reject(new Error(`${method} is not offered.`));
  }

  function onNote(live: Live, method: string, params?: { update?: Update }) {
    const { turn } = live;
    const update = params?.update;
    if (method !== 'session/update' || !update) return;
    const more = acpAbout(update);
    if (more) {
      live.about = { ...live.about, ...more };
      turn?.about?.(more);
    }
    if (!turn) return;
    if (turn.events) for (const step of acpSteps(update, turn.cwd)) turn.events(step);
    const thinking = update.sessionUpdate === 'agent_thought_chunk';
    const chunk = ((update.sessionUpdate === 'agent_message_chunk' || thinking) && !Array.isArray(update.content) && update.content?.text) || '';
    if (update.sessionUpdate === 'agent_message_chunk') turn.last = (turn.last + chunk).slice(-2000);
    if (update.sessionUpdate === 'tool_call') turn.writing = undefined;
    if (chunk && turn.text) {
      if (!turn.writing || turn.writing.message !== update.messageId || turn.writing.thinking !== thinking) turn.writing = { message: update.messageId, thinking, text: '' };
      turn.writing.text += chunk;
      turn.text(turn.writing.text, thinking);
    }
    const word = update.kind && WORDS[update.kind];
    if (update.sessionUpdate === 'tool_call' && word && !turn.done) {
      // Hermes reports the path its tool was given, which may be relative to the working folder.
      const where = update.locations?.[0]?.path && path.relative(turn.cwd, path.resolve(turn.cwd, update.locations[0].path));
      turn.progress?.(where ? `${word} ${where}` : word);
    }
  }

  async function open(t: Turn): Promise<Live> {
    const listener = await listenForAnswers();
    const home = path.join(dataDir, agent.id);
    const isolation = t.own ? [] : (agent.isolation?.args ?? []).map((arg) => arg.replaceAll('{data}', home));
    if (isolation.some((arg) => arg.includes(home))) mkdirSync(home, { recursive: true });
    const folders = (t.also ?? []).flatMap((dir) => [agent.addDir!, dir]);
    const child = spawn(program, [...agent.args, ...isolation, ...folders], { cwd: t.cwd, env: environment(t.own), stdio: ['pipe', 'pipe', 'pipe'] });
    running.add(child);
    let stderr = '';
    child.stderr.on('data', (data: Buffer) => (stderr = (stderr + data).slice(-2000))).on('error', () => undefined);
    const exited = new Promise<string>((resolve) => {
      child.on('error', (error) => resolve(`${name} did not start: ${error.message}`));
      child.on('close', (code) => {
        running.delete(child);
        resolve(`${name} exited with code ${code}${stderr.trim() ? `: ${stderr.trim().slice(-300)}` : ''}.`);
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
    const live: Live = { child, peer, listener, exited, gone, acp: '', cwd: t.cwd, also: JSON.stringify(t.also ?? []), about: {} };
    child.stdout.on('data', () => live.touch?.());
    const start = new Promise<never>((_, reject) => setTimeout(reject, time.start, new Error(`${name} did not start in ACP mode. Check that "${path.basename(program)} ${agent.args.join(' ')}" runs on its own.`)).unref());
    start.catch(() => undefined);
    try {
      await Promise.race([setup(live, t), gone, start]);
    } catch (error) {
      await close(live);
      throw error;
    }
    return live;
  }

  async function setup(live: Live, { session, resume }: Turn) {
    const init = await live.peer.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'webchat', title: 'WebChat agent', version: pkg.version },
    });
    if (init.protocolVersion !== 1) throw new Error(`${name} speaks ACP version ${init.protocolVersion}, and I speak 1.`);
    const mcpServers = [{ name: 'webchat', command: self[0], args: [...self.slice(1), 'answer'], env: live.listener.env }];
    const stored = sessions()[session];
    let method = 'session/new';
    let params: object = { cwd: live.cwd, mcpServers };
    if (resume) {
      if (!stored) throw new Error('I no longer have that session.');
      const can = init.agentCapabilities;
      if (!can?.sessionCapabilities?.resume && !can?.loadSession) throw new Error(`${name} cannot resume a session.`);
      method = can.sessionCapabilities?.resume ? 'session/resume' : 'session/load';
      params = { sessionId: stored, cwd: live.cwd, mcpServers };
    }
    let result: { sessionId?: string; configOptions?: ConfigOption[] } | undefined;
    try {
      result = await live.peer.request(method, params);
    } catch (error) {
      // -32000: it wants a sign-in. Only a method the agent runs itself, once; a terminal one is the owner's to do.
      if (!(error instanceof RpcError && error.code === -32000)) throw error;
      const methodId = (init.authMethods as { id: string; type?: string }[] | undefined)?.find((m) => !m.type || m.type === 'agent')?.id;
      if (!methodId) throw new Error(`${name} needs you to sign in: run ${path.basename(program)} on your machine once.`);
      await live.peer.request('authenticate', { methodId });
      result = await live.peer.request(method, params);
    }
    live.acp = result?.sessionId ?? stored;
    live.options = result?.configOptions;
    seen = live.options ?? seen;
    live.about = { ...live.about, ...configAbout(result?.configOptions) };
    if (!resume) writeFileSync(file, JSON.stringify({ ...sessions(), [session]: live.acp }));
  }

  async function configure(live: Live, t: Turn) {
    if (!t.own) return;
    const wanted: [string, string | undefined][] = [['model', t.model], ['thought_level', t.effort], ['mode', t.mode && modeValue(t.mode)]];
    for (const [category, value] of wanted) {
      const option = live.options?.find((o) => o.category === category);
      if (!value || !option?.id || option.currentValue === value || !valuesOf(live.options, category).includes(value)) continue;
      const result = await live.peer.request<{ configOptions?: ConfigOption[] }>('session/set_config_option', { sessionId: live.acp, configId: option.id, value });
      live.options = result?.configOptions ?? live.options;
    }
    live.about = { ...live.about, ...configAbout(live.options) };
  }

  const brief = (schema: object, own?: boolean) =>
    `End this turn by calling the submit_answer tool of the webchat MCP server once, with an answer shaped like this JSON schema: ${JSON.stringify(schema)}. Write no answer as text.${own ? '' : ' Stay in the working folder and run no shell commands.'}\n\n`;

  async function converse(live: Live, t: Turn, turn: NonNullable<Live['turn']>) {
    const answered = live.listener.ask(t.schema);
    let got: { value: unknown } | undefined;
    answered.then((value) => ((got = { value }), (turn.done = true)), () => undefined);
    let dog!: ReturnType<typeof watchdog>;
    const stalled = new Promise<never>((_, reject) => {
      dog = watchdog(time.idle, t.quiet ?? new Quiet(), () => reject(new Error(`the agent printed nothing for ${Math.round(time.idle / 60_000)} minutes.`)));
      live.touch = dog.arm;
    });
    const broken = new Promise<never>((_, reject) => (turn.fail = reject));
    broken.catch(() => undefined);
    let onAbort!: () => void;
    const aborted = new Promise<never>((_, reject) => t.signal.addEventListener('abort', (onAbort = () => reject(new Error(CANCELLED))), { once: true }));
    stalled.catch(() => undefined);
    aborted.catch(() => undefined);
    try {
      if (t.signal.aborted) throw new Error(CANCELLED);
      let text = brief(t.schema, t.own) + t.message;
      for (let nudges = 0; ; nudges++) {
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
        const stop = (result as { stopReason?: string }).stopReason;
        if (stop === 'end_turn' && nudges < NUDGES) {
          text = 'You ended your turn without calling submit_answer. Call it now with your answer.';
          continue;
        }
        if (stop === 'cancelled') throw new Error(CANCELLED);
        const why = stop === 'end_turn' ? turn.last.trim().slice(-500) : `${name} stopped: ${stop}.`;
        throw new Error([why || `${name} stopped without an answer.`, turn.denied && `WebChat refused it: ${turn.denied}`].filter(Boolean).join(' '));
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
      const [models, efforts] = [valuesOf(seen, 'model'), valuesOf(seen, 'thought_level')];
      return { knobs: ['own'], ...(models.length && { models }), ...(efforts.length && { efforts: { '': efforts, ...Object.fromEntries(models.map((m) => [m, efforts])) } }) };
    },
    async found() {
      return program ? { path: program, version: await versionOf() } : {};
    },
    async apply() {},
    async turn(t) {
      if (t.signal.aborted) throw new Error(CANCELLED);
      const unsafe = !t.own && agent.refuseFiles?.find((file) => existsSync(path.join(t.cwd, file)));
      if (unsafe) throw new Error(`${name} would run the commands in ${unsafe} outside its sandbox, so I do not run it in a folder that has one. Remove it, or pick another coding agent.`);
      if (t.also?.length && !agent.addDir) throw new Error(`${name} can't see more than one folder, and this project has ${t.also.length + 1}. Pick another coding agent.`);
      let live = lives.get(t.session);
      if (live?.turn) throw new Error('a turn of this session is running already.');
      if (live && (!t.resume || live.cwd !== t.cwd || live.also !== JSON.stringify(t.also ?? []))) {
        await close(live);
        live = undefined;
      }
      if (live) clearTimeout(live.timer);
      else lives.set(t.session, (live = await open(t)));
      const turn = (live.turn = { progress: t.progress, events: t.events, about: t.about, text: t.text, ask: t.ask, cwd: t.cwd, own: t.own, done: false, last: '' });
      try {
        await configure(live, t);
        t.about?.(live.about);
        return await converse(live, t, turn);
      } catch (error) {
        live.peer.notify('session/cancel', { sessionId: live.acp });
        await close(live);
        throw error;
      } finally {
        live.turn = undefined;
        if (lives.get(t.session) === live) live.timer = setTimeout(() => void close(live), time.keep).unref();
      }
    },
    async end(session) {
      await Promise.all([...lives].filter(([id]) => !session || id === session).map(([, live]) => close(live)));
    },
  };
}
