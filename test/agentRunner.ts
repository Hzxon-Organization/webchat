import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { claudeHarness } from '../agent/claude.ts';
import { codexHarness } from '../agent/codex.ts';
import { LocalBench } from '../agent/bench.ts';
import type { Harness } from '../agent/harness.ts';
import { Plugin } from '../agent/plugin.ts';
import { callRoom, connectRunner, Room, type RoomStatus } from '../agent/room.ts';
import { newKeyId, newPairingCode, textHash } from '../shared/e2ee.ts';
import { briefText, type CreateProjectResponse } from '../shared/types.ts';
import { FAKE_CODEX } from './fakes.ts';
import { sh, git, connect, FAKE_GH, newChatKey, withEnv, setEnv, waitFor, datesFromNow, approve, K7 } from './agentHelpers.ts';
import type { World } from './agentHelpers.ts';

export default function runnerTests(w: World) {
  test('sleeps on its owner\'s word, whichever process serves, until a wake (K-66, D-113)', { timeout: 30_000 }, async () => {
    const dataDir = path.join(w.home, 'sleepy');
    const options = { harnesses: [claudeHarness('', dataDir)], cloneRoot: path.join(w.home, 'WebChat'), dataDir };
    const code = newPairingCode();
    const first = new Plugin({ ...options, code: `${w.baseUrl}#${code}` });
    const second = new Plugin({ ...options, code: '' });
    const serve = (window: Plugin) => void window.serve().catch(() => undefined);
    serve(first);
    try {
      const agent = await approve(w.alice, code, 'Sleepy');
      await waitFor('the first window serves', () => first.problem === '');
      serve(second);
      await waitFor('the second window waits', () => /Another process on this machine/.test(second.problem));

      await w.alice.sync();
      const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.alice, [w.alice.id, agent.id]) })).id;
      await w.alice.sync();
      await w.alice.send(direct, { text: 'Go to sleep', sleep: { sentAt: Date.now() } });
      for (const message of await first.client!.sync()) await first.handle(message);
      await waitFor('the first window sleeps', () => /asleep/.test(first.problem));
      const said = (await w.alice.sync()).filter((m) => m.senderId === agent.id).map((m) => m.content?.text);
      assert.deepEqual(said, ['I go to sleep now. To wake me, run webchat-agent wake in a terminal on your machine.']);
      assert.equal(existsSync(path.join(dataDir, 'watch.lock')), false);
      assert.match((await second.status()).text, /Your agent is asleep/);

      assert.match(await second.wake(), /waking up/);
      await waitFor('the second window serves', () => second.problem === '');
      assert.match(await second.goToSleep(), /goes to sleep within 15 seconds/);
      await waitFor('the second window sleeps', () => /asleep/.test(second.problem));
      assert.equal(existsSync(path.join(dataDir, 'watch.lock')), false);
    } finally {
      await first.goToSleep();
      await second.goToSleep();
    }
  });

  test('shows offline while no runner is connected, serves once one says hello, and stops when it goes (D-151)', { timeout: 30_000 }, async () => {
    const dataDir = path.join(w.home, 'roomy');
    const room = new Room({ version: '1' });
    const file = path.join(w.home, 'roomy.sock');
    const code = newPairingCode();
    const plugin = new Plugin({ bench: room.bench, runner: room, cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}` });
    await room.listen(file, plugin);
    const bench = new LocalBench([claudeHarness('', dataDir)], undefined, dataDir);
    const runners: Array<{ close: () => void }> = [];
    void plugin.serve().catch(() => undefined);
    try {
      await waitFor('it shows offline', () => /not started the part of this agent/.test(plugin.problem));
      assert.equal(plugin.client, null, 'it checked in nowhere');
      runners.push(await connectRunner({ file, bench, version: '1' }));
      await approve(w.alice, code, 'Roomy');
      await waitFor('it serves', () => plugin.problem === '');
      const said = await callRoom<RoomStatus>(file, 'status', {}, '1');
      assert.deepEqual([said.runner, said.paired, said.asleep, said.linked, said.folders], [true, true, false, [], []]);
      runners[0]!.close();
      await waitFor('it is offline again', () => /not started the part of this agent/.test(plugin.problem));
      runners.push(await connectRunner({ file, bench, version: '1' }));
      await waitFor('it serves again', () => plugin.problem === '');
    } finally {
      runners.forEach((r) => r.close());
      await plugin.goToSleep();
      room.close();
    }
  });

  test("a turn that changes a harness's models or thinking levels sends its owner one fresh setup state, in their direct chat only, and any other turn sends none (D-199)", { timeout: 30_000 }, async () => {
    const dataDir = path.join(w.home, 'lister');
    await fs.mkdir(path.join(dataDir, 'laptop'), { recursive: true });
    await fs.writeFile(path.join(dataDir, 'laptop', 'setup.json'), JSON.stringify({ choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Antigravity'], groupOwn: true } }));
    const [levels, more] = [{ '': ['low'] }, { '': ['low', 'high'] }];
    const listed = [
      { models: ['gemini-4'], efforts: levels },
      { models: ['gemini-4'], efforts: levels },
      { models: ['gemini-4'], efforts: more },
      { models: ['gemini-4', 'gemini-5'], efforts: more },
    ];
    let lists: (typeof listed)[number] | undefined;
    const harness = {
      name: 'Antigravity',
      asks: false,
      refusal: async () => undefined,
      offers: () => ({ knobs: [], ...lists }),
      found: async () => ({ path: '/fake' }),
      apply: async () => undefined,
      async turn() {
        lists = listed.shift();
        if (!listed.length) throw new Error('It broke.');
        return { reply: 'Listed.' };
      },
    } as Harness;
    const room = new Room({ version: '1' });
    const file = path.join(w.home, 'lister.sock');
    const code = newPairingCode();
    const plugin = new Plugin({ bench: room.bench, runner: room, cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}` });
    await room.listen(file, plugin);
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%' OR key LIKE 'send:%'");
    let runner: { close: () => void } | undefined;
    try {
      const starting = plugin.start();
      runner = await connectRunner({ file, bench: new LocalBench([harness], undefined, dataDir), version: '1' });
      const agent = await approve(w.alice, code, 'Lister');
      assert.equal(await starting, true);
      await w.alice.sync();
      const key = () => newChatKey(w.alice, [w.alice.id, agent.id]);
      const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await key() })).id;
      const group = (await w.alice.request<{ id: number }>('POST', '/conversations/group', { title: 'Listers', memberIds: [agent.id], key: await key() })).id;
      await w.alice.sync();
      await plugin.client!.sync();
      const states: unknown[] = [];
      const told = (count: number) =>
        waitFor(`state ${count}`, async () => {
          for (const { conversationId, senderId, content } of await w.alice.sync()) if (senderId === agent.id && content?.setupState) states.push([conversationId, content.setupState.harnesses?.[0]?.models, content.setupState.harnesses?.[0]?.efforts]);
          return states.length >= count;
        });
      const ask = async (chat: number, extra: { agent?: number } = {}) => {
        await w.alice.send(chat, { text: 'What does sum.js do?', prompt: { kind: 'prompt', sentAt: Date.now(), ...extra } });
        await Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)));
      };

      await ask(group, { agent: agent.id });
      await told(1);
      await ask(group, { agent: agent.id });
      await ask(group, { agent: agent.id });
      await told(2);
      await ask(direct);
      await told(3);
      assert.equal(listed.length, 0, 'four turns ran');
      assert.deepEqual(
        states,
        [
          [direct, ['gemini-4'], levels],
          [direct, ['gemini-4'], more],
          [direct, ['gemini-4', 'gemini-5'], more],
        ],
        'one for each change, of the levels alone and in a failed turn too, and none for the turn that changes neither',
      );
    } finally {
      runner?.close();
      room.close();
    }
  });

  test('runs a card with Codex through the socket to a draft: the check, its plan as news, the runner commits what Codex leaves, and the keyholder pushes the bundle (D-151)', { timeout: 60_000 }, async () => {
    const dateIn = datesFromNow();
    const origin = path.join(w.home, 'codex-app.git');
    const project = path.join(w.home, 'codex-app');
    await sh('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    await sh('git', ['clone', '-q', origin, project]);
    await fs.writeFile(path.join(project, 'README.md'), '# App\n');
    await git(project, 'add', 'README.md');
    await git(project, 'commit', '-q', '-m', 'Start');
    await git(project, 'push', '-q', '-u', 'origin', 'main');
    await git(project, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
    const bin = path.join(w.home, 'codex-bin');
    await fs.mkdir(bin);
    await fs.writeFile(path.join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
    await fs.writeFile(path.join(bin, 'codex'), FAKE_CODEX, { mode: 0o755 });
    const ghState = path.join(w.home, 'codex-gh.json');
    await fs.writeFile(ghState, JSON.stringify({ origin, pulls: [] }));
    const gitConfig = path.join(w.home, 'codex-gitconfig');
    await fs.writeFile(gitConfig, `[user]\n\tname = Alice\n\temail = alice@example.com\n[url "${origin}"]\n\tinsteadOf = https://github.com/acme/app.git\n`);
    const restore = setEnv({
      GIT_CONFIG_GLOBAL: gitConfig,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      FAKE_GH_STATE: ghState,
      FAKE_CODEX_LOG: path.join(w.home, 'codex-turns.log'),
      CODEX_HOME: path.join(w.home, 'codex-home'),
      GH_CONFIG_DIR: path.join(w.home, 'codex-gh'),
    });
    const dataDir = path.join(w.home, 'codex-keyholder');
    await fs.mkdir(path.join(dataDir, 'laptop'), { recursive: true });
    await fs.writeFile(path.join(dataDir, 'laptop', 'setup.json'), JSON.stringify({ choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Codex'] } }));
    const room = new Room({ version: '1', worktrees: path.join(w.home, 'worktrees') });
    const file = path.join(w.home, 'codex-room.sock');
    const code = newPairingCode();
    const plugin = new Plugin({ bench: room.bench, runner: room, cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}` });
    await room.listen(file, plugin);
    const runnerDir = path.join(w.home, 'codex-runner');
    const harness = codexHarness(path.join(bin, 'codex'), runnerDir);
    await fs.mkdir(runnerDir);
    let runner: { close: () => void } | undefined;
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%' OR key LIKE 'send:%'");
    try {
      const starting = plugin.start();
      runner = await connectRunner({ file, bench: new LocalBench([harness], undefined, runnerDir), version: '1' });
      const agent = await approve(w.alice, code, 'Codexer');
      assert.equal(await starting, true);
      await connect(dataDir, 'acme/app', project);
      await plugin.scan();
      await plugin.client!.sync();

      await w.alice.sync();
      const key = await newChatKey(w.alice, [w.alice.id, agent.id]);
      const app = await w.alice.request<CreateProjectResponse>('POST', '/projects', { name: 'Codex app', memberIds: [agent.id], key });
      const general = app.channel.id;
      await w.alice.sync();
      const board = { id: newKeyId(), conversationId: general };
      const section = newKeyId().slice(0, 11);
      const card = K7;
      await w.alice.request('POST', '/docs', {
        ...board,
        revisions: [
          { section: 'title', envelope: await w.alice.sealDoc(board, 'title', { text: 'Roadmap', board: 'roadmap' }) },
          { section, envelope: await w.alice.sealDoc(board, section, { text: card, pos: 1 }) },
        ],
      });
      const hash = await textHash(briefText(card, []));
      const checkIn = async () => Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)));
      const reports = async (request: number) =>
        (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.run?.kind !== 'request' && m.content?.run?.request === request).map((m) => [m.content!.run!.kind, m.content!.text]);
      const branches = async () => (await sh('git', ['--git-dir', origin, 'branch', '--format=%(refname:short)'])).stdout.trim();

      const plan = 'Fix the off-by-one in sum.js.';
      const check = JSON.stringify({ outcome: 'holds', note: '', sources: { files: ['sum.js'], decisions: [], cards: ['K-7'], pulls: [] }, plan });
      const done = JSON.stringify({ outcome: 'done', note: 'Sums add up now.', title: 'Fix sums', body: 'Sums were off by one.' });
      const request = await withEnv({ FAKE_CODEX_CHECK: check, FAKE_CODEX_FILE: 'sum.js', FAKE_CODEX_ANSWER: done }, async () => {
        const id = (await w.alice.send(general, { text: 'Run K-7 with Codex', run: { kind: 'request', card: 'K-7', title: 'Sums are off by one', docId: board.id, section, runtime: agent.id, sentAt: Date.now(), repo: 'acme/app', hash, harness: 'Codex' } })).id;
        await checkIn();
        return id;
      });
      const branch = 'agent/k-7-sums-are-off-by-one';
      assert.deepEqual(await reports(request), [
        ['claimed', 'I am on K-7: Sums are off by one'],
        ['note', `K-7 holds. My plan:\n\n${plan}\n\nI start now. Stop me to change it.`],
        ['done', `I finished K-7 on ${branch} (acme/app#1). Sums add up now.`],
      ]);
      assert.equal(await branches(), `${branch}\nmain`);
      assert.deepEqual((await sh('git', ['--git-dir', origin, 'log', '--format=%s', `main..${branch}`])).stdout.trim().split('\n'), ['Fix sums', 'chore: Claim K-7']);
      assert.equal((await sh('git', ['--git-dir', origin, 'show', `${branch}:sum.js`])).stdout, 'done\n');
      const { pulls } = JSON.parse(await fs.readFile(ghState, 'utf8'));
      assert.deepEqual(pulls, [{ head: branch, base: 'main', draft: true, title: 'K-7: Sums are off by one', body: `Claims K-7. Checked ${dateIn(pulls[0].body)}: Code: sum.js. Cards: K-7.`, edited: { title: 'Fix sums', body: 'Sums were off by one.' } }]);
    } finally {
      runner?.close();
      await harness.end?.();
      room.close();
      restore();
    }
  });
}
