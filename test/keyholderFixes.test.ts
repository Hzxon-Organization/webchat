import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Bench } from '../agent/bench.ts';
import { AgentClient, type OpenedMessage, type TakenRequest } from '../agent/client.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock, takeLock } from '../agent/pluginFiles.ts';
import { Runs, type RunResult } from '../agent/runs.ts';
import { createIdentity, encryptMessage, importChatKey, importIdentity, newChatKeyBytes, type MessageContent } from '../shared/e2ee.ts';
import { LIMITS, type RunRequest, type SessionAboutDTO, type SessionEventDTO, type SetupChoice } from '../shared/types.ts';

// The keyholder's fixes, each on a Plugin whose client, clone and GitHub are stand-ins, so no
// server runs. GitHub's command line shows the drafts of acme/app merged and those of acme/open
// and acme/flaky open, fails to list the pull requests of acme/flaky, as at a blip, and fails for
// acme/gone, a repository the agent's login lost. It says that everyone may push, and fails that
// lookup while FAKE_GH_DOWN is set.
const OWNER = 1;
const BOT = 2;
const CHAT = 5;
const FAKE_GH = `#!/bin/sh
case "$1 $2" in
  "pr list")
    case " $* " in
      *" acme/flaky "*) echo 'HTTP 502: Server Error' >&2; exit 1 ;;
      *) echo '[]' ;;
    esac ;;
  "pr view")
    case " $* " in
      *" acme/gone "*) echo 'Could not resolve to a Repository' >&2; exit 1 ;;
      *" acme/open "*|*" acme/flaky "*) echo '{"state":"OPEN","headRefOid":"h"}' ;;
      *) echo '{"state":"MERGED","headRefOid":"h"}' ;;
    esac ;;
  "api repos/"*/permission) [ -z "$FAKE_GH_DOWN" ] || { echo 'HTTP 502: Server Error' >&2; exit 1; }; echo '{"permission":"write"}' ;;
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

/** The agent's account file, on the server at `server`, for OWNER's agent. */
const accountText = async (server = 'http://127.0.0.1:9') =>
  JSON.stringify({ server, username: 'agent', userId: BOT, authKey: 'key', secrets: await createIdentity(), cookie: '', pins: {}, cursor: 0, owner: OWNER, pairing: 'paired' });

/** A Plugin with one linked harness, a folder for each repository and a bench with the methods given, whose client and clone the test sets. */
async function stubPlugin(repos: string[], methods: object = {}) {
  const dataDir = await fs.mkdtemp(path.join(home, 'plugin-'));
  await fs.mkdir(path.join(dataDir, 'laptop'));
  const bench = { refusal: async () => undefined, end: async () => undefined, ...methods } as unknown as Bench;
  const plugin = new Plugin({ code: '', dataDir, cloneRoot: dataDir, bench });
  const inside = plugin as unknown as { client: unknown; keep: unknown; runs: unknown; watched: unknown[]; harnesses: unknown[]; setup: unknown; folders: Map<string, unknown>; saveWatched(): Promise<void> };
  inside.harnesses = [{ name: 'Fake' }];
  inside.setup = { choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Fake'] } };
  inside.folders = new Map(repos.map((repo) => [repo, { repo, dir: dataDir, origin: `https://github.com/${repo}.git` }]));
  return { plugin, inside, dataDir };
}

/** A draft the agent watches for card K-<number>, whose head is the one GitHub shows. */
const draft = (number: number, repo: string) => ({ taken: { message: number, conversation: CHAT, card: `K-${number}` }, request: { docId: 'roadmap', section: `k${number}`, card: `K-${number}` }, pull: { repo, number }, harness: 'Fake', head: 'h', fixes: 0, seenHead: '', seenNote: '' });

type Reads = { cardSections: () => Promise<unknown>; sections: () => Promise<unknown> };

/** A client in the owner's direct chat, whose owner has a project for each repository, with its board linked to it. */
function boardClient(repos: string[], reads: Reads) {
  return {
    owner: OWNER,
    id: BOT,
    users: new Map(),
    conversations: new Map([[CHAT, { id: CHAT, type: 'direct', members: [{ userId: OWNER }, { userId: BOT }] }]]),
    projects: repos.map((_, id) => ({ id, name: `Project ${id}`, ownerId: OWNER, memberIds: [OWNER, BOT] })),
    boardDocs: async (id: number) => ({ roadmap: { id: `roadmap-${id}`, version: 1, title: { authorId: OWNER } }, decisions: { id: `decisions-${id}`, version: 1 } }),
    openDoc: async (doc: { id: string }) => ({ repo: repos[Number(doc.id.split('-')[1])] }),
    send: async () => ({ id: 1, clientId: 'sent' }),
    ...reads,
  };
}

/** The agent's own clone, which keeps each copy it commits and fails to fetch `failing`. */
function clone(copies: Array<{ repo: string; files: Record<string, string> }>, failing?: string) {
  return {
    fetch: async (repo: string) => {
      if (repo === failing) throw new Error(`Permission to ${repo} denied.`);
      return { ref: 'origin/main' };
    },
    commitFiles: async (repo: string, { files }: { files: Record<string, string> }) => (copies.push({ repo, files }), true),
    push: async () => undefined,
    ahead: async () => false,
    docFiles: async () => [],
  };
}

