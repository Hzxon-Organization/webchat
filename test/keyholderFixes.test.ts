import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { ApiError } from '../agent/api.ts';
import { LocalBench, type Bench } from '../agent/bench.ts';
import { AgentClient, type OpenedMessage, type TakenRequest } from '../agent/client.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock, takeLock } from '../agent/pluginFiles.ts';
import { Runs, type RunResult } from '../agent/runs.ts';
import { createIdentity, encryptMessage, importChatKey, importIdentity, newChatKeyBytes, type MessageContent } from '../shared/e2ee.ts';
import { LIMITS, type RunRequest, type SessionAboutDTO, type SessionEventDTO, type SetupChoice } from '../shared/types.ts';

const OWNER = 1;
const BOT = 2;
const CHAT = 5;
const FAKE_GH = `#!/bin/sh
case "$2" in *"\${FAKE_GH_DOWN:-none}"*) echo 'HTTP 502: Server Error' >&2; exit 1 ;; esac
case "$1 $2" in
  "pr list")
    case " $* " in
      *" acme/flaky "*) echo 'HTTP 502: Server Error' >&2; exit 1 ;;
      *" acme/orphan "*) echo '[{"number":4,"isCrossRepository":false},{"number":5,"isCrossRepository":true}]' ;;
      *) echo '[]' ;;
    esac ;;
  "pr close") echo "$3" >> "$(dirname "$0")/closed" ;;
  "pr view")
    case " $* " in
      *" acme/gone "*) echo 'Could not resolve to a Repository' >&2; exit 1 ;;
      *" acme/reviewed "*) echo '{"state":"OPEN","headRefOid":"h","mergeable":"CONFLICTING","statusCheckRollup":[],"updatedAt":"T1","reviews":[],"comments":[{"author":{"login":"bo"},"createdAt":"2026-01-01","body":"Rename it."},{"author":{"login":"Copilot"},"createdAt":"2026-01-02","body":"A bot."},{"author":{"login":"cy"},"createdAt":"2026-01-03","body":"Add a test."}]}' ;;
      *" acme/red "*) echo '{"state":"OPEN","headRefOid":"'"\${FAKE_GH_HEAD:-h}"'","mergeable":"MERGEABLE","statusCheckRollup":[{"name":"test","conclusion":"FAILURE","detailsUrl":"https://github.com/acme/red/actions/runs/7/job/8"}],"updatedAt":"T1","reviews":[],"comments":[]}' ;;
      *" acme/open "*|*" acme/flaky "*) echo '{"state":"OPEN","headRefOid":"h"}' ;;
      *) echo '{"state":"MERGED","headRefOid":"h"}' ;;
    esac ;;
  "run view") echo 'expected 3, got 4' ;;
  "api repos/acme/red/"*) echo '[]' ;;
  "api repos/"*/Copilot/permission) echo 'gh: Copilot is not a user (HTTP 404)' >&2; exit 1 ;;
  "api repos/"*/permission) echo '{"permission":"write"}' ;;
  "api repos/"*/comments)
    one='{"user":{"login":"cy"},"path":"a.js","line":1,"created_at":"2026-01-03","body":"On page one."}'
    two='{"user":{"login":"cy"},"path":"a.js","line":2,"created_at":"2026-01-04","body":"On page two."}'
    case " $* " in *" --paginate "*) echo "[$one,$two]" ;; *) echo "[$one]" ;; esac ;;
esac
`;

let home = '';
const pathBefore = process.env.PATH;
before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-keyholder-'));
  await fs.mkdir(path.join(home, 'bin'));
  await fs.writeFile(path.join(home, 'bin', 'gh'), FAKE_GH, { mode: 0o755 });
  process.env.PATH = `${path.join(home, 'bin')}${path.delimiter}${pathBefore}`;
});
after(async () => {
  process.env.PATH = pathBefore;
  await fs.rm(home, { recursive: true, force: true });
});

const accountText = async (server = 'http://127.0.0.1:9') =>
  JSON.stringify({ server, username: 'agent', userId: BOT, authKey: 'key', secrets: await createIdentity(), cookie: '', pins: {}, cursor: 0, owner: OWNER, pairing: 'paired' });

