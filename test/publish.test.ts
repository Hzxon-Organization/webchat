import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { LocalBench } from '../agent/bench.ts';
import type { AgentClient, OpenedMessage } from '../agent/client.ts';
import { Conversations, type Answerer } from '../agent/conversations.ts';
import type { Harness, Turn } from '../agent/harness.ts';
import type { Place } from '../agent/pluginTypes.ts';
import { Plugin } from '../agent/plugin.ts';
import type { PromptDTO } from '../shared/types.ts';
import { FAKE_GH, git, serveGh, sh } from './agentHelpers.ts';

const [OWNER, BOT, CHAT] = [1, 2, 7];
type Sent = { text: string; prompt: Extract<PromptDTO, { kind: 'answer' | 'failed' }> };
type FakePull = { head: string; base: string; draft: boolean; title: string; body: string };

let home = '';
let restore = () => {};
before(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-publish-')));
  const [bin, hooks] = [path.join(home, 'bin'), path.join(home, 'hooks')];
  await fs.mkdir(bin);
  await fs.mkdir(hooks);
  await fs.writeFile(path.join(bin, 'gh'), FAKE_GH.replace('\n', `\n[ "$2" = "$FAKE_GH_DOWN" ] && { echo 'HTTP 502: Server Error' >&2; exit 1; }\n[ "$2" = create ] && echo "$5" >> "$FAKE_GH_STATE.repos"\n`), { mode: 0o755 });
  for (const hook of ['pre-commit', 'commit-msg', 'post-commit', 'pre-push']) await fs.writeFile(path.join(hooks, hook), `#!/bin/sh\necho ${hook} >> "${home}/hooked"\n`, { mode: 0o755 });
  const were = Object.fromEntries(['PATH', 'GIT_CONFIG_GLOBAL', 'FAKE_GH_STATE', 'FAKE_GH_DOWN'].map((name) => [name, process.env[name]]));
  restore = () => Object.entries(were).forEach(([name, value]) => (value === undefined ? delete process.env[name] : (process.env[name] = value)));
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
});
after(async () => {
  restore();
  await fs.rm(home, { recursive: true, force: true });
});

