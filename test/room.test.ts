import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { isDeepStrictEqual, promisify } from 'node:util';
import { NoForm, noForm } from '../agent/answer.ts';
import { LocalBench, PrerequisitesMissing, type Permit } from '../agent/bench.ts';
import { ForkRefused, type Ask, type Harness, type Turn, type UsageNote } from '../agent/harness.ts';
import { Quiet } from '../agent/runner.ts';
import { askUpdater, callRoom, connectRunner, LINE_MAX, Room, runRunner, type Handlers } from '../agent/room.ts';
import { Channel } from '../desktop/channel.ts';
import type { MessageDTO } from '../shared/types.ts';

const sh = promisify(execFile);
const VERSION = '1.2.3';
const SCHEMA = { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function recorder(to: string, file: string) {
  const seen: Buffer[] = [];
  const server = net.createServer((client) => {
    const upstream = net.connect(to);
    for (const s of [client, upstream]) s.on('error', () => undefined).on('data', (d: Buffer) => seen.push(d));
    client.pipe(upstream);
    upstream.pipe(client);
    client.on('close', () => upstream.destroy());
  });
  await new Promise<void>((resolve) => server.listen(file, resolve));
  return { server, all: () => Buffer.concat(seen) };
}

function talk(file: string, ...writes: Array<Buffer | string | number>) {
  return new Promise<Buffer>((resolve) => {
    const socket = net.connect(file);
    const got: Buffer[] = [];
    socket.on('error', () => undefined).on('data', (d: Buffer) => got.push(d)).on('close', () => resolve(Buffer.concat(got)));
    socket.on('connect', async () => {
      for (const w of writes) await (typeof w === 'number' ? wait(w) : new Promise((done) => socket.write(w, done)));
      setTimeout(() => socket.end(), 300).unref();
    });
  });
}

describe('the room', () => {
  let root: string;
  let file: string;
  let room: Room;
  let keys: string;
  let calls: string[];
  let running: string[];
  let closers: Array<() => void>;
  let work: (turn: Turn) => Promise<unknown>;
  const handlers: Handlers = {
    goToSleep: async () => (calls.push('sleep'), 'sleep done'),
    wake: async () => (calls.push('wake'), 'wake done'),
    status: async () => (calls.push('status'), { text: 'status done', paired: true, asleep: false }),
    working: async () => running,
    requestLink: async (harness) => (calls.push(`link ${harness}`), `Asked to link ${harness}.`),
    requestConnect: async (dir, repo) => (calls.push(`connect ${repo} ${dir}`), `Asked to connect ${repo}.`),
    requestCard: async (repo, file) => (calls.push(`card ${repo} ${file}`), { text: 'Added.', card: 'R-7' }),
    deliver: async (message) => void calls.push(`deliver ${message.id}`),
  };
  const harness = {
    name: 'Claude Code',
    asks: true,
    commits: true,
    refusal: async () => undefined,
    offers: () => ({ knobs: ['noAttribution'], team: true }),
    found: async () => ({ path: '/usr/bin/claude', version: '2.1.0', signedIn: true }),
    apply: async () => undefined,
    turn: (turn: Turn) => work(turn),
    end: async () => undefined,
  } as unknown as Harness;
  const job = (cwd: string, schema: object = SCHEMA) => ({ harness: 'Claude Code', cwd, session: 's-1', resume: false, message: 'Do the card. canary-message', schema, schemas: [schema], setup: { claudeMd: false, skills: [], noAttribution: false } });
  const run = (bench: Room['bench'], cwd: string, permit?: () => Permit, schema?: object) => bench.turn(job(cwd, schema), { signal: new AbortController().signal, permit });
  const runner = async (to = file) => {
    const connected = await connectRunner({ file: to, bench: new LocalBench([harness], undefined, keys), version: VERSION });
    closers.push(connected.close);
    return connected;
  };

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-room-')));
    keys = path.join(root, 'keys');
    await fs.mkdir(keys);
    file = path.join(root, 'k.sock');
    calls = [];
    running = [];
    closers = [];
    work = async () => ({ note: 'done' });
    room = new Room({ version: VERSION, worktrees: path.join(root, 'worktrees') });
    await room.listen(file, handlers);
  });
  afterEach(async () => {
    closers.forEach((close) => close());
    room.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  test('says hello, and checks the harnesses it reports against the supported list', async () => {
    const waiting = room.up();
    await runner();
    assert.ok((await waiting).aborted === false);
    assert.equal(room.runner?.hello.home, os.homedir());
    assert.deepEqual(await room.bench.harnesses(), [{ name: 'Claude Code', path: '/usr/bin/claude', version: '2.1.0', signedIn: true, offers: { instructions: undefined, skills: undefined, knobs: ['noAttribution'], team: true }, asks: true, commits: true }]);
    const other = { ...harness, name: 'Not supported' } as Harness;
    closers.pop()!();
    await wait(50);
    closers.push((await connectRunner({ file, bench: new LocalBench([harness, other]), version: VERSION })).close);
    assert.deepEqual((await room.bench.harnesses()).map((h) => h.name), ['Claude Code'], 'a name WebChat does not support is not one');
  });

  test('hears the usage notes of the harnesses it supports, and drops what does not fit (R-55)', async () => {
    const heard: unknown[][] = [];
    room.bench.metered = (name, note) => void heard.push([name, note]);
    const say = new Map<string, (note: UsageNote) => void>();
    const meters = (name: string) => ({ ...harness, name, meter: (hear) => void say.set(name, hear) }) as Harness;
    let found = [meters('Claude Code'), meters('Not supported')];
    const bench = new LocalBench(found, async () => found, keys);
    closers.push((await connectRunner({ file, bench, version: VERSION })).close);
    const plan = { kind: 'plan' as const, plan: { limits: { session: 12 }, ends: { session: 1798800000 } } };
    const turn = { kind: 'turn' as const, turn: { ms: 5, models: [{ model: 'opus', tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, usd: 0.5 }] } };
    for (const note of [plan, turn]) for (const hear of say.values()) hear(note);
    say.get('Claude Code')!({ kind: 'plan', plan: { limits: { session: 101 } } });
    say.get('Claude Code')!({ kind: 'turn', turn: { ms: -1, models: [] } });
    found = [found[0]!, meters('Codex')];
    await room.bench.harnesses();
    say.get('Codex')!(turn);
    await room.bench.harnesses();
    assert.deepEqual(heard, [['Claude Code', plan], ['Claude Code', turn], ['Codex', turn]]);
  });

  test('hands a message to a running turn, and tells a refusal and a coding agent that cannot take one (R-50)', async () => {
    const taken: string[][] = [];
    const steers = { ...harness, steer: async (session: string, text: string) => (text === 'Late.' ? Promise.reject(new Error('no active turn to steer')) : void taken.push([session, text])) } as Harness;
    closers.push((await connectRunner({ file, bench: new LocalBench([steers], undefined, keys), version: VERSION })).close);
    await room.bench.steer('Claude Code', 's-1', 'Use tabs.');
    await assert.rejects(room.bench.steer('Claude Code', 's-1', 'Late.'), /no active turn to steer/);
    assert.deepEqual(taken, [['s-1', 'Use tabs.']]);
    await assert.rejects(new LocalBench([harness], undefined, keys).steer('Claude Code', 's-1', 'Use tabs.'), /Claude Code takes no message/);
  });

  test('refuses a second runner while the first is open, and a runner of another version', async () => {
    await runner();
    await assert.rejects(runner(), /Another runner is connected/);
    closers.pop()!();
    await assert.rejects(connectRunner({ file, bench: new LocalBench([]), version: '9.9.9' }), /version/);
    await wait(50);
    await runner();
    assert.ok(room.runner);
  });

  test('a connection says hello once, so a runner that closes always gives up its place', async () => {
    const line = (id: number, method: string, params: object) => `${JSON.stringify({ id, method, params })}\n`;
    const hello = (role: string) => ({ role, version: VERSION, uid: 1, user: 'u', home: '/h' });
    const said = (await talk(file, line(1, 'hello', hello('runner')) + line(2, 'hello', hello('cli')))).toString().trim().split('\n').map((l) => JSON.parse(l) as { result?: unknown; error?: { message: string } });
    assert.deepEqual(said[0]?.result, { version: VERSION });
    assert.match(said[1]?.error?.message ?? '', /hello/);
    await wait(50);
    assert.equal(room.runner, undefined);
    await runner();
  });

  test('lets the updater ask what runs at any version, and nothing else, without taking a runner’s place', async () => {
    running = ['K-1', 'your question'];
    assert.deepEqual(await askUpdater(file), { version: VERSION, busy: ['K-1', 'your question'] });
    const line = (id: number, method: string, params: object) => `${JSON.stringify({ id, method, params })}\n`;
    const said = (await talk(file, line(1, 'hello', { role: 'updater', version: '0.0.1' }) + line(2, 'status', {}) + line(3, 'sleep', {}))).toString().trim().split('\n').map((l) => JSON.parse(l) as { id: number; result?: unknown; error?: { message: string } });
    assert.deepEqual(said[0]?.result, { version: VERSION });
    assert.match(said[1]!.error!.message, /may ask only busy, not status/);
    assert.match(said[2]!.error!.message, /may ask only busy, not sleep/);
    assert.deepEqual(calls, [], 'no handler ran');
    await runner();
    assert.ok(room.runner, 'the updater held no slot');
    assert.equal(await askUpdater(path.join(root, 'nobody.sock')), undefined);
  });

  test('lets the desktop app’s page hand over a sealed message at any version and ask nothing else, and tells it what the agent says and which account it is (R-077, R-080, D-177)', async () => {
    const line = (id: number, method: string, params: object) => `${JSON.stringify({ id, method, params })}\n`;
    const sealed = { id: 5, conversationId: 2, senderId: 1, kind: 'message', body: '', envelope: { v: 1, kid: 'k', iv: 'i', ct: 'c', sig: 's' }, urgent: false, createdAt: 1, clientId: 'c-1' };
    const said = (await talk(file, line(1, 'hello', { role: 'page', version: '0.0.1' }) + line(2, 'deliver', { message: sealed }) + line(3, 'deliver', { message: { ...sealed, envelope: null } }) + line(4, 'status', {})))
      .toString()
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { id: number; result?: unknown; error?: { message: string } })
      .sort((a, b) => a.id - b.id);
    assert.deepEqual([said[0]?.result, said[1]?.result, said[2]?.result], [{ version: VERSION }, {}, {}]);
    assert.match(said[3]!.error!.message, /page may not ask status/);
    assert.deepEqual(calls, ['deliver 5'], 'only the sealed one reached the agent');

    const heard: unknown[] = [];
    const channel = new Channel({ socket: () => file, heard: (method, params) => heard.push([method, params]) });
    channel.open();
    closers.push(() => channel.close());
    while (!room.paged) await wait(10);
    room.message(sealed as MessageDTO);
    room.live({ chat: 2, to: 'c-1', text: 'It a' });
    room.account(9);
    await wait(100);
    assert.deepEqual(heard, [
      ['message', { message: sealed }],
      ['live', { chat: 2, to: 'c-1', text: 'It a' }],
      ['self', { id: 9 }],
    ]);
    const later: unknown[] = [];
    const again = new Channel({ socket: () => file, heard: (method, params) => later.push([method, params]) });
    again.open();
    closers.push(() => again.close());
    await wait(100);
    assert.deepEqual(later, [['self', { id: 9 }]]);

    const given: boolean[] = [];
    work = async (turn) => {
      given.push(!!turn.text);
      turn.text?.('It adds.');
      return { note: 'done' };
    };
    await runner();
    const texts: string[] = [];
    await room.bench.turn(job(root), { signal: new AbortController().signal, text: (text) => texts.push(text) });
    await run(room.bench, root);
    assert.deepEqual([given, texts], [[true, false], ['It adds.']]);
  });

  test('a runner leaves for its login service only when a keyholder of another version refuses it and its own program changed', async () => {
    const old = { file, bench: new LocalBench([]), version: '0.0.1', say: () => undefined };
    assert.equal(await runRunner({ ...old, changed: () => true }), 'stale');
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 300).unref();
    assert.equal(await runRunner({ ...old, changed: () => false, signal: stop.signal }), undefined, 'the loop stays while the program is the same');
  });

  test('fails at once while no runner is connected', async () => {
    await assert.rejects(room.bench.harnesses(), /not started the part of this agent/);
  });

  test('runs a turn: progress comes back, the rulebook answers here, and only the rest reaches the keyholder', async () => {
    const work_ = path.join(root, 'work');
    await fs.mkdir(work_);
    const sentences: string[] = [];
    const asked: Ask[] = [];
    const drink: Ask = { tool: 'AskUserQuestion', kind: 'other', paths: [], detail: 'Which?', questions: [{ header: 'Drink', question: 'Which?', options: [{ label: 'Tea', description: 'Hot' }, { label: 'Coffee', description: '' }] }] };
    const unshown: Ask = { tool: 'ask_question', kind: 'other', paths: [], detail: 'Which planet?', unshown: true };
    const once: Ask = { tool: 'send', kind: 'other', paths: [], detail: 'send', once: true };
    work = async (turn) => {
      turn.progress?.('Reading');
      const replies = await Promise.all([
        turn.ask!({ tool: 'Read', kind: 'read', paths: ['/elsewhere/x'], detail: 'Read /elsewhere/x' }),
        turn.ask!({ tool: 'Read', kind: 'read', paths: [path.join(work_, 'a.js')], detail: 'Read a.js' }),
        turn.ask!(drink),
      ]);
      assert.deepEqual(replies.slice(1), Array(2).fill({ allow: true, answers: ['Tea'] }));
      assert.equal(replies[0].allow, false);
      await turn.ask!({ tool: 'ExitPlanMode', kind: 'other', paths: [], detail: '', plan: '# Plan', auto: true });
      await turn.ask!(unshown);
      await turn.ask!(once);
      return { note: 'done' };
    };
    await runner();
    const permit = () => ({ ask: async (ask: Ask) => (asked.push(ask), { allow: true as const, answers: ['Tea'] }), quiet: new Quiet(), done: () => calls.push('done') });
    const result = await room.bench.turn(job(work_), { signal: new AbortController().signal, progress: (s) => sentences.push(s), permit });
    assert.deepEqual(result, { answer: { note: 'done' }, applied: { claudeMd: false, skills: [], noAttribution: false } });
    assert.deepEqual(sentences, ['Reading']);
    assert.deepEqual(asked, [{ tool: 'Read', kind: 'read', paths: [path.join(work_, 'a.js')], detail: 'Read a.js' }, drink, { tool: 'ExitPlanMode', kind: 'other', paths: [], detail: '', plan: '# Plan', auto: true }, unshown, once]);
    assert.deepEqual(calls, ['done'], 'the permit is done once the turn ends');
    assert.equal(room.turns.size, 0);
  });

  test('a wrong form crosses as one, with what the agent said and each reminder it got (K-166)', async () => {
    let [left, told] = [0, 0];
    work = async (turn) => {
      left = turn.reminders!;
      turn.reminded!();
      throw noForm('Claude stopped without an answer.', 'It adds. WebChat refused it.', 'It adds.');
    };
    await runner();
    const turn = room.bench.turn({ ...job(root), reminders: 1 }, { signal: new AbortController().signal, reminded: () => told++ });
    await assert.rejects(turn, (e) => e instanceof NoForm && isDeepStrictEqual({ ...e, message: e.message }, { message: 'Claude stopped without an answer.', missing: 'came without the form that says how it ended', said: 'It adds. WebChat refused it.', reply: 'It adds.' }));
    assert.deepEqual([left, told], [1, 1]);
    work = async () => {
      throw new Error('It died.');
    };
    await assert.rejects(run(room.bench, root), (e: Error) => !(e instanceof NoForm) && e.message === 'It died.');
  });

  test('a fork crosses to the runner, and the point of its answer and a refusal cross back (R-39)', async () => {
    const [forks, points, laters]: unknown[][] = [[], [], []];
    work = async (turn) => {
      forks.push(turn.fork);
      turn.point?.('u-2');
      turn.later?.({ kind: 'answer', answer: { reply: 'By the way.' }, at: 'u-3' });
      return { note: 'done' };
    };
    await runner();
    const turn = () => room.bench.turn({ ...job(root), fork: { session: 's-0', at: 'u-1' } }, { signal: new AbortController().signal, point: (at) => points.push(at), later: (note) => laters.push(note) });
    await turn();
    assert.deepEqual([forks, points, laters], [[{ session: 's-0', at: 'u-1' }], ['u-2'], [{ kind: 'answer', answer: { reply: 'By the way.' }, at: 'u-3' }]]);
    work = async () => {
      throw new ForkRefused();
    };
    await assert.rejects(turn(), ForkRefused);
  });

  test('refuses an answer that does not fit its schema', async () => {
    work = async () => ({ note: 7 });
    await runner();
    await assert.rejects(run(room.bench, root), /does not fit/);
  });

  test('a cancel reaches the turn, and a runner that drops fails it', async () => {
    let aborted = false;
    work = (turn) => new Promise(() => turn.signal.addEventListener('abort', () => (aborted = true)));
    const first = await runner();
    const controller = new AbortController();
    const cancelled = room.bench.turn(job(root), { signal: controller.signal });
    await wait(100);
    controller.abort();
    await wait(100);
    assert.ok(aborted, 'the harness is told to stop');
    first.close();
    await assert.rejects(cancelled, /runner went away/);

    work = () => new Promise(() => undefined);
    const gone = room.up();
    await runner();
    const signal = await gone;
    const turn = run(room.bench, root);
    await wait(100);
    closers.pop()!();
    await assert.rejects(turn, /runner went away/);
    assert.ok(signal.aborted, 'what waits on the runner learns it is gone');
  });

  test('a cancel that comes before the turn is sent stops it there', async () => {
    let ran = false;
    work = async () => ((ran = true), { note: 'done' });
    await runner();
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(room.bench.turn(job(root), { signal: controller.signal }), /the owner cancelled the run/);
    assert.equal(ran, false, 'the harness never ran');
    assert.equal(room.turns.size, 0);
  });

  test('the command line asks through the socket: connect, link, card, sleep, wake and status', async () => {
    assert.deepEqual(await callRoom(file, 'request', { kind: 'connect', repo: 'acme/app', dir: '/home/o/app' }, VERSION), { text: 'Asked to connect acme/app.' });
    assert.deepEqual(await callRoom(file, 'request', { kind: 'card', repo: 'acme/app', file: 'docs/roadmap/new-x.md', text: '### R: X' }, VERSION), { text: 'Added.', card: 'R-7' });
    assert.deepEqual(await callRoom(file, 'request', { kind: 'link', harness: 'Codex' }, VERSION), { text: 'Asked to link Codex.' });
    assert.deepEqual(await callRoom(file, 'sleep', {}, VERSION), { text: 'sleep done' });
    assert.deepEqual(await callRoom(file, 'wake', {}, VERSION), { text: 'wake done' });
    assert.deepEqual(await callRoom(file, 'status', {}, VERSION), { text: 'status done', paired: true, asleep: false, runner: false });
    assert.deepEqual(calls, ['connect acme/app /home/o/app', 'card acme/app docs/roadmap/new-x.md', 'link Codex', 'sleep', 'wake', 'status']);
    for (const bad of [{ kind: 'card', repo: 'acme/app', file: '../secret.md', text: '' }, { kind: 'card', repo: 'acme/app', file: 'docs/roadmap/x.md' }, { kind: 'link', harness: 'Mystery' }, { kind: 'connect', repo: 'not a repo', dir: '/x' }, { kind: 'connect', repo: 'acme/app', dir: 'relative' }, { kind: 'other' }]) {
      await assert.rejects(callRoom(file, 'request', bad, VERSION), /./, JSON.stringify(bad));
    }
    await assert.rejects(callRoom(file, 'turn', {}, VERSION), /Unknown command/);
    assert.equal(calls.length, 6, 'what was refused did nothing');
  });

  test('a command may not use a runner\'s calls, and nobody speaks before hello, though lines come in one read', async () => {
    await runner();
    const turnId = 'x';
    room.turns.set(turnId, { permit: { ask: async () => ({ allow: true }), quiet: new Quiet(), done: () => undefined }, uploads: new Map() });
    const line = (id: number, method: string, params: object) => `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
    const ask = { id: turnId, ask: { kind: 'read', paths: [], detail: 'x' } };
    const hello = { role: 'cli', version: VERSION, uid: 1, user: 'u', home: '/h' };
    const answers = (await talk(file, line(1, 'approve', ask) + line(2, 'hello', hello) + line(3, 'approve', ask) + line(4, 'sleep', {}))).toString().trim().split('\n').map((l) => JSON.parse(l) as { id: number; result?: unknown; error?: { message: string } });
    assert.match(answers[0]!.error!.message, /hello first/);
    assert.deepEqual(answers[1]!.result, { version: VERSION });
    assert.match(answers[2]!.error!.message, /Unknown/, 'a command is no runner');
    assert.deepEqual(answers[3]!.result, { text: 'sleep done' });
  });

  test('cuts a line that passes the cap, and goes on serving', async () => {
    const closed = await talk(file, Buffer.alloc(LINE_MAX + 1024, 97));
    assert.equal(closed.length, 0);
    const second = await talk(file, `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'hello', params: { role: 'cli', version: VERSION } })}\n`, 100, Buffer.alloc(LINE_MAX + 1024, 97));
    assert.match(second.toString(), /"version":"1.2.3"/);
    assert.deepEqual(await callRoom(file, 'sleep', {}, VERSION), { text: 'sleep done' });
  });

  test('a transfer is good once, for a little while, and a bundle comes in at mode 600 and no larger than it said', async () => {
    const source = path.join(root, 'out.bundle');
    await fs.writeFile(source, 'bundle bytes');
    const get = (id: string) => talk(file, `${JSON.stringify({ transfer: id, op: 'get' })}\n`);
    const id = room.transfer(source, 'get');
    assert.equal((await get(id)).toString(), 'bundle bytes');
    assert.equal((await get(id)).length, 0, 'used twice');
    const quick = new Room({ version: VERSION, transferMs: 200 });
    const quickFile = path.join(root, 'quick.sock');
    await quick.listen(quickFile, handlers);
    closers.push(() => quick.close());
    const late = quick.transfer(source, 'get');
    await wait(300);
    assert.equal((await talk(quickFile, `${JSON.stringify({ transfer: late, op: 'get' })}\n`)).length, 0, 'too late');
    assert.equal((await get('0'.repeat(32))).length, 0, 'never minted');
    assert.equal((await talk(file, `${JSON.stringify({ transfer: room.transfer(source, 'put'), op: 'get' })}\n`)).length, 0, 'the other way round');

    const into = path.join(root, 'in.bundle');
    const put = (id: string, size: number, body: string) => talk(file, `${JSON.stringify({ transfer: id, op: 'put', size })}\n${body}`);
    assert.equal((await put(room.transfer(into, 'put'), 5, 'hello')).toString(), 'ok\n');
    assert.equal(await fs.readFile(into, 'utf8'), 'hello');
    assert.equal((await fs.stat(into)).mode & 0o777, 0o600);
    const over = path.join(root, 'over.bundle');
    assert.equal((await put(room.transfer(over, 'put'), 3, 'hello')).length, 0, 'more than it said');
    await wait(50);
    assert.equal(await fs.stat(over).then(() => true, () => false), false, 'and nothing is left of it');
  });

  test('a bundle the keyholder refuses fails its call, and the runner stays', async () => {
    const bundle = async ({ file: out }: { file: string }) => (await fs.writeFile(out, Buffer.alloc(8 * 1024 * 1024)), { head: 'a'.repeat(40), bytes: 513 * 1024 * 1024, sha256: '0'.repeat(64) });
    closers.push((await connectRunner({ file, bench: { bundle } as unknown as LocalBench, version: VERSION })).close);
    await assert.rejects(room.bench.bundle({ worktree: root, branch: 'agent/k-7', since: 'a'.repeat(40), file: path.join(root, 'in.bundle') }), /The keyholder did not take the bytes/);
    await wait(50);
    assert.ok(room.runner);
  });

  describe('with git', () => {
    const git = (dir: string, ...args: string[]) => sh('git', ['-C', dir, ...args]).then((r) => r.stdout.trim());
    // Git ends a fetch or commit by starting maintenance that goes on after the command returns,
    // and its repack would write into the folder while `afterEach` removes it (K-132).
    const noMaintenance = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false' };
    const env = { ...noMaintenance, GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'a@example.com' };
    const was = Object.keys(env).map((k) => process.env[k]);
    beforeEach(() => Object.assign(process.env, env));
    afterEach(() => Object.keys(env).forEach((k, i) => (was[i] === undefined ? delete process.env[k] : (process.env[k] = was[i]))));

    test('crosses as bundles both ways, with the replies checked, and no secret on the wire', async () => {
      const canaries = ['canary-authKey-9f3', 'canary-cookie-77a', 'canary-privatekey-b21', 'ghp_canarytoken0123456789'];
      await fs.writeFile(path.join(keys, 'account.json'), JSON.stringify({ authKey: canaries[0], cookie: canaries[1], secrets: { privateKey: canaries[2] } }));
      process.env.GH_TOKEN = canaries[3];
      const tap = await recorder(file, path.join(root, 'tap.sock'));
      try {
        await runner(path.join(root, 'tap.sock'));
        const source = path.join(root, 'source');
        await sh('git', ['init', '-q', '-b', 'main', source]);
        await fs.writeFile(path.join(source, 'README.md'), '# App\n');
        await git(source, 'add', '.');
        await git(source, 'commit', '-q', '-m', 'Start');
        const first = await git(source, 'rev-parse', 'main');
        await git(source, 'update-ref', 'refs/remotes/origin/main', 'main');
        const base = path.join(root, 'base.bundle');
        await git(source, 'bundle', 'create', '-q', base, 'refs/remotes/origin/main');

        const dir = path.join(root, 'checkout');
        await room.bench.clone(dir, 'acme/app', base, 'origin/main');
        assert.equal(await git(dir, 'rev-parse', 'HEAD'), first);
        assert.deepEqual(await room.bench.checkout(dir), { exists: true, repo: 'acme/app' });
        await assert.rejects(room.bench.clone(dir, 'other/app', base, 'origin/main'), { message: `${dir} holds something else. Move it away, then ask again.` });
        assert.deepEqual(await room.bench.folders([{ repo: 'ACME/app', dir }, { repo: 'acme/other', dir }]), [{ repo: 'acme/app', dir, origin: 'https://github.com/acme/app.git' }], 'only a folder asked about, under the name it was marked with');

        await fs.writeFile(path.join(source, 'two.txt'), 'two\n');
        await git(source, 'add', '.');
        await git(source, 'commit', '-q', '-m', 'Two');
        await git(source, 'update-ref', 'refs/remotes/origin/main', 'main');
        const next = path.join(root, 'next.bundle');
        await git(source, 'bundle', 'create', '-q', next, 'refs/remotes/origin/main', `^${first}`);
        const other = path.join(root, 'other');
        await sh('git', ['init', '-q', '-b', 'main', other]);
        await assert.rejects(room.bench.take(other, next, 'origin/main'), PrerequisitesMissing);
        await room.bench.take(dir, next, 'origin/main');
        const tip = await git(dir, 'rev-parse', 'origin/main');

        const { branch, worktree } = await room.bench.prepare({ dir, slug: 'k-7', taken: [], tip });
        assert.equal(branch, 'agent/k-7');
        assert.deepEqual([(await room.bench.prepare({ dir, slug: 'k-8', taken: [], tip })).alike, (await room.bench.prepare({ dir, slug: 'k-8', taken: [], tip, like: { worktree, branch } })).alike], [undefined, true]);
        const head = await room.bench.commit({ worktree, message: 'chore: Claim K-7', allowEmpty: true });
        const out = path.join(root, 'work.bundle');
        const made = await room.bench.bundle({ worktree, branch, since: tip, file: out });
        assert.equal(made?.head, head);
        assert.equal((await fs.stat(out)).size, made?.bytes);
        assert.equal((await fs.stat(out)).mode & 0o777, 0o600);
        assert.equal(await room.bench.bundle({ worktree, branch, since: head, file: path.join(root, 'none.bundle') }), undefined, 'nothing new');

        await run(room.bench, worktree);
        const seen = tap.all();
        assert.ok(seen.includes('canary-message'), 'the recorder sees the turn');
        assert.ok(seen.includes('"method":"bundle"'), 'and the requests');
        for (const canary of canaries) assert.equal(seen.includes(canary), false, `${canary} crossed`);
      } finally {
        delete process.env.GH_TOKEN;
        tap.server.close();
      }
    });
  });
});