async function stubPlugin(repos: string[], methods: object = {}) {
  const dataDir = await fs.mkdtemp(path.join(home, 'plugin-'));
  await fs.mkdir(path.join(dataDir, 'laptop'));
  const bench = { refusal: async () => undefined, end: async () => undefined, ...methods } as unknown as Bench;
  const plugin = new Plugin({ code: '', dataDir, cloneRoot: dataDir, bench });
  const inside = plugin as unknown as { client: unknown; keep: unknown; runs: unknown; watched: unknown[]; harnesses: unknown[]; setup: unknown; folders: Map<string, unknown>; saveWatched(): Promise<void> };
  inside.harnesses = [{ name: 'Fake', offers: { knobs: [] } }];
  inside.setup = { choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Fake'] } };
  inside.folders = new Map(repos.map((repo) => [repo, { repo, dir: dataDir, origin: `https://github.com/${repo}.git` }]));
  return { plugin, inside, dataDir };
}

const draft = (number: number, repo: string) => ({ taken: { message: number, conversation: CHAT, card: `K-${number}` }, request: { docId: 'roadmap', section: `k${number}`, card: `K-${number}` }, pull: { repo, number }, harness: 'Fake', head: 'h', fixes: 0, seenHead: '', seenNote: '' });

function boardClient(repos: string[]) {
  return {
    owner: OWNER,
    id: BOT,
    users: new Map(),
    conversations: new Map([[CHAT, { id: CHAT, type: 'direct', members: [{ userId: OWNER }, { userId: BOT }] }]]),
    projects: repos.map((_, id) => ({ id, name: `Project ${id}`, ownerId: OWNER, memberIds: [OWNER, BOT] })),
    boardDocs: async (id: number) => ({ roadmap: { id: `roadmap-${id}`, version: 1, title: { authorId: OWNER } }, decisions: { id: `decisions-${id}`, version: 1 } }),
    openDoc: async (doc: { id: string }) => ({ repo: repos[Number(doc.id.split('-')[1])] }),
    send: async () => ({ id: 1, clientId: 'sent' }),
  };
}

test('a draft GitHub does not answer for leaves the drafts after it watched (AG3)', async () => {
  const { plugin, inside } = await stubPlugin(['acme/gone', 'acme/app']);
  const reports: Array<[number, string]> = [];
  inside.runs = { cancelled: new Set(), running: [], report: async (taken: { message: number }, reply: { kind: string }) => (reports.push([taken.message, reply.kind]), { id: reports.length }) };
  const gone = draft(1, 'acme/gone');
  inside.watched = [gone, draft(2, 'acme/app')];
  await plugin.pollPulls().catch(() => undefined);
  assert.deepEqual(reports, [[2, 'merged']], 'the draft after it is seen merged');
  assert.deepEqual(inside.watched, [gone], 'only the draft GitHub does not answer for is still watched');
});

test('a run that a command ends says what the command said, with no command line or home folder (K-526)', async () => {
  const command = (...args: string[]) => promisify(execFile)(process.execPath, ['-e', ...args, path.join(os.homedir(), 'app')]);
  const says = `console.error('fatal: ' + process.argv[1] + ' is\\nlocked'); process.exit(128)`;
  const notes: string[] = [];
  const client = { ...boardClient(['acme/open']), running: [] as TakenRequest[], saveRunning: async (running: TakenRequest[]) => void (client.running = running) };
  const runs = new Runs(client as unknown as AgentClient, async () => ({ branch: '' }));
  runs.fail = async (_taken, note) => (notes.push(note), undefined) as never;
  const run = { kind: 'request', docId: 1, section: 'k-1', card: 'K-1', title: 'Sums', sentAt: Date.now() } as unknown as RunRequest;
  for (const code of [says, 'process.exit(3)']) await runs.follow({ message: 1, conversation: CHAT, card: 'K-1' } as TakenRequest, run, 'you said go', { branch: 'agent/k-1' }, () => command(code) as never);
  assert.deepEqual(notes, [`fatal: ~${path.sep}app is\nlocked`, 'A program on this machine failed and gave no reason.']);
});

test('a stop or a word for a run the agent no longer holds gets an ended report (K-162)', async () => {
  const { plugin, inside } = await stubPlugin(['acme/open']);
  const client = { ...boardClient(['acme/open']), running: [{ message: 3, conversation: CHAT, card: 'K-3' }], remember: () => true };
  client.conversations.set(6, { id: 6, type: 'project', members: [{ userId: OWNER }, { userId: BOT }] });
  inside.client = client;
  const reports: Array<[number, string]> = [];
  const runs = new Runs(client as unknown as AgentClient, async () => ({ branch: '' }));
  runs.report = async (taken, reply) => (reports.push([taken.message, reply.kind]), { id: 1, clientId: 'sent' }) as never;
  inside.runs = runs;
  inside.watched = [draft(2, 'acme/open')];
  const say = (kind: 'cancel' | 'fix', request: number, more = {}) =>
    plugin.handle({ id: 9, conversationId: CHAT, senderId: OWNER, clientId: 'c', security: 'encrypted', content: { text: '', run: { kind, request, sentAt: Date.now() } }, ...more } as unknown as OpenedMessage);
  await say('cancel', 2);
  await say('cancel', 3);
  assert.deepEqual(reports, [], 'a watched draft and a running card are still held');
  await say('cancel', 1, { senderId: 7 });
  await say('fix', 1, { senderId: 7 });
  await say('cancel', 1, { conversationId: 6 });
  assert.deepEqual(reports, [], 'only its owner, and never in a channel, where the run may be another agent\'s');
  await say('cancel', 1);
  await say('fix', 1);
  assert.deepEqual(reports, [[1, 'ended'], [1, 'ended']]);
});

test('a pause the server never hears keeps its draft, and is told after a restart (K-425)', async () => {
  const pause = { kind: 'paused' as const, branch: 'agent/k-1', pull: { repo: 'acme/app', number: 1 } };
  const taken = { message: 1, conversation: CHAT, card: 'K-1' };
  let down = false;
  const said: string[] = [];
  const client = {
    running: [] as TakenRequest[],
    saveRunning: async (running: TakenRequest[]) => void (client.running = running),
    send: async (_chat: number, { run }: { run: { kind: string } }) => {
      if (down) throw new Error('Cannot reach the server.');
      said.push(run.kind);
    },
  };
  const failed: string[] = [];
  const agent = () => new Runs(client as unknown as AgentClient, async () => pause, undefined, async (_, note) => void failed.push(note));
  down = true;
  await agent().follow(taken, { ...draft(1, 'acme/app').request, kind: 'request', title: 'Add', runtime: BOT }, 'you answered', pause, async () => pause);
  const restarted = agent();
  await restarted.recover();
  await restarted.resend();
  assert.deepEqual([failed, said], [[], []], 'an unheard report is no failed run');
  down = false;
  await restarted.resend();
  await restarted.resend();
  assert.deepEqual([failed, said, client.running], [[], ['paused'], []]);
});

test('a report cut off halfway repeats no part, and one the server refuses is not sent again (K-425)', async () => {
  const taken = { message: 1, conversation: CHAT, card: 'K-1' };
  const card = { kind: 'D' as const, title: 'Pick one', body: 'Which?' };
  const heard = new Map<string, string>();
  let tries = 0;
  let fails: Error | undefined;
  const client = {
    running: [] as TakenRequest[],
    saveRunning: async (running: TakenRequest[]) => void (client.running = JSON.parse(JSON.stringify(running))),
    send: async (_chat: number, { run }: { run: { kind: string } }, { clientId }: { clientId: string }) => {
      assert.match(clientId, /^[\w-]{1,64}$/);
      if (++tries >= 2 && fails) throw fails;
      heard.set(clientId, run.kind);
    },
  };
  const runs = new Runs(client as unknown as AgentClient, async () => ({ branch: '' }), undefined, async () => undefined);
  const decision = { kind: 'decision' as const, branch: '', card, drafts: [card, card] };
  fails = new Error('Cannot reach the server.');
  await runs.done(taken, decision);
  assert.deepEqual([[...heard.values()], client.running.length], [['decision'], 1]);
  fails = undefined;
  await runs.resend();
  assert.deepEqual([[...heard.values()], client.running], [['decision', 'draft', 'draft'], []]);

  fails = new ApiError(404, 'Chat not found.');
  await runs.done(taken, decision);
  assert.deepEqual(client.running, []);
});

test('a report the server has not heard outlives the next round of its run, and no older one replaces a newer (K-425)', async () => {
  const card = { kind: 'K' as const, title: 'Sums are wrong', body: 'Why.' };
  const { request } = draft(1, 'acme/app');
  const run: RunRequest = { ...request, kind: 'request', title: 'Add', runtime: BOT };
  const said: string[] = [];
  let down = true;
  let hold: Promise<void> | undefined;
  const client = {
    running: [] as TakenRequest[],
    saveRunning: async (running: TakenRequest[]) => void (client.running = running),
    send: async (_chat: number, { run }: { run: { kind: string; request: number } }) => {
      const wasDown = down;
      if (run.request === 1) await hold;
      if (wasDown) throw new Error('Cannot reach the server.');
      said.push(`${run.request} ${run.kind}`);
    },
  };
  const runs = new Runs(client as unknown as AgentClient, async () => ({ branch: '' }));
  const taken = (message: number) => ({ message, conversation: CHAT, card: `K-${message}` });

  await runs.done(taken(1), { branch: 'b', drafts: [card] });
  await runs.follow(taken(1), run, 'CI failed', { branch: 'b' }, async () => {
    assert.deepEqual(client.running.map((t) => Boolean(t.owed)), [true, false], 'the first report waits beside the new round');
    down = false;
    return { branch: 'b' };
  });
  assert.deepEqual([said.splice(0), client.running], [['1 done', '1 draft', '1 done'], []], 'oldest first');

  down = true;
  await runs.done(taken(1), { branch: 'b' });
  await runs.done(taken(2), { kind: 'planned', branch: 'c', note: 'Which one?' });
  down = false;
  let release = () => {};
  hold = new Promise((resolve) => (release = resolve));
  const resending = runs.resend();
  await new Promise(setImmediate);
  down = true;
  await runs.fail(taken(2), 'No word came within 7 days.');
  const newer = runs.fail(taken(1), 'Its pull request was closed.');
  down = false;
  release();
  await Promise.all([resending, newer]);
  assert.deepEqual([said, client.running], [['1 done', '1 failed', '2 planned', '2 failed'], []]);
});

test('a run whose end finds a full disk tells how it ended, once, and drops no draft (K-487)', async () => {
  const said: string[] = [];
  const failed: string[] = [];
  let full = false;
  const client = {
    running: [] as TakenRequest[],
    saveRunning: async (running: TakenRequest[]) => {
      client.running = running;
      if (full) throw new Error('ENOSPC: no space left on device');
    },
    send: async (_chat: number, { run }: { run: { kind: string } }) => void said.push(run.kind),
  };
  const runs = new Runs(client as unknown as AgentClient, async () => ({ branch: 'b' }), undefined, async (_, note) => void failed.push(note));
  const taken = { message: 1, conversation: CHAT, card: 'K-1' };
  const run: RunRequest = { ...draft(1, 'acme/app').request, kind: 'request', title: 'Add', runtime: BOT };
  await runs.follow(taken, run, 'CI failed', { branch: 'b' }, async () => ((full = true), { branch: 'b' })).catch(() => undefined);
  full = false;
  await runs.resend();
  assert.deepEqual([said, failed, client.running], [['fixing', 'done'], [], []]);
});

test('a link request stays filed while the server does not answer, and is sent once (K-427)', async () => {
  const { plugin, inside, dataDir } = await stubPlugin([]);
  inside.setup = { choice: { claudeMd: false, skills: [], noAttribution: false, linked: [] } };
  let down = true;
  const sent: string[] = [];
  const client = boardClient([]);
  inside.client = {
    ...client,
    send: async (_chat: number, _content: object, options?: { clientId: string }) => {
      sent.push(options?.clientId ?? '');
      if (down) throw new Error('Cannot reach the server.');
      return { clientId: options?.clientId };
    },
  };
  await plugin.requestLink('Fake');
  const asks = path.join(dataDir, 'asks');
  await assert.rejects(plugin.sendAsks(), /Cannot reach/);
  assert.equal((await fs.readdir(asks)).length, 1);
  down = false;
  await Promise.all([plugin.sendAsks(), plugin.sendAsks()]);
  assert.deepEqual([sent.length, new Set(sent).size], [2, 1], 'the server can tell the second try from a new request');
  assert.deepEqual(await fs.readdir(asks), []);
});

test('saves of one state file at once leave it whole, holding the last save (AG4)', async () => {
  const { inside, dataDir } = await stubPlugin([]);
  for (let trial = 0; trial < 50; trial++) {
    const saves = [30, 1, 10].map((size) => {
      inside.watched = Array.from({ length: size }, (_, i) => ({ trial, i, note: 'x'.repeat(200) }));
      return inside.saveWatched();
    });
    await Promise.all(saves);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDir, 'laptop', 'pulls.json'), 'utf8')), inside.watched);
  }
});

