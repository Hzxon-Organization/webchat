import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { ApiError } from '../agent/api.ts';
import { claudeHarness } from '../agent/claude.ts';
import type { Harness } from '../agent/harness.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock } from '../agent/pluginFiles.ts';
import { briefText, type CreateProjectResponse, type RunReport, type UserDTO } from '../shared/types.ts';
import { newKeyId, newPairingCode, textHash } from '../shared/e2ee.ts';
import { agentSuite } from './agentSuite.ts';
import { approve, connect, FAKE_GH, git, K7, newChatKey, serveGh, setEnv, sh, waitFor, withEnv, type World } from './agentHelpers.ts';
import { FAKE_CLAUDE, logLines } from './fakes.ts';

type Pull = { head: string; title: string; closed?: string; edited?: { title?: string }; view?: object };
type Kept = Array<{ taken: { message: number }; worktree: string; branch: string; cancelled?: true }>;

function awayTests(w: World) {
  let plugin: Plugin;
  let agent: UserDTO;
  let general: number;
  let section: string;
  let restore = () => {};
  const board = { id: newKeyId(), conversationId: 0 };
  const at = (...parts: string[]) => path.join(w.home, ...parts);
  const kept = (name: string) => at('plugin', 'laptop', name);
  const harnesses: Harness[] = [];
  const options = () => ({ harnesses: [(harnesses.push(claudeHarness(at('bin', 'claude'), at('plugin'))), harnesses.at(-1)!)], cloneRoot: at('WebChat'), dataDir: at('plugin'), retryAfter: [10, 10] });

  const restart = async (started = true) => {
    freeLock(at('plugin', 'watch.lock'));
    plugin = new Plugin({ ...options(), code: '' });
    const starting = plugin.start();
    if (started && (await starting)) await plugin.client!.sync();
    return starting;
  };
  const checkIn = async () => {
    const heard = await plugin.client!.sync();
    return Promise.all(heard.map((message) => plugin.handle(message)));
  };
  const said = new Map<number, RunReport[]>();
  const texts = new Map<number, string[]>();
  const reports = async (request: number) => {
    for (const { senderId, content } of await w.alice.sync()) {
      const run = content?.run;
      if (senderId !== agent.id || !run || run.kind === 'request') continue;
      said.set(run.request, [...(said.get(run.request) ?? []), run as RunReport]);
      texts.set(run.request, [...(texts.get(run.request) ?? []), content!.text]);
    }
    return { kinds: (said.get(request) ?? []).map((r) => r.kind), text: texts.get(request)?.at(-1) ?? '' };
  };
  const ask = async () => (await w.alice.send(general, { text: 'Run K-7', run: { kind: 'request', card: 'K-7', title: 'Sums are off by one', docId: board.id, section, runtime: agent.id, sentAt: Date.now(), repo: 'acme/app', hash: await textHash(briefText(K7, [])) } })).id;
  const runK7 = async () => {
    const id = await ask();
    await checkIn();
    return id;
  };
  const tell = (request: number, note: string) => w.alice.send(general, { text: note || 'Go', run: { kind: 'fix', request, note, sentAt: Date.now() } }).then(checkIn);
  const stop = (request: number) => w.alice.send(general, { text: 'Stop', run: { kind: 'cancel', request } }).then(checkIn);
  const turns = () => logLines<{ session: string; input: string }>(process.env.FAKE_CLAUDE_LOG!);
  const state = async () => JSON.parse(await fs.readFile(at('gh.json'), 'utf8')) as { pulls: Pull[] };
  const lastPull = async () => (await state()).pulls.at(-1)!;
  const show = async (view: object) => {
    const now = await state();
    now.pulls.at(-1)!.view = view;
    await fs.writeFile(at('gh.json'), JSON.stringify(now));
  };
  const pushed = async () => (await sh('git', ['--git-dir', at('app.git'), 'log', '--format=%s', `main..${(await lastPull()).head}`])).stdout.trim().split('\n');
  const watched = async () => JSON.parse(await fs.readFile(kept('pulls.json'), 'utf8')) as Kept;
  /** The fake gh fails the calls that match, after the first `spared` of them. */
  const ghFails = async (pattern: string, { spared = 0, times = 99 } = {}) => {
    await fs.writeFile(at('calls'), '');
    const calls = `echo >> "${at('calls')}"; n=$(wc -l < "${at('calls')}"); [ "$n" -gt ${spared} ] && [ "$n" -le ${spared + times} ]`;
    await fs.writeFile(at('faults'), `case "$*" in ${pattern}) ${calls} && { echo "HTTP 502: Bad Gateway" >&2; exit 1; };; esac\n`);
  };
  const ghWorks = () => fs.writeFile(at('faults'), '');
  const hook = () => at('app.git', 'hooks', 'pre-receive');
  const refuseWork = () => fs.writeFile(hook(), '#!/bin/sh\nwhile read old new ref; do case "$old $ref" in 0000000*) ;; *refs/heads/agent/*) echo "too large" >&2; exit 1;; esac; done\n', { mode: 0o755 });

  before(async () => {
    await sh('git', ['init', '-q', '--bare', '-b', 'main', at('app.git')]);
    await sh('git', ['clone', '-q', at('app.git'), at('app')]);
    await fs.writeFile(at('app', 'README.md'), '# App\n');
    await git(at('app'), 'add', '.');
    await git(at('app'), 'commit', '-q', '-m', 'Start');
    await git(at('app'), 'push', '-q', '-u', 'origin', 'main');
    await git(at('app'), 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    await fs.mkdir(at('bin'));
    await fs.mkdir(at('claude'));
    // Linux starts no program whose file another process still has open to write, so a test changes only what it reads.
    await fs.writeFile(at('bin', 'gh'), FAKE_GH.replace('#!/bin/sh\n', `#!/bin/sh\n. "${at('faults')}"\n`), { mode: 0o755 });
    await ghWorks();
    await fs.writeFile(at('bin', 'claude'), FAKE_CLAUDE, { mode: 0o755 });
    await fs.writeFile(at('gh.json'), JSON.stringify({ origin: at('app.git'), pulls: [] }));
    await serveGh(at('gh.json'));
    await fs.writeFile(at('gitconfig'), `[user]\n\tname = Alice\n\temail = alice@example.com\n[url "${at('app.git')}"]\n\tinsteadOf = https://github.com/acme/app.git\n`);
    restore = setEnv({
      GIT_CONFIG_GLOBAL: at('gitconfig'),
      PATH: `${at('bin')}${path.delimiter}${process.env.PATH}`,
      FAKE_GH_STATE: at('gh.json'),
      FAKE_CLAUDE_LOG: at('claude.log'),
      GH_CONFIG_DIR: at('gh'),
      CLAUDE_CONFIG_DIR: at('claude'),
    });
    await connect(at('plugin'), 'acme/app', at('app'));
    const code = newPairingCode();
    plugin = new Plugin({ ...options(), code: `${w.baseUrl}#${code}` });
    const starting = plugin.start();
    agent = await approve(w.alice, code, 'Claude Code');
    assert.equal(await starting, true);
    await w.alice.sync();
    const app = await w.alice.request<CreateProjectResponse>('POST', '/projects', { name: 'App', memberIds: [agent.id], key: await newChatKey(w.alice, [w.alice.id, agent.id]) });
    general = board.conversationId = app.channel.id;
    await w.alice.sync();
    section = newKeyId().slice(0, 11);
    await w.alice.request('POST', '/docs', {
      ...board,
      revisions: [
        { section: 'title', envelope: await w.alice.sealDoc(board, 'title', { text: 'Roadmap', board: 'roadmap' }) },
        { section, envelope: await w.alice.sealDoc(board, section, { text: K7, pos: 1 }) },
      ],
    });
    await plugin.client!.sync();
  });
  beforeEach(async () => {
    await ghWorks();
    await fs.rm(hook(), { force: true });
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
    const { stdout } = await sh('git', ['--git-dir', at('app.git'), 'for-each-ref', '--format=%(refname)', 'refs/tags/claim']);
    for (const ref of stdout.split('\n').filter(Boolean)) await sh('git', ['--git-dir', at('app.git'), 'update-ref', '-d', ref]);
  });
  after(async () => {
    await Promise.all(harnesses.map((h) => h.end?.()));
    restore();
  });

  test('one failed answer from GitHub costs a finished card nothing (K-482)', async () => {
    await ghFails('"pr list"*"body,files"*', { spared: 1, times: 1 });
    const id = await runK7();
    assert.deepEqual((await reports(id)).kinds, ['claimed', 'done']);
    assert.deepEqual([await pushed(), (await lastPull()).closed], [['Change sum.test.js', 'chore: Claim K-7'], undefined]);
  });

  test('work that GitHub does not take waits on the machine, and goes out when its owner says go on (K-482)', async () => {
    await refuseWork();
    const id = await runK7();
    const { kinds, text } = await reports(id);
    assert.deepEqual(kinds, ['claimed', 'paused']);
    assert.match(text, /^I paused K-7\. GitHub did not take my commits: [^]*too large[^]* My newest commits are only on this machine until I go on\. What I committed is on agent\/k-7-[^]*Tell me how to go on, or start the card over\.$/);
    assert.deepEqual([await pushed(), (await lastPull()).closed], [['chore: Claim K-7'], undefined], 'the draft stays open');
    await fs.rm(hook());
    await withEnv({ FAKE_CLAUDE_COMMIT: '0' }, async () => {
      await tell(id, 'Try again');
      await plugin.pollPulls();
    });
    assert.deepEqual((await reports(id)).kinds.slice(2), ['fixing', 'done']);
    assert.deepEqual(await pushed(), ['Change sum.test.js', 'chore: Claim K-7'], 'with no new commit');
  });

  test('a run that pauses before its work has the whole task once its owner says go on (K-482)', async () => {
    await ghFails('"pr list"*"body,files"*');
    const id = await runK7();
    const { kinds, text } = await reports(id);
    assert.deepEqual(kinds, ['claimed', 'paused']);
    assert.match(text, /GitHub did not show which files the open drafts hold/);
    await ghWorks();
    await tell(id, 'Keep it short');
    await plugin.pollPulls();
    const { input } = (await turns()).at(-1)!;
    assert.match(input, /^The card holds, and the draft pull request acme\/app#\d+ claims it\. Now do the work[^]*Keep it short/);
    assert.deepEqual((await reports(id)).kinds.slice(2), ['fixing', 'done']);
    assert.deepEqual(await pushed(), ['Change sum.test.js', 'chore: Claim K-7']);
  });

  test('a run that pauses as it stacks has the other branch and the whole task once its owner says go on (K-482)', async (t) => {
    const drafts = async (change: object) => {
      const { pulls } = await state();
      await fs.writeFile(at('gh.json'), JSON.stringify({ origin: at('app.git'), pulls: pulls.map((p) => ({ ...p, gone: true })), ...change }));
    };
    const settled = (await state()).pulls.length;
    t.after(() => drafts({}));
    await drafts({ files: true, open: [{ number: 1, title: 'K-8: Other', headRefName: 'claude/k8-other', body: 'Claims K-8.\n\nTouches: sum.js', files: [] }] });
    const id = await withEnv({ FAKE_CLAUDE_CHECK: JSON.stringify({ outcome: 'holds', note: '', touches: ['sum.js'], sources: { files: ['sum.js'], decisions: [], cards: ['K-7'], pulls: [] } }) }, runK7);
    assert.deepEqual((await reports(id)).kinds, ['claimed', 'note', 'paused'], (await reports(id)).text);
    await sh('git', ['--git-dir', at('app.git'), 'branch', 'claude/k8-other', 'main']);
    await withEnv({ FAKE_CLAUDE_FAIL: 'Usage limit reached.' }, async () => {
      await tell(id, 'Keep it short');
      await plugin.pollPulls();
    });
    const steps = async () => (await reports(id)).kinds.slice(3).filter((kind) => kind !== 'progress');
    assert.deepEqual(await steps(), ['fixing', 'paused']);
    await tell(id, 'Go on now');
    await plugin.pollPulls();
    const { input } = (await turns()).at(-1)!;
    assert.match(input, /^Your card is stacked on K-8: `origin\/claude\/k8-other` is fetched\.[^]*Now do the work[^]*Keep it short[^]*You may have begun[^]*Go on now/);
    assert.deepEqual(await steps(), ['fixing', 'paused', 'fixing', 'done']);
    const before = (await turns()).length;
    await plugin.pollPulls();
    assert.equal((await turns()).length, before, 'and its owner is heard once');
    assert.equal((await state()).pulls.length, settled + 1);
  });

  test('a push that GitHub refuses fails one fix round, and the draft stays watched (K-482)', async () => {
    const id = await runK7();
    await refuseWork();
    await show({ statusCheckRollup: [{ name: 'test', conclusion: 'FAILURE' }] });
    const before = (await turns()).length;
    for (let look = 0; look < 4; look++) await plugin.pollPulls();
    assert.deepEqual((await reports(id)).kinds, ['claimed', 'done', 'fixing', 'failed']);
    assert.equal((await turns()).length, before + 1);
    assert.deepEqual([(await watched()).some((p) => p.taken.message === id), (await lastPull()).closed], [true, undefined]);
    await fs.rm(hook());
    await show({});
    await tell(id, 'Try again');
    await plugin.pollPulls();
    assert.deepEqual((await reports(id)).kinds.slice(4), ['fixing', 'done']);
    await show({ state: 'MERGED' });
    await plugin.pollPulls();
  });

  test('a run whose coding agent fails pauses with its commits, and goes on with the whole task (K-504)', async () => {
    await ghFails('"pr list"*"body,files"*');
    const id = await runK7();
    await ghWorks();
    await withEnv({ FAKE_CLAUDE_FAIL: 'Usage limit reached.' }, () => tell(id, 'Go on'));
    const { kinds, text } = await reports(id);
    assert.deepEqual(kinds.filter((kind) => kind !== 'progress'), ['claimed', 'paused', 'fixing', 'paused']);
    assert.match(text, /^I paused K-7\. My coding agent stopped: Usage limit reached\. What I committed is on agent\/k-7-/);
    assert.deepEqual([await pushed(), (await lastPull()).closed], [['Change sum.test.js', 'chore: Claim K-7'], undefined]);
    await withEnv({ FAKE_CLAUDE_COMMIT: '0' }, () => tell(id, 'Go on now'));
    assert.match((await turns()).at(-1)!.input, /^The card holds[^]*You may have begun[^]*Go on now/);
    assert.deepEqual((await reports(id)).kinds.slice(-2), ['fixing', 'done']);
  });

  test('a run that the machine cut off pauses at the next start (K-504)', async () => {
    const before = (await turns()).length;
    const { id, running } = await withEnv({ FAKE_CLAUDE_HOLD: at('cut') }, async () => {
      const id = await ask();
      const running = checkIn();
      await waitFor('the work turn started', async () => (await turns()).length === before + 2);
      return { id, running };
    });
    const cut = plugin;
    const sends = cut.client!.send.bind(cut.client);
    cut.client!.send = async (...args: Parameters<typeof sends>) => (args[1].run ? undefined! : sends(...args));
    cut['keep'].push = async () => {};
    await restart();
    const { worktree, branch } = (await watched()).at(-1)!;
    await sh('git', ['-C', worktree, 'checkout', '-q', '-b', 'aside']);
    await plugin['runs']!.recover();
    const { kinds, text } = await reports(id);
    assert.deepEqual(kinds, ['claimed', 'paused']);
    assert.match(text, /^I paused K-7\. I was stopped during the run, and am back\. My newest commits are only on this machine until I go on\./);
    assert.deepEqual(plugin.client!.running, []);
    assert.equal((await lastPull()).closed, undefined);
    for (const run of cut['runs']!['current'].values()) run.stop.abort();
    await running;
    await tell(id, 'Go on');
    assert.deepEqual((await reports(id)).kinds.slice(2), ['fixing', 'paused']);
    assert.match((await turns()).at(-1)!.input, /^Your last answer said "done", but the work is not on `agent\/k-7-[^`]+`: bring your commits onto it and switch the worktree back to it, so it does not count yet\./);
    await sh('git', ['-C', worktree, 'checkout', '-q', '-B', branch]);
    await tell(id, 'Go on now');
    assert.deepEqual((await reports(id)).kinds.slice(4), ['fixing', 'done']);
  });

  test('a stop keeps the work when GitHub is away (K-482)', async () => {
    const hold = at('hold');
    await refuseWork();
    const before = (await turns()).length;
    const id = await withEnv({ FAKE_CLAUDE_HOLD: hold }, async () => {
      const request = await ask();
      const running = checkIn();
      await waitFor('the work turn started', async () => (await turns()).length === before + 2);
      await stop(request);
      await running;
      return request;
    });
    const { kinds, text } = await reports(id);
    assert.equal(kinds.at(-1), 'paused');
    assert.match(text, /^I paused K-7\. GitHub did not take my newest commits: [^]*only on this machine until I go on\./);
    assert.equal((await lastPull()).closed, undefined);
    await stop(id);
    await plugin.pollPulls();
    assert.equal((await lastPull()).closed, 'The agent stopped: You started it over. The branch stays.');
  });

  test('a finished card stays finished when its draft keeps the old title (K-486)', async () => {
    await ghFails('"pr edit"*');
    const id = await runK7();
    const { kinds, text } = await reports(id);
    assert.deepEqual(kinds, ['claimed', 'done']);
    assert.match(text, / The work is pushed, but the draft kept its old title and description: HTTP 502: Bad Gateway\.$/);
    assert.deepEqual([await pushed(), (await lastPull()).closed], [['Change sum.test.js', 'chore: Claim K-7'], undefined]);
  });

  test('a stop on a watched draft or an open plan holds over a restart (K-483)', async () => {
    const watchedRun = await runK7();
    await stop(watchedRun);
    const planned = await withEnv({ FAKE_CLAUDE_CHECK: JSON.stringify({ outcome: 'ask', note: 'Which sum?', sources: { files: ['sum.js'], decisions: [], cards: ['K-7'], pulls: [] } }) }, runK7);
    assert.equal((await reports(planned)).kinds.at(-1), 'planned');
    await stop(planned);
    await restart();
    await show({ statusCheckRollup: [{ name: 'test', conclusion: 'FAILURE' }] });
    const before = (await turns()).length;
    await plugin.pollPulls();
    assert.deepEqual([(await reports(watchedRun)).text.endsWith('you stopped it.'), (await reports(planned)).text], [true, 'I could not run K-7: You stopped it.']);
    assert.equal((await turns()).length, before, 'and nothing runs');
    assert.ok(!(await watched()).some((p) => p.taken.message === watchedRun));
  });

  test('a review and a failed check wait when the server is away as the agent reports them (K-484)', async (t) => {
    const id = await runK7();
    const now = new Date(Date.now() + 1000).toISOString();
    await show({ reviews: [{ author: { login: 'bob' }, body: 'Please rename sum.', submittedAt: now }], updatedAt: now, statusCheckRollup: [{ name: 'test', conclusion: 'FAILURE' }] });
    const { client } = plugin;
    const send = client!.send.bind(client);
    const away = t.mock.method(client!, 'send', (async (...args: Parameters<typeof send>) => {
      if (args[1].run?.kind === 'review') throw new ApiError(503, 'The server is restarting.');
      return send(...args);
    }) as typeof send);
    await plugin.pollPulls();
    assert.deepEqual((await reports(id)).kinds, ['claimed', 'done']);
    away.mock.restore();
    await plugin.pollPulls();
    assert.deepEqual((await reports(id)).kinds, ['claimed', 'done', 'review', 'fixing', 'done']);
    await show({ state: 'MERGED' });
    await plugin.pollPulls();
  });

  test('an answer to a plan waits while a later start of its card runs (K-488)', async () => {
    const first = await withEnv({ FAKE_CLAUDE_CHECK: JSON.stringify({ outcome: 'ask', note: 'Which sum?', sources: { files: ['sum.js'], decisions: [], cards: ['K-7'], pulls: [] } }) }, runK7);
    const gate = at('gate');
    const before = (await turns()).length;
    await withEnv({ FAKE_CLAUDE_GATE: gate }, async () => {
      await ask();
      const running = checkIn();
      await waitFor('the second run works', async () => (await turns()).length === before + 1);
      await tell(first, '');
      const { kinds, text } = await reports(first);
      assert.deepEqual([kinds.slice(-2), text], [['planned', 'planned'], 'K-7 is running already, from a later start. Answer me again once that run has ended.']);
      assert.ok((JSON.parse(await fs.readFile(kept('plans.json'), 'utf8')) as Kept).some((p) => p.taken.message === first), 'the plan is kept');
      await fs.writeFile(gate, '');
      await running;
    });
    await stop(first);
    await plugin.pollPulls();
  });

  test('the agent waits for a record it cannot read, and sets a broken one aside (K-485)', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
    const errors = t.mock.method(console, 'error', () => {});
    const id = await runK7();
    const { kinds, text } = await reports(id);
    assert.deepEqual(kinds, ['claimed', 'done'], text);
    assert.ok((await watched()).some((p) => p.taken.message === id), text);
    await fs.chmod(kept('pulls.json'), 0);
    const starting = restart(false);
    await waitFor('the agent says what it cannot read', async () => /cannot read .*pulls\.json \(EACCES\)/.test(plugin.problem));
    await fs.chmod(kept('pulls.json'), 0o600);
    assert.equal(await starting, true);
    assert.deepEqual([plugin.problem, (await watched()).some((p) => p.taken.message === id)], ['', true]);
    const half = (await fs.readFile(kept('pulls.json'), 'utf8')).slice(0, 100);
    await fs.writeFile(kept('pulls.json'), half);
    await restart();
    assert.equal(await fs.readFile(kept('pulls.json.broken'), 'utf8'), half);
    assert.match(String(errors.mock.calls.at(-1)!.arguments[0]), /pulls\.json is broken, so your agent starts without what it held\. The file is now .*pulls\.json\.broken\.$/);
  });
}

agentSuite([['Away', awayTests]]);