const CARD = '### K-3: Totals lag\n\nStatus: Open.';
const DECISION = '### D-001: Keep sums exact\n\nAccepted 2026-11-01.';
const board: Reads = {
  cardSections: async () => [{ id: 'k3', text: CARD, pos: 1, failed: false }],
  sections: async () => [{ id: 'd1', text: DECISION, pos: 1, failed: false }],
};

test('a board read that fails makes no copy, and the next look copies the board as it stands (S-agent-1)', async () => {
  const { plugin, inside } = await stubPlugin(['acme/app']);
  let fails = true;
  const failing = (read: () => Promise<unknown>) => () => (fails ? Promise.reject(new Error('fetch failed')) : read());
  inside.client = boardClient(['acme/app'], { cardSections: failing(board.cardSections), sections: failing(board.sections) });
  const copies: Array<{ repo: string; files: Record<string, string> }> = [];
  inside.keep = clone(copies);
  // The first look reads the board, and the copy is due 10 minutes after it changed.
  const start = Date.now();
  await plugin.syncBoards(start).catch(() => undefined);
  fails = false;
  await plugin.syncBoards(start + 11 * 60_000).catch(() => undefined);
  assert.ok(copies.length > 0, 'the board is copied once it reads');
  for (const { files } of copies) {
    assert.ok(files['docs/roadmap.md']!.includes(CARD), 'no copy drops the roadmap');
    assert.ok(files['docs/decisions.md']!.includes(DECISION), 'no copy drops the decisions');
  }
});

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

test('a board whose repository fails leaves the boards after it copied (AG3)', async () => {
  const { plugin, inside } = await stubPlugin(['acme/gone', 'acme/app']);
  inside.client = boardClient(['acme/gone', 'acme/app'], board);
  const copies: Array<{ repo: string; files: Record<string, string> }> = [];
  inside.keep = clone(copies, 'acme/gone');
  const start = Date.now();
  await plugin.syncBoards(start).catch(() => undefined);
  await plugin.syncBoards(start + 11 * 60_000).catch(() => undefined);
  assert.deepEqual(copies.map((c) => c.repo), ['acme/app']);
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
  // Two saves at once left the tail of the longer behind the shorter.
  const torn = (value: unknown) => `${JSON.stringify(value)}\n  "fixes": 0\n}]`;
  const plans = [{ session: 'plan', at: 1 }];
  const copies = { 7: { repo: 'acme/app', seen: '', moved: 0, proposals: {} } };
  await fs.writeFile(path.join(laptop, 'pulls.json'), torn([]));
  await fs.writeFile(path.join(laptop, 'setup.json'), torn({ choice: { linked: ['Fake'] } }));
  await fs.writeFile(path.join(laptop, 'plans.json'), JSON.stringify(plans));
  await fs.writeFile(path.join(laptop, 'boards.json'), JSON.stringify(copies));
  // The laptop has a harness, which only a first start links on its own.
  const bench = { harnesses: async () => [{ name: 'Fake', path: '/bin/fake' }], apply: async () => undefined, folders: async () => [], refusal: async () => undefined } as unknown as Bench;
  const plugin = new Plugin({ code: '', dataDir, cloneRoot: dataDir, bench });
  try {
    assert.equal(await plugin.start(), true);
  } finally {
    freeLock(path.join(dataDir, 'watch.lock'));
  }
  const inside = plugin as unknown as { watched: unknown[]; plans: unknown[]; copies: unknown; setup: { choice: SetupChoice } };
  assert.deepEqual([inside.watched, inside.plans, inside.copies], [[], plans, copies], 'the files that parse are read');
  assert.deepEqual(inside.setup.choice.linked, [], 'a torn setup links no harness');
});

test("a lock file left with this process's own pid is taken, and one this process holds is not taken twice (AG6)", async () => {
  const file = path.join(home, 'watch.lock');
  // A keyholder that died with no exit handlers, as at a power cut, whose pid this process got after the restart.
  await fs.writeFile(file, String(process.pid));
  try {
    assert.equal(await takeLock(file), true, 'the lock left behind is taken');
    assert.equal(await takeLock(file), false, 'a lock this process holds is not taken again');
  } finally {
    freeLock(file);
  }
});