test('a start reads every state file that parses beside a torn one, and a torn setup links nothing (AG4)', async () => {
  const dataDir = await fs.mkdtemp(path.join(home, 'start-'));
  const laptop = path.join(dataDir, 'laptop');
  await fs.mkdir(laptop);
  const account = await accountText();
  for (const file of [path.join(dataDir, 'account.json'), path.join(laptop, 'account.json')]) await fs.writeFile(file, account);
  const torn = (value: unknown) => `${JSON.stringify(value)}\n  "fixes": 0\n}]`;
  const plans = [{ session: 'plan', at: 1 }];
  await fs.writeFile(path.join(laptop, 'pulls.json'), torn([]));
  await fs.writeFile(path.join(laptop, 'setup.json'), torn({ choice: { linked: ['Fake'] } }));
  await fs.writeFile(path.join(laptop, 'plans.json'), JSON.stringify(plans));
  const bench = { harnesses: async () => [{ name: 'Fake', path: '/bin/fake' }], apply: async () => undefined, folders: async () => [], refusal: async () => undefined } as unknown as Bench;
  const plugin = new Plugin({ code: '', dataDir, cloneRoot: dataDir, bench });
  try {
    assert.equal(await plugin.start(), true);
  } finally {
    freeLock(path.join(dataDir, 'watch.lock'));
  }
  const inside = plugin as unknown as { watched: unknown[]; plans: unknown[]; setup: { choice: SetupChoice } };
  assert.deepEqual([inside.watched, inside.plans], [[], plans], 'the files that parse are read');
  assert.deepEqual(inside.setup.choice.linked, [], 'a torn setup links no harness');
});

