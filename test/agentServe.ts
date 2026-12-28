import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { CLAUDE_EFFORTS, CLAUDE_MODELS, claudeHarness } from '../agent/claude.ts';
import { AgentClient, type OpenedMessage } from '../agent/client.ts';
import { codexHarness } from '../agent/codex.ts';
import { SANDBOX } from '../agent/harness.ts';
import type { Bench } from '../agent/bench.ts';
import { Plugin } from '../agent/plugin.ts';
import { REQUEST_TTL_MS } from '../agent/runs.ts';
import { TALK_ONLY } from '../agent/conversations.ts';
import { WALLED } from '../agent/wall.ts';
import { dateOf, sourcesLine } from '../shared/board.ts';
import { newKeyId, newPairingCode, pairingId, openPicks, textHash, permitHash, type MessageContent } from '../shared/e2ee.ts';
import { AGENT_LEVEL, briefText, harnessRow, LIMITS, type BotOrder, type CardDraftDTO, type RunReport, type CreateProjectResponse, type PermitDTO, type PromptDTO, type RunRequest, type SetupChoice, WATCH_HANDED } from '../shared/types.ts';
import { FAKE_CLAUDE, FAKE_CODEX, logLines } from './fakes.ts';
import { sh, git, connect, disconnect, FAKE_GH, serveGh, newChatKey, withEnv, setEnv, waitFor, datesFromNow, approve, clearLine, K7 } from './agentHelpers.ts';
import type { World } from './agentHelpers.ts';

