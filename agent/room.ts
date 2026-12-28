import { randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { isRepoName, LIMITS, SKILL_NAME, type LiveDTO, type MessageDTO, type SessionAboutDTO, type SessionEventDTO, type SetupChoice } from '../shared/types.ts';
import { MODEL_NAME, readAbout, readChangeList, readEfforts, readEvents, readMessage, readPatch, readPlanLimits, readQuestions, readTerminalSessions, readTurnSpend } from '../shared/e2ee.ts';
import { fits, NoForm } from './answer.ts';
import { NO_RUNNER, PrerequisitesMissing, SHA, type Bench, type Folder, type HarnessInfo, type LocalBench, type Permit, type TurnJob } from './bench.ts';
import { CANCELLED, ForkRefused, type Ask, type Later, type Reply, type UsageNote } from './harness.ts';
import { SUPPORTED } from './harnesses.ts';
import type { AgentStatus } from './plugin.ts';
import { Quiet } from './runner.ts';
import { Peer, RpcError } from './rpc.ts';
import { keyOf, proofOf, proves } from './socket.ts';

export const LINE_MAX = 4 * 1024 * 1024;
const BUNDLE_MAX = 512 * 1024 * 1024;
const TRANSFER_MS = 10 * 60_000;
const RETRY_MS = 5_000;

const BUSY = -32001;
const VERSION = -32002;
const FIRST = -32003;
const PREREQUISITES = -32010;
const FORK_REFUSED = -32011;
const KINDS = ['read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'switch_mode', 'other'];

export interface Handlers {
  goToSleep(): Promise<string>;
  wake(): Promise<string>;
  status(): Promise<AgentStatus>;
  working(): Promise<string[]>;
  requestLink(harness: string): Promise<string>;
  requestConnect(dir: string, repo?: string): Promise<string>;
  requestCard(repo: string, file: string, text: string): Promise<{ text: string; card?: string }>;
  deliver(message: MessageDTO): Promise<void>;
}

export type RoomStatus = AgentStatus & { runner: boolean };

type Hello = { role: 'runner' | 'cli' | 'updater' | 'page'; version: string; uid: number; user: string; home: string; nonce?: string };

const mismatch = () => new Error('The runner sent something that does not fit, so I did not use it.');
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const strings = (value: unknown, max: number) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string').slice(0, max) : []);
const modelNames = (value: unknown) => strings(value, 20).filter((m) => MODEL_NAME.test(m));
const text = (value: unknown, max = 500) => (typeof value === 'string' ? value.slice(0, max) : undefined);

// A closure keeps every variable its scope's closures share alive, so this one is made apart from the turn's.
const relay = (peer: Peer, session: string) => (note: Later) => peer.notify('later', { session, note });

function readLater(raw: unknown): Later | undefined {
  const note = record(raw);
  const [event] = note.kind === 'event' ? readEvents([note.event]) : [];
  if (event) return { kind: 'event', event };
  const about = note.kind === 'about' ? readAbout(note.about) : undefined;
  if (about) return { kind: 'about', about };
  if (note.kind === 'began') return { kind: 'began' };
  const at = typeof note.at === 'string' && { at: note.at.slice(0, 200) };
  if (note.kind === 'answer') return { kind: 'answer', answer: note.answer, ...at };
  if (note.kind === 'failed') return { kind: 'failed', why: text(note.why) ?? '', ...(typeof note.reply === 'string' && { reply: note.reply }), ...at };
}

function readUsageNote(raw: unknown): UsageNote | undefined {
  const note = record(raw);
  const plan = note.kind === 'plan' ? readPlanLimits(note.plan) : undefined;
  if (plan) return { kind: 'plan', plan };
  const turn = note.kind === 'turn' ? readTurnSpend(note.turn) : undefined;
  if (turn) return { kind: 'turn', turn };
}

class Cap extends Transform {
  private run = 0;
  _transform(chunk: Buffer, _encoding: string, done: (error?: Error | null, data?: Buffer) => void) {
    let start = 0;
    for (let i = chunk.indexOf(10); i >= 0; i = chunk.indexOf(10, start)) {
      if (this.run + i - start > LINE_MAX) return done(new Error('line too long'));
      this.run = 0;
      start = i + 1;
    }
    this.run += chunk.length - start;
    done(this.run > LINE_MAX ? new Error('line too long') : null, chunk);
  }
}

function linesOf(socket: net.Socket) {
  const capped = socket.pipe(new Cap());
  capped.on('error', () => socket.destroy());
  return capped;
}

function head(socket: net.Socket) {
  return new Promise<{ line: string; rest: Buffer; all: Buffer } | null>((resolve) => {
    let all = Buffer.alloc(0);
    const onClose = () => resolve(null);
    const onData = (chunk: Buffer) => {
      all = Buffer.concat([all, chunk]);
      const end = all.indexOf(10);
      if (end < 0 && all.length <= LINE_MAX) return;
      socket.off('data', onData).off('close', onClose).pause();
      if (end < 0) {
        socket.destroy();
        return resolve(null);
      }
      resolve({ line: all.subarray(0, end).toString(), rest: all.subarray(end + 1), all });
    };
    socket.on('data', onData).once('close', onClose);
  });
}

function connect(file: string) {
  return new Promise<net.Socket>((resolve, reject) => {
    const socket = net.connect(file);
    socket.once('error', (error: NodeJS.ErrnoException) => reject(['ENOENT', 'ECONNREFUSED'].includes(error.code ?? '') ? new Error(`The agent is not running: nothing listens on ${file}.`) : error));
    socket.once('connect', () => {
      socket.removeAllListeners('error').on('error', () => undefined);
      resolve(socket);
    });
  });
}

async function dial(file: string, role: Hello['role'], version: string, handle?: ConstructorParameters<typeof Peer>[0]['handle'], notified?: ConstructorParameters<typeof Peer>[0]['notified']) {
  const socket = await connect(file);
  const peer = new Peer({ input: linesOf(socket), output: socket, handle, notified });
  const gone = new Promise<void>((resolve) => socket.once('close', () => (peer.fail(new Error('The keyholder went away.')), resolve())));
  const { username } = os.userInfo();
  const nonce = randomBytes(16).toString('hex');
  const { version: keyholder, proof } = await peer.request<{ version: string; proof?: unknown }>('hello', { role, version, uid: process.getuid?.() ?? -1, user: username, home: os.homedir(), nonce } satisfies Hello).catch((error: unknown) => (socket.destroy(), Promise.reject(error)));
  if (!proves(file, nonce, proof)) throw (socket.destroy(), new Error(`What answers on ${file} is not your agent.`));
  return { peer, socket, gone, version: keyholder };
}

export async function callRoom<T = { text: string }>(file: string, method: string, params: object, version: string) {
  const { peer, socket } = await dial(file, 'cli', version);
  try {
    return await peer.request<T>(method, params);
  } finally {
    socket.destroy();
  }
}

export async function askUpdater(file: string) {
  try {
    const { peer, socket, version } = await dial(file, 'updater', '');
    try {
      return { version, busy: strings((await peer.request<{ busy: unknown }>('busy', {})).busy, 100) };
    } finally {
      socket.destroy();
    }
  } catch {
    return undefined;
  }
}

interface Turn {
  progress?: (sentence: string) => void;
  events?: (event: SessionEventDTO) => void;
  about?: (about: SessionAboutDTO) => void;
  compacted?: () => void;
  point?: (at: string) => void;
  reminded?: () => void;
  text?: (text: string, thinking?: boolean) => void;
  permit?: Permit;
  uploads: Map<string, string>;
}

export class Room {
  private server?: net.Server;
  runner?: { peer: Peer; gone: AbortController; hello: Hello };
  private readonly waiting: Array<(signal: AbortSignal) => void> = [];
  private readonly transfers = new Map<string, { file: string; op: 'get' | 'put'; at: number; max: number }>();
  readonly turns = new Map<string, Turn>();
  readonly laters = new Map<string, (note: Later) => void>();
  readonly bench = new SocketBench(this);
  private handlers?: Handlers;
  private key?: string;
  private readonly sockets = new Set<net.Socket>();
  private readonly pages = new Set<Peer>();
  private self?: number;
  private isBusy = false;

  constructor(readonly options: { version: string; transferMs?: number; worktrees?: string }) {}

  up() {
    return this.runner ? Promise.resolve(this.runner.gone.signal) : new Promise<AbortSignal>((resolve) => this.waiting.push(resolve));
  }

  async listen(file: string, handlers: Handlers) {
    this.handlers = handlers;
    this.key = keyOf(file);
    // On Windows it is a named pipe, which has no folder, no file to remove and no mode (R-077).
    const pipe = process.platform === 'win32';
    if (!pipe) await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    if (await connect(file).then((s) => (s.destroy(), true), () => false)) throw new Error(`Another keyholder already listens on ${file}.`);
    if (!pipe) await fs.rm(file, { force: true });
    this.server = net.createServer((socket) => void this.accept(socket));
    await new Promise<void>((resolve, reject) => this.server!.once('error', reject).listen(file, resolve));
    if (!pipe) await fs.chmod(file, 0o770);
  }

  get paged() {
    return this.pages.size > 0;
  }

  message(message: MessageDTO) {
    for (const page of this.pages) page.notify('message', { message });
  }

  live(live: LiveDTO) {
    for (const page of this.pages) page.notify('live', live);
  }

  account(id: number) {
    this.self = id;
    for (const page of this.pages) page.notify('self', { id });
  }

  busy(on: boolean) {
    if (this.isBusy === on) return;
    this.isBusy = on;
    for (const page of this.pages) page.notify('busy', { busy: on });
  }

  close() {
    this.server?.close();
    this.sockets.forEach((socket) => socket.destroy());
  }

  transfer(file: string, op: 'get' | 'put', max = BUNDLE_MAX) {
    const now = Date.now();
    for (const [id, t] of this.transfers) if (now - t.at > (this.options.transferMs ?? TRANSFER_MS)) this.transfers.delete(id);
    const id = randomBytes(16).toString('hex');
    this.transfers.set(id, { file, op, at: now, max });
    return id;
  }

  private async accept(socket: net.Socket) {
    socket.on('error', () => undefined);
    this.sockets.add(socket.once('close', () => this.sockets.delete(socket)));
    const first = await head(socket);
    if (!first) return;
    const header = (() => {
      try {
        return record(JSON.parse(first.line));
      } catch {
        return {};
      }
    })();
    if (typeof header.transfer === 'string') return this.side(socket, header, first.rest);
    socket.unshift(first.all);
    this.serve(socket);
  }

  private side(socket: net.Socket, header: Record<string, unknown>, rest: Buffer) {
    const id = String(header.transfer);
    const t = this.transfers.get(id);
    this.transfers.delete(id);
    if (!t || t.op !== header.op || Date.now() - t.at > (this.options.transferMs ?? TRANSFER_MS)) return void socket.destroy();
    if (t.op === 'get') return void pipeline(createReadStream(t.file), socket).catch(() => socket.destroy());
    const size = Number(header.size);
    if (!Number.isInteger(size) || size < 1 || size > t.max) return void socket.destroy();
    const out = createWriteStream(t.file, { mode: 0o600 }).on('error', () => socket.destroy());
    let got = 0;
    const fail = () => (socket.destroy(), out.once('close', () => void fs.rm(t.file, { force: true })), out.destroy());
    const take = (chunk: Buffer) => {
      got += chunk.length;
      if (got > size) return fail();
      if (!out.write(chunk)) {
        socket.pause();
        out.once('drain', () => socket.resume());
      }
      if (got === size) {
        socket.off('data', take);
        out.end(() => socket.end('ok\n'));
      }
    };
    socket.on('data', take).once('close', () => got < size && fail()).resume();
    if (rest.length) take(rest);
  }

  private serve(socket: net.Socket) {
    let role: Hello['role'] | undefined;
    let mine: NonNullable<Room['runner']> | undefined;
    const peer = new Peer({
      input: linesOf(socket),
      output: socket,
      handle: async (method, params) => {
        if (method === 'hello' && !role) return this.hello(peer, record(params), (r, m) => ((role = r), (mine = m)));
        if (role === 'runner') return this.fromRunner(method, record(params));
        if (role === 'cli') return this.fromCli(method, record(params));
        if (role === 'updater') return this.fromUpdater(method);
        if (role === 'page') {
          if (method !== 'deliver') throw new RpcError(-32601, `The page may not ask ${method}.`);
          const message = readMessage(record(params).message);
          if (message) await this.handlers!.deliver(message);
          return {};
        }
        throw new RpcError(FIRST, 'Say hello first.');
      },
      notified: (method, params) => {
        const { id, sentence } = record(params);
        if (role === 'runner' && method === 'progress') this.turns.get(String(id))?.progress?.(text(sentence, 500) ?? '');
        if (role === 'runner' && method === 'events') for (const event of readEvents(record(params).events)) this.turns.get(String(id))?.events?.(event);
        const about = role === 'runner' && method === 'about' ? readAbout(record(params).about) : undefined;
        if (about) this.turns.get(String(id))?.about?.(about);
        if (role === 'runner' && method === 'compacted') this.turns.get(String(id))?.compacted?.();
        if (role === 'runner' && method === 'point') this.turns.get(String(id))?.point?.(text(record(params).at, 200) ?? '');
        if (role === 'runner' && method === 'reminded') this.turns.get(String(id))?.reminded?.();
        const said = record(params).text;
        if (role === 'runner' && method === 'text' && typeof said === 'string') this.turns.get(String(id))?.text?.(said.slice(-LIMITS.messageLength), record(params).thinking === true);
        const note = role === 'runner' && method === 'later' ? readLater(record(params).note) : undefined;
        if (note) this.laters.get(String(record(params).session))?.(note);
        const usage = role === 'runner' && method === 'usage' ? readUsageNote(record(params).note) : undefined;
        const from = SUPPORTED.find((s) => s.name === record(params).harness);
        if (usage && from) this.bench.metered?.(from.name, usage);
      },
    });
    socket.once('close', () => {
      this.pages.delete(peer);
      if (!mine || this.runner !== mine) return;
      this.runner = undefined;
      peer.fail(new Error('The runner went away.'));
      mine.gone.abort();
    });
  }

  private hello(peer: Peer, params: Record<string, unknown>, set: (role: Hello['role'], runner?: NonNullable<Room['runner']>) => void) {
    const { role, version, uid, user, home, nonce } = params;
    if (role !== 'runner' && role !== 'cli' && role !== 'updater' && role !== 'page') throw new RpcError(FIRST, 'Say who you are.');
    if (role === 'page') {
      this.pages.add(peer);
      if (this.self) peer.notify('self', { id: this.self });
      if (this.isBusy) peer.notify('busy', { busy: true });
    }
    if (role !== 'updater' && role !== 'page' && version !== this.options.version) throw new RpcError(VERSION, `The keyholder is version ${this.options.version} and you are ${String(version)}. Update the older one.`);
    if (role === 'runner') {
      if (this.runner) throw new RpcError(BUSY, 'Another runner is connected.');
      const gone = new AbortController();
      const runner = { peer, gone, hello: { role: 'runner' as const, version: this.options.version, uid: Number(uid), user: text(user, 100) ?? '', home: text(home, 1000) ?? '' } };
      this.runner = runner;
      set(role, runner);
      for (const resolve of this.waiting.splice(0)) resolve(gone.signal);
    } else set(role);
    return { version: this.options.version, ...(this.key && typeof nonce === 'string' && { proof: proofOf(this.key, nonce) }) };
  }

  private async fromRunner(method: string, params: Record<string, unknown>) {
    const turn = this.turns.get(String(params.id));
    if (method === 'upload' && turn?.permit?.shot) {
      const file = path.join(os.tmpdir(), `webchat-shot-${randomUUID()}`);
      const transfer = this.transfer(file, 'put', LIMITS.fileBytes);
      turn.uploads.set(transfer, file);
      return { transfer };
    }
    if (method === 'shot' && turn?.permit?.shot) {
      const file = turn.uploads.get(String(params.transfer));
      if (!file) throw mismatch();
      turn.uploads.delete(String(params.transfer));
      const png = await fs.readFile(file).finally(() => fs.rm(file, { force: true }));
      return turn.permit.shot(new Uint8Array(png), text(params.caption) ?? '');
    }
    if (method !== 'approve' || !turn?.permit) throw new RpcError(-32601, `The runner may not ask ${method} now.`);
    const ask = record(params.ask);
    if (!KINDS.includes(String(ask.kind)) || typeof ask.detail !== 'string') throw mismatch();
    const questions = readQuestions(ask.questions);
    return turn.permit.ask({ ...(typeof ask.tool === 'string' && { tool: ask.tool.slice(0, 200) }), kind: ask.kind as Ask['kind'], paths: strings(ask.paths, 100), detail: ask.detail, ...(questions && { questions }), ...(ask.unshown === true && { unshown: true }), ...(ask.once === true && { once: true }), ...(typeof ask.plan === 'string' && { plan: ask.plan, auto: ask.auto === true }) });
  }

  private async fromUpdater(method: string) {
    if (method !== 'busy') throw new RpcError(-32601, `The updater may ask only busy, not ${method}.`);
    return { busy: await this.handlers!.working() };
  }

  private async fromCli(method: string, params: Record<string, unknown>) {
    const handlers = this.handlers!;
    switch (method) {
      case 'request': {
        const { kind, harness, repo, dir, file, text: card } = params;
        if (kind === 'card') {
          if (typeof repo !== 'string' || !isRepoName(repo) || typeof file !== 'string' || !/^docs\/(roadmap|decisions)\/[^/]+\.md$/.test(file) || typeof card !== 'string') throw new Error('Name a repository and a file under docs/roadmap/ or docs/decisions/.');
          return handlers.requestCard(repo, file, card);
        }
        if (kind === 'link') {
          const named = SUPPORTED.find((s) => s.name === harness);
          if (!named) throw new Error('That is no harness WebChat supports.');
          return { text: await handlers.requestLink(named.name) };
        }
        if (kind !== 'connect' || (repo !== undefined && (typeof repo !== 'string' || !isRepoName(repo))) || typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('Name the folder, and its repository if it has one.');
        return { text: await handlers.requestConnect(dir, repo) };
      }
      case 'sleep':
        return { text: await handlers.goToSleep() };
      case 'wake':
        return { text: await handlers.wake() };
      case 'status':
        return { ...(await handlers.status()), runner: !!this.runner };
      default:
        throw new RpcError(-32601, `Unknown command ${method}.`);
    }
  }
}

export class SocketBench implements Bench {
  metered?: Bench['metered'];

  constructor(private readonly room: Room) {}

  private call<T = unknown>(method: string, params: object) {
    const runner = this.room.runner;
    if (!runner) return Promise.reject(new Error(NO_RUNNER));
    return runner.peer.request<T>(method, params);
  }

  async harnesses() {
    const list = await this.call<unknown>('harnesses', {});
    if (!Array.isArray(list)) throw mismatch();
    return list.flatMap((value): HarnessInfo[] => {
      const h = record(value);
      const offers = record(h.offers);
      if (!SUPPORTED.some((s) => s.name === h.name)) return [];
      const efforts = readEfforts(offers.efforts);
      return [{ name: h.name as string, path: text(h.path, 1000), version: text(h.version, 100), signedIn: typeof h.signedIn === 'boolean' ? h.signedIn : undefined, ...(typeof h.subscription === 'boolean' && { subscription: h.subscription }), offers: { instructions: text(offers.instructions, 1000), skills: text(offers.skills, 1000), knobs: strings(offers.knobs, 20), ...(offers.team === true && { team: true as const }), ...(Array.isArray(offers.models) && { models: modelNames(offers.models) }), ...(efforts && { efforts }) }, asks: h.asks === true, commits: h.commits !== false, ...(typeof h.warning === 'string' && { warning: h.warning.slice(0, 1000) }) }];
    });
  }

  async refusal(harness: string) {
    return text(await this.call('refusal', { harness })) ?? undefined;
  }

  async models(harness: string) {
    const { models, efforts } = record(await this.call('models', { harness }));
    return { models: modelNames(models), efforts: readEfforts(efforts) };
  }

  async apply(choice: SetupChoice) {
    await this.call('apply', { choice });
  }

  async ownerSetup() {
    const { claudeMd, skills } = record(await this.call('ownerSetup', {}));
    if (typeof claudeMd !== 'boolean' || !Array.isArray(skills)) throw mismatch();
    return {
      claudeMd,
      skills: skills.slice(0, LIMITS.setupSkills).flatMap((value) => {
        const { name, description } = record(value);
        return typeof name === 'string' && SKILL_NAME.test(name) ? [{ name, description: text(description, LIMITS.skillDescriptionLength) ?? '' }] : [];
      }),
    };
  }

  async folders(marks: Array<{ repo: string; dir: string }>) {
    const found = await this.call<unknown>('folders', { marks });
    if (!Array.isArray(found)) throw mismatch();
    return found.flatMap((value): Folder[] => {
      const { repo, dir, origin } = record(value);
      const asked = marks.some((m) => m.dir === dir && m.repo.toLowerCase() === String(repo).toLowerCase());
      return asked && typeof repo === 'string' && isRepoName(repo) && typeof dir === 'string' ? [{ repo, dir, origin: text(origin, 1000) ?? '' }] : [];
    });
  }

  async checkout(dir: string) {
    const { exists, repo } = record(await this.call('checkout', { dir }));
    if (typeof exists !== 'boolean' || (repo !== null && !(typeof repo === 'string' && isRepoName(repo)))) throw mismatch();
    return { exists, repo };
  }

  async pickFolder(prompt?: string) {
    const dir = await this.call('pickFolder', prompt === undefined ? {} : { prompt });
    if (dir !== null && !(typeof dir === 'string' && path.isAbsolute(dir))) throw mismatch();
    return dir;
  }

  private async sent(file: string, send: (transfer: string) => Promise<unknown>) {
    await send(this.room.transfer(file, 'get')).catch((error: unknown) => {
      throw error instanceof RpcError && error.code === PREREQUISITES ? new PrerequisitesMissing() : error;
    });
  }

  take(dir: string, file: string, base: string, other?: boolean) {
    return this.sent(file, (transfer) => this.call('take', { dir, transfer, base, other }));
  }

  clone(dir: string, repo: string, file: string, base: string) {
    return this.sent(file, (transfer) => this.call('clone', { dir, repo, transfer, base }));
  }

  async prepare(job: Parameters<Bench['prepare']>[0]) {
    const { branch, worktree, alike } = record(await this.call('prepare', job));
    const runs = this.room.options.worktrees;
    const rest = typeof branch === 'string' && branch.startsWith(`agent/${job.slug}`) ? branch.slice(`agent/${job.slug}`.length) : undefined;
    if (rest === undefined || !/^(-\d+)?$/.test(rest) || job.taken.includes(branch as string)) throw mismatch();
    if (typeof worktree !== 'string' || !runs || !worktree.startsWith(runs + path.sep) || path.resolve(worktree) !== worktree) throw mismatch();
    return { branch: branch as string, worktree, ...(job.like && alike === true && { alike: true as const }) };
  }

  async reopen(job: { dir: string; worktree: string; branch: string; to?: string }) {
    await this.call('reopen', job);
  }

  async retire(job: { worktree: string; branch: string; tip: string }) {
    const kept = (await this.call<unknown>('retire', job)) ?? undefined;
    if (kept !== undefined && kept !== 'worktree' && kept !== 'branch') throw mismatch();
    return kept;
  }

  async commit(job: { worktree: string; message: string; allowEmpty?: true; leftovers?: true }) {
    const head = await this.call<unknown>('commit', job);
    if (typeof head !== 'string' || !SHA.test(head)) throw mismatch();
    return head;
  }

  async bundle({ file, ...job }: { worktree: string; branch: string; since: string; file: string }) {
    const made = record(await this.call('bundle', { ...job, transfer: this.room.transfer(file, 'put') }));
    if (made.empty === true) return;
    const { head, bytes, sha256 } = made;
    if (typeof head !== 'string' || !SHA.test(head) || !Number.isInteger(bytes) || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) throw mismatch();
    return { head, bytes: bytes as number, sha256 };
  }

  async scratch(job: { scratch?: string; dir?: string; base?: string; tip?: string; fetched?: string }) {
    const { scratch, fetched } = record(await this.call('scratch', job));
    if (typeof scratch !== 'string' || !path.isAbsolute(scratch) || (fetched !== undefined && typeof fetched !== 'string')) throw mismatch();
    return { scratch, fetched };
  }

  async drop(scratch: string) {
    await this.call('drop', { scratch });
  }

  async turn(job: TurnJob, { signal, progress, events, about, compacted, point, reminded, text, later, permit }: Parameters<Bench['turn']>[1]) {
    if (signal.aborted) throw new Error(CANCELLED);
    const id = randomUUID();
    const asked = permit?.();
    this.room.turns.set(id, { progress, events, about, compacted, point, reminded, text, permit: asked, uploads: new Map() });
    if (later) this.room.laters.set(job.session, later);
    const cancel = () => this.room.runner?.peer.notify('cancel', { id });
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const { answer, applied, slip } = record(await this.call('turn', { ...job, id, asks: !!asked, texts: !!text, later: !!later }).catch((error: unknown) => {
        throw error instanceof RpcError && error.code === FORK_REFUSED ? new ForkRefused() : error;
      }));
      if (slip) {
        const { message, missing, said, reply } = record(slip);
        throw new NoForm(String(message), String(missing), String(said), typeof reply === 'string' ? reply : undefined);
      }
      const misfit = fits(job.schema, answer);
      const { claudeMd, skills, noAttribution, own } = record(applied);
      if (misfit || typeof claudeMd !== 'boolean' || typeof noAttribution !== 'boolean') throw new Error(`The runner's answer does not fit: ${misfit ?? 'what it loaded'}.`);
      return { answer, applied: { claudeMd, skills: strings(skills, LIMITS.setupSkills).filter((n) => SKILL_NAME.test(n)), noAttribution, ...(job.own && strings(own, 1)[0] === job.harness && { own: [job.harness] }) } };
    } finally {
      signal.removeEventListener('abort', cancel);
      for (const file of this.room.turns.get(id)!.uploads.values()) await fs.rm(file, { force: true });
      this.room.turns.delete(id);
      asked?.done();
    }
  }

  async sessions(harness: string, dir: string) {
    return readTerminalSessions(await this.call('sessions', { harness, dir }));
  }

  async changes(dir: string) {
    const { branch, files } = record(await this.call('changes', { dir }));
    if (typeof branch !== 'string' || !Array.isArray(files) || !files.every((f) => typeof f === 'string' && f.length <= LIMITS.changedPathLength)) throw mismatch();
    return { branch: branch.slice(0, 250), files: (files as string[]).slice(0, LIMITS.changedPaths) };
  }

  async files(dir: string) {
    return strings(await this.call('files', { dir }), LIMITS.fileListBytes).filter((f) => f.length <= LIMITS.pathLength);
  }

  async steer(harness: string, session: string, text: string) {
    await this.call('steer', { harness, session, text });
  }

  async changeList(dir: string, to: string) {
    return readChangeList((await this.call<Record<string, unknown> | null>('changeList', { dir, to })) ?? undefined);
  }

  async patch(dir: string, to: string, file: string) {
    return readPatch((await this.call<Record<string, unknown> | null>('patch', { dir, to, file })) ?? undefined);
  }

  async end(session?: string) {
    if (this.room.runner) await this.call('end', { session });
    if (session) this.room.laters.delete(session);
    else this.room.laters.clear();
  }
}

export async function connectRunner({ file, bench, version }: { file: string; bench: LocalBench; version: string }) {
  const turns = new Map<string, AbortController>();
  const fetched = async (transfer: string, use: (bundle: string) => Promise<unknown>) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-transfer-'));
    try {
      const bundle = path.join(dir, 'in.bundle');
      const socket = await connect(file);
      socket.write(`${JSON.stringify({ transfer, op: 'get' })}\n`);
      await pipeline(socket, createWriteStream(bundle, { mode: 0o600 }));
      if (!(await fs.stat(bundle)).size) throw new Error('The keyholder would not send the bundle.');
      await use(bundle);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  };
  const put = async (transfer: unknown, size: number, bytes: NodeJS.ReadableStream) => {
    const socket = await connect(file);
    socket.write(`${JSON.stringify({ transfer, op: 'put', size })}\n`);
    const answered = new Promise<string>((resolve) => socket.once('data', (d: Buffer) => resolve(d.toString())).once('close', () => resolve('')));
    await pipeline(bytes, socket, { end: false }).catch(() => socket.destroy());
    if ((await answered).trim() !== 'ok') throw new Error('The keyholder did not take the bytes.');
    socket.destroy();
  };
  const { peer, gone, socket } = await dial(
    file,
    'runner',
    version,
    async (method, p) => {
      const params = record(p);
      switch (method) {
        case 'harnesses':
          return bench.harnesses();
        case 'refusal':
          return bench.refusal(String(params.harness));
        case 'models':
          return bench.models(String(params.harness));
        case 'apply':
          return bench.apply(params.choice as SetupChoice);
        case 'ownerSetup':
          return bench.ownerSetup();
        case 'folders':
          return bench.folders(params.marks as Array<{ repo: string; dir: string }>);
        case 'sessions':
          return bench.sessions(String(params.harness), String(params.dir));
        case 'checkout':
          return bench.checkout(String(params.dir));
        case 'changes':
          return bench.changes(String(params.dir));
        case 'files':
          return bench.files(String(params.dir));
        case 'changeList':
          return bench.changeList(String(params.dir), String(params.to));
        case 'patch':
          return bench.patch(String(params.dir), String(params.to), String(params.file));
        case 'pickFolder':
          return bench.pickFolder(typeof params.prompt === 'string' ? params.prompt : undefined);
        case 'take':
        case 'clone':
          return fetched(String(params.transfer), async (bundle) => {
            try {
              if (method === 'take') await bench.take(String(params.dir), bundle, String(params.base), params.other === true);
              else await bench.clone(String(params.dir), String(params.repo), bundle, String(params.base));
            } catch (error) {
              throw error instanceof PrerequisitesMissing ? new RpcError(PREREQUISITES, error.message) : error;
            }
          });
        case 'prepare':
          return bench.prepare(params as Parameters<Bench['prepare']>[0]);
        case 'reopen':
          return bench.reopen(params as Parameters<Bench['reopen']>[0]);
        case 'retire':
          return bench.retire(params as Parameters<Bench['retire']>[0]);
        case 'commit':
          return bench.commit(params as Parameters<Bench['commit']>[0]);
        case 'bundle': {
          const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-transfer-'));
          try {
            const file_ = path.join(dir, 'out.bundle');
            const made = await bench.bundle({ worktree: String(params.worktree), branch: String(params.branch), since: String(params.since), file: file_ });
            if (!made) return { empty: true };
            await put(params.transfer, made.bytes, createReadStream(file_));
            return made;
          } finally {
            await fs.rm(dir, { recursive: true, force: true });
          }
        }
        case 'scratch':
          return bench.scratch(params);
        case 'drop':
          return bench.drop(String(params.scratch));
        case 'turn': {
          const id = String(params.id);
          const controller = new AbortController();
          turns.set(id, controller);
          const permit = params.asks
            ? () => {
                const quiet = new Quiet();
                const shot = async (png: Uint8Array<ArrayBuffer>, caption: string) => {
                  const { transfer } = record(await peer.request('upload', { id }));
                  await put(transfer, png.length, Readable.from([png]));
                  return String(await peer.request('shot', { id, transfer, caption }));
                };
                return { quiet, ask: (ask: Ask) => quiet.during(peer.request<Reply>('approve', { id, ask })), done: () => undefined, shot };
              }
            : undefined;
          try {
            return await bench.turn(params as unknown as TurnJob, { signal: controller.signal, progress: (sentence) => peer.notify('progress', { id, sentence }), events: (event) => peer.notify('events', { id, events: [event] }), about: (about) => peer.notify('about', { id, about }), compacted: () => peer.notify('compacted', { id }), point: (at) => peer.notify('point', { id, at }), reminded: () => peer.notify('reminded', { id }), ...(params.texts === true && { text: (text: string, thinking?: boolean) => peer.notify('text', { id, text, ...(thinking && { thinking }) }) }), ...(params.later === true && { later: relay(peer, String(params.session)) }), permit });
          } catch (error) {
            if (error instanceof ForkRefused) throw new RpcError(FORK_REFUSED, 'The harness refused the fork.');
            if (!(error instanceof NoForm)) throw error;
            return { slip: { message: error.message, missing: error.missing, said: error.said, reply: error.reply } };
          } finally {
            turns.delete(id);
          }
        }
        case 'steer':
          return bench.steer(String(params.harness), String(params.session), String(params.text));
        case 'end':
          return bench.end(params.session as string | undefined);
        default:
          throw new RpcError(-32601, `Unknown method ${method}.`);
      }
    },
    (method, p) => {
      if (method === 'cancel') turns.get(String(record(p).id))?.abort();
    },
  );
  bench.metered = (harness, note) => peer.notify('usage', { harness, note });
  void gone.then(() => turns.forEach((c) => c.abort()));
  return { closed: gone, close: () => socket.destroy() };
}

export async function runRunner(options: Parameters<typeof connectRunner>[0] & { signal?: AbortSignal; say?: (message: string) => void; changed?: () => boolean }) {
  while (!options.signal?.aborted) {
    try {
      await (await connectRunner(options)).closed;
    } catch (error) {
      if (error instanceof RpcError && error.code === VERSION && options.changed?.()) return 'stale';
      options.say?.(error instanceof Error ? error.message : String(error));
    }
    await sleep(RETRY_MS, undefined, { signal: options.signal }).catch(() => undefined);
  }
}