test("a lock file left with this process's own pid is taken, and one this process holds is not taken twice (AG6)", async () => {
  const file = path.join(home, 'watch.lock');
  await fs.writeFile(file, String(process.pid));
  try {
    assert.equal(await takeLock(file), true, 'the lock left behind is taken');
    assert.equal(await takeLock(file), false, 'a lock this process holds is not taken again');
  } finally {
    freeLock(file);
  }
});

test('a claim is on record before it is made, and what a power cut leaves of it goes once GitHub answers (K-508)', async () => {
  const { inside, dataDir } = await stubPlugin([], { commit: async () => 'h' });
  const keyholder = inside as unknown as { claims: Array<{ id: string }>; claiming: Set<string>; dropClaims(): Promise<void>; claim(plan: object, brief: () => string): Promise<unknown> };
  const kept = async () => JSON.parse(await fs.readFile(path.join(dataDir, 'laptop', 'claims.json'), 'utf8')) as Array<{ id: string; branch: string }>;
  const closed = () => fs.readFile(path.join(home, 'bin', 'closed'), 'utf8').catch(() => '');
  const freed: unknown[] = [];
  let [tag, away] = ['', false];
  let atPush: Awaited<ReturnType<typeof kept>> = [];
  inside.keep = {
    claim: async (...args: unknown[]) => ((atPush = await kept()), (tag = String(args[5])), (away = true), Promise.reject(new Error('The power is cut.'))),
    ownsClaim: async (_repo: string, _card: string, id: string) => (away ? Promise.reject(new Error('GitHub is away.')) : id === tag),
    release: async (...args: unknown[]) => void freed.push(args),
  };
  const plan = { ...draft(7, 'acme/orphan'), repo: 'acme/orphan', branch: 'agent/k-7', worktree: home, base: 'origin/main', tip: 't' };
  await assert.rejects(keyholder.claim(plan, () => ''), /The power is cut/);
  assert.deepEqual(atPush.map((c) => [c.id, c.branch]), [[tag, 'agent/k-7']]);
  await keyholder.dropClaims();
  assert.deepEqual([await closed(), (await kept()).length], ['', 1], 'it waits while GitHub is away');
  away = false;
  await keyholder.dropClaims();
  assert.equal(await closed(), '4\n', 'never the draft of a fork');
  assert.deepEqual([freed, await kept()], [[['acme/orphan', 'K-7', tag]], []]);

  const left = () => ({ id: 'x', repo: 'acme/orphan', card: 'K-7', branch: 'agent/k-7', at: Date.now() });
  keyholder.claims = [left()];
  await keyholder.dropClaims();
  assert.equal(freed.length, 1, 'the card went to another agent, whose branch has the same name');
  tag = 'x';
  inside.watched = [{ ...draft(7, 'acme/orphan'), branch: 'agent/k-7' }];
  keyholder.claims = [left()];
  await keyholder.dropClaims();
  assert.deepEqual([freed.length, await kept()], [1, []], 'a draft on record stays');
  inside.watched = [];
  keyholder.claims = [left()];
  keyholder.claiming.add('x');
  await keyholder.dropClaims();
  assert.equal(freed.length, 1, 'a claim under way stays');

  keyholder.claiming.clear();
  const old = () => ({ ...left(), at: Date.now() - 8 * 86_400_000 });
  away = true;
  keyholder.claims = [old()];
  await keyholder.dropClaims();
  assert.deepEqual([freed.length, await kept()], [1, []], 'GitHub refused for over 7 days');
  away = false;
  keyholder.claims = [old()];
  await keyholder.dropClaims();
  assert.deepEqual([freed.length, await kept()], [2, []], 'a machine that was off for over 7 days lets go of it too');
});