export function serveTests(w: World) {
  test(
    'serves every folder from one window, runs a card in a background Claude, fixes its pull request, and clones a repository on its owner\'s word (R-030, R-035, R-036)',
    { timeout: 600_000 },
    async () => {
      const origin = path.join(w.home, 'app.git');
      const project = path.join(w.home, 'app');
      await sh('git', ['init', '-q', '--bare', '-b', 'main', origin]);
      await sh('git', ['clone', '-q', origin, project]);
      await fs.writeFile(path.join(project, 'README.md'), '# App\n');
      await git(project, 'add', 'README.md');
      await git(project, 'commit', '-q', '-m', 'Start');
      await git(project, 'push', '-q', '-u', 'origin', 'main');
      await git(project, 'remote', 'set-url', 'origin', 'https://github.com/acme/app.git');
      await git(project, 'config', `url.${origin}.insteadOf`, 'https://github.com/acme/app.git');
      const bin = path.join(w.home, 'bin');
      await fs.mkdir(bin);
      await fs.writeFile(path.join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
      await fs.writeFile(path.join(bin, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
      await fs.writeFile(path.join(bin, 'codex'), FAKE_CODEX, { mode: 0o755 });
      const ghState = path.join(w.home, 'gh.json');
      await fs.writeFile(ghState, JSON.stringify({ origin, pulls: [] }));
      await serveGh(ghState);
      // A name Claude Code keeps its sign-in under, so a bot's turn can write it behind the wall.
      const claudeLog = path.join(w.home, 'claude', '.storage-write.log');
      await fs.mkdir(path.dirname(claudeLog));
      const gitConfig = path.join(w.home, 'gitconfig');
      await fs.writeFile(gitConfig, `[user]\n\tname = Alice\n\temail = alice@example.com\n[url "${origin}"]\n\tinsteadOf = https://github.com/acme/app.git\n`);
      const restore = setEnv({
        GIT_CONFIG_GLOBAL: gitConfig,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        FAKE_GH_STATE: ghState,
        FAKE_CLAUDE_LOG: claudeLog,
        FAKE_CODEX_LOG: path.join(w.home, 'codex.log'),
        GH_CONFIG_DIR: path.join(w.home, 'gh'),
        CLAUDE_CONFIG_DIR: path.join(w.home, 'claude'),
      });
      const dataDir = path.join(w.home, 'plugin');
      await fs.mkdir(path.join(dataDir, 'laptop'), { recursive: true });
      await fs.writeFile(path.join(dataDir, 'laptop', 'setup.json'), JSON.stringify({ choice: { claudeMd: false, skills: [], noAttribution: false } }));
      await fs.mkdir(path.join(project, '.claude'));
      await fs.writeFile(path.join(project, '.claude', 'settings.local.json'), JSON.stringify({ sandbox: { enabled: false } }));
      const cloneRoot = path.join(w.home, 'WebChat');
      const options = { harnesses: [claudeHarness(path.join(bin, 'claude'), dataDir), codexHarness(path.join(bin, 'codex'), dataDir)], cloneRoot };
      const endSessions = () => Promise.all(options.harnesses.map((h) => h.end?.()));
      const turns = () => logLines<{ args: string[]; input: string; cwd: string; plugin?: string[]; session: string; resumed: boolean; turn: number; pid: number; mcp?: { mcpServers: { webchat: { url: string; headers: { Authorization: string } } } } }>(claudeLog);
      try {
        const code = newPairingCode();
        const plugin = new Plugin({ ...options, code: `${w.baseUrl}#${code}`, dataDir });
        const starting = plugin.start();
        const pairingRows = async () => w.instance.sql.query<{ picks: string | null }>('SELECT picks FROM webchat.pairings WHERE id = $1', [await pairingId(code)]);
        await waitFor('the pairing is filed', async () => (await pairingRows()).length > 0);
        const [filed] = await pairingRows();
        assert.ok(filed!.picks && !/Claude|Codex/.test(Buffer.from(filed!.picks, 'base64url').toString('latin1')), 'the server holds the picks sealed');
        assert.equal(JSON.parse(await fs.readFile(path.join(dataDir, 'laptop', 'setup.json'), 'utf8')).choice.linked, undefined, 'nothing links before the owner approves');
        const agent = await approve(w.alice, code, 'Claude Code');
        assert.equal(await starting, true);
        assert.deepEqual(await openPicks(code, agent.keys!, filed!.picks), [{ name: 'Claude Code', version: '2.1.300', signedIn: true }, { name: 'Codex', version: '0.58.0', signedIn: true }]);
        assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDir, 'laptop', 'setup.json'), 'utf8')).choice.linked, ['Claude Code', 'Codex'], 'the approved picks link');
        await plugin.client!.sync();
        await w.alice.sync();
        assert.deepEqual([w.alice.users.get(agent.id)?.online, w.alice.users.get(agent.id)?.protocol, w.alice.users.get(agent.id)?.agentRepos], [true, 5, []]);
        await connect(dataDir, 'acme/app', project);
        await plugin.scan();
        await plugin.client!.sync();
        await w.alice.sync();
        assert.deepEqual(w.alice.users.get(agent.id)?.agentRepos.map((seat) => [seat.repo, seat.online, seat.protocol]), [['acme/app', true, 5]]);
        assert.deepEqual(((await plugin.status()).text).split('\n').slice(0, 2), [`Taking the cards that Alice hands to this agent, on ${w.baseUrl}.`, `Working in acme/app in ${project}.`]);

        const key = await newChatKey(w.alice, [w.alice.id, agent.id, w.carol.id]);
        const app = await w.alice.request<CreateProjectResponse>('POST', '/projects', { name: 'App', memberIds: [agent.id, w.carol.id], key });
        const general = app.channel.id;
        await w.alice.sync();
        await w.carol.sync();
        const board = { id: newKeyId(), conversationId: general };
        const section = newKeyId().slice(0, 11);
        await w.alice.request('POST', '/docs', {
          ...board,
          revisions: [
            { section: 'title', envelope: await w.alice.sealDoc(board, 'title', { text: 'Roadmap', board: 'roadmap' }) },
            { section, envelope: await w.alice.sealDoc(board, section, { text: K7, pos: 1 }) },
          ],
        });
        const brief = await textHash(briefText(K7, []));
        const dateIn = datesFromNow();
        const freeClaims = (bare = origin) => sh('git', ['--git-dir', bare, 'for-each-ref', '--format=%(refname)', 'refs/tags/claim']).then(({ stdout }) => Promise.all(stdout.split('\n').filter(Boolean).map((ref) => sh('git', ['--git-dir', bare, 'update-ref', '-d', ref]))));
        const ask = async (from: AgentClient, extra: Partial<RunRequest> = {}) =>
          freeClaims().then(() => from.send(general, {
            text: 'Run K-7 with Claude Code',
            run: { kind: 'request', card: 'K-7', title: 'Sums are off by one', docId: board.id, section, runtime: agent.id, sentAt: Date.now(), repo: 'acme/app', hash: brief, ...extra },
          }));
        const checkIn = async () => {
          const heard: OpenedMessage[] = await plugin.client!.sync();
          return { heard, handled: Promise.all(heard.map((m) => plugin.handle(m))) };
        };
        const reports = async (request: number, reader = w.alice) =>
          (await reader.sync())
            .filter((m) => m.senderId === agent.id && m.content?.run?.kind !== 'request' && m.content?.run?.request === request)
            .map((m) => ({ text: m.content!.text, run: m.content!.run as RunReport }));
        const reportsOn = async (request: number, reader = w.alice) => (await reports(request, reader)).map((r) => r.text);
        type FakePull = { head: string; base: string; draft: boolean; title: string; body: string; edited?: object; closed?: string; view?: object };
        const pullsNow = async () => JSON.parse(await fs.readFile(ghState, 'utf8')).pulls as FakePull[];

        const fromCarol = (await ask(w.carol)).id;
        await (await checkIn()).handled;
        assert.deepEqual(await reportsOn(fromCarol), ['I could not run K-7: Only Alice hands cards to me.']);
        assert.deepEqual(await turns(), [], 'no Claude ran for it');

        const gate = path.join(w.home, 'gate');
        const asked = await withEnv({ FAKE_CLAUDE_GATE: gate }, async () => {
          const id = (await ask(w.alice)).id;
          const { heard, handled } = await checkIn();
          await waitFor('the background Claude started', async () => (await turns()).length === 1);
          await plugin.handle({ ...heard[0]!, id: heard[0]!.id + 1000 });
          const twice = (await ask(w.alice)).id;
          await (await checkIn()).handled;
          assert.deepEqual(await reportsOn(twice, w.carol), ['I could not run K-7: K-7 is already running.']);
          assert.equal((await turns()).length, 1, 'only the run started Claude');
          assert.match(await plugin.goToSleep(), /goes to sleep once it finishes K-7\./);
          assert.match((await plugin.status()).text, /Every card fails at once: I am going to sleep, so I start nothing new/);
          assert.match(await plugin.wake(), /waking up/);
          assert.match(await plugin.wake(), /not asleep/);
          await fs.writeFile(gate, '');
          await handled;
          return id;
        });
        const branch = 'agent/k-7-sums-are-off-by-one';
        assert.deepEqual(await reportsOn(asked), ['I am on K-7: Sums are off by one', `I finished K-7 on ${branch} (acme/app#1). Sums add up now.`]);
        const pullsFile = path.join(dataDir, 'laptop', 'pulls.json');
        assert.equal(JSON.parse(await fs.readFile(pullsFile, 'utf8'))[0].harness, 'Claude Code', 'a request that names no harness ran on the host, which its rounds keep');

        const [first, work] = await turns();
        const worktree = first!.cwd;
        assert.ok(worktree.startsWith(path.join(await fs.realpath(w.home), 'worktrees') + path.sep), 'the worktree is outside the checkout, whose CLAUDE.md a turn would load too (K-113)');
        const settings = path.join(dataDir, 'laptop', 'claude.json');
        assert.ok(first!.args.includes('--restricted'));
        assert.equal(first!.args[first!.args.indexOf('--settings') + 1], settings);
        assert.ok(!first!.resumed);
        assert.ok(first!.input.includes('### K-7: Sums are off by one'), 'the brief holds the card');
        assert.ok(first!.input.includes('check that the card still holds'), 'the first turn checks the card');
        assert.ok(!first!.input.includes('The board below is an index'), 'and, with no other item on the board, no read rule (D-206)');
        assert.equal(work!.session, first!.session, 'the work resumes the check');
        assert.ok(work!.input.includes('acme/app#1 claims it'), 'the draft claims the card before the work');
        const denied = JSON.parse(await fs.readFile(settings, 'utf8')).sandbox.filesystem.denyRead;
        assert.ok(denied.includes(dataDir) && denied.includes(process.env.GH_CONFIG_DIR), 'the shell cannot read the plugin or gh');

        assert.deepEqual((await sh('git', ['--git-dir', origin, 'branch', '--format=%(refname:short)'])).stdout.trim().split('\n').sort(), [branch, 'main']);
        assert.equal((await sh('git', ['--git-dir', origin, 'tag', '-l', 'claim/*'])).stdout.trim(), 'claim/K-7', 'the claim tag is pushed with the branch, before the draft');
        const log = async (head: string) => (await sh('git', ['--git-dir', origin, 'log', '--format=%s', `main..${head}`])).stdout.trim().split('\n');
        assert.deepEqual(await log(branch), ['Change sum.test.js', 'chore: Claim K-7']);
        const gh = JSON.parse(await fs.readFile(ghState, 'utf8'));
        const claim = (body: string) => ({ title: 'K-7: Sums are off by one', body: `Claims K-7. Checked ${dateIn(body)}: Code: sum.js. Cards: K-7.` });
        assert.deepEqual(gh.pulls, [{ head: branch, base: 'main', draft: true, ...claim(gh.pulls[0].body), edited: { title: 'Fix sums', body: 'Sums were off by one.' } }]);

        const failing = { statusCheckRollup: [{ name: 'test', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/app/actions/runs/7/job/8' }] };
        await fs.writeFile(ghState, JSON.stringify({ ...gh, pulls: [{ ...gh.pulls[0], view: failing }] }));
        await withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ outcome: 'done', note: 'The test passes.' }) }, () => plugin.pollPulls());
        const [, , fix] = await turns();
        assert.equal(fix!.session, first!.session, 'the fix resumes the first turn');
        assert.equal(fix!.cwd, worktree);
        assert.ok(fix!.input.includes('CI failed: test') && fix!.input.includes('expected 3, got 4'), 'the brief says what failed, with the end of its log');
        assert.match(fix!.input, /CI LOG START =+\n[^]*expected 3, got 4[^]*\n=+ CI LOG END/, 'the log is fenced, since the checks printed it');
        assert.deepEqual(await reportsOn(asked), ['I am back on K-7: CI failed: test', `I finished K-7 on ${branch} (acme/app#1). The test passes.`]);
        assert.equal(JSON.parse(await fs.readFile(ghState, 'utf8')).pulls.length, 1, 'the fix went to the same pull request');

        const at = new Date().toISOString();
        const short = `And keep it short. ${'No helper for one call. '.repeat(200)}That is all.`;
        const reviewed = { reviews: [{ author: { login: 'bob' }, body: 'Please rename sum.', submittedAt: at }, { author: { login: 'alice' }, body: short, submittedAt: at }], updatedAt: at };
        await fs.writeFile(ghState, JSON.stringify({ ...gh, pulls: [{ ...gh.pulls[0], view: reviewed }] }));
        await plugin.pollPulls();
        assert.equal((await turns()).length, 3, 'nothing runs before the go, not even for her own review');
        const [review] = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.run?.kind === 'review');
        assert.equal(review?.content?.text, `bob, alice asked for changes on acme/app#1:\n\n- bob: Please rename sum.\n- alice: ${short}`, 'every word of the reviews');
        await w.alice.send(general, { text: 'Let the agent fix it', run: { kind: 'fix', request: asked, review: review!.id, note: 'Call it add.', sentAt: Date.now() } });
        await withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ outcome: 'done', note: 'Renamed.' }) }, async () => (await checkIn()).handled);
        const [, , , go] = await turns();
        assert.ok(go!.input.includes('Please rename sum.') && go!.input.includes('And keep it short.') && go!.input.includes('Call it add.'), "the round has the reviews and Alice's words");
        assert.ok(go!.input.startsWith('You are fixing the draft'), 'a draft that is not paused gets the fix brief');
        assert.match(go!.input, /REVIEWERS' TEXT START =+\nbob, alice asked for changes[^]*That is all\.\n=+ REVIEWERS' TEXT END/, 'the reviews are fenced');
        assert.ok(go!.input.includes("OWNER'S WORDS START ============\nCall it add.\n============"), "Alice's words are fenced");
        assert.deepEqual(await reportsOn(asked), ['I am back on K-7: review from bob, alice', `I finished K-7 on ${branch} (acme/app#1). Renamed.`]);

        const pushed = (await sh('git', ['--git-dir', origin, 'rev-parse', branch])).stdout;
        await w.alice.send(general, { text: 'Mark it ready', run: { kind: 'fix', request: asked, note: 'Looks good. Mark it ready?', sentAt: Date.now() } });
        await withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ outcome: 'done', note: 'Marked it ready.' }), FAKE_CLAUDE_COMMIT: '0' }, async () => (await checkIn()).handled);
        const owned = (await turns()).at(-1)!.input;
        assert.ok(owned.includes('commit nothing and answer them in the note'), "the brief allows an answer alone to its owner's words");
        assert.ok(owned.includes('`gh pr ready 1 --repo acme/app`') && owned.includes('`gh pr merge 1 --repo acme/app`'), 'the owner may have the agent mark ready or merge (D-257)');
        assert.deepEqual(await reportsOn(asked), ['I am back on K-7: you asked for changes', `I finished K-7 on ${branch} (acme/app#1). Marked it ready.`]);
        assert.equal((await sh('git', ['--git-dir', origin, 'rev-parse', branch])).stdout, pushed, 'nothing was pushed');
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), pulls: [{ ...gh.pulls[0], view: { ...failing, updatedAt: new Date().toISOString() } }] }));
        await withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ outcome: 'done', note: 'Nothing to do.' }), FAKE_CLAUDE_COMMIT: '0' }, () => plugin.pollPulls());
        assert.ok(!(await turns()).at(-1)!.input.includes('commit nothing'), 'a round nobody asked for must commit');
        assert.deepEqual(await reportsOn(asked), ['I am back on K-7: CI failed: test', 'I could not run K-7: I left no new commits.']);

        const other = path.join(w.home, 'other');
        await sh('git', ['clone', '-q', origin, other]);
        await fs.writeFile(path.join(other, 'NEWS.md'), 'News\n');
        await git(other, 'add', 'NEWS.md');
        await git(other, 'commit', '-q', '-m', 'News on main');
        await git(other, 'push', '-q', 'origin', 'main');
        await git(other, 'checkout', '-q', branch);
        await git(other, 'merge', '-q', '--no-edit', 'origin/main');
        await git(other, 'push', '-q', 'origin', branch);
        const update = (await git(other, 'rev-parse', 'HEAD')).stdout.trim();
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), pulls: [{ ...gh.pulls[0], view: { ...failing, updatedAt: new Date().toISOString() } }] }));
        await withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ outcome: 'done', note: 'It works with the news.' }) }, () => plugin.pollPulls());
        assert.deepEqual(await reportsOn(asked), ['I am back on K-7: CI failed: test', `I finished K-7 on ${branch} (acme/app#1). It works with the news.`]);
        assert.ok((await turns()).at(-1)!.input.includes("a merge of origin/main's newest commits"), 'the brief says main came in');
        assert.equal((await sh('git', ['--git-dir', origin, 'rev-parse', `${branch}~1`])).stdout.trim(), update, 'the round pushed on top of the merge');

        await git(worktree, 'commit', '-q', '--allow-empty', '-m', 'By hand');
        await git(worktree, 'push', '-q', 'origin', `HEAD:${branch}`);
        await fs.writeFile(ghState, JSON.stringify({ ...gh, pulls: [{ ...gh.pulls[0], view: failing }] }));
        await plugin.pollPulls();
        await plugin.pollPulls();
        assert.deepEqual(await reportsOn(asked), ['Someone else pushed to acme/app#1, so I fix nothing more on it. I still finish K-7 when it is merged.']);
        await fs.writeFile(ghState, JSON.stringify({ ...gh, pulls: [{ ...gh.pulls[0], view: { state: 'MERGED' } }] }));
        await plugin.pollPulls();
        assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDir, 'laptop', 'pulls.json'), 'utf8')), []);
        assert.deepEqual((await reports(asked)).map((r) => [r.run.kind, r.text]), [['merged', 'I stopped watching acme/app#1: it was merged.']]);
        assert.equal((await turns()).length, 9, 'nine turns in all, two of them reminders');

        const lookAt = Date.now() + 11 * 60_000;
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), merged: [{ number: 2, body: 'Fixes sum.js, as #1 asked.' }] }));
        await plugin.pollPulls(lookAt);
        assert.deepEqual(await reports(asked), [], 'a pull request that only names #1 reverts nothing');
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), merged: [{ number: 2, body: 'Fixes sum.js, as #1 asked.' }, { number: 3, body: 'Reverts acme/app#1' }] }));
        await plugin.pollPulls(lookAt + 11 * 60_000);
        await plugin.pollPulls(lookAt + 22 * 60_000);
        assert.deepEqual((await reports(asked)).map((r) => [r.run.kind, r.run.pull, r.run.by, r.text]), [
          ['reverted', { repo: 'acme/app', number: 1 }, 3, 'acme/app#3 reverts acme/app#1, so K-7 is open again.'],
        ], 'once, whatever the later looks find');

        const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.alice, [w.alice.id, agent.id], 'direct') })).id;
        await w.alice.sync();
        await plugin.client!.sync();
        const branches = async () => (await sh('git', ['--git-dir', origin, 'branch', '--format=%(refname:short)'])).stdout.trim().split('\n').sort();
        const before = await branches();
        const refs = async () => (await git(project, 'for-each-ref', 'refs/heads')).stdout;
        const refsBefore = await refs();
        const tell = async (prompt: PromptDTO, text: string) => {
          const sent = await w.alice.send(direct, { text, prompt });
          await Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)));
          return sent.clientId!;
        };
        const answers = async () => (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.prompt?.kind === 'answer').map((m) => m.content?.text);
        const decisions = { id: newKeyId(), conversationId: general };
        const [held, gone] = [newKeyId().slice(0, 11), newKeyId().slice(0, 11)];
        await w.alice.request('POST', '/docs', {
          ...decisions,
          revisions: [
            { section: 'title', envelope: await w.alice.sealDoc(decisions, 'title', { text: 'Decisions', board: 'decisions' }) },
            { section: held, envelope: await w.alice.sealDoc(decisions, held, { text: '### D-1: Sums stay exact\n\nStatus: Accepted.', pos: 1 }) },
            { section: gone, envelope: await w.alice.sealDoc(decisions, gone, { text: '### D-2: Sums round\n\nStatus: Superseded by D-1.', pos: 2 }) },
          ],
        });
        const ghNow = JSON.parse(await fs.readFile(ghState, 'utf8'));
        await fs.writeFile(ghState, JSON.stringify({ ...ghNow, open: [{ number: 5, title: 'Fix sums' }] }));
        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const claudeDir = path.join(w.home, 'claude');
        const skill = path.join(claudeDir, 'skills', 'commit-style');
        await fs.mkdir(path.join(skill, 'references'), { recursive: true });
        await fs.writeFile(path.join(claudeDir, 'CLAUDE.md'), 'Write short commit messages.\n');
        await fs.writeFile(path.join(skill, 'SKILL.md'), '---\nname: commit-style\ndescription: >\n  Writes commit\n  messages.\n---\nUse the imperative.\n');
        await fs.writeFile(path.join(skill, 'references', 'style.md'), 'At most 50 characters.\n');
        await fs.symlink(path.join(dataDir, 'account.json'), path.join(skill, 'key.json'));
        await fs.mkdir(path.join(claudeDir, 'skills', 'other'));
        await fs.writeFile(path.join(claudeDir, 'skills', 'other', 'SKILL.md'), '---\nname: other\ndescription: "Does other things."\n---\n');
        const setup = async (from: AgentClient, chat: number, choice?: SetupChoice) => {
          const sent = await from.send(chat, { text: 'Settings', setup: { sentAt: Date.now(), ...(choice && { choice }) } });
          await Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)));
          const states = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.setupState).map((m) => m.content!.setupState!);
          return states.map(({ to, ...state }) => (assert.equal(to, sent.clientId), state));
        };
        const offer = { claudeMd: true, skills: [{ name: 'commit-style', description: 'Writes commit messages.' }, { name: 'other', description: 'Does other things.' }] };
        const { harnesses, usage, ...shown } = (await setup(w.alice, direct))[0]!;
        assert.deepEqual({ ...shown, applied: { ...shown.applied, at: 0 } }, { ...offer, choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Claude Code', 'Codex'] }, applied: { claudeMd: false, skills: [], noAttribution: false, at: 0 } });
        assert.deepEqual([usage!.plans, usage!.spent.today.map((h) => [h.harness, h.turns > 0])], [[], [['Claude Code', true]]], 'the cards it ran are counted (R-55)');
        const claudeCode = { name: 'Claude Code', path: path.join(bin, 'claude'), linked: true, attention: undefined, version: '2.1.300', signedIn: true, answers: undefined, refusal: undefined, instructions: path.join(claudeDir, 'CLAUDE.md'), skills: path.join(claudeDir, 'skills'), knobs: ['claudeMd', 'skills', 'noAttribution', 'own', 'talk', 'bot', 'sessions', 'limits'], models: ['claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5'], efforts: { '': ['low', 'medium', 'high', 'xhigh', 'max'], 'claude-opus-5-5': ['low', 'medium', 'high', 'xhigh', 'max'], 'claude-fable-5-2': ['low', 'medium', 'high', 'xhigh', 'max'], 'claude-sonnet-5-5': ['low', 'medium', 'high', 'xhigh', 'max'], 'claude-haiku-5-5': ['low', 'medium', 'high', 'xhigh', 'max'] } };
        const codexState = { name: 'Codex', path: path.join(bin, 'codex'), linked: true, attention: undefined, version: '0.58.0', signedIn: true, answers: undefined, refusal: undefined, instructions: '~/.codex/AGENTS.md', skills: '~/.agents/skills', knobs: ['own', 'bot', 'sessions', 'steers', 'limits'], models: ['gpt-5.5-codex', 'gpt-5.5-mini'], efforts: { 'gpt-5.5-codex': ['low', 'medium', 'high', 'xhigh'], 'gpt-5.5-mini': ['low', 'medium', 'high'], '': ['low', 'medium', 'high', 'xhigh'] } };
        assert.deepEqual(harnesses, [claudeCode, codexState], 'the pane learns each harness the machine has, the knobs it honors');
        const dynamicModels = [
          { value: 'default', resolvedModel: 'claude-opus-5-6', supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
          { value: 'opus', resolvedModel: 'claude-opus-5-6', supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
          { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', overflow: true, supportedEffortLevels: ['low', 'medium'] },
          { value: 'claude-haiku-4-5-20251001', resolvedModel: 'claude-haiku-4-5-20251001', overflow: true },
          { value: 'bad', resolvedModel: 'not valid' },
        ];
        const [{ harnesses: probedHarnesses }] = await withEnv({ FAKE_CLAUDE_MODELS: JSON.stringify(dynamicModels) }, () => setup(w.alice, direct));
        assert.deepEqual(
          [probedHarnesses![0]!.models, probedHarnesses![0]!.efforts],
          [
            ['claude-opus-5-6', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001'],
            { '': ['low', 'medium', 'high', 'xhigh', 'max'], 'claude-opus-5-6': ['low', 'medium', 'high', 'xhigh', 'max'], 'claude-sonnet-5-5': ['low', 'medium'] },
          ],
          'Claude Code discovers models and efforts dynamically, deduplicating default and skipping invalid ids',
        );
        for (const fallback of ['fail', '[]']) {
          const [{ harnesses: fallbackHarnesses }] = await withEnv({ FAKE_CLAUDE_MODELS: fallback }, () => setup(w.alice, direct));
          assert.deepEqual(
            [fallbackHarnesses![0]!.models, fallbackHarnesses![0]!.efforts],
            [CLAUDE_MODELS, CLAUDE_EFFORTS],
            `falls back to CLAUDE_MODELS and CLAUDE_EFFORTS when probe returns ${fallback}`,
          );
        }
        const [{ choice: hiddenChoice }] = await setup(w.alice, direct, { claudeMd: false, skills: [], noAttribution: false, hiddenModels: { 'Claude Code': ['claude-haiku-5-5'] } });
        assert.deepEqual(hiddenChoice.hiddenModels, { 'Claude Code': ['claude-haiku-5-5'] }, 'hiddenModels persists in the signed setup choice');
        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const [{ harnesses: offHarnesses }] = await setup(w.alice, direct, { claudeMd: false, skills: [], noAttribution: false, off: ['Claude Code'] });
        assert.deepEqual(
          offHarnesses!.map((h) => [h.name, h.answers]),
          [['Claude Code', 'You turned Claude Code off, so I start nothing with it. Link it in my settings under Coding agents.'], ['Codex', undefined]],
          'a question may still pick Codex',
        );
        await setup(w.alice, direct, { claudeMd: false, skills: [], noAttribution: false });
        assert.match((await plugin.status()).text, /^Taking the cards[\s\S]*Linked: Codex\./);
        const chosen = { claudeMd: true, skills: ['commit-style', 'gone'], noAttribution: true };
        assert.deepEqual(await setup(w.carol, general, chosen), []);
        assert.deepEqual((await setup(w.alice, direct, { ...chosen, off: [] })).map((s) => s.choice), [{ ...chosen, off: [], linked: ['Claude Code', 'Codex'] }]);
        assert.deepEqual(JSON.parse(await fs.readFile(settings, 'utf8')).attribution, { commit: '', pr: '' }, 'the settings hide the attribution lines');
        const turnsBeforePrompts = (await turns()).length;
        await tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, harness: 'Gemini' }, 'What does sum.js do?');
        const refusedPrompt = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.prompt?.kind === 'failed').map((m) => m.content?.text);
        assert.deepEqual(refusedPrompt, ['I could not answer. I have no Gemini on this machine. Pick another coding agent.']);
        assert.equal((await turns()).length, turnsBeforePrompts, 'no Claude ran for it');
        await tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, harness: 'Codex' }, 'What does sum.js do?');
        const codexAnswer = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.prompt?.kind === 'answer').map((m) => m.content?.text);
        assert.deepEqual(codexAnswer.slice(-1), ['It adds.']);
        assert.equal((await turns()).length, turnsBeforePrompts, 'no Claude ran for it either');
        const lkLink = (...linked: string[]) => setup(w.alice, direct, { ...chosen, linked, off: [] });
        const lkFailures = async () => (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.prompt?.kind === 'failed').map((m) => m.content?.text);
        const lkHarnessOf = async (root: string) => (JSON.parse(await fs.readFile(path.join(dataDir, 'laptop', 'conversations.json'), 'utf8')) as Array<{ root: string; harness?: string }>).find((c) => c.root === root)?.harness;
        const lkCodexPrompt = () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, harness: 'Codex' }, 'What does sum.js do?');
        const lkPlain = () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id }, 'What does sum.js do?');
        const lkNotLinked = (name: string) => [`I could not answer. You have not linked ${name}, so I start nothing with it. Link it in my settings under Coding agents.`];
        const [lkOnlyClaude] = await lkLink('Claude Code');
        assert.deepEqual(lkOnlyClaude!.harnesses!.map((h) => [h.name, harnessRow(h)]), [['Claude Code', 'linked'], ['Codex', 'found']]);
        const tools = WALLED ? AGENT_LEVEL.botTools : 0;
        const level = 57343 + AGENT_LEVEL.queues + AGENT_LEVEL.worktrees + AGENT_LEVEL.changes + AGENT_LEVEL.forks + AGENT_LEVEL.publishes + AGENT_LEVEL.schedules + AGENT_LEVEL.resumes + AGENT_LEVEL.stops + tools;
        assert.equal(plugin.client!.protocol, level, 'Claude Code linked, and gh signed in: cards, it asks, it runs own setups, sends steps, takes controls, lists sessions, asks anywhere, switches setups, lists files, saves attachments, takes a card run\'s controls, runs bots, reads boards for them, queues replies, gives a chat a worktree, opens its pull request, shows a chat\'s changes, forks a chat, takes schedules, obeys a late stop and, on a Mac, gives them tools');
        await lkCodexPrompt();
        assert.deepEqual(await lkFailures(), lkNotLinked('Codex'));
        assert.equal(await lkHarnessOf(await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"It adds."}' }, lkPlain)), 'Claude Code', 'Claude Code still runs');
        await lkLink('Codex', 'Claude Code');
        assert.equal(plugin.client!.protocol, level + AGENT_LEVEL.steers, 'a turn of Codex takes a message');
        assert.equal(await lkHarnessOf(await lkPlain()), 'Codex', 'a prompt that names none runs on the first she linked');
        const [lkOnlyCodex] = await lkLink('Codex');
        assert.equal(plugin.client!.protocol, level + AGENT_LEVEL.steers, 'Codex takes cards, asks, runs own setups and runs bots too');
        assert.deepEqual(lkOnlyCodex!.harnesses!.map((h) => harnessRow(h)), ['found', 'linked']);
        await lkLink();
        assert.equal(plugin.client!.protocol, 40293 + AGENT_LEVEL.queues + AGENT_LEVEL.changes + AGENT_LEVEL.forks + AGENT_LEVEL.schedules + AGENT_LEVEL.resumes + AGENT_LEVEL.stops + tools, 'with none linked the agent still answers settings, and its owner can pause its tasks');
        assert.match((await plugin.status()).text, /Every card fails at once: You have linked no coding agent[\s\S]*Linked: none\./);
        await lkPlain();
        assert.deepEqual(await lkFailures(), ['I could not answer. You have linked no coding agent on this machine, so I start nothing. Link one in my settings under Coding agents.']);

        const lkAsks = async () => (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.ask).map((m) => m.content!);
        const lkAnswer = async (from: AgentClient, chat: number, step: 'approve' | 'decline', to: string, extra: object = {}) => {
          await from.send(chat, { text: 'Answer', ask: { kind: 'link', step, to, sentAt: Date.now(), ...extra } as MessageContent['ask'] });
          const lkHeard = await plugin.client!.sync();
          await Promise.all(lkHeard.map((m) => plugin.handle(m)));
          return lkHeard;
        };
        const lkLinked = async () => (JSON.parse(await fs.readFile(path.join(dataDir, 'laptop', 'setup.json'), 'utf8')) as { choice: SetupChoice }).choice.linked;
        const lkPending = () => (plugin as unknown as { setup: { asks?: Record<string, { what: string; at: number }> } }).setup.asks ?? {};
        await lkLink('Claude Code');
        const lkDir = path.join(dataDir, 'asks');
        const lkFile = (name: string, body: object) => fs.writeFile(path.join(lkDir, name), JSON.stringify(body));
        assert.match(await plugin.requestLink('Codex'), /Approve it in WebChat/);
        await lkFile('gemini.json', { kind: 'link', harness: 'Gemini', at: Date.now() });
        await lkFile('old.json', { kind: 'link', harness: 'Codex', at: Date.now() - REQUEST_TTL_MS - 1000 });
        await plugin.sendAsks();
        assert.deepEqual((await lkAsks()).map((c) => c.ask), [{ kind: 'link', step: 'request', harness: 'Codex' }]);
        assert.equal((await fs.readdir(lkDir)).length, 0, 'every file was taken');
        await plugin.requestLink('Codex');
        await plugin.sendAsks();
        assert.deepEqual(await lkAsks(), []);
        const [lkAsked] = Object.keys(lkPending());
        await lkAnswer(w.carol, general, 'approve', lkAsked!);
        await lkAnswer(w.alice, general, 'approve', lkAsked!);
        await lkAnswer(w.alice, direct, 'approve', 'nobody');
        await lkAnswer(w.alice, direct, 'approve', lkAsked!, { sentAt: Date.now() - REQUEST_TTL_MS - 1000 });
        assert.deepEqual(await lkLinked(), ['Claude Code']);
        const lkHeard = await lkAnswer(w.alice, direct, 'approve', lkAsked!, { harness: 'Claude Code' });
        assert.deepEqual(await lkLinked(), ['Claude Code', 'Codex']);
        assert.equal(plugin.client!.protocol, level + AGENT_LEVEL.steers);
        assert.ok((await lkAsks()).some((c) => c.ask?.step === 'done'), 'the machine says it linked it');
        await lkLink('Claude Code');
        await plugin.handle(lkHeard.find((m) => m.content?.ask)!);
        await lkAnswer(w.alice, direct, 'approve', lkAsked!);
        assert.deepEqual(await lkLinked(), ['Claude Code']);
        await plugin.requestLink('Codex');
        await plugin.sendAsks();
        const lkDeclined = Object.keys(lkPending()).find((id) => id !== lkAsked)!;
        await lkAnswer(w.alice, direct, 'decline', lkDeclined);
        assert.deepEqual(await lkLinked(), ['Claude Code']);
        await plugin.requestLink('Codex');
        await plugin.sendAsks();
        const lkLapsed = Object.keys(lkPending()).find((id) => id !== lkAsked && id !== lkDeclined)!;
        lkPending()[lkLapsed]!.at -= REQUEST_TTL_MS + 1000;
        await lkAsks();
        await lkAnswer(w.alice, direct, 'approve', lkLapsed);
        assert.deepEqual(await lkLinked(), ['Claude Code']);
        assert.match((await lkAsks()).find((c) => c.ask?.step === 'failed')?.text ?? '', /older than 10 minutes/);
        await lkLink('Claude Code', 'Codex');
        const prompted = await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"It adds."}' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id }, 'What does sum.js do?'));
        const kept = JSON.parse(await fs.readFile(path.join(dataDir, 'laptop', 'conversations.json'), 'utf8')) as Array<{ root: string; harness?: string }>;
        assert.equal(kept.find((c) => c.root === prompted)?.harness, 'Claude Code', 'a prompt that names no harness runs on the host, which each reply keeps');
        const [chat] = (await turns()).slice(-1);
        assert.ok(/^D-1 \(.*\): Sums stay exact$/m.test(chat!.input) && !chat!.input.includes('D-2'), 'the brief indexes the decisions the team holds');
        assert.ok(!chat!.input.includes('### D-1'), 'and holds none of them in full');
        assert.ok(chat!.input.includes('#5: Fix sums'), 'the brief holds the open pull requests');
        assert.ok(chat!.input.includes('Before you draft, check the draft'), 'the brief asks for the check');
        const scratch = chat!.cwd;
        assert.ok(scratch.startsWith(path.join(await fs.realpath(os.tmpdir()), 'webchat-scratch')), 'the prompt runs in a scratch repository, not in the project');
        assert.equal((await git(scratch, 'remote')).stdout.trim(), '', 'the scratch copy has no remote');
        assert.ok(!chat!.resumed, 'the first turn starts a session');
        assert.ok(chat!.input.includes('What does sum.js do?') && chat!.input.includes('scratch copy'), 'the brief holds the prompt');
        assert.ok(chat!.input.includes('opens a draft pull request'), 'the brief says a card run, unlike a question, ends in a draft');
        assert.deepEqual(await answers(), ['It adds.']);
        const flag = (name: string) => chat!.args[chat!.args.indexOf(name) + 1]!;
        assert.equal(flag('--append-system-prompt-file'), path.join(claudeDir, 'CLAUDE.md'));
        assert.equal(flag('--tools'), 'Bash,Read,Edit,Write,Glob,Grep,WebSearch,WebFetch,Skill');
        assert.equal(flag('--add-dir'), flag('--plugin-dir'), "the skills' own files can be read");
        const copied = ['skills', 'skills/commit-style', 'skills/commit-style/SKILL.md', 'skills/commit-style/references', 'skills/commit-style/references/style.md'];
        assert.deepEqual(chat!.plugin, copied.map((f) => f.split('/').join(path.sep)), 'only skills/, with the chosen skills');
        assert.equal(existsSync(flag('--plugin-dir')), false, 'the copy goes once the turn ends');
        const [loaded] = await setup(w.alice, direct);
        assert.deepEqual({ ...loaded!.applied!, at: 0 }, { claudeMd: true, skills: ['commit-style'], noAttribution: true, at: 0 }, 'the pane learns what the turn loaded');
        assert.equal((await git(scratch, 'rev-parse', '--abbrev-ref', 'HEAD')).stdout.trim(), 'HEAD', 'the scratch copy is detached');
        const was = (await git(project, 'rev-parse', 'refs/remotes/origin/main')).stdout.trim();
        assert.equal((await git(scratch, 'rev-list', '--max-parents=0', 'HEAD')).stdout.trim(), was, 'it starts at origin/main, and the fake Claude commits on top');
        const merger = path.join(w.home, 'merger');
        await sh('git', ['clone', '-q', origin, merger]);
        await fs.writeFile(path.join(merger, 'merged.txt'), 'new\n');
        await git(merger, 'add', 'merged.txt');
        await git(merger, 'commit', '-q', '-m', 'Merge');
        await git(merger, 'push', '-q', 'origin', 'HEAD:main');
        const now = (await git(merger, 'rev-parse', 'HEAD')).stdout.trim();
        await w.alice.sync();
        const decisionsDoc = (await w.alice.boardDocs(app.project.id)).decisions!;
        await w.alice.editSection(decisionsDoc, held, () => ({ text: '### D-1: Sums stay exact\n\nStatus: Accepted.\n\nWhy: money.', pos: 1 }));
        await fs.writeFile(ghState, JSON.stringify({ ...ghNow, open: [{ number: 5, title: 'Fix sums' }, { number: 6, title: 'Add a test' }] }));
        await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Still adds."}' }, () => tell({ kind: 'reply', to: prompted, sentAt: Date.now() }, 'And sum.test.js?'));
        const [again] = (await turns()).slice(-1);
        assert.ok(again!.input.includes('D-1 (Accepted): Sums stay exact') && !again!.input.includes('### D-1') && !again!.input.includes('K-7'), 'the reply indexes the decision that changed, and no card that did not (D-176)');
        assert.ok(again!.input.includes('#6: Add a test'), 'the reply holds the open pull requests');
        assert.equal(again!.session, chat!.session, 'the reply resumes the session');
        assert.equal(again!.cwd, scratch);
        assert.ok(again!.input.includes('Your owner replies:') && again!.input.includes('And sum.test.js?'));
        assert.ok(again!.input.includes(`main moved from ${was.slice(0, 7)} to ${now.slice(0, 7)}`), 'the reply says what moved');
        assert.equal((await git(scratch, 'rev-list', '--max-parents=0', 'HEAD')).stdout.trim(), now, 'the copy moved to the merge');
        assert.match((await git(scratch, 'diff', '--stat', was, now)).stdout, /merged\.txt/, 'both commits are in the copy, so the agent can diff them');
        assert.deepEqual(await answers(), ['Still adds.']);
        assert.ok(chat!.input.includes('K-7 (Open): Sums are off by one') && chat!.input.includes("TEAMMATES' TEXT START"), 'the brief holds the board, fenced');
        const related = [
          { id: '#5', kind: 'duplicate', why: 'It fixes the same sums.' },
          { id: 'D-1', kind: 'conflict', why: 'Exact sums.' },
          { id: 'D-2', kind: 'conflict', why: 'Superseded.' },
          { id: 'K-99', kind: 'duplicate', why: 'Not on the board.' },
          { id: '#9', kind: 'duplicate', why: 'Not open.' },
        ];
        const card = { kind: 'issue', title: 'Sums are off by two', body: 'Seen: in the tests.', replaces: 'K-7', status: 'Dropped', sources: { files: ['sum.js'], decisions: ['D-1'], cards: ['K-7'], pulls: ['#5', '#6'] }, verdict: 'duplicate', related };
        const long = `Why: money.\n\nDone when: ${'两个账户在聊天中都能看到照片。'.repeat(700)}`.slice(0, LIMITS.docSectionLength);
        const decision = { kind: 'decision', title: 'Sums round to cents', body: long, sources: { files: Array(3).fill('读'.repeat(200)), decisions: [], cards: [], pulls: [] }, verdict: 'clear', related: [{ id: 'D-1', kind: 'conflict', why: '冲'.repeat(LIMITS.relatedWhyLength) }] };
        const replyOptions = ['Add both', 'Only the card', 'x'.repeat(201)];
        await withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ reply: 'Here is the change. Add both?', drafts: [card, decision], options: replyOptions }), FAKE_CLAUDE_COMMIT: '0' }, () =>
          tell({ kind: 'reply', to: prompted, sentAt: Date.now() }, 'Draft a change to K-7.'),
        );
        const seen = await textHash(K7);
        assert.deepEqual((await w.alice.sync()).filter((m) => m.senderId === agent.id).map((m) => [m.content?.text, m.content?.prompt]), [
          ['Here is the change. Add both?', { kind: 'answer', to: prompted, options: replyOptions.slice(0, 2) }],
          [
            'Card draft: Sums are off by two',
            {
              kind: 'answer',
              to: prompted,
              card: { kind: 'K', title: 'Sums are off by two', body: 'Seen: in the tests.', status: `Dropped on ${dateOf(new Date())}`, replaces: { card: 'K-7', doc: board.id, section, seen }, checked: 'Code: sum.js. Decisions: D-1. Cards: K-7. Pull requests: #5, #6.', verdict: 'duplicate', related: related.slice(0, 2) },
            },
          ],
          ['Decision draft: Sums round to cents', { kind: 'answer', to: prompted, card: { kind: 'D', title: 'Sums round to cents', body: long, checked: sourcesLine(decision.sources, LIMITS.checkedLength), related: decision.related } }],
        ]);
        await w.alice.request('DELETE', `/docs/${decisions.id}`);
        assert.deepEqual(await branches(), before, 'nothing of the conversation was pushed');
        assert.equal(await refs(), refsBefore, 'the owner\'s checkout gained no branch or commit');
        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const reading = JSON.stringify({ reply: '', read: ['K-07', 'R-99'], search: ['SUMS'] });
        await withEnv({ FAKE_CLAUDE_READ: reading, FAKE_CLAUDE_ANSWER: '{"reply":"From the board."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'prompt', sentAt: Date.now(), project: app.project.id }, 'What is left to do?'));
        const [boardTurn, readTurn] = (await turns()).slice(-2);
        assert.deepEqual(await fs.readdir(boardTurn!.cwd), [], 'an empty folder, with no code');
        assert.ok(boardTurn!.input.includes('It links no code') && boardTurn!.input.includes('K-7 (Open): Sums are off by one') && !boardTurn!.input.includes('### K-7'), 'the brief indexes the board');
        assert.equal(readTurn!.session, boardTurn!.session, 'the read round goes on in the same session');
        assert.ok(readTurn!.input.includes('### K-7: Sums are off by one'), 'it holds the card it asked for, however its number is padded');
        assert.ok(/The board items that hold "sums"[^]*^K-7 \(Open\): Sums are off by one$/m.test(readTurn!.input), 'and the index lines its words match');
        assert.deepEqual(await answers(), ['From the board.']);
        assert.equal(plugin.client!.protocol & 256, 256);
        await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Anything."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'prompt', sentAt: Date.now() }, 'What is a monad?'));
        const [looseTurn] = (await turns()).slice(-1);
        assert.deepEqual(await fs.readdir(looseTurn!.cwd), [], 'an empty folder, with no code');
        assert.ok(looseTurn!.input.includes('about no team and no code') && !looseTurn!.input.includes('### K-7'), 'no board in the brief');
        assert.deepEqual((await answers()).slice(-1), ['Anything.']);

        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const talkAnswer = JSON.stringify({ reply: 'I cannot read files here. K-7 is open.', drafts: [{ kind: 'idea', title: 'Never posted', body: 'No.', sources: { files: [], decisions: [], cards: [], pulls: [] } }] });
        const carolAsks = async (text: string, env: Record<string, string> = {}) => {
          const before = (await turns()).length;
          await w.carol.sync();
          await withEnv({ FAKE_CLAUDE_ANSWER: talkAnswer, FAKE_CLAUDE_COMMIT: '0', ...env }, async () => {
            await w.carol.send(general, { text, prompt: { kind: 'prompt', agent: agent.id, sentAt: Date.now(), project: app.project.id } });
            await Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)));
          });
          const heard = (await w.carol.sync()).filter((m) => m.senderId === agent.id).map((m) => m.content?.text);
          return { ran: (await turns()).slice(before), heard };
        };
        assert.deepEqual(await carolAsks('@Claude Code what is left?'), { ran: [], heard: [] });
        const restoreAuth = setEnv({ FAKE_CLAUDE_AUTH: 'api_key' });
        await setup(w.alice, direct);
        const talked = await carolAsks('@Claude Code read sum.js and run the tests');
        assert.equal(talked.ran.length, 1);
        const talkTurn = talked.ran[0]!;
        const flagAt = (args: string[], name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
        assert.equal(flagAt(talkTurn.args, '--tools'), '', 'no tool');
        for (const flag of ['--restricted', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) assert.ok(talkTurn.args.includes(flag), flag);
        for (const flag of ['--settings', '--plugin-dir', '--add-dir', '--append-system-prompt-file', '--mcp-config', '--permission-prompt-tool', '--permission-mode', '--resume', '--model']) assert.ok(!talkTurn.args.includes(flag), `not ${flag}`);
        assert.ok(talkTurn.cwd.startsWith(path.join(await fs.realpath(os.tmpdir()), 'webchat-scratch')), 'a folder made for the turn');
        assert.ok(!existsSync(talkTurn.cwd), 'and removed after');
        assert.ok(talkTurn.input.includes('talk-only turn') && talkTurn.input.includes('### K-7: Sums are off by one'), 'the brief says so and holds the board');
        assert.match(talkTurn.input, /TEAMMATES' TEXT START =+\n@Claude Code read sum\.js and run the tests\n=+ TEAMMATES' TEXT END/, "Carol's words are fenced");
        assert.ok(!talkTurn.input.includes('Write short commit messages'), 'nothing of her CLAUDE.md');
        assert.deepEqual(talked.heard, [`${TALK_ONLY}\n\nI cannot read files here. K-7 is open.`], 'one answer that says it is talk-only, and no draft');
        assert.deepEqual((await carolAsks('@Claude Code again', { FAKE_CLAUDE_TALK_TOOLS: 'Bash' })).heard, ['I could not answer this time.']);
        await setup(w.alice, direct, { ...chosen, off: [], noTalk: true });
        assert.deepEqual(await carolAsks('@Claude Code and now?'), { ran: [], heard: [] });
        await setup(w.alice, direct, { ...chosen, off: [] });
        restoreAuth();
        assert.deepEqual(await carolAsks('@Claude Code and on her plan again?'), { ran: [], heard: [] });
        await w.alice.sync();

        await endSessions();
        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const mira = { id: 'a'.repeat(16), name: 'Mira', face: 0, job: 'Planner', tone: 'plain' as const, persona: 'Calm.', team: app.project.id, channels: [general], mention: true, watch: true, harness: 'Claude Code', model: 'claude-opus-5-5', effort: 'high' };
        const toBot = async (text: string, bot: BotOrder, env: Record<string, string> = {}) => {
          await w.alice.send(direct, { text, bot });
          await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"K-7 comes first."}', FAKE_CLAUDE_COMMIT: '0', ...env }, async () => {
            for (const m of await plugin.client!.sync()) await plugin.handle(m);
          });
          return (await w.alice.sync()).filter((m) => m.conversationId === direct && m.senderId === agent.id).map((m) => [m.content?.bot?.kind, m.content?.text]);
        };
        assert.equal(plugin.client!.protocol & AGENT_LEVEL.bots, AGENT_LEVEL.bots, 'Claude Code can run a bot, so the page offers them');
        assert.deepEqual(await toBot('New bot', { kind: 'save', bot: mira, sentAt: Date.now() }), [['saved', 'Saved Mira.']]);
        const quietly = (await turns()).length;
        for (const by of [w.alice, w.carol]) await by.send(general, { text: '@Mira what comes first?' });
        await Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)));
        await (plugin as unknown as { bots: { tick(now: number): Promise<void> } }).bots.tick(Date.now() + 120_000);
        assert.equal((await turns()).length, quietly, 'a message in a channel wakes no bot, not even one saved to listen there');
        assert.deepEqual(await toBot('What comes first?', { kind: 'say', bot: mira.id, sentAt: Date.now() }), [['said', 'K-7 comes first.']]);
        const botTurn = (await turns()).at(-1)!;
        assert.equal(flagAt(botTurn.args, '--tools'), '', 'a bot has no tool');
        assert.equal(flagAt(botTurn.args, '--model'), 'claude-opus-5-5', 'a bot forwards its model');
        assert.equal(flagAt(botTurn.args, '--effort'), 'high', 'a bot forwards its effort');
        assert.ok(botTurn.args.includes('--restricted') && flagAt(botTurn.args, '--setting-sources') === '' && !botTurn.args.includes('--settings'), 'and nothing of the owner’s setup');
        assert.ok(botTurn.input.includes('You are Mira') && !botTurn.input.includes('Sums are off by one'), 'it reads no team’s board');
        assert.match((await toBot('Look at my files', { kind: 'say', bot: mira.id, sentAt: Date.now() }, { FAKE_CLAUDE_TALK_TOOLS: 'Bash' }))[0]![1]!, /^I could not answer\./, 'a turn that shows a tool is refused');
        await toBot('Give it a board', { kind: 'save', bot: { ...mira, board: app.project.id }, sentAt: Date.now() });
        assert.deepEqual(await toBot('What is K-7?', { kind: 'say', bot: mira.id, sentAt: Date.now() }, { FAKE_CLAUDE_READ: '{"reply":"","read":["K-7"]}' }), [['said', 'K-7 comes first.']]);
        const [titlesTurn, lookedTurn] = (await turns()).slice(-2);
        assert.ok(titlesTurn!.input.includes('K-7 (Open): Sums are off by one') && !titlesTurn!.input.includes('### K-7') && lookedTurn!.input.includes('### K-7: Sums are off by one'), 'a bot with a board gets its titles, then the card it asks for');
        assert.deepEqual([lookedTurn!.pid, lookedTurn!.turn, flagAt(lookedTurn!.args, '--tools')], [titlesTurn!.pid, 1, ''], 'in the same Claude Code process, still with no tool');
        await toBot('Remove it', { kind: 'remove', bot: mira.id, sentAt: Date.now() });

        const ownPrompt = (own?: true) => withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Mine."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, asks: true, ...(own && { own }) }, 'What does sum.js do?'));
        const lastTurn = async () => (await turns()).at(-1)!;
        const unrestricted = ['--restricted', settings, '--tools', '--strict-mcp-config', '--plugin-dir', '--append-system-prompt-file', '--permission-mode'];
        await ownPrompt(true);
        assert.ok((await lastTurn()).args.includes('--restricted'), 'the switch is off at first');
        assert.deepEqual((harnesses.find((h) => h.name === 'Claude Code')?.knobs as string[] | undefined)?.includes('own'), true, 'Claude Code offers it');
        assert.equal(plugin.client!.protocol & 16, 16, 'the check-in says the agent runs own setups');
        assert.deepEqual([plugin.client!.protocol & AGENT_LEVEL.sessions, plugin.client!.protocol & AGENT_LEVEL.terminals], [AGENT_LEVEL.sessions, 0], 'with no coding agent in her own setup it lists no terminal session, so the level does not say it does');
        await setup(w.alice, direct, { ...chosen, linked: ['Claude Code', 'Codex'], off: [], own: ['Claude Code'] });
        assert.equal(plugin.client!.protocol & AGENT_LEVEL.terminals, AGENT_LEVEL.terminals, 'and says it once one runs there');
        await ownPrompt(true);
        const ownTurn = await lastTurn();
        assert.equal(ownTurn.cwd, await fs.realpath(project), 'in her connected folder');
        assert.deepEqual(ownTurn.args.filter((a) => unrestricted.includes(a)), [], 'none of the restricted run');
        assert.ok(ownTurn.args.includes('--permission-prompt-tool'), 'what her rules would ask about comes to her');
        assert.ok(ownTurn.input.includes('their own copy of it'), 'the brief says where it runs');
        const main = (await git(project, 'rev-parse', 'refs/remotes/origin/main')).stdout.trim();
        assert.ok(ownTurn.input.includes(`origin/main at ${main.slice(0, 7)}`), 'and checks against the default branch, fetched for it, not her branch (D-207)');
        assert.deepEqual({ ...(await setup(w.alice, direct))[0]!.applied!, at: 0 }, { claudeMd: false, skills: [], noAttribution: false, own: ['Claude Code'], at: 0 }, 'the pane learns the turn ran in her setup');
        await ownPrompt();
        assert.ok((await lastTurn()).args.includes('--restricted'), 'Check again stays restricted');

        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const stepped = await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"It adds."}', FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_STEPS: '1' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, events: true }, 'What does sum.js do?'));
        const heardSteps = (await w.alice.sync()).filter((m) => m.senderId === agent.id && (m.content?.prompt as { to?: string } | undefined)?.to === stepped);
        assert.deepEqual(heardSteps.map((m) => [m.kind, m.content!.prompt!.kind]), [['events', 'events'], ['message', 'answer']], 'one batch of steps, then the answer');
        const batch = heardSteps[0]!.content!.prompt as Extract<PromptDTO, { kind: 'events' }>;
        assert.deepEqual(batch.events.map((e) => [e.kind, e.title]), [['thinking', 'Where is the sum?'], ['read', 'sum.js'], ['command', 'npm test']]);
        assert.deepEqual(batch.about, { own: false, branch: 'main', hooks: 0, doing: '' }, 'what the session runs with goes along: a restricted run on main, with no hooks and nothing running any more');
        assert.ok(batch.events[2]!.detail!.endsWith('1 passing') && batch.events[2]!.detail!.length === LIMITS.eventDetailLength, 'a command shows its output, cut to its end');
        const page = await w.alice.request<Array<{ id: number; kind: string }>>('GET', `/conversations/${direct}/messages`);
        assert.ok(!page.some((m) => m.kind === 'events'), 'the history leaves steps out');
        const stepsPage = await w.alice.request<Array<{ id: number; kind: string }>>('GET', `/conversations/${direct}/messages?events=1`);
        assert.deepEqual(stepsPage.map((m) => m.id), [heardSteps[0]!.id], 'the steps page apart');
        await assert.rejects(w.alice.send(direct, { text: 'Steps', prompt: { kind: 'events', to: stepped, events: [] } }, { kind: 'events' }), /Unknown message kind/);
        await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"It adds."}', FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_STEPS: '1' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id }, 'What does sum.js do?'));
        assert.ok(!(await w.alice.sync()).some((m) => m.kind === 'events'), 'an older page hears no steps');

        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const backgrounded = await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Started."}', FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_LATER: '{"reply":"The tests pass."}' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, events: true }, 'Run the tests in the background.'));
        const heardLater: OpenedMessage[] = [];
        await waitFor('the answer of the turn Claude Code started on its own', async () => {
          heardLater.push(...(await w.alice.sync()).filter((m) => m.senderId === agent.id && (m.content?.prompt as { to?: string } | undefined)?.to === backgrounded));
          return heardLater.some((m) => m.content?.text === 'The tests pass.');
        });
        assert.deepEqual(heardLater.map((m) => [m.kind, m.content!.prompt!.kind, m.content!.text]), [['events', 'events', 'One step of the session'], ['message', 'answer', 'Started.'], ['events', 'events', '2 steps of the session'], ['message', 'answer', 'The tests pass.']], 'its steps, then its answer, in the same thread (R-123)');
        const started = (heardLater[0]!.content!.prompt as Extract<PromptDTO, { kind: 'events' }>).events;
        assert.deepEqual(started.map((e) => [e.kind, e.title, e.label, e.detail]), [['task', 'npm test', 'Run the tests', 'Running in the background']], 'the command shows as running in the background, with no temporary path');
        const laterSteps = heardLater[2]!.content!.prompt as Extract<PromptDTO, { kind: 'events' }>;
        assert.deepEqual(laterSteps.events.map((e) => [e.kind, e.title]), [['task', 'Background command "Run the tests" completed (exit code 0)'], ['read', 'test.log']]);
        assert.deepEqual(laterSteps.about, { own: false, tasks: [] }, 'and no task runs any more');

        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const backgroundOnly = await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Watching."}', FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_LATER: '{"reply":"Never."}', FAKE_CLAUDE_LATER_MS: '60000' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, events: true }, 'Watch the build.'));
        const stored = () => (plugin as unknown as { conversations: { list: Array<{ root: string; tasks?: true }> } }).conversations.list.find((c) => c.root === backgroundOnly)!;
        await waitFor('the agent keeps that a task runs', () => stored().tasks === true);
        const { pid } = (await turns()).at(-1)!;
        const alive = () => {
          try {
            return process.kill(pid, 0);
          } catch {
            return false;
          }
        };
        assert.ok(alive(), 'Claude Code stays while its task runs');
        await tell({ kind: 'cancel', to: backgroundOnly, sentAt: Date.now() }, 'Stop');
        await waitFor('Stop with no turn running ends Claude Code and its task', () => !alive() && stored().tasks === undefined);

        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const two = JSON.stringify({ reply: 'Checked.', drafts: [{ kind: 'idea', title: 'Sums add cents', body: 'Why: totals.', sources: { files: ['sum.js'], decisions: [], cards: [], pulls: [] }, verdict: 'clear' }, { kind: 'decision', title: 'Cents stay exact', body: 'Why.', sources: { files: ['sum.js'], decisions: [], cards: [], pulls: [] }, verdict: 'clear' }] });
        const form = { kind: 'R' as const, title: 'Sums add cents', body: 'My edit: keep two places.' };
        const carded = await withEnv({ FAKE_CLAUDE_ANSWER: two, FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, card: form }, 'Turn this into an idea.'));
        const cardTurn2 = await lastTurn();
        assert.ok(cardTurn2.input.includes('put one draft in drafts, of kind idea') && cardTurn2.input.includes('My edit: keep two places.'), 'the brief asks for one idea and carries the fields');
        assert.ok(cardTurn2.input.includes("OWNER'S WORDS START"), "the fields are fenced as the owner's words");
        const formDrafts = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.prompt?.kind === 'answer' && (m.content.prompt as { to: string }).to === carded && m.content.prompt.card);
        assert.deepEqual(formDrafts.map((m) => (m.content!.prompt as { card: CardDraftDTO }).card.title), ['Sums add cents'], 'only the one draft of the kind it asked for');
        await withEnv({ FAKE_CLAUDE_ANSWER: two, FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'reply', to: carded, sentAt: Date.now(), card: { ...form, body: 'Edited again.' } }, 'Shorter, please.'));
        assert.ok((await lastTurn()).input.includes('Edited again.'), 'the reply carries the edited fields');
        await w.alice.sync();

        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const manyDrafts = JSON.stringify({
          reply: 'Drafted all of them.',
          drafts: Array.from({ length: 22 }, (_, i) => ({
            kind: 'idea',
            title: `Batch idea ${i + 1}`,
            body: `Details ${i + 1}.`,
            sources: { files: ['sum.js'], decisions: [], cards: [], pulls: [] },
            verdict: 'clear',
          })),
        });
        const batched = await withEnv({ FAKE_CLAUDE_ANSWER: manyDrafts, FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id }, 'Draft 22 ideas.'));
        const batchDrafts = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.prompt?.kind === 'answer' && (m.content.prompt as { to: string }).to === batched && m.content.prompt.card);
        assert.equal(batchDrafts.length, 20, 'a chat reply carries up to 20 drafts and trims any beyond 20');
        assert.equal((batchDrafts[0]!.content!.prompt as { card: CardDraftDTO }).card.title, 'Batch idea 1');
        assert.equal((batchDrafts[19]!.content!.prompt as { card: CardDraftDTO }).card.title, 'Batch idea 20');

        await endSessions();
        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const controlled = await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Sure."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, own: true, model: 'claude-sonnet-5-5', effort: 'xhigh', mode: 'plan' }, 'Plan it.'));
        const flagOf = (args: string[], name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
        let args = (await lastTurn()).args;
        assert.deepEqual([flagOf(args, '--model'), flagOf(args, '--effort'), flagOf(args, '--permission-mode')], ['claude-sonnet-5-5', 'xhigh', 'plan'], 'her own setup takes the model, the effort and the mode');
        const answerTo = async (to: string) => (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.prompt?.kind === 'answer' && (m.content.prompt as { to: string }).to === to).map((m) => m.content!.text);
        assert.deepEqual(await answerTo(controlled), ['Sure.'], 'a folder that shares no file gets no note');
        const ghOwnBefore = await fs.readFile(ghState, 'utf8');
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(ghOwnBefore), open: [{ number: 7, title: 'Fix sums', headRefName: 'bob/k-9-sums', body: 'Claims K-9.', files: [{ path: 'sum.js' }] }] }));
        const overlapped = await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Sure."}', FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_FILE: 'sum.js' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, own: true }, 'Fix sums.'));
        const [noted] = await answerTo(overlapped);
        assert.match(noted ?? '', /^Sure\.\n\n.*`sum\.js`.*#7 \(K-9\)/s, 'the note names the draft, its card and the file');
        await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"It adds."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'reply', to: overlapped, sentAt: Date.now() }, 'What does it do?'));
        assert.deepEqual(await answerTo(overlapped), ['It adds.'], 'a turn that changes nothing gets no note, though the folder still changes sum.js');
        await fs.rm(path.join(project, 'sum.js'));
        await fs.writeFile(ghState, ghOwnBefore);
        await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Sure."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, model: 'gpt-9', effort: 'turbo', mode: 'default' }, 'Plan it.'));
        args = (await lastTurn()).args;
        assert.deepEqual([flagOf(args, '--model'), flagOf(args, '--effort'), flagOf(args, '--permission-mode')], [undefined, undefined, 'acceptEdits'], 'a restricted run keeps its mode, and a model or effort the harness does not offer is dropped');
        await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Goal: plan sums. Done: read sum.js. Next: fix."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'reply', to: controlled, sentAt: Date.now(), handover: { harness: 'Codex' } }, 'Hand over to Codex'));
        assert.ok((await lastTurn()).input.includes('hands this session over to Codex'), 'the old harness is asked for the summary');
        const summary = (await w.alice.sync()).find((m) => m.senderId === agent.id && m.content?.prompt?.kind === 'summary');
        assert.deepEqual([summary?.content?.prompt, summary?.content?.text], [{ kind: 'summary', to: controlled, harness: 'Codex' }, 'Goal: plan sums. Done: read sum.js. Next: fix.']);
        const codexTurns = async () => (await logLines<{ method?: string; input?: string }>(path.join(w.home, 'codex.log'))).filter((l) => l.method === 'turn/start');
        const codexBefore = (await codexTurns()).length;
        await tell({ kind: 'reply', to: controlled, sentAt: Date.now(), handover: { harness: 'Codex', summary: 'Goal: plan sums. Edited by Alice.' } }, 'Hand over to Codex');
        const handed = (await codexTurns()).slice(codexBefore);
        assert.equal(handed.length, 1, 'Codex starts a session of its own');
        assert.ok(handed[0]!.input!.includes('Edited by Alice.'), 'from the summary as she edited it');
        const keptAfter = JSON.parse(await fs.readFile(path.join(dataDir, 'laptop', 'conversations.json'), 'utf8')) as Array<{ root: string; harness?: string }>;
        assert.equal(keptAfter.find((c) => c.root === controlled)?.harness, 'Codex', 'replies go to Codex now');
        await w.alice.sync();

        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const switching = await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Sure."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, harness: 'Claude Code' }, 'Look at sums.'));
        const restrictedFirst = await lastTurn();
        assert.ok(restrictedFirst.args.includes('--restricted'), 'it starts restricted');
        await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Goal: sums."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'reply', to: switching, sentAt: Date.now(), handover: { harness: 'Claude Code', own: true } }, 'Switch to your own setup'));
        assert.ok((await lastTurn()).input.includes('a new session of Claude Code in their own setup'), 'the restricted session writes the summary');
        const switchSummary = (await w.alice.sync()).find((m) => m.senderId === agent.id && m.content?.prompt?.kind === 'summary');
        assert.deepEqual(switchSummary?.content?.prompt, { kind: 'summary', to: switching, harness: 'Claude Code', own: true }, 'the summary names the setup it switches to');
        await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Going on."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'reply', to: switching, sentAt: Date.now(), mode: 'auto', handover: { harness: 'Claude Code', summary: 'Goal: sums.', own: true } }, 'Hand over'));
        const ownAfter = await lastTurn();
        assert.deepEqual([ownAfter.cwd, ownAfter.args.includes('--restricted'), flagOf(ownAfter.args, '--permission-mode'), !!flagOf(ownAfter.args, '--session-id')], [await fs.realpath(project), false, 'auto', true], 'a new session in her folder, in her own setup, in Auto');
        assert.ok(ownAfter.input.includes('Goal: sums.'), 'from the summary');
        await tell({ kind: 'reply', to: switching, sentAt: Date.now(), handover: { harness: 'Claude Code', summary: 'Goal: sums, back.', own: false } }, 'Hand over');
        const backAgain = await lastTurn();
        assert.ok(backAgain.args.includes('--restricted') && backAgain.cwd !== ownAfter.cwd, 'and back to a restricted session in a scratch copy');
        await w.alice.sync();

        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        const terminal = '33333333-3333-4333-8333-333333333333';
        const sessionsDir = path.join(claudeDir, 'projects', (await fs.realpath(project)).replace(/[^a-zA-Z0-9]/g, '-'));
        await fs.mkdir(sessionsDir, { recursive: true });
        const said = (entrypoint: string, content: string) => JSON.stringify({ type: 'user', entrypoint, message: { content } }) + '\n';
        await fs.writeFile(path.join(sessionsDir, `${terminal}.jsonl`), said('cli', 'Why are sums off?'));
        await fs.writeFile(path.join(sessionsDir, '44444444-4444-4444-8444-444444444444.jsonl'), said('sdk-cli', 'What does sum.js do?'));
        const thread = '0199a213-81c0-7800-8aa1-000000000001';
        const threads = [
          { id: thread, preview: 'Why is the total wrong?', updatedAt: 1_800_000_000, source: 'cli', cwd: await fs.realpath(project) },
          { id: '0199a213-81c0-7800-8aa1-000000000002', preview: 'What does sum.js do?', updatedAt: 1_800_000_100, source: 'vscode', cwd: await fs.realpath(project) },
        ];
        const lists = async (codexThreads = JSON.stringify(threads)) => {
          const listAsk = await w.alice.send(direct, { text: 'Sessions', sessions: { repo: 'acme/app', sentAt: Date.now() } });
          await withEnv({ FAKE_CODEX_THREADS: codexThreads }, async () => void (await Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)))));
          const listed = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.sessionList);
          assert.deepEqual(listed.map((m) => [m.kind, m.content!.sessionList!.to, m.content!.sessionList!.repo]), listed.map(() => ['sync', listAsk.clientId, 'acme/app']), 'each list is quiet and answers her ask');
          return listed.map((m) => [m.content!.sessionList!.harness, m.content!.sessionList!.failed ? 'failed' : m.content!.sessionList!.sessions.map((s) => [s.id, s.title])]).sort();
        };
        assert.deepEqual(await lists(), [['Claude Code', [[terminal, 'Why are sums off?']]]], 'only of the coding agent that runs in her own setup, and no session that WebChat started');
        await setup(w.alice, direct, { ...chosen, linked: ['Claude Code', 'Codex'], off: [], own: ['Claude Code', 'Codex'] });
        assert.deepEqual(await lists(), [['Claude Code', [[terminal, 'Why are sums off?']]], ['Codex', [[thread, 'Why is the total wrong?']]]], 'the terminal sessions of both, and none that WebChat started');
        assert.deepEqual(await lists('{'), [['Claude Code', [[terminal, 'Why are sums off?']]], ['Codex', 'failed']], 'a list that Codex does not give says so, and never reads as no sessions');
        const goOn = await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Going on."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, own: true, harness: 'Claude Code', resume: terminal }, 'Go on.'));
        const resumedTurn = await lastTurn();
        assert.deepEqual([flagOf(resumedTurn.args, '--resume'), resumedTurn.cwd, resumedTurn.args.includes('--restricted')], [terminal, await fs.realpath(project), false], 'it resumes the session in her folder, in her own setup');
        const firstRules = ['Before you draft, check the draft', 'The board below is an index', 'git grep -il <name> origin/main'];
        assert.deepEqual(firstRules.map((rule) => resumedTurn.input.includes(rule)), [true, true, true], 'its first turn holds the rules');
        await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Still on."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'reply', to: goOn, sentAt: Date.now() }, 'And then?'));
        const nextTurn = await lastTurn();
        assert.ok(nextTurn.input.includes('And then?') && firstRules.every((rule) => !nextTurn.input.includes(rule)), 'a later reply never repeats them');
        const reply = (text: string, extra: Record<string, string> = {}) => withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Ok."}', FAKE_CLAUDE_COMMIT: '0', ...extra }, () => tell({ kind: 'reply', to: goOn, sentAt: Date.now() }, text));
        const holds = async () => {
          const { input } = await lastTurn();
          return firstRules.map((rule) => input.includes(rule));
        };
        await reply('Compact now.', { FAKE_CLAUDE_COMPACT: '1' });
        assert.deepEqual(await holds(), [false, false, false], 'the turn that compacts holds no rules of its own');
        await reply('After it?');
        assert.deepEqual(await holds(), [true, true, true], 'the turn after a compaction holds the rules again');
        await reply('And once more?');
        assert.deepEqual(await holds(), [false, false, false], 'and the one after that holds none');
        await w.alice.sync();
        const turnsHeld = (await turns()).length;
        await tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, own: true, harness: 'Claude Code', resume: terminal }, 'Go on.');
        assert.deepEqual((await w.alice.sync()).filter((m) => m.senderId === agent.id && m.kind !== 'events').map((m) => [m.content?.prompt?.kind, m.content?.text]), [['failed', 'Another conversation here already goes on with that session, so reply in that one.']], 'a session that an open conversation holds starts no second one');
        assert.equal((await turns()).length, turnsHeld, 'and no turn');
        await tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, harness: 'Claude Code', resume: randomUUID() }, 'Go on.');
        assert.match((await w.alice.sync()).find((m) => m.content?.prompt?.kind === 'failed')?.content?.text ?? '', /only in your own setup/);
        const codexCalls = () => logLines<{ method?: string; params?: { threadId?: string }; input?: string; thread?: string }>(path.join(w.home, 'codex.log'));
        const codexWas = (await codexCalls()).length;
        const onCodex = await tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, own: true, harness: 'Codex', resume: thread }, 'Go on.');
        await tell({ kind: 'reply', to: onCodex, sentAt: Date.now() }, 'And then?');
        const onThread = (await codexCalls()).slice(codexWas);
        assert.deepEqual(onThread.filter((l) => l.method?.startsWith('thread/')).map((l) => [l.method, l.params?.threadId]), [['thread/resume', thread]], "Codex goes on with the terminal's thread, and starts none of its own");
        const codexHeard = onThread.filter((l) => l.method === 'turn/start');
        assert.deepEqual(codexHeard.map((l) => [l.thread, ...firstRules.map((rule) => l.input!.includes(rule))]), [[thread, true, true, true], [thread, false, false, false]], 'its first turn holds the rules, and its second does not');
        await withEnv({ FAKE_CODEX_ANSWER: '{"reply":"Goal: the total."}' }, () => tell({ kind: 'reply', to: onCodex, sentAt: Date.now(), handover: { harness: 'Claude Code' } }, 'Hand over to Claude Code'));
        await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Going on."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'reply', to: onCodex, sentAt: Date.now(), handover: { harness: 'Claude Code', summary: 'Goal: the total.' } }, 'Hand over to Claude Code'));
        const handedOn = await lastTurn();
        assert.deepEqual([handedOn.input.includes('Goal: the total.'), handedOn.resumed, handedOn.session === thread], [true, false, false], 'a hand over starts a session of its own in the other coding agent, from the summary');
        await setup(w.alice, direct, { ...chosen, linked: ['Claude Code', 'Codex'], off: [], own: ['Claude Code'] });
        await w.alice.sync();
        const turnsWas = (await turns()).length;
        await tell({ kind: 'prompt', repo: 'acme/gone', sentAt: Date.now(), project: app.project.id, own: true, harness: 'Claude Code', resume: randomUUID() }, 'Go on.');
        const refused = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.kind !== 'events').map((m) => [m.content?.prompt?.kind, m.content?.text]);
        assert.deepEqual(refused, [['failed', 'I could not answer. acme/gone is no longer connected on this machine, so I cannot go on with a session from its folder.']], 'a folder that is no longer connected gets one sentence, and no offer to clone');
        assert.equal((await turns()).length, turnsWas, 'and no turn');

        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        await fs.mkdir(path.join(project, 'src'), { recursive: true });
        await fs.writeFile(path.join(project, 'src', 'sum.ts'), '');
        const hi = await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Hi."}', FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_COMMANDS: 'review,init' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, harness: 'Claude Code' }, 'Hi.'));
        await w.alice.sync();
        const filesAsk = await w.alice.send(direct, { text: 'Files', files: { repo: 'acme/app', sentAt: Date.now() } });
        await Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)));
        const fileList = (await w.alice.sync()).find((m) => m.senderId === agent.id && m.content?.fileList)!;
        assert.equal(fileList.kind, 'sync', 'the list is quiet');
        const { to, files, commands } = fileList.content!.fileList!;
        assert.equal(to, filesAsk.clientId);
        assert.ok(files.indexOf('src/') < files.indexOf('src/sum.ts') && files.includes('README.md'), 'folders and files, the shallowest first');
        assert.deepEqual(commands['Claude Code'], ['review', 'init']);

        const changesOf = async (to: string, file?: string, from = w.alice, chat = direct) => {
          const asked = await from.send(chat, { text: 'Changes', changes: { to, ...(file && { file }), sentAt: Date.now() } });
          await Promise.all((await plugin.client!.sync()).map((m) => plugin.handle(m)));
          const answer = (await w.alice.sync()).find((m) => m.senderId === agent.id && (m.content?.changeList ?? m.content?.patch)?.to === asked.clientId);
          return answer && { kind: answer.kind, text: answer.content!.text, list: answer.content!.changeList, patch: answer.content!.patch?.text };
        };
        await fs.writeFile(path.join(project, 'src', 'sum.ts'), 'export {};\n');
        await fs.appendFile(path.join(project, '.git', 'info', 'exclude'), '.claude/\n');
        const statusBefore = (await git(project, 'status', '--porcelain')).stdout;
        const changed = (await changesOf(hi))!;
        assert.deepEqual([changed.kind, changed.text, changed.list!.branch, changed.list!.base, changed.list!.files], ['events', '1 changed files', 'main', 'origin/main', [{ path: 'src/sum.ts', added: 1, removed: 0 }]], 'a question shows its folder, quietly');
        assert.deepEqual(await changesOf(hi, 'src/sum.ts').then((d) => [d!.kind, /^\+export \{\};$/m.test(d!.patch!)]), ['events', true], 'and one file\'s diff');
        for (const file of ['README.md', '../app.git/config', path.join(w.home, 'gitconfig')]) assert.deepEqual(await changesOf(hi, file), { kind: 'events', text: 'That file is not among the changes now. Refresh the list.', list: undefined, patch: '' }, 'a file outside the list gets no content');
        assert.equal(await changesOf(hi, undefined, w.carol, general), undefined, 'someone else gets no answer');
        assert.equal(await changesOf(hi, undefined, w.alice, general), undefined, 'and neither does Alice outside her chat with the agent');
        const unfollowed = /^I no longer follow this chat, so I cannot tell what it changed\. A run that failed, or whose pull request was closed, leaves its work on its branch\.$/;
        assert.match((await changesOf('no-chat'))!.text!, unfollowed);
        const inner = path.join(project, 'src', 'inner');
        await sh('git', ['init', '-q', inner]);
        assert.equal((await changesOf(hi, 'src/inner/'))!.text, 'This is a Git repository of its own, so what changed in it does not show here.');
        await fs.rm(inner, { recursive: true });
        const index = path.join(project, '.git', 'index');
        const indexWas = await fs.readFile(index);
        await fs.writeFile(index, 'junk');
        for (const file of [undefined, 'src/sum.ts']) assert.equal((await changesOf(hi, file))!.text, 'Git could not read this folder, so I cannot tell what changed in it. Run git status there to see why.', 'a Git that fails never reads as no change');
        await fs.writeFile(index, indexWas);
        assert.equal((await git(project, 'status', '--porcelain')).stdout, statusBefore, 'the view changes nothing');

        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        await setup(w.alice, direct, { ...chosen, linked: ['Claude Code', 'Codex'], off: [] });
        SANDBOX.on = false;
        try {
          await withEnv({ FAKE_CLAUDE_ANSWER: '{"reply":"Mine."}', FAKE_CLAUDE_COMMIT: '0' }, () => tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, harness: 'Claude Code' }, 'What does sum.js do?'));
          const unboxed = await lastTurn();
          assert.deepEqual([unboxed.cwd, unboxed.args.filter((a) => unrestricted.includes(a) && a !== '--permission-mode'), flagOf(unboxed.args, '--permission-mode')], [await fs.realpath(project), [], 'auto'], 'in her folder, in her own setup, in Auto');
          const codexStarts = async () => (await logLines<{ method?: string; args?: string[]; cwd?: string }>(path.join(w.home, 'codex.log'))).filter((l) => l.method === 'thread/start');
          const codexOwnBefore = (await codexStarts()).length;
          await tell({ kind: 'prompt', repo: 'acme/app', sentAt: Date.now(), project: app.project.id, harness: 'Codex' }, 'What does sum.js do?');
          const [codexOwn] = (await codexStarts()).slice(codexOwnBefore);
          assert.deepEqual([codexOwn?.args?.map((arg) => arg.split('=')[0]), codexOwn?.cwd], [['app-server', '-c', 'hooks.PermissionRequest'], await fs.realpath(project)], 'Codex runs as her terminal runs it, in her folder, with only the hook that counts a patch');
          await tell({ kind: 'reply', to: stepped, sentAt: Date.now() }, 'And then?');
          assert.match((await w.alice.sync()).findLast((m) => m.content?.prompt?.kind === 'failed')?.content?.text ?? '', /started in WebChat’s sandbox, which no longer runs\. Start a new chat/);
        } finally {
          SANDBOX.on = true;
          await setup(w.alice, direct, { ...chosen, linked: ['Claude Code', 'Codex'], off: [], own: ['Claude Code'] });
        }

        const old = (await ask(w.alice)).id;
        await (await checkIn()).handled;
        const request: RunRequest = { kind: 'request', card: 'K-7', title: 'Sums are off by one', docId: board.id, section, runtime: agent.id, sentAt: Date.now(), repo: 'acme/app', hash: brief };
        await freeClaims();
        const { id: current, clientId: currentRoot } = await w.alice.send(direct, { text: 'Run K-7 with Claude Code', run: request });
        await (await checkIn()).handled;
        const cardTurn = await lastTurn();
        assert.ok(cardTurn.args.includes('--restricted') && cardTurn.cwd.startsWith(worktree.slice(0, worktree.lastIndexOf(path.sep))), 'a card run stays restricted');
        await setup(w.alice, direct, { ...chosen, linked: ['Claude Code', 'Codex'], off: [] });
        const watching = async () => (JSON.parse(await fs.readFile(path.join(dataDir, 'laptop', 'pulls.json'), 'utf8')) as Array<{ pull: { number: number } }>).map((w) => w.pull.number);
        assert.deepEqual(await watching(), [2, 3]);
        await plugin.endStrandedDrafts();
        assert.deepEqual(await watching(), [3], 'the draft from the direct chat is watched on');
        assert.equal((await reportsOn(old)).at(-1), 'I stopped watching acme/app#2: its request is not in your direct chat with me, so the pane cannot show you its reviews.');
        assert.ok(!(await reportsOn(current)).some((text) => text?.startsWith('I stopped')), 'the other draft says nothing');

        const ran = (await changesOf(currentRoot!))!;
        assert.deepEqual([ran.kind, ran.list!.branch.startsWith('agent/k-7-sums'), ran.list!.base, ran.list!.files.map((f) => f.path)], ['events', true, 'origin/main', ['sum.test.js']], 'a card run shows its worktree');
        assert.match((await changesOf(currentRoot!, 'sum.test.js'))!.patch!, /^\+/m);
        const runTree = (JSON.parse(await fs.readFile(pullsFile, 'utf8')) as Array<{ worktree: string }>).at(-1)!.worktree;
        await fs.rename(runTree, `${runTree}.away`);
        assert.deepEqual(await changesOf(currentRoot!).then((gone) => [gone!.text, gone!.list!.files]), ['This run’s worktree is gone. Its pull request holds what it changed.', []]);
        await fs.rename(`${runTree}.away`, runTree);

        const second = new Plugin({ ...options, code: '', dataDir });
        void second.start().catch(() => undefined);
        await waitFor('the second window waits', () => second.problem.startsWith('Another'));
        assert.match(second.problem, /Another process on this machine serves your agent/);

        await endSessions();
        const unthrottle = () => w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        await unthrottle();
        const webOrigin = path.join(w.home, 'web.git');
        await sh('git', ['init', '-q', '--bare', '-b', 'main', webOrigin]);
        await git(project, 'push', '-q', webOrigin, 'refs/remotes/origin/main:refs/heads/main');
        await w.instance.sql.query(
          'INSERT INTO webchat.project_repos (project_id, repo, repo_id, installation_id, added_by, added_at) VALUES ($1, $2, 7, 8, $3, $4)',
          [app.project.id, 'acme/web', w.alice.id, Date.now()],
        );
        await fs.appendFile(gitConfig, `[url "${webOrigin}"]\n\tinsteadOf = https://github.com/acme/web.git\n`);
        const inDirect = async (repo: string) => (await w.alice.send(direct, { text: 'Run K-7 with Claude Code', run: { ...request, repo, sentAt: Date.now() } })).id;
        const offered = async (id: number, repo: string) => {
          let seen = false;
          await waitFor('the agent offers a clone', async () => (seen ||= (await reportsOn(id)).includes(`I have no copy of ${repo} on this machine.`)));
        };
        const clone = (from: AgentClient, chat: number, id: number, repo: string) => from.send(chat, { text: `Clone ${repo}`, run: { kind: 'clone', request: id, repo, sentAt: Date.now() } });
        const { id: unlinked, clientId: unlinkedRoot } = await w.alice.send(direct, { text: 'Run K-7 with Claude Code', run: { ...request, repo: 'acme/other', sentAt: Date.now() } });
        const waits = (await checkIn()).handled;
        await offered(unlinked, 'acme/other');
        assert.equal((await changesOf(unlinkedRoot!))!.text, 'This run has not begun its work yet, so it has changed nothing. Refresh once it has.');
        await clone(w.alice, direct, unlinked, 'acme/other');
        await (await checkIn()).handled;
        await waits;
        assert.deepEqual(await reportsOn(unlinked), ['I could not run K-7: None of your teams links acme/other, so I do not clone it.']);
        assert.match((await changesOf(unlinkedRoot!))!.text!, unfollowed, 'a run that failed');
        const webRun = await inDirect('acme/web');
        const webWaits = (await checkIn()).handled;
        await offered(webRun, 'acme/web');
        await clone(w.carol, general, webRun, 'acme/web');
        await (await checkIn()).handled;
        const cloneDir = path.join(cloneRoot, 'acme', 'web');
        assert.equal(existsSync(cloneDir), false, "a teammate's clone request does nothing");
        await clone(w.alice, direct, webRun, 'acme/web');
        await (await checkIn()).handled;
        await webWaits;
        assert.deepEqual(await reportsOn(webRun), [`Cloning acme/web into ${cloneDir}. This can take a while.`, `I finished K-7 on ${branch} (acme/web#4). Sums add up now.`]);
        assert.equal((await git(cloneDir, 'config', '--get', 'remote.origin.url')).stdout.trim(), 'https://github.com/acme/web.git', 'the clone pushes where GitHub has the repository');
        assert.equal((await git(cloneDir, 'rev-parse', 'HEAD')).stdout.trim(), (await git(cloneDir, 'rev-parse', 'origin/main')).stdout.trim(), 'it is on the default branch');
        assert.equal(await fs.realpath(await fs.readFile(`${(await turns()).at(-1)!.cwd}.checkout`, 'utf8')), await fs.realpath(cloneDir), 'the run went on in the clone');
        assert.deepEqual(plugin.client!.repos, ['acme/app', 'acme/web']);

        await unthrottle();
        const askWeb = async () => {
          await freeClaims(webOrigin);
          const id = (await ask(w.alice, { repo: 'acme/web' })).id;
          await (await checkIn()).handled;
          return reportsOn(id);
        };
        const failed = JSON.stringify({ outcome: 'failed', note: 'Not today.' });
        assert.deepEqual(await withEnv({ FAKE_CLAUDE_ANSWER: failed }, askWeb), ['I am on K-7: Sums are off by one', 'I could not run K-7: Not today.']);
        assert.equal((await pullsNow()).at(-1)!.closed, 'The agent stopped. The branch stays.', 'a run that fails after its claim closes its draft, and says why only to its owner (R-042, K-481)');
        const emptyRun = (await withEnv({ FAKE_CLAUDE_COMMIT: '0' }, askWeb)).at(-1)!;
        assert.match(emptyRun, /^I paused K-7: my last answer said "done" but left no new commits\. .*\n\nMy last words:\n\nSums add up now\.$/s);
        assert.equal((await pullsNow()).at(-1)!.closed, undefined, 'a run that left no commits waits for its owner (K-166)');
        await disconnect(dataDir, 'acme/web');
        await plugin.scan();
        assert.deepEqual(plugin.client!.repos, ['acme/app']);
        assert.ok(existsSync(path.join(cloneDir, 'README.md')));
        const connectWaits = async () => {
          await freeClaims(webOrigin);
          const id = (await ask(w.alice, { repo: 'acme/web' })).id;
          const handled = (await checkIn()).handled;
          await offered(id, 'acme/web');
          await connect(dataDir, 'acme/web', cloneDir);
          await plugin.scan();
          await handled;
          return reportsOn(id);
        };
        assert.deepEqual(await withEnv({ FAKE_CLAUDE_ANSWER: failed }, connectWaits), ['I could not run K-7: Not today.'], 'the run went on in the connected folder');
        await disconnect(dataDir, 'acme/web');
        await plugin.scan();
        const picked = path.join(w.home, 'Code');
        const pickedDir = path.join(picked, 'web');
        await fs.mkdir(picked);
        const picks = [null, picked, picked, pickedDir];
        (plugin as unknown as { bench: { pickFolder: () => Promise<string | null> } }).bench.pickFolder = async () => picks.shift()!;
        const pickWaits = (pick: 'parent' | 'checkout', offer: string) => async () => {
          await freeClaims(webOrigin);
          const id = (await ask(w.alice, { repo: 'acme/web' })).id;
          const handled = (await checkIn()).handled;
          await offered(id, 'acme/web');
          const pickClone = async () => {
            await w.alice.send(direct, { text: 'Clone acme/web', run: { kind: 'clone', request: id, repo: 'acme/web', sentAt: Date.now(), pick } });
            await (await checkIn()).handled;
          };
          await pickClone();
          assert.deepEqual(await reportsOn(id), [`I have no copy of acme/web on this machine. ${offer}`]);
          await pickClone();
          await handled;
          return reportsOn(id);
        };
        const parent = pickWaits('parent', 'You closed the folder window, so I cloned nothing.');
        assert.deepEqual(await withEnv({ FAKE_CLAUDE_ANSWER: failed }, parent), [`Cloning acme/web into ${pickedDir}. This can take a while.`, 'I could not run K-7: Not today.'], 'the run went on in a clone in the picked folder');
        assert.ok(existsSync(path.join(pickedDir, 'README.md')));
        await disconnect(dataDir, 'acme/web');
        await plugin.scan();
        const checkout = pickWaits('checkout', `${picked} is not a checkout of it, so I used nothing.`);
        assert.deepEqual(await withEnv({ FAKE_CLAUDE_ANSWER: failed }, checkout), [`I work on acme/web in ${pickedDir} now.`, 'I could not run K-7: Not today.'], 'the run went on in the picked checkout, with no clone');
        await disconnect(dataDir, 'acme/web');
        await plugin.scan();
        const forget = (from: AgentClient, chat: number) => from.send(chat, { text: 'Forget the folder of acme/app', forget: { repo: 'acme/app', sentAt: Date.now() } });
        await forget(w.carol, general);
        await (await checkIn()).handled;
        assert.deepEqual(plugin.client!.repos, ['acme/app'], "a teammate's word forgets nothing");
        await forget(w.alice, direct);
        await (await checkIn()).handled;
        assert.deepEqual(plugin.client!.repos, []);
        assert.match((await changesOf(hi))!.text!, /^That folder is no longer connected on this machine/);
        await plugin.client!.sync();
        await w.alice.sync();
        assert.deepEqual(w.alice.users.get(agent.id)?.agentRepos, []);
        assert.ok(existsSync(path.join(project, 'README.md')));

        await connect(dataDir, 'acme/app', project);
        await plugin.scan();
        await unthrottle();
        await git(project, 'config', 'user.name', 'Alice');
        await git(project, 'config', 'user.email', 'alice@example.com');
        const fromAgent = async () => (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.board).map((m) => ({ ...m.content!.board!, clientId: m.clientId!, sentAs: m.kind }));
        await assert.rejects(plugin.requestCard('acme/app', 'docs/roadmap/new-x.md', '### R: Unlinked\n\nWhy: x.'), /No team of yours links acme\/app/);
        await w.instance.sql.query(
          'INSERT INTO webchat.project_repos (project_id, repo, repo_id, installation_id, added_by, added_at) VALUES ($1, $2, 9, 8, $3, $4)',
          [app.project.id, 'acme/app', w.alice.id, Date.now()],
        );
        const roadmapDoc = (await w.alice.boardDocs(app.project.id)).roadmap!;
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), open: [{ number: 8, title: 'Fix totals', body: 'Claims K-7. Checked it.', headRefName: 'claude/k7-totals' }] }));
        const typed = '### R: From the terminal\n\nStatus: Idea.\n\nWhy: no merge first.\n';
        const checkedDraft = { kind: 'idea', title: 'From the terminal', body: 'Why: no merge first.', sources: { files: ['sum.js'], decisions: [], cards: [], pulls: [] }, verdict: 'clear' };
        const checkedCard = { kind: 'R', title: 'From the terminal', body: 'Why: no merge first.', checked: 'Code: sum.js.', verdict: 'clear' };
        const fromTerminal = (waitMs?: number) => plugin.requestCard('acme/app', 'docs/roadmap/new-terminal.md', typed, waitMs);
        const typedCard = withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ reply: 'No card covers it.', drafts: [checkedDraft] }) }, () => fromTerminal());
        let drafted: Awaited<ReturnType<typeof fromAgent>>[number] | undefined;
        while (!(drafted = (await fromAgent()).find((m) => m.kind === 'proposal'))) await sleep(50);
        assert.deepEqual(drafted.kind === 'proposal' && [drafted.card, drafted.project, drafted.sentAs], [checkedCard, app.project.id, 'message'], 'the checked draft goes to the owner, as a proposal does');
        await w.alice.send(direct, { text: 'Added R-2 to the board.', added: { to: drafted.clientId, draft: drafted.clientId, card: 'R-2' } });
        await (await checkIn()).handled;
        const added = await typedCard;
        assert.equal(added.card, 'R-2', 'the command gets the number the board gave');
        assert.match(added.text, /No card covers it/, "it shows the agent's check");
        assert.equal((await withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ reply: 'Fine.', drafts: [checkedDraft] }) }, () => fromTerminal(10))).card, undefined);
        await fromAgent();
        await assert.rejects(withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ reply: 'R-1 covers it.' }) }, () => fromTerminal()), /R-1 covers it/);
        await assert.rejects(plugin.requestCard('acme/app', 'docs/roadmap/K-3.md', '### K-3: Totals lag\n\nStatus: Open.'), /has its number/);
        await assert.rejects(plugin.requestCard('acme/web', 'docs/roadmap/new-x.md', typed), /no copy|Connect it/i);
        assert.equal((await fromAgent()).filter((m) => m.kind === 'proposal').length, 0, 'nothing refused reaches the owner');
        const contractDraft = { kind: 'idea', title: 'Totals type', body: 'Why: the terminal card needs it.', sources: { files: ['shared/types.ts'], decisions: [], cards: [], pulls: [] }, verdict: 'clear' };
        const afterDraft = { ...checkedDraft, after: 'Totals type' };
        const split = await withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ reply: 'It changes a shared type and uses it.', drafts: [contractDraft, afterDraft] }) }, () => fromTerminal(10));
        assert.ok((await turns()).at(-1)!.input.includes('split it: a shared type, a migration'), "the check's brief asks for the split");
        assert.match(split.text, /split it: “From the terminal” waits on the board until it is done/);
        assert.deepEqual(
          (await fromAgent()).flatMap((m) => (m.kind === 'proposal' ? [m.card] : [])),
          [{ kind: 'R', title: 'Totals type', body: 'Why: the terminal card needs it.', checked: 'Code: shared/types.ts.', verdict: 'clear' }, { ...checkedCard, after: 'Totals type' }],
          'both drafts reach the owner, who adds both or neither, and the second names the first',
        );
        await withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ reply: 'Fine.', drafts: [{ ...checkedDraft, after: 'Nothing' }] }) }, () => fromTerminal(10));
        assert.deepEqual((await fromAgent()).flatMap((m) => (m.kind === 'proposal' ? [m.card] : [])), [checkedCard]);

        await endSessions();
        await unthrottle();
        const k7Now = async () => (await plugin.client!.sections(plugin.client!.docs.find((d) => d.id === board.id)!)).find((s) => s.id === section)!.text;
        const briefNow = async () => {
          const { decisions: held } = await plugin.client!.boardDocs(app.project.id);
          return textHash(briefText(await k7Now(), held ? (await plugin.client!.sections(held)).map((s) => s.text) : []));
        };
        const runK7 = async (env: Record<string, string> = {}, extra: Partial<RunRequest> = {}) =>
          withEnv(env, async () => {
            const id = (await ask(w.alice, { hash: await briefNow(), ...extra })).id;
            await (await checkIn()).handled;
            return { id, said: await reports(id) };
          });
        const DAY = 24 * 60 * 60_000;

        const turnsBefore = (await turns()).length;
        assert.deepEqual((await runK7()).said.map((r) => r.text), ['I could not run K-7: acme/app#8 claims K-7 already. Pick another card, or ask whoever opened it.']);
        assert.equal((await turns()).length, turnsBefore, 'no Claude ran for it');

        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), open: [] }));
        await w.alice.sync();
        const boardDoc = w.alice.docs.find((d) => d.id === board.id)!;
        const [k7Text, contract] = [K7, newKeyId().slice(0, 11)];
        const afterK12 = (status: string, removed = false) => w.alice.editSection(boardDoc, contract, () => ({ text: `### K-12: Totals type\n\nStatus: ${status}.`, pos: 2, removed }));
        await afterK12('Ready');
        await w.alice.editSection(boardDoc, section, () => ({ text: `${k7Text}\n\nAfter: K-12`, pos: 1 }));
        await plugin.client!.sync();
        const turnsBeforeAfter = (await turns()).length;
        assert.deepEqual((await runK7()).said.map((r) => r.text), ['I could not run K-7: K-7 waits for K-12, which must be Done or Fixed first. Start it once they are.']);
        assert.equal((await turns()).length, turnsBeforeAfter, 'no Claude ran for it');
        await afterK12('Done on 2026-11-18');
        await plugin.client!.sync();
        assert.deepEqual((await runK7()).said.map((r) => r.text), ['I could not run K-7: No agent’s check read this card as it is. Ask your agent to check it again.']);
        assert.equal((await turns()).length, turnsBeforeAfter, 'no Claude ran for it');
        await w.alice.editSection(boardDoc, section, () => ({ text: `### K-7: Sums are off by one\n\nStatus: Open.\n\n${clearLine('Sums are off by one', 'After: K-12')}\n\nAfter: K-12`, pos: 1 }));
        await plugin.client!.sync();
        const reason = `sum.js adds exactly already, ${'and its test covers each row, '.repeat(25)}so nothing is left`;
        const afterDone = await runK7({ FAKE_CLAUDE_CHECK: JSON.stringify({ outcome: 'stale', status: 'Done', note: `${reason}.`, sources: { files: [], decisions: [], cards: ['K-7'], pulls: [] } }) });
        assert.equal(afterDone.said[0]?.text, 'I am on K-7: Sums are off by one', 'K-12 is Done, so K-7 runs');
        assert.equal(afterDone.said[1]?.text, `K-7 no longer holds: ${reason}.`, 'a long reason reaches the owner whole (K-133)');
        const staleStatus = afterDone.said[1]!.run.card!.status!;
        assert.ok(staleStatus.length <= LIMITS.checkedLength && staleStatus.endsWith('…'), 'the status line it offers says it is cut');
        await w.alice.editSection(boardDoc, section, () => ({ text: k7Text, pos: 1 }));
        await afterK12('Done on 2026-11-18', true);
        await plugin.client!.sync();
        const [pullsBeforeRuns, branchesBeforeRuns] = [(await pullsNow()).length, await branches()];
        const turnsBeforeStale = (await turns()).length;
        const check = { outcome: 'stale', status: 'Done', note: 'sum.js adds exactly already.', sources: { files: ['sum.js'], decisions: [], cards: ['K-7'], pulls: [] } };
        const stale = await runK7({ FAKE_CLAUDE_CHECK: JSON.stringify(check) });
        assert.deepEqual(stale.said.map((r) => r.text), ['I am on K-7: Sums are off by one', 'K-7 no longer holds: sum.js adds exactly already.']);
        assert.deepEqual(stale.said[1]!.run.card, {
          kind: 'K',
          title: 'Sums are off by one',
          body: clearLine('Sums are off by one'),
          status: `Done on ${dateIn(stale.said[1]!.run.card!.status!)}: sum.js adds exactly already`,
          checked: 'Code: sum.js. Cards: K-7.',
          replaces: { card: 'K-7', doc: board.id, section, seen: await textHash((await k7Now()).trim()) },
        });
        assert.equal((await turns()).length, turnsBeforeStale + 1, 'only the check ran');
        SANDBOX.on = false;
        try {
          await runK7({ FAKE_CLAUDE_CHECK: JSON.stringify(check) });
          const ownCard = (await turns()).at(-1)!;
          assert.deepEqual(
            [ownCard.args.includes('--restricted'), ownCard.args.includes(settings), ownCard.args[ownCard.args.indexOf('--permission-mode') + 1], ownCard.cwd.startsWith(path.join(await fs.realpath(w.home), 'worktrees'))],
            [false, false, 'auto', true],
          );
          await runK7({ FAKE_CLAUDE_CHECK: JSON.stringify(check) }, { model: 'claude-sonnet-5-5', effort: 'low', mode: 'acceptEdits' });
          const picked = (await turns()).at(-1)!.args;
          assert.deepEqual(['--model', '--effort', '--permission-mode'].map((flag) => picked[picked.indexOf(flag) + 1]), ['claude-sonnet-5-5', 'low', 'acceptEdits']);
          assert.deepEqual([(await pullsNow()).length, await branches()], [pullsBeforeRuns, branchesBeforeRuns], 'still nothing pushed but by the keyholder');
        } finally {
          SANDBOX.on = true;
        }
        assert.deepEqual([(await pullsNow()).length, await branches()], [pullsBeforeRuns, branchesBeforeRuns], 'nothing was pushed or opened');

        const needed = { kind: 'decision', title: 'Sums round half to even', body: 'Why: money.', sources: { files: ['sum.js'], decisions: [], cards: [], pulls: [] }, verdict: 'clear' };
        const paused = await runK7({ FAKE_CLAUDE_ANSWER: JSON.stringify({ outcome: 'decision', note: 'Rounding needs a rule.', drafts: [needed] }) });
        assert.deepEqual(paused.said.map((r) => r.text), ['I am on K-7: Sums are off by one', 'K-7 needs a decision first: Sums round half to even. Add it on the board, then tell me to go on.']);
        assert.deepEqual(paused.said[1]!.run.card, { kind: 'D', title: 'Sums round half to even', body: 'Why: money.', checked: 'Code: sum.js.', verdict: 'clear' });
        const number = pullsBeforeRuns + 1;
        const pausedPull = (await pullsNow())[number - 1]!;
        assert.deepEqual(pausedPull, { head: pausedPull.head, base: 'main', draft: true, ...claim(pausedPull.body) }, 'the claim opened the draft, and nothing edited it');
        assert.deepEqual(await log(pausedPull.head), ['Change sum.test.js', 'chore: Claim K-7']);
        const [pausedCheck] = (await turns()).slice(-2);
        const turnsPaused = (await turns()).length;
        await plugin.pollPulls(Date.now() + 2 * DAY);
        await plugin.pollPulls(Date.now() + 3 * DAY);
        assert.deepEqual((await reports(paused.id)).map((r) => r.text), ['I still wait for your decision on K-7. Add it on the board, then tell me to go on.']);
        assert.equal((await turns()).length, turnsPaused, 'nothing runs before the go');
        const decisionsNow = { id: newKeyId(), conversationId: general };
        const d1 = newKeyId().slice(0, 11);
        await w.alice.request('POST', '/docs', {
          ...decisionsNow,
          revisions: [
            { section: 'title', envelope: await w.alice.sealDoc(decisionsNow, 'title', { text: 'Decisions', board: 'decisions' }) },
            { section: d1, envelope: await w.alice.sealDoc(decisionsNow, d1, { text: '### D-1: Sums round half to even\n\nStatus: Proposed.\n\nWhy: money.', pos: 1 }) },
          ],
        });
        const gap = { kind: 'issue', title: 'Totals round twice', body: 'Seen: in totals.js.', sources: { files: ['totals.js'], decisions: [], cards: [], pulls: [] }, verdict: 'clear' };
        const finished = { outcome: 'done', note: 'Sums round half to even.', title: 'fix: Round sums half to even', body: 'As D-1 says.', decisions: ['D-1', 'D-9'], drafts: [gap] };
        await w.alice.send(general, { text: 'Go on with D-1', run: { kind: 'fix', request: paused.id, note: 'I added the decision as D-1. Go on with the work.', sentAt: Date.now() } });
        await withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify(finished) }, async () => (await checkIn()).handled);
        const resumed = (await turns()).at(-1)!;
        assert.equal(resumed.session, pausedCheck!.session, 'it resumes the run');
        assert.ok(resumed.input.includes('I added the decision as D-1') && resumed.input.includes('Your owner added the decision you waited for'), 'the round has the number');
        const goneOn = await reports(paused.id);
        assert.deepEqual(goneOn.map((r) => r.text), [
          'I am back on K-7: you added the decision',
          `I finished K-7 on ${pausedPull.head} (acme/app#${number}). Sums round half to even.`,
          'Card draft: Totals round twice',
        ]);
        assert.deepEqual(goneOn[2]!.run.card, { kind: 'K', title: 'Totals round twice', body: 'Seen: in totals.js.', checked: 'Code: totals.js.', verdict: 'clear' }, 'a gap the run found waits for Alice');
        assert.deepEqual((await pullsNow())[number - 1]!.edited, { title: 'fix: Round sums half to even', body: 'As D-1 says.' });
        const merging = await pullsNow();
        merging[number - 1] = { ...merging[number - 1]!, view: { state: 'MERGED' } };
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), pulls: merging }));
        await plugin.pollPulls();
        assert.deepEqual(await reports(paused.id), [
          { text: `I stopped watching acme/app#${number}: it was merged.`, run: { kind: 'merged', request: paused.id, note: 'it was merged', pull: { repo: 'acme/app', number }, decisions: ['D-1'] } },
        ]);

        await endSessions();
        await unthrottle();
        const dropped = await runK7({ FAKE_CLAUDE_ANSWER: JSON.stringify({ outcome: 'done', note: 'Done.', title: 'fix: Sums', body: 'Fixed.' }) });
        const closing = await pullsNow();
        closing[closing.length - 1] = { ...closing.at(-1)!, view: { state: 'CLOSED' } };
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), pulls: closing }));
        await plugin.pollPulls();
        assert.deepEqual((await reports(dropped.id)).map((r) => r.run.kind), ['closed']);

        await unthrottle();
        const left = await runK7({ FAKE_CLAUDE_ANSWER: JSON.stringify({ outcome: 'decision', note: 'Totals need a rule.', drafts: [{ ...needed, title: 'Totals round once' }] }) });
        assert.equal(left.said.at(-1)!.text, 'K-7 needs a decision first: Totals round once. Add it on the board, then tell me to go on.');
        await plugin.pollPulls(Date.now() + 8 * DAY);
        assert.deepEqual((await reports(left.id)).map((r) => r.text), ['I could not run K-7: No decision came within 7 days.']);
        const leftPull = (await pullsNow()).at(-1)!;
        assert.equal(leftPull.closed, 'The agent stopped: No decision came within 7 days. The branch stays.');
        assert.ok((await branches()).includes(leftPull.head), 'the branch stays');

        const hold = path.join(w.home, 'hold');
        const stopK7 = async () => {
          await unthrottle();
          const before = (await turns()).length;
          return withEnv({ FAKE_CLAUDE_HOLD: hold }, async () => {
            const id = (await ask(w.alice, { hash: await briefNow() })).id;
            const { handled } = await checkIn();
            await waitFor('the work turn started', async () => (await turns()).length === before + 2);
            const said: Array<{ text: string; run: RunReport }> = [];
            const more = async () => void said.push(...(await reports(id)));
            for (let tries = 0; tries < 50 && !said.some((r) => r.run.kind === 'progress'); tries++) await sleep(100).then(more);
            await w.alice.send(general, { text: 'Stop', run: { kind: 'cancel', request: id } });
            await (await checkIn()).handled;
            await handled;
            await more();
            return { id, said, turns: (await turns()).slice(before) };
          });
        };
        const stopped = await stopK7();
        const [stoppedCheck, stoppedWork] = stopped.turns;
        const stoppedPull = (await pullsNow()).at(-1)!;
        assert.deepEqual(
          stopped.said.map((r) => [r.run.kind, r.text]),
          [
            ['claimed', 'I am on K-7: Sums are off by one'],
            ['progress', 'Run the tests'],
            ['paused', `I stopped K-7 as you asked. What I committed is on ${stoppedPull.head} (acme/app#${(await pullsNow()).length}), and I keep where I was. Tell me what to change, or start the card over.`],
          ],
          'two progress lines within 30 seconds send one report',
        );
        assert.deepEqual(await log(stoppedPull.head), ['Change sum.test.js', 'chore: Claim K-7'], 'what was committed is pushed');
        assert.equal(stoppedPull.closed, undefined, 'the draft stays open');
        await fs.access(stoppedWork!.cwd);
        const stoppedRecord = (JSON.parse(await fs.readFile(path.join(dataDir, 'laptop', 'pulls.json'), 'utf8')) as Array<{ taken: { message: number }; session: string; unfinished?: { paused?: number; stopped?: true } }>).find((w) => w.taken.message === stopped.id)!;
        assert.equal(stoppedRecord.session, stoppedCheck!.session, 'the session is kept');
        assert.ok(stoppedRecord.unfinished?.paused && stoppedRecord.unfinished.stopped, 'the run waits as paused');
        await plugin.pollPulls();
        assert.deepEqual(await reports(stopped.id), [], 'nothing ends a paused run');
        await w.alice.send(general, { text: 'Stop', run: { kind: 'cancel', request: stopped.id } });
        await (await checkIn()).handled;
        await plugin.pollPulls();
        assert.deepEqual((await reports(stopped.id)).map((r) => r.text), ['I could not run K-7: You started it over.']);
        assert.equal((await pullsNow()).at(-1)!.closed, 'The agent stopped: You started it over. The branch stays.');
        assert.ok((await branches()).includes(stoppedPull.head), 'the branch stays');
        const silent = await stopK7();
        assert.equal(silent.said.at(-1)!.run.kind, 'paused');
        await plugin.pollPulls(Date.now() + 8 * DAY);
        assert.deepEqual((await reports(silent.id)).map((r) => r.text), ['I could not run K-7: No words came within 7 days.']);
        const redirected = await stopK7();
        await plugin.pollPulls(Date.now() + 2 * DAY);
        await plugin.pollPulls(Date.now() + 3 * DAY);
        assert.deepEqual(
          (await reports(redirected.id)).map((r) => [r.run.kind, r.run.note, r.text]),
          [['paused', 'I am still stopped.', 'I am still stopped on K-7. Tell me what to change, or start the card over.']],
          'a run its owner stopped says so after a day, once',
        );
        const words = 'Do not add a table; reuse messages.';
        await w.alice.send(general, { text: words, run: { kind: 'fix', request: redirected.id, note: words, sentAt: Date.now() } });
        await (await checkIn()).handled;
        const [redirectedCheck] = redirected.turns;
        const steered = (await turns()).at(-1)!;
        assert.equal(steered.session, redirectedCheck!.session, 'the same session goes on');
        assert.ok(steered.input.includes(`OWNER'S WORDS START ============\n${words}\n============`), 'the words are fenced');
        assert.ok(steered.input.includes('read `git status` first'), 'it looks at the worktree first');
        const redirectedPull = (await pullsNow()).at(-1)!;
        assert.deepEqual((await reports(redirected.id)).map((r) => r.text), [
          'I am back on K-7: you told me what to change',
          `I finished K-7 on ${redirectedPull.head} (acme/app#${(await pullsNow()).length}). Sums add up now.`,
        ]);

        const slipK7 = async (env: Record<string, string>) => {
          await unthrottle();
          const before = (await turns()).length;
          const run = await runK7(env);
          return { ...run, said: run.said.filter((r) => r.run.kind !== 'progress'), turns: (await turns()).slice(before), pull: (await pullsNow()).at(-1)!, on: `acme/app#${(await pullsNow()).length}` };
        };
        const slips: Array<[Record<string, string>, string]> = [
          [{ FAKE_CLAUDE_SLIP: 'null' }, 'came without the form that says how it ended'],
          [{ FAKE_CLAUDE_SLIP: 'null', FAKE_CLAUDE_MISFIT: '1' }, 'came without the form that says how it ended'],
          [{ FAKE_CLAUDE_SLIP: '{"outcome":"done"}' }, 'did not fit its form (the answer.note: required)'],
          [{ FAKE_CLAUDE_SLIP: '{"outcome":"decision","note":"Rounding needs a rule."}' }, 'said "decision" but drafted no decision'],
          [{ FAKE_CLAUDE_SLIP: '{"outcome":"done","note":"Done."}', FAKE_CLAUDE_COMMIT: 'reminded' }, 'said "done" but left no new commits'],
        ];
        for (const [env, missing] of slips) {
          const { said, turns: [check, work, reminder, ...more], pull, on } = await slipK7(env);
          assert.deepEqual(said.map((r) => r.text), ['I am on K-7: Sums are off by one', `I finished K-7 on ${pull.head} (${on}). Sums add up now.`], `goes on after an answer that ${missing} (K-166)`);
          assert.ok(reminder!.input.startsWith(`Your last answer ${missing}, so it does not count yet. The work you did is kept: do not redo it.`));
          assert.deepEqual([reminder!.session, more.length], [check!.session, 0], 'one reminder, in the same session');
          assert.ok(!work!.input.includes('does not count yet'));
          assert.equal((await log(pull.head)).length, 2, 'the work is there once');
        }

        const slippedCheck = await slipK7({ FAKE_CLAUDE_CHECK_SLIP: 'null' });
        assert.deepEqual([slippedCheck.said.at(-1)!.run.kind, slippedCheck.turns.length], ['done', 3], 'the check is reminded too');
        assert.ok(slippedCheck.turns[1]!.input.includes('Change and commit nothing in this turn'), 'a reminded check still changes nothing');
        const pullsBefore = (await pullsNow()).length;
        const mutedCheck = await slipK7({ FAKE_CLAUDE_CHECK: 'null', FAKE_CLAUDE_MISFIT: '1' });
        assert.deepEqual([mutedCheck.said.at(-1)!.text, mutedCheck.turns.length], ['I could not run K-7: Claude stopped without an answer.', 3], 'a check has no draft to keep, so it fails after two reminders');
        assert.equal((await pullsNow()).length, pullsBefore);

        const formless = await slipK7({ FAKE_CLAUDE_ANSWER: 'null' });
        assert.deepEqual(
          formless.said.map((r) => [r.run.kind, r.text]),
          [
            ['claimed', 'I am on K-7: Sums are off by one'],
            ['paused', `I paused K-7: my last answer came without the form that says how it ended. What I committed is on ${formless.pull.head} (${formless.on}), and I keep where I was. Tell me how to go on, or start the card over.\n\nMy last words:\n\nSums add up now.\n\nAll tests pass.`],
          ],
          'a run that never fills in its form pauses (K-166)',
        );
        assert.equal(formless.turns.length, 4, 'after two reminders');
        assert.equal(formless.pull.closed, undefined, 'the draft stays open');
        assert.deepEqual(await log(formless.pull.head), ['Change sum.test.js', 'chore: Claim K-7'], 'its commits are pushed');
        await plugin.pollPulls();
        assert.deepEqual(await reports(formless.id), [], 'nothing ends it');
        await plugin.pollPulls(Date.now() + 2 * DAY);
        await plugin.pollPulls(Date.now() + 3 * DAY);
        assert.deepEqual(
          (await reports(formless.id)).map((r) => [r.run.kind, r.run.note, r.text]),
          [['paused', 'I paused by myself and still wait for you.', 'I paused K-7 by myself and still wait for you. Tell me how to go on, or start the card over.']],
          'a run that paused by itself says so after a day, once (K-169)',
        );
        await w.alice.send(general, { text: 'Go on', run: { kind: 'fix', request: formless.id, note: 'Go on.', sentAt: Date.now() } });
        await withEnv({ FAKE_CLAUDE_COMMIT: '0' }, async () => (await checkIn()).handled);
        assert.equal((await turns()).at(-1)!.session, formless.turns[0]!.session, 'your reply goes on with the session');
        assert.deepEqual((await reports(formless.id)).map((r) => r.run.kind), ['fixing', 'done'], 'work the pause pushed counts, with nothing left to commit');
        const finishedLog = await log(formless.pull.head);
        await w.alice.send(general, { text: 'Test it too', run: { kind: 'fix', request: formless.id, note: 'Test it too.', sentAt: Date.now() } });
        await withEnv({ FAKE_CLAUDE_ANSWER: 'null', FAKE_CLAUDE_MISFIT: '1' }, async () => (await checkIn()).handled);
        assert.deepEqual((await reports(formless.id)).filter((r) => r.run.kind !== 'progress').map((r) => r.text), ['I am back on K-7: you asked for changes', 'I could not run K-7: Claude stopped without an answer.']);
        assert.deepEqual(await log(formless.pull.head), finishedLog, 'a fix round with no form pushes nothing, since no overlap check ran (D-128)');
        assert.equal((await pullsNow()).at(-1)!.closed, undefined, 'and the finished draft stays open');

        await endSessions();
        await unthrottle();
        const stepsRequest = await withEnv({ FAKE_CLAUDE_STEPS: '1', FAKE_CLAUDE_LATER: '{"note":"Later."}' }, async () => {
          const sent = await ask(w.alice, { hash: await briefNow(), events: true });
          await (await checkIn()).handled;
          return sent;
        });
        const heardRun = (await w.alice.sync()).filter((m) => m.senderId === agent.id);
        const runSteps = heardRun.filter((m) => m.kind === 'events').map((m) => m.content!.prompt as Extract<PromptDTO, { kind: 'events' }>);
        assert.deepEqual(runSteps.map((p) => p.to), [stepsRequest.clientId, stepsRequest.clientId], "the check's batch and the work's, to the card thread");
        assert.deepEqual(runSteps.flatMap((p) => p.events.map((e) => e.title)), ['Where is the sum?', 'sum.js', 'npm test', 'npm test']);
        assert.ok(runSteps.every((p) => !p.about?.tasks), 'a card run lists no background tasks, since no turn of its own would clear them (R-123)');
        assert.deepEqual(heardRun.filter((m) => m.content?.run?.kind !== 'request' && m.content?.run?.request === stepsRequest.id).map((m) => m.content!.run!.kind), ['claimed', 'done'], 'no progress line');
        const watchedPulls = await pullsNow();
        watchedPulls[watchedPulls.length - 1]!.view = { statusCheckRollup: [{ name: 'test', conclusion: 'SUCCESS' }, { name: 'lint', state: 'PENDING' }], reviewDecision: 'REVIEW_REQUIRED' };
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), pulls: watchedPulls }));
        await plugin.pollPulls();
        await plugin.pollPulls();
        const watches = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.kind === 'events').map((m) => m.content!.prompt as Extract<PromptDTO, { kind: 'events' }>);
        assert.deepEqual(watches.map((p) => [p.to, p.about?.watch]), [[stepsRequest.clientId, 'Draft · Checks: 1 passed, 1 running · No conflicts · Waiting for a review']], "what the agent sees on the draft goes to the card's thread once, until it changes (R-123)");
        const watchedBranch = watchedPulls.at(-1)!.head;
        const byHand = (await git(origin, 'commit-tree', `${watchedBranch}^{tree}`, '-p', watchedBranch, '-m', 'By hand')).stdout.trim();
        await git(origin, 'update-ref', `refs/heads/${watchedBranch}`, byHand);
        await plugin.pollPulls();
        await plugin.pollPulls();
        const handedWatches = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.kind === 'events').map((m) => (m.content!.prompt as Extract<PromptDTO, { kind: 'events' }>).about?.watch);
        assert.deepEqual(handedWatches, [WATCH_HANDED], 'a draft someone else pushed to says, once, that the agent only waits for its merge or close (R-126)');

        await unthrottle();
        const [pullsBeforePlan, branchesBeforePlan, turnsBeforePlan] = [(await pullsNow()).length, await branches(), (await turns()).length];
        const plan = Array.from({ length: 200 }, (_, i) => `${i + 1}. Fix the off-by-one in sum.js, then add a test for it.`).join('\n');
        const question = `Should a sum round once, at the total? ${'Each row rounds today. '.repeat(60)}Or not at all?`;
        const choices = ['Round once, at the total', 'Round each term'];
        const asking = { FAKE_CLAUDE_CHECK: JSON.stringify({ outcome: 'ask', note: question, sources: { files: ['sum.js'], decisions: [], cards: ['K-7'], pulls: [] }, plan, options: choices }) };
        const planned = await runK7(asking);
        assert.deepEqual(planned.said.at(-1)!.run.options, choices, 'the answers it offers reach the page (R-106)');
        assert.deepEqual(planned.said.map((r) => [r.run.kind, r.run.more]), [['claimed', undefined], ['note', true], ['planned', undefined]], 'what one message cannot hold goes ahead of the report, marked');
        assert.equal(planned.said.slice(1).map((r) => r.text).join(''), `Before I start K-7, I ask you: ${question}\n\nMy plan: ${plan}\n\nAnswer, or say go.`, 'the owner reads every word of the question and the plan');
        assert.ok(planned.said.at(-1)!.run.note?.endsWith('…'), "the chat's card keeps a line that says it is cut");
        const [planCheck] = (await turns()).slice(turnsBeforePlan);
        assert.equal((await turns()).length, turnsBeforePlan + 1, 'only the check ran');
        assert.deepEqual([(await pullsNow()).length, await branches()], [pullsBeforePlan, branchesBeforePlan], 'nothing was pushed or opened');
        assert.notEqual((await git(planCheck!.cwd, 'log', '-1', '--format=%s')).stdout.trim(), 'chore: Claim K-7', 'nothing was committed');
        const answer = 'Yes, once.';
        await w.alice.send(general, { text: answer, run: { kind: 'fix', request: planned.id, sentAt: Date.now(), note: answer } });
        await (await checkIn()).handled;
        const planPull = (await pullsNow()).at(-1)!;
        assert.equal((await pullsNow()).length, pullsBeforePlan + 1, 'the answer opened the draft');
        assert.deepEqual(await reportsOn(planned.id), ['I am back on K-7: you answered', `I finished K-7 on ${planPull.head} (acme/app#${pullsBeforePlan + 1}). Sums add up now.`]);
        assert.deepEqual(await log(planPull.head), ['Change sum.test.js', 'chore: Claim K-7']);
        const [, planWork] = (await turns()).slice(turnsBeforePlan);
        assert.equal(planWork!.session, planCheck!.session, 'the work resumes the check');
        assert.ok(planWork!.input.includes('answers you') && planWork!.input.includes(answer) && planWork!.input.includes(`acme/app#${pullsBeforePlan + 1} claims it`), 'the brief carries the answer');
        await unthrottle();
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), open: [] }));
        const goAsk = await runK7(asking);
        const longNote = `${'I moved the rounding to the total. '.repeat(30)}The test passes.`;
        await withEnv({ FAKE_CLAUDE_ANSWER: JSON.stringify({ outcome: 'done', note: longNote }) }, async () => {
          await w.alice.send(general, { text: 'Go', run: { kind: 'fix', request: goAsk.id, sentAt: Date.now() } });
          await (await checkIn()).handled;
        });
        const went = await reportsOn(goAsk.id);
        assert.equal(went[0], 'I am back on K-7: you said go');
        assert.ok(went.at(-1)!.endsWith(longNote), 'a long closing note reaches the owner whole');
        assert.ok((await turns()).at(-1)!.input.includes('Your owner read your check and says go.'), 'the brief carries the go');
        await unthrottle();
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), open: [] }));
        const stoppedAsk = await runK7(asking);
        await w.alice.send(general, { text: 'Stop', run: { kind: 'cancel', request: stoppedAsk.id } });
        await (await checkIn()).handled;
        await plugin.pollPulls();
        assert.deepEqual(await reportsOn(stoppedAsk.id), ['I could not run K-7: You stopped it.']);
        await unthrottle();
        const silentAsk = await runK7(asking);
        await plugin.pollPulls();
        assert.deepEqual(await reportsOn(silentAsk.id), [], 'a run that asks waits');
        await plugin.pollPulls(Date.now() + 8 * DAY);
        assert.deepEqual(await reportsOn(silentAsk.id), ['I could not run K-7: No word came within 7 days.']);
        assert.equal((await pullsNow()).length, pullsBeforePlan + 2, 'neither opened a draft');
        await unthrottle();
        const mute = await runK7({ FAKE_CLAUDE_CHECK: JSON.stringify({ outcome: 'ask', note: '', sources: { files: [], decisions: [], cards: ['K-7'], pulls: [] }, plan }) });
        assert.equal(mute.said.at(-1)!.text, 'I could not run K-7: Its check gave no answer I could use.');
        assert.equal((await pullsNow()).length, pullsBeforePlan + 2, 'nor did that');
        await unthrottle();
        await fs.writeFile(ghState, JSON.stringify({ ...JSON.parse(await fs.readFile(ghState, 'utf8')), open: [] }));
        await fs.copyFile(path.join(w.home, 'alice.json'), path.join(w.home, 'alice-phone2.json'));
        const phone = await AgentClient.load(path.join(w.home, 'alice-phone2.json'));
        const askedLog = path.join(w.home, 'asked.log');
        const restoreAsk = setEnv({ FAKE_CLAUDE_ASK: JSON.stringify([{ tool_name: 'Write', input: { file_path: '$CWD/.claude/settings.json', content: '{}' } }]), FAKE_CLAUDE_ASKED: askedLog });
        try {
          const decisions = () => logLines<{ decision: { behavior?: string; message?: string; updatedInput?: object; status?: number } }>(askedLog);
          const heardPermits: OpenedMessage[] = [];
          const nextQuestion = async (n: number) => {
            await waitFor('the question reaches the owner', async () => {
              heardPermits.push(...(await phone.sync()).filter((m) => m.senderId === agent.id && m.content?.permit));
              return heardPermits.filter((m) => m.content!.permit!.kind === 'question').length > n;
            });
            return heardPermits.filter((m) => m.content!.permit!.kind === 'question')[n]!;
          };
          const reply = async (question: OpenedMessage, decision: 'once' | 'run' | 'deny') => {
            const permit = question.content!.permit as Extract<PermitDTO, { kind: 'question' }>;
            await phone.send(direct, { text: 'Answer', permit: { kind: 'answer', to: question.clientId!, decision, seen: await permitHash(permit), sentAt: Date.now() } });
            for (const m of await plugin.client!.sync()) await plugin.handle(m);
          };
          const startAsking = async () => {
            const id = (await ask(w.alice, { hash: await briefNow(), asks: true })).id;
            return { id, handled: (await checkIn()).handled };
          };

          const turnsBeforeAsk = (await turns()).length;
          const allowed = await startAsking();
          const first = await nextQuestion(0);
          const permit = first.content!.permit as Extract<PermitDTO, { kind: 'question' }>;
          assert.deepEqual([permit.what, permit.request, permit.detail.startsWith('Write ') && permit.detail.endsWith('.claude/settings.json')], ['edit', allowed.id, true]);
          assert.deepEqual(await decisions(), [], 'Claude Code waits for the answer');
          await reply(first, 'once');
          await allowed.handled;
          const allowedPull = (await pullsNow()).at(-1)!;
          assert.deepEqual((await reportsOn(allowed.id)).at(-1), `I finished K-7 on ${allowedPull.head} (acme/app#${(await pullsNow()).length}). Sums add up now.`);
          const [answered] = await decisions();
          assert.deepEqual([answered!.decision.behavior, typeof answered!.decision.updatedInput], ['allow', 'object'], 'the tool answers allow, with the input');
          const [check, work] = (await turns()).slice(turnsBeforeAsk);
          assert.equal(check!.pid, work!.pid, 'one process for the session');
          for (const flag of ['--mcp-config', '--permission-prompt-tool', '--disallowedTools']) assert.ok(check!.args.includes(flag), flag);
          assert.ok(!check!.args.includes('--permission-prompts'), 'it no longer refuses what it asks');
          const approveFile = check!.args[check!.args.indexOf('--mcp-config') + 1]!;
          assert.equal((await fs.stat(approveFile)).mode & 0o777, 0o600, 'the token file is for the owner only');
          assert.ok(approveFile.startsWith(path.join(dataDir, 'laptop')), 'it is in the plugin\'s folder, which the shell cannot read');
          const server = check!.mcp!.mcpServers.webchat;
          const post = (headers: Record<string, string>) => fetch(server.url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
          assert.equal((await post({})).status, 401, 'no token');
          assert.equal((await post({ authorization: 'Bearer wrong' })).status, 401, 'a wrong token');
          assert.equal((await post({ authorization: server.headers.Authorization, origin: 'https://evil.example' })).status, 401, 'a page in a browser');
          const tools = (await (await post({ authorization: server.headers.Authorization })).json()) as { result: { tools: Array<{ name: string }> } };
          assert.deepEqual(tools.result.tools.map((t) => t.name), process.platform === 'darwin' ? ['approve', 'dev_server', 'send_image'] : ['approve', 'send_image']);
          assert.equal(!!(check!.mcp!.mcpServers as Record<string, unknown>).browser, process.platform === 'darwin');

          await unthrottle();
          const denied = await startAsking();
          await reply(await nextQuestion(1), 'deny');
          await denied.handled;
          assert.deepEqual((await decisions()).at(-1)!.decision, { behavior: 'deny', message: 'Your owner said no. Do not try it again: do something else, or stop.' });
          assert.match((await reportsOn(denied.id)).at(-1)!, /^I paused K-7: my last answer said "done" but left no new commits\./);

          await unthrottle();
          // Between the runner and the keyholder an error keeps only its message.
          const { bench } = plugin as unknown as { bench: Bench };
          const turn = bench.turn.bind(bench);
          bench.turn = (...args) => turn(...args).catch((error: unknown) => Promise.reject(new Error((error as Error).message)));
          const forgotten = await startAsking();
          await nextQuestion(2);
          const draftsBefore = (await pullsNow()).length;
          await plugin.pollPulls(Date.now() + 8 * DAY);
          await forgotten.handled;
          bench.turn = turn;
          assert.equal((await reportsOn(forgotten.id)).at(-1), 'I could not run K-7: No answer came within 7 days.');
          assert.equal((await pullsNow()).at(-1)!.closed, 'The agent stopped. The branch stays.');
          assert.equal((await pullsNow()).length, draftsBefore, 'the draft it opened is the one closed');
          await waitFor('the owner is told it expired', async () => {
            heardPermits.push(...(await phone.sync()).filter((m) => m.senderId === agent.id && m.content?.permit));
            return heardPermits.some((m) => m.content!.permit!.kind === 'settled' && m.content!.permit!.outcome === 'expired');
          });
          await unthrottle();
          const before = (await turns()).length;
          const refused = (await ask(w.alice, { hash: await briefNow() })).id;
          await (await checkIn()).handled;
          const [plain] = (await turns()).slice(before);
          assert.ok(plain!.args.includes('--permission-prompts') && !plain!.args.includes('--mcp-config'), 'no question can be asked, so it refuses');
          assert.equal((await reportsOn(refused)).length > 0, true);
        } finally {
          restoreAsk();
        }
        const fakeGh = async () => JSON.parse(await fs.readFile(ghState, 'utf8'));
        const setGh = async (change: object) => fs.writeFile(ghState, JSON.stringify({ ...(await fakeGh()), ...change }));
        const settle = async () => setGh({ pulls: (await fakeGh()).pulls.map((p: FakePull) => ({ ...p, gone: true })) });
        const k12Pull = { number: 2, title: 'K-12: Totals', headRefName: 'claude/k12-totals', body: 'Claims K-12.\n\nTouches: sum.test.js shared/types/', files: [] };
        await sh('git', ['--git-dir', origin, 'branch', 'claude/k12-totals', 'main']);
        await endSessions();
        await settle();
        await setGh({ files: true, open: [k12Pull] });
        const k12 = newKeyId().slice(0, 11);
        await w.carol.sync();
        await w.carol.editSection(roadmapDoc, k12, () => ({ text: '### K-12: Totals\n\nStatus: Running: acme/app#2.', pos: 12, opened: true }));
        const runTouching = async (...touches: string[]) => {
          await unthrottle();
          const run = await runK7({ FAKE_CLAUDE_CHECK: JSON.stringify({ outcome: 'holds', note: '', sources: { files: ['sum.js'], decisions: [], cards: ['K-7'], pulls: [] }, touches }) });
          const pulls = await pullsNow();
          return { ...run, pull: pulls.at(-1)!, number: pulls.length };
        };
        const choose = async (who: AgentClient, choice: string) => {
          await who.sync();
          await who.editSection(roadmapDoc, section, (now) => ({ text: `${now!.text}\n\nOverlap with K-12: ${choice}`, pos: now!.pos }));
        };
        const overlapSaid = 'K-7 waits for K-12: both change the contract file shared/types/run.ts. The owners of the two cards choose on K-7: wait for K-12, stack on it, or fold into it.';
        const bodyOf = (pull: FakePull) => (pull.edited as { body?: string } | undefined)?.body ?? pull.body;

        const turnsAtWait = (await turns()).length;
        const waited = await runTouching('shared/types/run.ts');
        assert.deepEqual(waited.said.map((r) => [r.run.kind, r.run.waits, r.text]), [['claimed', undefined, 'I am on K-7: Sums are off by one'], ['overlap', 'K-12', overlapSaid]]);
        assert.equal((await turns()).length, turnsAtWait + 1, 'only the check ran: the work did not start');
        assert.match(waited.pull.body, /^Claims K-7\. Checked .*\n\nTouches: shared\/types\/run\.ts$/, 'the draft says what it will touch');
        assert.deepEqual(await log(waited.pull.head), ['chore: Claim K-7'], 'only the claim is pushed');
        await choose(w.alice, 'wait');
        await plugin.pollPulls();
        assert.equal((await turns()).length, turnsAtWait + 1, 'it still waits');
        await setGh({ open: [] });
        await plugin.pollPulls();
        const [waitCheck, waitWork] = (await turns()).slice(turnsAtWait);
        assert.equal(waitWork!.session, waitCheck!.session, 'the work resumes the check');
        assert.ok(waitWork!.input.startsWith('K-12 no longer holds the files you need') && waitWork!.input.includes(`acme/app#${waited.number} claims it`), 'with the brief the work would have started with');
        assert.deepEqual((await reports(waited.id)).map((r) => r.text), ['I am back on K-7: K-12 no longer holds its files', `I finished K-7 on ${waited.pull.head} (acme/app#${waited.number}). Sums add up now.`]);

        await settle();
        await setGh({ open: [k12Pull] });
        const stacked = await runTouching('shared/types/run.ts');
        assert.equal(stacked.said.at(-1)!.text, overlapSaid);
        await choose(w.carol, 'stack');
        await plugin.pollPulls();
        const stackTurn = (await turns()).at(-1)!;
        assert.ok(stackTurn.input.startsWith('Your card is stacked on K-12: `origin/claude/k12-totals` is fetched.'), 'the brief says to merge the branch under it');
        assert.equal((await git(project, 'rev-parse', 'refs/remotes/origin/claude/k12-totals')).stdout.trim(), (await sh('git', ['--git-dir', origin, 'rev-parse', 'claude/k12-totals'])).stdout.trim(), 'which is in the folder');
        assert.equal((await git(project, 'symbolic-ref', 'refs/remotes/origin/HEAD')).stdout.trim(), 'refs/remotes/origin/main', 'and the default branch stays main');
        assert.deepEqual((await reports(stacked.id)).map((r) => r.text), ['I am back on K-7: its owners stacked it on K-12', `I finished K-7 on ${stacked.pull.head} (acme/app#${stacked.number}). Sums add up now.`]);
        assert.equal(bodyOf((await pullsNow()).at(-1)!), 'Sums were off by one.\n\nStacked on #2', 'the work\'s body keeps naming the draft under it');

        await settle();
        const folded = await runTouching('shared/types/run.ts');
        assert.equal(folded.said.at(-1)!.run.kind, 'overlap');
        await plugin.pollPulls();
        assert.deepEqual(await reports(folded.id), [], 'a choice from before the wait chooses nothing');
        await choose(w.alice, 'fold');
        await plugin.pollPulls();
        assert.deepEqual((await reports(folded.id)).map((r) => r.text), ['I could not run K-7: Its owners folded K-7 into K-12.']);
        assert.equal((await pullsNow()).at(-1)!.closed, 'The agent stopped: Its owners folded K-7 into K-12. The branch stays.');

        await settle();
        const stackedSaid = ({ pull, number }: { pull: FakePull; number: number }) => ['I am on K-7: Sums are off by one', 'K-7 overlaps K-12 in sum.test.js, so I stacked it on K-12 and went on.', `I finished K-7 on ${pull.head} (acme/app#${number}). Sums add up now.`];
        const plain = await runTouching('sum.test.js');
        assert.deepEqual(plain.said.map((r) => r.text), stackedSaid(plain), 'a plain overlap stacks with no owner\'s word');
        assert.ok((await turns()).at(-1)!.input.startsWith('Your card is stacked on K-12: `origin/claude/k12-totals` is fetched.'), 'and the work merges the branch under it');
        assert.equal(bodyOf(plain.pull), 'Sums were off by one.\n\nStacked on #2');

        await settle();
        const grown = await runTouching('README.md');
        assert.deepEqual(grown.said.map((r) => r.text), stackedSaid(grown), 'work that grows into a held file stacks too');
        assert.ok((await turns()).at(-1)!.input.includes('Your work is committed but not pushed.'));
        assert.deepEqual(await log(grown.pull.head), ['Change sum.test.js', 'Change sum.test.js', 'chore: Claim K-7'], 'both turns of work are pushed');
        assert.equal(bodyOf(grown.pull), 'Sums were off by one.\n\nStacked on #2');

        await settle();
        await sh('git', ['--git-dir', origin, 'branch', 'claude/k13-sums', 'main']);
        const k13Pull = { number: 3, title: 'K-13: Sums', headRefName: 'claude/k13-sums', body: 'Claims K-13.\n\nStacked on #2\n\nTouches: sum.test.js', files: [] };
        await setGh({ open: [k13Pull, k12Pull] });
        const chained = await runTouching('sum.test.js');
        assert.deepEqual(chained.said.map((r) => r.run.kind), ['claimed', 'note', 'done'], "stacked on K-13, it goes after K-13's own parent too");
        await settle();
        await setGh({ open: [k12Pull, k13Pull] });
        const twice = await runTouching('sum.test.js');
        assert.equal(twice.said.at(-1)!.text, 'K-7 waits for K-13: both change sum.test.js, and K-7 is stacked on #2 already. The owners of the two cards choose on K-7: wait for K-13, stack on it, or fold into it.', 'a branch stacks on one parent at a time');

        await settle();
        await setGh({ open: [{ ...k12Pull, body: 'Claims K-12.\n\nTouches: lib/' }] });
        const apart = await runTouching('sum.test.js');
        assert.deepEqual(apart.said.map((r) => r.run.kind), ['claimed', 'done']);

        await settle();
        const side = path.join(w.home, 'side');
        const originGit = async (...args: string[]) => (await sh('git', ['--git-dir', origin, ...args])).stdout.trim();
        await sh('git', ['clone', '-q', origin, side]);
        await fs.writeFile(path.join(side, 'totals.js'), 'totals\n');
        await git(side, 'add', 'totals.js');
        await git(side, 'commit', '-q', '-m', 'Add totals');
        await git(side, 'push', '-q', 'origin', 'HEAD:refs/heads/claude/k12-landing');
        await setGh({ open: [{ ...k12Pull, headRefName: 'claude/k12-landing' }] });
        const landing = await runTouching('sum.test.js');
        assert.deepEqual(landing.said.map((r) => r.run.kind), ['claimed', 'note', 'done']);
        assert.ok((await log(landing.pull.head)).includes('Add totals'), 'the stacked draft carries the commits under it');
        const stackedHead = await originGit('rev-parse', landing.pull.head);
        await git(side, 'reset', '-q', '--soft', 'origin/main');
        await git(side, 'commit', '-q', '-m', 'K-12: Totals (#2)');
        await git(side, 'push', '-q', 'origin', 'HEAD:main', ':claude/k12-landing');
        await setGh({ open: [], landed: { 2: 'MERGED' } });
        await plugin.pollPulls();
        await plugin.pollPulls();
        assert.equal((await reports(landing.id)).at(-1)!.text, '#2 landed, so I brought K-7 onto main without the commits of #2.');
        assert.deepEqual((await originGit('diff', '--name-only', `main...${landing.pull.head}`)).split('\n'), ['sum.test.js'], "once #2 lands with a squash, the draft's diff holds only its own files, with no owner's word");
        assert.equal(await originGit('rev-list', '--parents', '-n', '1', landing.pull.head), `${await originGit('rev-parse', landing.pull.head)} ${stackedHead} ${await originGit('rev-parse', 'main')}`, 'a merge on top of what was pushed, never a forced push');
        await setGh({ landed: { 2: 'MERGED', 3: 'CLOSED' } });
        await plugin.pollPulls();
        assert.equal((await reports(chained.id)).at(-1)!.text, '#3 was closed without merging, so the draft of K-7 still carries its work. I left it as it is.');

        const runAgain = async () => {
          const { id } = await w.alice.send(general, { text: 'Run K-7 with Claude Code', run: { kind: 'request', card: 'K-7', title: 'Sums are off by one', docId: board.id, section, runtime: agent.id, sentAt: Date.now(), repo: 'acme/app', hash: await briefNow() } });
          await (await checkIn()).handled;
          return (await reports(id)).at(-1)!;
        };
        const holder = (await originGit('log', '-1', '--format=%s', 'refs/tags/claim/K-7')).split(' for ')[1]!;
        const { pulls, landed } = JSON.parse(await fs.readFile(ghState, 'utf8')) as { pulls: Array<{ head: string }>; landed: Record<string, string> };
        await setGh({ landed: { ...landed, [pulls.findIndex((p) => p.head === holder) + 1]: 'OPEN' } });
        assert.match((await runAgain()).text, new RegExp(`K-7 is already claimed: Claim K-7 for ${holder}\\.`));
        await setGh({ landed: { ...landed, [pulls.findIndex((p) => p.head === holder) + 1]: 'CLOSED' } });
        assert.doesNotMatch((await runAgain()).text, /already claimed/, 'a claim whose pull request closed holds no card, in a repository without the workflow too (K-466)');
        assert.notEqual((await originGit('log', '-1', '--format=%s', 'refs/tags/claim/K-7')).split(' for ')[1], holder);

        await endSessions();
        assert.deepEqual(await fs.readdir(path.join(dataDir, 'laptop', 'approve')), []);
      } finally {
        restore();
      }
    },
  );
}