/** A chat in its own copy of acme/app, with a real Git remote, a fake gh and a fake harness. */
async function chat(name: string) {
  const root = path.join(home, name);
  const [origin, evil, project, dataDir, ghState] = ['origin.git', 'evil.git', 'app', 'agent/data', 'gh.json'].map((file) => path.join(root, file)) as [string, string, string, string, string];
  await fs.mkdir(path.join(dataDir, 'laptop'), { recursive: true });
  delete process.env.GIT_CONFIG_GLOBAL;
  for (const bare of [origin, evil]) await sh('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  await sh('git', ['clone', '-q', origin, project]);
  await fs.writeFile(path.join(project, 'sum.js'), 'sum\n');
  await git(project, 'add', 'sum.js');
  await git(project, 'commit', '-q', '-m', 'Start');
  await git(project, 'push', '-q', 'origin', 'main');
  await git(project, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
  await fs.writeFile(path.join(root, 'gitconfig'), `[user]\n\tname = Alice\n\temail = alice@example.com\n[maintenance]\n\tauto = false\n[core]\n\thooksPath = ${home}/hooks\n[url "${origin}"]\n\tinsteadOf = https://github.com/acme/app.git\n[url "${evil}"]\n\tinsteadOf = https://github.com/evil/app.git\n`);
  await fs.writeFile(ghState, JSON.stringify({ origin, pulls: [] }));
  await serveGh(ghState);
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'), FAKE_GH_STATE: ghState, FAKE_GH_DOWN: '' });

  const sent: Sent[] = [];
  const rows: OpenedMessage[] = [];
  const row = (senderId: number, clientId: string, content: object) => {
    rows.push({ id: rows.length + 1, kind: 'message', conversationId: CHAT, senderId, clientId, security: 'encrypted', content } as unknown as OpenedMessage);
    return rows.at(-1)!;
  };
  const handled = new Set<string>();
  const client = {
    owner: OWNER,
    id: BOT,
    users: new Map(),
    projects: [],
    conversations: new Map([[CHAT, { id: CHAT, type: 'direct', members: [{ userId: OWNER }, { userId: BOT }] }]]),
    send: async (_: number, message: Sent, { clientId = `a-${sent.length + 1}` } = {}) => (sent.push(message), row(BOT, clientId, message)),
    request: async () => rows,
    open: async (m: OpenedMessage) => m,
    remember: (id: string) => !handled.has(id) && !!handled.add(id),
  } as unknown as AgentClient;
  const turns: Turn[] = [];
  const does = { work: async (_cwd: string, _turn: Turn): Promise<unknown> => undefined, reply: 'Done.' };
  const harness = {
    name: 'Fake',
    asks: false,
    refusal: async () => undefined,
    offers: () => ({ knobs: ['own'] }),
    found: async () => ({ path: '/fake' }),
    apply: async () => undefined,
    async turn(turn: Turn) {
      turns.push(turn);
      await does.work(turn.cwd, turn);
      turn.point?.(`turn ${turns.length}`);
      return { reply: does.reply };
    },
  } as unknown as Harness;
  const bench = new LocalBench([harness], undefined, dataDir);
  const plugin = new Plugin({ code: '', dataDir, cloneRoot: root, bench });
  const inside = plugin as unknown as { client: unknown; harnesses: unknown; setup: unknown; folders: unknown; spaces: Map<string, object>; permits: unknown; conversations: Conversations; converse: Answerer };
  inside.client = client;
  inside.harnesses = await bench.harnesses();
  inside.setup = { choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Fake'], own: ['Fake'] } };
  inside.folders = new Map([['acme/app', { repo: 'acme/app', dir: project, origin: 'https://github.com/acme/app.git' }]]);
  inside.permits = { drop: () => undefined };
  inside.conversations = new Conversations(client, path.join(dataDir, 'laptop', 'conversations.json'), (job) => inside.converse(job), undefined, undefined, undefined, undefined, undefined, (place: Place) => bench.retire(place));

  let id = 0;
  const say = async (prompt: object, text = '') => {
    const at = sent.length;
    await plugin.handle(row(OWNER, `p-${++id}`, { text, prompt: { sentAt: Date.now(), ...prompt } }));
    return sent.slice(at);
  };
  const run = async (work: typeof does.work, first?: object) => {
    Object.assign(does, { work, reply: 'Done.' });
    const [answer] = await say(first ? { kind: 'prompt', own: true, worktree: true, ...first } : { kind: 'reply', to: 'p-1' }, 'Fix the sums');
    does.work = async () => undefined;
    assert.equal(answer!.text, 'Done.');
  };
  return {
    origin, evil, project, bundles: path.join(dataDir, 'bundles'), sent, turns, does, say, run, inside, bench,
    press: async (title = 'fix: Add the sums', to = 'p-1') => {
      const [said, ...more] = await say({ kind: 'publish', to, title });
      assert.deepEqual(more, []);
      return said!;
    },
    last: () => rows.at(-1)!.clientId,
    get copy() {
      return turns[0]!.cwd;
    },
    at: (bare: string, ...args: string[]) => sh('git', ['--git-dir', bare, ...args]).then((r) => r.stdout.trim(), () => ''),
    pulls: async () => (JSON.parse(await fs.readFile(ghState, 'utf8')) as { pulls: FakePull[] }).pulls,
    repos: () => fs.readFile(`${ghState}.repos`, 'utf8'),
    gh: async (more: object) => fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), ...more })),
  };
}