test('a watched draft follows its default branch to a new name, and the folder gets that branch (K-510)', async () => {
  const taken: string[] = [];
  const { inside } = await stubPlugin(['acme/app'], { take: async (_dir: string, _file: string, ref: string) => void taken.push(ref), reopen: async () => undefined });
  const ref = { now: 'origin/main' };
  inside.keep = { fetch: async () => ({ ref: ref.now, tip: 't' }), baseBundle: async () => 't' };
  const work = inside as unknown as { fetchBase(folder: unknown): Promise<unknown>; whatToFix(pull: object, view: object): Promise<{ details: string }>; reviewNotes: unknown };
  work.reviewNotes = async () => [];
  const folder = inside.folders.get('acme/app');
  await work.fetchBase(folder);
  await work.fetchBase(folder);
  ref.now = 'origin/trunk';
  const pull = { ...draft(8, 'acme/app'), base: 'origin/main' };
  const why = await work.whatToFix(pull, { headRefOid: 'n', statusCheckRollup: [], mergeable: 'CONFLICTING' });
  assert.match(why.details, /^The branch conflicts with origin\/trunk, which is fetched\./);
  await work.fetchBase(folder);
  assert.deepEqual([pull.base, taken], ['origin/trunk', ['origin/main', 'origin/trunk']]);
});

test('a lock from before this machine started is taken, though its number names another program now (K-509)', async () => {
  const file = path.join(home, 'watch.lock');
  await fs.writeFile(file, String(process.ppid));
  assert.equal(await takeLock(file), false, 'the program with this number may be the agent');
  const before = new Date(Date.now() - os.uptime() * 1000 - 60_000);
  await fs.utimes(file, before, before);
  try {
    assert.equal(await takeLock(file), true);
  } finally {
    freeLock(file);
  }
});

test('a run stopped while it offers to clone its repository stops waiting for the folder (AG2)', async () => {
  const { plugin } = await stubPlugin([]);
  const inside = plugin as unknown as { folderFor(repo: string, signal: AbortSignal, offer: () => Promise<unknown>): Promise<unknown> };
  const stop = new AbortController();
  await assert.rejects(inside.folderFor('acme/app', stop.signal, async () => stop.abort()), /the owner cancelled the run/);
});

test('a round on one draft leaves the drafts beside it watched, and no second round of it starts meanwhile (AG5)', async () => {
  const { plugin, inside } = await stubPlugin(['acme/open', 'acme/app']);
  const reports: Array<[number, string]> = [];
  let seeMerged = () => {};
  const merged = new Promise<void>((resolve) => (seeMerged = resolve));
  const client = {
    running: [] as TakenRequest[],
    saveRunning: async (running: TakenRequest[]) => void (client.running = running),
    send: async (_chat: number, { run }: { run: { request: number; kind: string } }) => {
      reports.push([run.request, run.kind]);
      if (run.kind === 'merged') seeMerged();
      return { id: reports.length };
    },
  };
  inside.runs = new Runs(client as unknown as AgentClient, async () => ({ branch: '' }));
  const looks = plugin as unknown as { polling: boolean; fix(pull: { pull: { repo: string; number: number } }): Promise<unknown> };
  let rounds = 0;
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  looks.fix = async ({ pull }) => {
    rounds++;
    await answered;
    return { branch: 'agent/k-1', pull };
  };
  const open: ReturnType<typeof draft> & { go?: { note: string } } = { ...draft(1, 'acme/open'), go: { note: 'Call it add.' } };
  inside.watched = [open, draft(2, 'acme/app')];
  const first = plugin.pollPulls();
  await merged;
  while (looks.polling) await new Promise((resolve) => setImmediate(resolve));
  open.go = { note: 'Sort it too.' };
  inside.watched.push(draft(3, 'acme/app'));
  await plugin.pollPulls();
  answer();
  await first;
  assert.equal(rounds, 1);
  assert.deepEqual(reports, [[1, 'fixing'], [2, 'merged'], [3, 'merged'], [1, 'done']]);
  assert.deepEqual(open.go, { note: 'Sort it too.' }, 'the go waits for the round to end');
});