test('a run stopped while it offers to clone its repository stops waiting for the folder (AG2)', async () => {
  const { plugin } = await stubPlugin([]);
  const inside = plugin as unknown as { folderFor(repo: string, signal: AbortSignal, offer: () => Promise<unknown>): Promise<unknown> };
  const stop = new AbortController();
  // The owner's stop arrives while the offer is on its way to them.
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
  // The round on draft 1 waits, as for its owner's answer to a question, until the test answers.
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
  // The next minute's look goes on while the round runs: it sees a new draft merged, and leaves
  // draft 1 and the owner's second go on it for after the round.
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
  const { plugin, inside, dataDir } = await stubPlugin([], { checkout: async () => ({ exists: false }), clone: async (dir: string) => void clones.push(dir), folders: async () => [] });
  inside.client = { ...boardClient([], board), remember: () => true };
  inside.runs = { report: async () => ({ id: 1 }) };
  inside.keep = { fetch: async () => ({ ref: 'origin/main', tip: 't' }), baseBundle: async () => undefined };
  const cloning = plugin as unknown as { linked(repo: string): Promise<boolean>; clone(message: unknown): Promise<void> };
  cloning.linked = async () => true;
  // The owner pressed Clone twice: two messages, each signed and new.
  const ask = (clientId: string) => ({ id: 1, clientId, conversationId: CHAT, senderId: OWNER, security: 'encrypted', content: { run: { kind: 'clone', request: 9, repo: 'acme/app', sentAt: Date.now() } } });
  await Promise.all([cloning.clone(ask('a')), cloning.clone(ask('b'))]);
  assert.deepEqual(clones, [path.join(dataDir, 'acme', 'app')]);
});

test('a run that waits for an earlier draft goes on waiting while GitHub does not list the drafts (AG9)', async () => {
  const { plugin, inside } = await stubPlugin(['acme/flaky']);
  inside.client = { ...boardClient([], board), docs: [] };
  const goes: number[] = [];
  inside.runs = { cancelled: new Set(), running: [], follow: async (taken: { message: number }) => (goes.push(taken.message), true) };
  const overlap = { number: 1, waits: 'K-1', branch: 'agent/k-1-totals', since: 0, files: ['sum.js'] };
  const waiting = { ...draft(2, 'acme/flaky'), unfinished: { overlap } };
  inside.watched = [waiting];
  await plugin.pollPulls();
  assert.deepEqual(goes, [], 'the run does not go on');
  assert.deepEqual(waiting.unfinished, { overlap }, 'it still waits for draft 1');
});

test('a permission lookup that fails is tried again, so the notes of someone who may push are left out only for now (S-agent-3)', async () => {
  const { plugin } = await stubPlugin(['acme/app']);
  const inside = plugin as unknown as { mayPush(repo: string, login: string): Promise<boolean> };
  // GitHub fails the first lookup, as just after the laptop wakes.
  process.env.FAKE_GH_DOWN = '1';
  try {
    assert.equal(await inside.mayPush('acme/app', 'bo'), false);
  } finally {
    delete process.env.FAKE_GH_DOWN;
  }
  assert.equal(await inside.mayPush('acme/app', 'bo'), true, 'the next lookup asks GitHub again');
});

test('a check-in answer that breaks off is tried again, as an outage is, and the check-ins go on (C1)', async () => {
  const stop = new AbortController();
  let checkIns = 0;
  const server = http.createServer((_req, res) => {
    checkIns++;
    res.writeHead(200, { 'content-type': 'application/json' });
    // The first answer breaks off, as when the Wi-Fi drops while the agent reads it.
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
  // A member who shares a chat with the agent signs requests thousands of years ahead.
  for (let i = 0; i < 100; i++) client.remember(`far-${i}`, 9e15);
  // The owner's page, whose clock runs 5 minutes ahead, sends a request on time.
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
    // Seals each message as the client does, for the server's limit on an agent's ciphertext.
    send: async (conversationId: number, content: MessageContent, { kind }: { kind: 'events' }) => {
      const { ct } = await encryptMessage(key, 'key', identity.signPrivate, { conversationId, senderId: BOT, urgent: false, clientId: 'c', kind }, content);
      sent.push({ events: (content.prompt as { events: SessionEventDTO[] }).events.map((e) => e.at), ct: ct.length });
      return { id: sent.length };
    },
  };
  const session = plugin as unknown as { steps(chat: number, to: string, about: SessionAboutDTO): { add(event: SessionEventDTO): void; end(): Promise<void> } };
  const steps = session.steps(CHAT, 'p1', { own: false, branch: 'main' });
  // Nine reads of files commented in Chinese, each cut to its last 4,000 characters.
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
  // Every client the plugin loads checks in with no news, and its reports are kept.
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
    // The second check-in is the watch's, after what a start reports.
    await checkedIn(2);
    // A round that waits for something other than the runner, as a run waits for its repository's clone.
    const taken = { message: 7, conversation: CHAT, card: 'K-7' };
    const waits = (signal: AbortSignal) => new Promise<RunResult>((_, reject) => signal.addEventListener('abort', () => reject(new Error('Cancelled.'))));
    const round = (plugin as unknown as { runs: Runs }).runs.follow(taken, { card: 'K-7', docId: 'roadmap', section: 'k7' } as RunRequest, 'CI failed', { branch: 'agent/k-7' }, waits);
    // The owner logs out, so the runner goes and the check-ins stop, and logs in again.
    runner.abort();
    await serving;
    runner = new AbortController();
    assert.equal(await plugin.start(), true);
    serving = plugin.loop();
    await checkedIn(4);
    assert.equal(applied, 2, "the runner that came back has the owner's choice");
    assert.deepEqual(await plugin.working(), ['K-7'], 'the round still runs, so an update waits for it');
    // The owner's stop reaches the round.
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