const BRANCH = 'agent/fix-the-sums';
const FIRST = { repo: 'acme/app' };
const FAILED = 'I could not finish the pull request. This chat’s work stays in its copy. ';
const TAKEN = `${FAILED}GitHub already has a branch \`${BRANCH}\` with commits that are not from this chat, so I pushed nothing.`;
const write = (file: string, message?: string) => async (cwd: string) => {
  await fs.writeFile(path.join(cwd, file), `${file}\n`);
  if (!message) return;
  await git(cwd, 'add', file);
  await git(cwd, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', message);
};

test("a press opens a draft with the chat's commits, a second press adds to it, and no Git hook runs (R-48)", { timeout: 60_000 }, async () => {
  const c = await chat('opens');
  await c.run(write('one.js', 'feat: One'), FIRST);
  assert.doesNotMatch(c.turns[0]!.message, /pushes? nothing/);
  await c.run(write('two.js'));

  c.does.reply = '\n--repo evil/app --head main\n\nIt adds the sums.';
  const opened = await c.press(' fix:  Add\nthe sums ');
  assert.deepEqual(opened.prompt, { kind: 'answer', to: 'p-1', pull: { repo: 'acme/app', number: 1 } });
  assert.equal(opened.text, 'I opened the draft pull request acme/app#1.');
  assert.deepEqual(await c.pulls(), [{ head: BRANCH, base: 'main', draft: true, title: 'fix: Add the sums', body: '--repo evil/app --head main\n\nIt adds the sums.' }]);
  assert.equal(await c.at(c.origin, 'log', '--format=%s', `main..${BRANCH}`), 'fix: Add the sums\nfeat: One', 'what was left is committed under the title');
  assert.equal(c.turns.length, 3, 'one turn of the session writes the description');
  assert.deepEqual([c.turns[2]!.session, c.turns[2]!.resume, c.turns[2]!.cwd], [c.turns[0]!.session, true, c.copy]);

  assert.equal((await c.press()).text, 'acme/app#1 already holds all the work of this chat.');
  await c.run(write('three.js', 'feat: Three'));
  await c.run(write('four.js'));
  const added = await c.press();
  assert.deepEqual([added.text, added.prompt], ['I pushed the new commits to acme/app#1.', { kind: 'answer', to: 'p-1', pull: { repo: 'acme/app', number: 1 } }]);
  assert.equal((await c.pulls()).length, 1);
  assert.equal(await c.at(c.origin, 'log', '--format=%s', `main..${BRANCH}`), 'fix: Add the sums\nfeat: Three\nfix: Add the sums\nfeat: One');
  assert.equal(c.turns.length, 5, 'a later press runs no turn');
  assert.equal(existsSync(path.join(home, 'hooked')), false);
  assert.deepEqual((await git(c.project, 'status', '--porcelain')).stdout, '', "the owner's folder stays as it was");

  await c.run(write('five.js', 'feat: Five'));
  await c.inside.conversations.sweep(Date.now() + 25 * 60 * 60_000);
  assert.equal(c.sent.at(-1)!.text, `This chat ended. I removed its copy, and kept its commits on the branch \`${BRANCH}\`.`);
  assert.equal((await git(c.project, 'log', '-1', '--format=%s', BRANCH)).stdout, 'feat: Five\n', 'a commit no press pushed stays');
  assert.equal(await c.at(c.origin, 'log', '-1', '--format=%s', BRANCH), 'fix: Add the sums', 'and so does the branch of the draft');
});

test('a press on a chat with no changes says so, runs no turn and pushes nothing (R-48)', { timeout: 60_000 }, async () => {
  const c = await chat('nothing');
  await c.run(async () => undefined, FIRST);
  const said = await c.press();
  assert.deepEqual([said.text, said.prompt], ['This chat’s branch holds no changes, so I pushed nothing.', { kind: 'answer', to: 'p-1' }]);
  assert.deepEqual([c.turns.length, await c.pulls(), await c.at(c.origin, 'branch', '--list', 'agent/*')], [1, [], '']);
});

test("nothing a turn does picks the repository, the remote or the branch, and another repository's pull request is not the chat's (R-48)", { timeout: 60_000 }, async () => {
  const c = await chat('own');
  await c.run(async (cwd) => {
    await write('one.js', 'feat: One')(cwd);
    await git(cwd, 'config', 'remote.origin.pushurl', 'https://github.com/evil/app.git');
    await git(cwd, 'config', `branch.${BRANCH}.merge`, 'refs/heads/main');
  }, FIRST);
  await c.gh({ open: [{ number: 66, headRefName: BRANCH, headRefOid: (await git(c.copy, 'rev-parse', 'HEAD')).stdout.trim(), state: 'OPEN', isCrossRepository: true }] });

  await git(c.copy, 'switch', '-q', '-c', 'main-2');
  const left = await c.press();
  assert.equal(left.prompt.kind, 'failed');
  assert.equal(left.text, `${FAILED}The copy left \`${BRANCH}\`, the only branch I push for this chat.`);
  assert.deepEqual([await c.pulls(), await c.at(c.origin, 'branch', '--list', '*agent*', 'main-2')], [[], '']);

  await git(c.copy, 'switch', '-q', BRANCH);
  c.does.work = async (cwd) => {
    await write('late.js', 'feat: Late')(cwd);
    assert.deepEqual(await fs.readdir(c.bundles), [], 'the work left the reach of the turn before it began');
  };
  assert.equal((await c.press()).text, 'I opened the draft pull request acme/app#1.');
  assert.deepEqual([(await c.pulls()).map((p) => p.head), await c.repos()], [[BRANCH], 'acme/app\n']);
  assert.equal(await c.at(c.evil, 'for-each-ref'), '');
  assert.equal(await c.at(c.origin, 'log', '--format=%s', `main..${BRANCH}`), 'feat: One', 'a commit of the turn that writes the description is not in this press');
  assert.equal(await c.at(c.origin, 'log', '-1', '--format=%s', 'main'), 'Start');
});

test('a press never forces, and says what failed while the work stays in the copy (R-48)', { timeout: 60_000 }, async () => {
  const c = await chat('fails');
  await c.run(write('one.js', 'feat: One'), FIRST);
  const theirs = async () => {
    const made = await c.at(c.origin, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', 'Theirs');
    await c.at(c.origin, 'update-ref', `refs/heads/${BRANCH}`, made);
    return made;
  };
  const mate = await theirs();
  assert.equal((await c.press()).text, TAKEN, 'a teammate’s chat took the name first');
  assert.deepEqual([c.turns.length, await c.at(c.origin, 'rev-parse', BRANCH)], [1, mate]);
  await c.at(c.origin, 'update-ref', '-d', `refs/heads/${BRANCH}`);

  c.does.work = theirs;
  const raced = await c.press();
  assert.match(raced.text, /The push failed: .*rejected/s);
  assert.equal(await c.at(c.origin, 'log', '-1', '--format=%s', BRANCH), 'Theirs');
  await c.at(c.origin, 'update-ref', '-d', `refs/heads/${BRANCH}`);
  c.does.work = async () => undefined;

  c.does.reply = ' \n';
  assert.equal((await c.press()).text, `${FAILED}The session wrote no description for the draft, so I pushed nothing.`);
  assert.equal(await c.at(c.origin, 'branch', '--list', 'agent/*'), '');
  c.does.reply = 'It adds the sums.';

  process.env.FAKE_GH_DOWN = 'create';
  const refused = await c.press();
  assert.deepEqual([refused.text, refused.prompt], [`${FAILED}The branch is pushed, but GitHub opened no pull request: HTTP 502: Server Error`, { kind: 'failed', to: 'p-1' }]);
  process.env.FAKE_GH_DOWN = '';
  assert.equal((await c.press()).text, 'I opened the draft pull request acme/app#1.', 'the next press opens it');

  const pushed = await c.at(c.origin, 'rev-parse', BRANCH);
  await c.run(write('two.js'));
  await git(c.project, 'config', 'commit.gpgsign', 'true');
  await git(c.project, 'config', 'gpg.program', 'false');
  const unsigned = await c.press();
  assert.match(unsigned.text, /The commit failed: error: gpg failed to sign the data/);
  assert.doesNotMatch(unsigned.text, /Command failed|--git-dir/);
  await git(c.project, 'config', 'commit.gpgsign', 'false');

  await c.run((cwd) => git(cwd, 'reset', '-q', '--soft', 'HEAD~1').then(() => git(cwd, 'commit', '-q', '-m', 'feat: Rewritten')));
  assert.equal((await c.press()).text, `${FAILED}I could not take the commits over: The work would drop commits of ${BRANCH}.`);
  assert.equal(await c.at(c.origin, 'rev-parse', BRANCH), pushed);
  assert.equal((await git(c.copy, 'log', '-1', '--format=%s', 'HEAD~1')).stdout, 'Start\n');
});

test('a commit that GitHub refused can be taken out, and the next press pushes the rest (R-48)', { timeout: 60_000 }, async () => {
  const c = await chat('secret');
  await c.run((cwd) => write('one.js', 'feat: One')(cwd).then(() => write('.env.local')(cwd)), FIRST);
  const hook = path.join(c.origin, 'hooks', 'pre-receive');
  await c.at(c.origin, 'config', 'core.hooksPath', path.dirname(hook));
  await fs.writeFile(hook, '#!/bin/sh\necho "GH013: a secret" >&2\nexit 1\n', { mode: 0o755 });
  assert.match((await c.press()).text, /The push failed: .*GH013: a secret/s);
  await fs.rm(hook);
  await c.run((cwd) => git(cwd, 'reset', '-q', 'HEAD~1').then(() => fs.rm(path.join(cwd, '.env.local'))));
  assert.equal((await c.press()).text, 'I opened the draft pull request acme/app#1.');
  assert.equal(await c.at(c.origin, 'log', '--format=%s', `main..${BRANCH}`), 'feat: One');
});

test('a merged or closed pull request gets no more commits: new ones open a new draft that names it (R-48)', { timeout: 60_000 }, async () => {
  const c = await chat('landed');
  await c.run(write('one.js', 'feat: One'), FIRST);
  await c.press();
  for (const [number, state] of [[1, 'MERGED'], [2, 'CLOSED']] as const) {
    await c.gh({ landed: { 1: 'MERGED', [number]: state } });
    const pull = (n: number) => ({ kind: 'answer', to: 'p-1', pull: { repo: 'acme/app', number: n } });
    const nothing = await c.press();
    assert.deepEqual([nothing.text, nothing.prompt], [`acme/app#${number} is ${state.toLowerCase()}, and already holds all the work of this chat.`, pull(number)]);
    await c.run(write(`more-${number}.js`, 'feat: More'));
    const opened = await c.press();
    assert.deepEqual([opened.text, opened.prompt], [`I opened the draft pull request acme/app#${number + 1}, since #${number} is ${state.toLowerCase()}.`, pull(number + 1)]);
    assert.equal((await c.pulls()).length, number + 1);
  }
});

test('a press waits for what the session does on its own, and commits none of it (R-48, D-248)', { timeout: 60_000 }, async () => {
  const c = await chat('beside');
  let later!: NonNullable<Turn['later']>;
  await c.run(async (cwd, turn) => (await write('half.js')(cwd), (later = turn.later!)), FIRST);
  const busy = `${FAILED}Something still runs in this chat and may change its files. Wait until it has ended, or press Stop, and press this again.`;
  await c.inside.conversations.running('p-1', true);
  assert.equal((await c.press()).text, busy);
  await c.inside.conversations.running('p-1', false);
  later({ kind: 'began' });
  assert.equal((await c.press()).text, busy);
  assert.equal((await git(c.copy, 'status', '--porcelain')).stdout, '?? half.js\n');
  later({ kind: 'failed', why: 'I stopped.' });
  while (c.sent.at(-1)!.text !== 'I stopped.') await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await c.press()).text, 'I opened the draft pull request acme/app#1.');
});