test('two clones of one repository at once clone it once (AG8)', async () => {
  const clones: string[] = [];
  let otherAnswered = () => {};
  const other = new Promise<void>((resolve) => (otherAnswered = resolve));
  const clone = (dir: string) => (clones.push(dir) === 2 && otherAnswered(), other);
  const { plugin, inside, dataDir } = await stubPlugin([], { checkout: async () => ({ exists: false }), clone, folders: async () => [] });
  inside.client = { ...boardClient([]), remember: () => true };
  inside.runs = { report: async () => ({ id: 1 }) };
  inside.keep = { fetch: async () => ({ ref: 'origin/main', tip: 't' }), baseBundle: async () => undefined };
  const cloning = plugin as unknown as { linked(repo: string): Promise<boolean>; clone(message: unknown): Promise<void> };
  cloning.linked = async () => true;
  const ask = (clientId: string) => ({ id: 1, clientId, conversationId: CHAT, senderId: OWNER, security: 'encrypted', content: { run: { kind: 'clone', request: 9, repo: 'acme/app', sentAt: Date.now() } } });
  const asked = [cloning.clone(ask('a')), cloning.clone(ask('b'))];
  void Promise.race(asked).then(otherAnswered);
  await Promise.all(asked);
  assert.deepEqual(clones, [path.join(dataDir, 'acme', 'app')]);
});

async function clonesInto(parent: string, fetched: (repo: string) => Promise<unknown>) {
  const git = (...args: string[]) => promisify(execFile)('git', ['-c', 'user.name=A', '-c', 'user.email=a@example.com', ...args]);
  const source = path.join(parent, '..', 'source');
  await git('init', '-q', '-b', 'main', source);
  await fs.writeFile(path.join(source, 'README.md'), '# App\n');
  await git('-C', source, 'add', '.');
  await git('-C', source, 'commit', '-q', '-m', 'Start');
  await git('-C', source, 'update-ref', 'refs/remotes/origin/main', 'main');
  const bench = new LocalBench([]);
  const { plugin, inside } = await stubPlugin([], { checkout: bench.checkout.bind(bench), clone: bench.clone.bind(bench), folders: async () => [], pickFolder: async () => parent });
  const said: string[] = [];
  inside.client = { ...boardClient([]), remember: () => true };
  inside.runs = { report: async (_taken: unknown, _run: unknown, text: string) => said.push(text) };
  inside.keep = {
    fetch: async (repo: string) => (await fetched(repo), { ref: 'origin/main', tip: 't' }),
    baseBundle: (_repo: string, file: string) => git('-C', source, 'bundle', 'create', '-q', file, 'refs/remotes/origin/main'),
  };
  const cloning = plugin as unknown as { linked(repo: string): Promise<boolean>; clone(message: unknown): Promise<void> };
  cloning.linked = async () => true;
  const clone = (repo: string) => cloning.clone({ id: 1, clientId: repo, conversationId: CHAT, senderId: OWNER, security: 'encrypted', content: { run: { kind: 'clone', request: 9, repo, pick: 'parent', sentAt: Date.now() } } });
  return { clone, said };
}

test('a folder made while its repository is fetched keeps its files (K-143)', async () => {
  const parent = path.join(await fs.mkdtemp(path.join(home, 'race-')), 'Code');
  const dir = path.join(parent, 'app');
  const { clone, said } = await clonesInto(parent, async () => {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'README.md'), 'My notes\n');
  });
  await clone('acme/app');
  assert.deepEqual(await fs.readdir(dir).catch(() => 'deleted'), ['README.md']);
  assert.equal(await fs.readFile(path.join(dir, 'README.md'), 'utf8'), 'My notes\n');
  assert.deepEqual(said, [`Cloning acme/app into ${dir}. This can take a while.`, `${dir} holds something else. Move it away, then ask again.`]);
});

test('two repositories of one name cloned into one folder at once leave one whole clone (K-143)', async () => {
  const parent = path.join(await fs.mkdtemp(path.join(home, 'race-')), 'Code');
  const dir = path.join(parent, 'app');
  let bothFetch = () => {};
  const both = new Promise<void>((resolve) => (bothFetch = resolve));
  let first: Promise<void>;
  const { clone, said } = await clonesInto(parent, (repo) => (repo === 'acme/app' ? both : (bothFetch(), first)));
  first = clone('acme/app');
  await clone('other/app');
  assert.equal(await fs.readFile(path.join(dir, 'README.md'), 'utf8').catch(() => 'deleted'), '# App\n');
  assert.equal((await new LocalBench([]).checkout(dir)).repo, 'acme/app');
  assert.deepEqual(said.slice(2), [`Cloned acme/app into ${dir}. Start the card again.`, `${dir} holds something else. Move it away, then ask again.`]);
});

test('a run that waits for an earlier draft goes on waiting while GitHub does not list the drafts (AG9)', async () => {
  const { plugin, inside } = await stubPlugin(['acme/flaky']);
  inside.client = { ...boardClient([]), docs: [] };
  const goes: number[] = [];
  inside.runs = { cancelled: new Set(), running: [], follow: async (taken: { message: number }) => (goes.push(taken.message), true) };
  const overlap = { number: 1, waits: 'K-1', branch: 'agent/k-1-totals', since: 0, files: ['sum.js'] };
  const waiting = { ...draft(2, 'acme/flaky'), unfinished: { overlap } };
  inside.watched = [waiting];
  await plugin.pollPulls();
  assert.deepEqual(goes, [], 'the run does not go on');
  assert.deepEqual(waiting.unfinished, { overlap }, 'it still waits for draft 1');
});

test('a run that paused before the agent kept who paused it is still reminded, in the words of a stop (K-169)', async () => {
  const { plugin, inside } = await stubPlugin(['acme/open']);
  const reports: Array<[string, string | undefined, string]> = [];
  inside.runs = { cancelled: new Set(), running: [], report: async (_: unknown, reply: { kind: string; note?: string }, text: string) => (reports.push([reply.kind, reply.note, text]), { id: 1 }) };
  const paused = Date.now();
  inside.watched = [{ ...draft(1, 'acme/open'), unfinished: { paused, stopped: true } }];
  const HOUR = 60 * 60_000;
  await plugin.pollPulls(paused + 23 * HOUR);
  assert.deepEqual(reports, [], 'not within a day');
  await plugin.pollPulls(paused + 25 * HOUR);
  await plugin.pollPulls(paused + 26 * HOUR);
  assert.deepEqual(reports, [['paused', 'I am still stopped.', 'I am still stopped on K-1. Tell me what to change, or start the card over.']]);
});

test('a review waits for the next poll while GitHub does not answer for it, and a bot GitHub knows no account for holds up nothing (S-agent-3)', async () => {
  for (const down of ['/collaborators/bo/', '/comments']) {
    const { plugin, inside } = await stubPlugin(['acme/reviewed']);
    const reports: string[] = [];
    const rounds: string[] = [];
    inside.runs = {
      cancelled: new Set(),
      running: [],
      report: async (_: unknown, reply: { kind: string }, text: string) => (reply.kind === 'review' && reports.push(text), { id: 1 }),
      follow: async (_: unknown, __: unknown, line: string) => rounds.push(line),
    };
    inside.watched = [{ ...draft(1, 'acme/reviewed'), base: 'main' }];
    process.env.FAKE_GH_DOWN = down;
    try {
      await plugin.pollPulls();
    } finally {
      delete process.env.FAKE_GH_DOWN;
    }
    assert.deepEqual(reports, [], `nothing is told in part while ${down} fails`);
    assert.deepEqual(rounds, ['it conflicts with main'], 'the conflict is still fixed');
    await plugin.pollPulls();
    await plugin.pollPulls();
    assert.deepEqual(reports, ['bo, cy asked for changes on acme/reviewed#1:\n\n- bo: Rename it.\n- cy: Add a test.\n- cy: on a.js line 1: On page one.\n- cy: on a.js line 2: On page two.']);
  }
});