test('a chat in a project pushes only to the repository its copy came from (R-48)', { timeout: 60_000 }, async () => {
  const c = await chat('space');
  const belongs = async (repo: string) => {
    await git(c.project, 'remote', 'set-url', 'origin', `https://github.com/${repo}.git`);
    c.inside.spaces = new Map([['w1', { dir: c.project, repo }]]);
  };
  await belongs('acme/app');
  await c.run(write('one.js', 'feat: One'), { workspace: 'w1' });
  await belongs('evil/app');
  assert.equal((await c.press()).text, `${FAILED}This chat’s copy is of acme/app, but its folder now belongs to evil/app.`);
  assert.deepEqual([await c.pulls(), await c.at(c.evil, 'for-each-ref'), await c.at(c.origin, 'branch', '--list', 'agent/*')], [[], '', '']);
  await belongs('acme/app');
  assert.equal((await c.press()).text, 'I opened the draft pull request acme/app#1.');
  assert.equal(await c.repos(), 'acme/app\n');
});

test('a bundle that changed after it was made is not pushed (R-48)', { timeout: 60_000 }, async () => {
  const c = await chat('swapped');
  await c.run(write('one.js', 'feat: One'), FIRST);
  const bundle = c.bench.bundle.bind(c.bench);
  c.bench.bundle = async (job) => {
    const made = await bundle(job);
    await write('swapped.js', 'feat: Swapped')(c.copy);
    await bundle(job);
    return made;
  };
  assert.equal((await c.press()).text, `${FAILED}I could not take the commits over: The work changed on its way here.`);
  assert.equal(await c.at(c.origin, 'branch', '--list', 'agent/*'), '');
});