test('a failed check on the draft of a coding agent that only its owner may start is told once a head, and fixed once its owner says go (K-420)', async () => {
  const turns: string[] = [];
  const { plugin, inside } = await stubPlugin(['acme/red'], {
    models: async () => ({}),
    take: async () => undefined,
    reopen: async () => undefined,
    turn: async ({ message }: { message: string }) => (turns.push(message), { answer: { outcome: 'failed', note: 'The sums need a decision.' }, applied: {} }),
  });
  inside.harnesses = [{ name: 'Fake', offers: { knobs: ['own', 'attended'] } }];
  const said: Array<{ id: number; kind: string; text: string }> = [];
  const client = {
    ...boardClient([]),
    running: [] as TakenRequest[],
    saveRunning: async (running: TakenRequest[]) => void (client.running = running),
    remember: () => true,
    send: async (_: number, { text, run }: { text: string; run: { kind: string } }) => (said.push({ id: said.length + 1, kind: run.kind, text }), { id: said.length }),
  };
  inside.client = client;
  inside.runs = new Runs(client as unknown as AgentClient, async () => ({ branch: '' }));
  inside.keep = { fetch: async () => ({ ref: 'origin/main', tip: 't' }), updates: async () => true, baseBundle: async () => 't' };
  const pull = { ...draft(1, 'acme/red'), base: 'origin/main', branch: 'agent/k-1' };
  inside.watched = [pull];
  const asks = 'acme/red#1 needs a fix: CI failed: test. Fake runs only when you start it, since its maker may suspend an account for unattended runs. Tell me to go on.';
  const told = () => said.splice(0).map(({ kind, text }) => [kind, text]);
  await plugin.pollPulls();
  await plugin.pollPulls();
  assert.deepEqual([told(), turns, pull.fixes], [[['review', asks]], [], 0]);
  process.env.FAKE_GH_HEAD = 'h2';
  try {
    await plugin.pollPulls();
    const { id } = said.at(-1)!;
    assert.deepEqual([told(), turns], [[['review', asks]], []], 'a new head that fails too is told again');
    await plugin.handle({ id: 9, conversationId: CHAT, senderId: OWNER, clientId: 'go', security: 'encrypted', content: { text: '', run: { kind: 'fix', request: 1, review: id, sentAt: Date.now() } } } as unknown as OpenedMessage);
    await plugin.pollPulls();
  } finally {
    delete process.env.FAKE_GH_HEAD;
  }
  assert.deepEqual(told(), [['fixing', 'I am back on K-1: CI failed: test'], ['failed', 'I could not run K-1: The sums need a decision.']]);
  assert.equal(turns.length, 1, 'one go, one round');
  assert.match(turns[0]!, /CI LOG START =+\nexpected 3, got 4\n=+ CI LOG END/);
  assert.doesNotMatch(turns[0]!, /REVIEWERS' TEXT|This is round/, 'the agent wrote it, and counts no round its owner asked for');
});

test('a check-in answer that breaks off is tried again, as an outage is, and the check-ins go on (C1)', async () => {
  const stop = new AbortController();
  let checkIns = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/api/events') return void res.writeHead(404).end();
    checkIns++;
    res.writeHead(200, { 'content-type': 'application/json' });
    if (checkIns === 1) return void res.write('{"cursor":', () => res.destroy());
    stop.abort();
    res.end(JSON.stringify({ cursor: 0, stamp: 's', changed: false }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const file = path.join(home, 'broken-off.json');
    await fs.writeFile(file, await accountText(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    const client = await AgentClient.load(file);
    const heard = [];
    for await (const message of client.watch(stop.signal, () => 1)) heard.push(message);
    assert.deepEqual([checkIns, heard], [2, []]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('the ids of requests signed far ahead of the clock are forgotten in time, so the account file stops growing (EN1)', async (t) => {
  const file = path.join(home, 'remembered.json');
  await fs.writeFile(file, await accountText());
  const client = await AgentClient.load(file);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  for (let i = 0; i < 100; i++) client.remember(`far-${i}`, 9e15);
  client.remember('ahead', Date.now() + 5 * 60_000);
  t.mock.timers.tick(12 * 60_000);
  client.remember('later', Date.now());
  assert.equal(client.remember('ahead', Date.now()), false, 'a copy of a request still on time stays a copy');
  t.mock.timers.tick(10 * 60_000);
  client.remember('now', Date.now());
  await client.saveRunning([]);
  const { handled } = JSON.parse(await fs.readFile(file, 'utf8')) as { handled: Record<string, number> };
  assert.deepEqual(Object.keys(handled), ['later', 'now']);
});

test('steps in a script of three bytes a character go in batches that each fit a message (D3)', async () => {
  const { plugin, inside } = await stubPlugin([]);
  const identity = await importIdentity(await createIdentity());
  const key = await importChatKey(newChatKeyBytes());
  const sent: Array<{ events: number[]; ct: number }> = [];
  inside.client = {
    send: async (conversationId: number, content: MessageContent, { kind }: { kind: 'events' }) => {
      const { ct } = await encryptMessage(key, 'key', identity.signPrivate, { conversationId, senderId: BOT, urgent: false, clientId: 'c', kind }, content);
      sent.push({ events: (content.prompt as { events: SessionEventDTO[] }).events.map((e) => e.at), ct: ct.length });
      return { id: sent.length };
    },
  };
  const session = plugin as unknown as { steps(chat: number, to: string, about: SessionAboutDTO): { add(event: SessionEventDTO): void; end(): Promise<void> } };
  const steps = session.steps(CHAT, 'p1', { own: false, branch: 'main' });
  for (let at = 1; at <= 9; at++) steps.add({ kind: 'read', title: `src/file${at}.ts`, detail: '读取文件'.repeat(1000), at });
  await steps.end();
  assert.deepEqual(sent.flatMap((s) => s.events), [1, 2, 3, 4, 5, 6, 7, 8, 9], 'every step goes, in order');
  assert.ok(sent.every((s) => s.ct <= LIMITS.docCiphertextLength), `each message is one the server takes, but they seal to ${sent.map((s) => s.ct).join(', ')} characters`);
});

test('a runner that goes and comes back leaves the work in flight with what runs it, and reports none of it cut short (S-agent-4)', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(home, 'runner-'));
  await fs.mkdir(path.join(dataDir, 'laptop'));
  const account = await accountText();
  for (const file of [path.join(dataDir, 'account.json'), path.join(dataDir, 'laptop', 'account.json')]) await fs.writeFile(file, account);
  let checkIns = 0;
  const reports: Array<[string, string | undefined]> = [];
  t.mock.method(AgentClient.prototype, 'sync', async () => (checkIns++, []));
  t.mock.method(AgentClient.prototype, 'send', async (_chat: number, { run }: { run: { kind: string; note?: string } }) => (reports.push([run.kind, run.note]), { id: reports.length }));
  const checkedIn = async (count: number) => {
    while (checkIns < count) await new Promise((resolve) => setImmediate(resolve));
  };
  let applied = 0;
  let runner = new AbortController();
  const bench = { harnesses: async () => [{ name: 'Fake', path: '/bin/fake', offers: { knobs: [] } }], apply: async () => void applied++, folders: async () => [], refusal: async () => undefined } as unknown as Bench;
  const plugin = new Plugin({ code: '', dataDir, cloneRoot: dataDir, bench, runner: { up: async () => runner.signal } });
  try {
    assert.equal(await plugin.start(), true);
    let serving = plugin.loop();
    await checkedIn(2);
    const taken = { message: 7, conversation: CHAT, card: 'K-7' };
    let started = () => {};
    const working = new Promise<void>((resolve) => (started = resolve));
    const waits = (signal: AbortSignal) => new Promise<RunResult>((_, reject) => (signal.addEventListener('abort', () => reject(new Error('Cancelled.'))), started()));
    const round = (plugin as unknown as { runs: Runs }).runs.follow(taken, { card: 'K-7', docId: 'roadmap', section: 'k7' } as RunRequest, 'CI failed', { branch: 'agent/k-7' }, waits);
    await working;
    runner.abort();
    await serving;
    runner = new AbortController();
    assert.equal(await plugin.start(), true);
    serving = plugin.loop();
    await checkedIn(4);
    assert.equal(applied, 2, "the runner that came back has the owner's choice");
    assert.deepEqual(await plugin.working(), ['K-7'], 'the round still runs, so an update waits for it');
    void plugin.handle({ id: 8, conversationId: CHAT, senderId: OWNER, security: 'encrypted', content: { run: { kind: 'cancel', request: 7 } } } as unknown as OpenedMessage);
    await round;
    assert.deepEqual(reports, [['fixing', 'CI failed'], ['failed', 'Cancelled.']], 'it is reported failed once, as it stopped');
    runner.abort();
    await serving;
  } finally {
    runner.abort();
    freeLock(path.join(dataDir, 'watch.lock'));
  }
});