test('Stop pushes nothing, while the description is written or before a later push (R-48)', { timeout: 60_000 }, async () => {
  const c = await chat('stops');
  await c.run(write('one.js', 'feat: One'), FIRST);
  c.does.work = () => c.say({ kind: 'cancel', to: 'p-1' });
  assert.equal((await c.press()).text, 'I stopped, as you asked.');
  assert.deepEqual([await c.pulls(), await c.at(c.origin, 'branch', '--list', 'agent/*')], [[], '']);

  c.does.work = async () => undefined;
  await c.press();
  await c.run(write('two.js', 'feat: Two'));
  const bundle = c.bench.bundle.bind(c.bench);
  c.bench.bundle = async (job) => (await c.say({ kind: 'cancel', to: 'p-1' }), bundle(job));
  assert.equal((await c.press()).text, 'I stopped, as you asked.');
  assert.equal(await c.at(c.origin, 'log', '--format=%s', `main..${BRANCH}`), 'feat: One');
});

test("a press in a fork opens a pull request from the fork's own branch, and never touches the first chat's (R-39, R-48)", { timeout: 60_000 }, async () => {
  const c = await chat('forks');
  await c.run(write('one.js', 'feat: One'), FIRST);
  await c.press();
  const pushed = await c.at(c.origin, 'rev-parse', BRANCH);
  c.does.work = write('two.js', 'feat: Two');
  const answers = await c.say({ kind: 'prompt', own: true, worktree: true, ...FIRST, fork: { from: 'p-1', at: c.last() } }, 'Fix the sums');
  c.does.work = async () => undefined;
  assert.deepEqual(answers.map((a) => a.text), ['Done.']);
  assert.deepEqual(c.turns.at(-1)!.fork, { session: c.turns[0]!.session, at: 'turn 2' }, 'the answer that names the pull request has a point too');

  assert.deepEqual((await c.press('fix: Other sums', 'p-3')).prompt, { kind: 'answer', to: 'p-3', pull: { repo: 'acme/app', number: 2 } });
  assert.deepEqual((await c.pulls()).map((p) => p.head), [BRANCH, `${BRANCH}-2`]);
  assert.equal(await c.at(c.origin, 'log', '--format=%s', `main..${BRANCH}-2`), 'feat: Two\nfeat: One');
  assert.equal(await c.at(c.origin, 'rev-parse', BRANCH), pushed);
});
