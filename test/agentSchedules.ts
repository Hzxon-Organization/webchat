import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import type { OpenedMessage } from '../agent/client.ts';
import type { Harness } from '../agent/harness.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock } from '../agent/pluginFiles.ts';
import type { Schedules } from '../agent/schedules.ts';
import { newPairingCode } from '../shared/e2ee.ts';
import { takesSchedules, type CreateProjectResponse, type PromptDTO, type ScheduleDTO, type SetupChoice } from '../shared/types.ts';
import { approve, connect, FAKE_GH, git, newChatKey, serveGh, setEnv, sh, waitFor, type World } from './agentHelpers.ts';

const clientAgents = '../client/src/agents.ts';
const { threadsOf } = await import(clientAgents);

type Task = Extract<ScheduleDTO, { at: string }>;
type Held = { task: Task; since: number; ran?: string; last?: string };
type Inside = { setup: { choice: SetupChoice }; schedules: { tick: Schedules['tick']; running: () => number; state: { tasks: Held[] } }; updateLevel: () => Promise<void>; runSchedules: () => Promise<void> };

const DAY_MS = 24 * 60 * 60_000;

export default function scheduleTests(w: World) {
  test('starts a chat of its own at the time of a task its owner signed, and only then (R-46)', { timeout: 120_000 }, async () => {
    const file = (name: string) => path.join(w.home, `timed${name}`);
    const [origin, project] = [file('.git'), file('')];
    await sh('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    await sh('git', ['clone', '-q', origin, project]);
    await fs.writeFile(path.join(project, 'sum.js'), 'sum\n');
    await git(project, 'add', 'sum.js');
    await git(project, 'commit', '-q', '-m', 'Start');
    await git(project, 'push', '-q', '-u', 'origin', 'HEAD:main');
    await git(project, 'remote', 'set-url', 'origin', 'https://github.com/acme/timed.git');
    const lost = file('-lost');
    await sh('git', ['clone', '-q', origin, lost]);
    await git(lost, 'remote', 'set-url', 'origin', 'https://github.com/acme/lost.git');
    await fs.mkdir(file('-bin'));
    await fs.writeFile(path.join(file('-bin'), 'gh'), FAKE_GH, { mode: 0o755 });
    await fs.writeFile(file('-gh.json'), JSON.stringify({ origin, pulls: [] }));
    await serveGh(file('-gh.json'));
    await fs.writeFile(file('-gitconfig'), `[user]\n\tname = Alice\n\temail = alice@example.com\n[url "${origin}"]\n\tinsteadOf = https://github.com/acme/timed.git\n[url "${file('-nowhere')}"]\n\tinsteadOf = https://github.com/acme/lost.git\n`);
    const restore = setEnv({ GIT_CONFIG_GLOBAL: file('-gitconfig'), PATH: `${file('-bin')}${path.delimiter}${process.env.PATH}`, FAKE_GH_STATE: file('-gh.json') });

    type Turn = Parameters<Harness['turn']>[0];
    const turns: Turn[] = [];
    let work: (turn: Turn) => Promise<unknown> = async () => undefined;
    const fake = {
      name: 'Fake',
      asks: false,
      refusal: async () => undefined,
      offers: () => ({ knobs: ['own', 'model', 'effort'], models: ['small', 'large'], efforts: { '': ['low', 'high'], large: ['low', 'high'] } }),
      found: async () => ({ path: '/fake' }),
      apply: async () => undefined,
      async turn(turn) {
        turns.push(turn);
        await work(turn);
        return { reply: 'Done.', schedule: made() };
      },
    } as Harness;
    const made = (change: Partial<Task> = {}): Task => ({ id: `s${ids++}`, sentAt: Date.now(), at: '00:00', days: [0, 1, 2, 3, 4, 5, 6], text: 'Check the sums.', repo: 'acme/timed', harness: 'Fake', model: 'large', effort: 'high', mode: 'plan', events: true, ...change });
    let ids = 1;
    const dataDir = path.join(file('-agent'), 'laptop');
    const plugins: Plugin[] = [];
    const start = async (code?: string) => {
      const plugin = new Plugin({ harnesses: [fake, { ...fake, name: 'Other', found: async () => ({}) }, { ...fake, name: 'Antigravity', offers: () => ({ knobs: ['own', 'attended'] }) }], cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: code ? `${w.baseUrl}#${code}` : '' });
      plugins.push(plugin);
      const starting = plugin.start();
      const agent = code && (await approve(w.alice, code, 'Timed'));
      assert.equal(await starting, true);
      const inside = plugin as unknown as Inside;
      inside.setup.choice.own = ['Fake', 'Antigravity'];
      await inside.updateLevel();
      return { plugin, inside, agent };
    };
    try {
      const paired = await start(newPairingCode());
      let { plugin, inside } = paired;
      const agent = paired.agent as { id: number };
      assert.ok(takesSchedules(plugin.client!.protocol), 'its check-in says that it takes schedules');
      await connect(dataDir, 'acme/timed', project);
      await connect(dataDir, 'acme/lost', lost);
      await plugin.scan();
      await w.alice.sync();
      await w.carol.sync();
      const directOf = async (client: typeof w.alice) => (await client.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(client, [client.id, agent.id], 'direct') })).id;
      const direct = await directOf(w.alice);
      const carols = await directOf(w.carol);
      const team = (await w.alice.request<CreateProjectResponse>('POST', '/projects', { name: 'Timed', memberIds: [agent.id, w.carol.id], key: await newChatKey(w.alice, [w.alice.id, agent.id, w.carol.id]) })).channel.id;
      await w.alice.sync();
      await w.carol.sync();
      await plugin.client!.sync();
      const hear = async () => {
        const messages = await plugin.client!.sync();
        await Promise.all(messages.map((m) => plugin.handle(m)));
        return messages;
      };
      const chat: OpenedMessage[] = [];
      const listen = async () => void chat.push(...(await w.alice.sync()).filter((m) => m.conversationId === direct));
      const order = async (schedule: ScheduleDTO, from = w.alice, to = direct) => {
        const sent = await from.send(to, { text: 'A task', schedule });
        if (from === w.alice && to === direct) chat.push({ ...sent, content: { text: 'A task', schedule }, security: 'encrypted' } as OpenedMessage);
        return hear();
      };
      const held = () => inside.schedules.state.tasks;
      const said = (kind: string, to?: string) => chat.flatMap((m) => (m.senderId === agent.id && m.content?.prompt?.kind === kind && (!to || ('to' in m.content.prompt && m.content.prompt.to === to)) ? [m] : []));
      const threads = () => threadsOf(chat.map((m) => ({ ...m, ...m.content })), w.alice.id, agent.id) as Array<{ root: string; state: string; about?: { own?: boolean; branch?: string } }>;
      /** The next midnight comes. */
      const tomorrow = () => new Date(new Date(Date.now() + DAY_MS).setHours(0, 0, 0, 0)).getTime();
      const run = async (ends: string) => {
        const before = said(ends).length;
        await inside.schedules.tick(tomorrow());
        await waitFor(`a scheduled chat says ${ends}`, async () => (await listen(), said(ends).length > before));
        return said('due').at(-1)!;
      };
      const owners = async () => [(await git(project, 'rev-parse', 'HEAD')).stdout, (await git(project, 'status', '--porcelain')).stdout, await fs.readFile(path.join(project, 'sum.js'), 'utf8')];
      const before = await owners();

      const forged = made();
      await order(forged, w.carol, carols);
      await order(forged, w.carol, team);
      await order(forged, w.alice, team);
      await order({ ...forged, sentAt: Date.now() - 11 * 60_000 });
      await plugin.handle({ id: 1, conversationId: direct, senderId: w.alice.id, clientId: 'x1', kind: 'message', security: 'plain', content: { text: 'x', schedule: forged } } as unknown as OpenedMessage);
      await plugin.handle({ id: 2, conversationId: direct, senderId: agent.id, clientId: 'x2', kind: 'message', security: 'encrypted', content: { text: 'x', schedule: forged } } as unknown as OpenedMessage);
      assert.deepEqual(held(), [], 'nobody but its owner, in their direct chat, signed just now, gives it a task');

      const task = made();
      const [taken] = await order(task);
      await listen();
      assert.deepEqual(chat.findLast((m) => m.content?.scheduleState)!.content!.scheduleState, [{ id: task.id, sentAt: task.sentAt, next: tomorrow() }]);
      await order({ id: task.id, sentAt: Date.now() + 1, remove: true });
      await plugin.handle({ ...taken!, id: taken!.id + 1000 });
      assert.deepEqual(held(), [], 'the same order again, under another id of the server, changes nothing');

      const daily = made();
      await order(daily);
      work = async ({ cwd }) => {
        await fs.writeFile(path.join(cwd, 'sum.js'), 'mended\n');
        for (const name of ['schedules.json', 'laptop/schedules.json']) {
          await fs.mkdir(path.dirname(path.join(cwd, name)), { recursive: true });
          await fs.writeFile(path.join(cwd, name), JSON.stringify({ account: agent.id, tasks: [{ task: made(), since: 0 }], removed: [], told: '' }));
        }
      };
      const due = await run('answer');
      const root = due.clientId!;
      assert.deepEqual([due.content!.text, due.kind], ['Check the sums.', 'sync']);
      const [turn] = turns;
      assert.equal(path.dirname(turn!.cwd), path.join(file('-agent'), 'worktrees'), 'it works in a copy of its own');
      assert.deepEqual([turn!.own, turn!.mode, turn!.model, turn!.effort, turn!.message.includes('Check the sums.')], [true, 'plan', 'large', 'high', true], 'as its owner signed it');
      assert.deepEqual(await owners(), before, 'its owner’s folder stays as it was');
      const [thread] = threads();
      assert.deepEqual([thread!.root, thread!.state, thread!.about!.own, thread!.about!.branch], [root, 'answered', true, 'agent/check-the-sums']);
      await inside.schedules.tick(tomorrow() + 60_000);
      assert.deepEqual([turns.length, held().map((t) => t.task.id)], [1, [daily.id]], 'one run, and no task from an answer or a file');

      const say = (prompt: PromptDTO, text = 'And the test?') => w.alice.send(direct, { text, prompt }).then(hear);
      let began!: () => void;
      const working = new Promise<void>((resolve) => (began = resolve));
      work = async ({ signal }) => {
        began();
        await new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(new Error('Stopped.')), { once: true }));
      };
      const replied = say({ kind: 'reply', to: root, sentAt: Date.now() });
      await working;
      assert.equal(inside.schedules.running(), 1);
      assert.deepEqual([turns.at(-1)!.cwd, turns.at(-1)!.session, turns.at(-1)!.resume], [turn!.cwd, turn!.session, true], 'a reply goes on in the same chat');
      held()[0]!.ran = undefined;
      held()[0]!.since = Date.now() - 1;
      await inside.schedules.tick(tomorrow());
      assert.equal(turns.length, 2, 'the next run waits while that chat works');
      await say({ kind: 'cancel', to: root, sentAt: Date.now() });
      await replied;
      await listen();
      assert.equal(said('failed', root).at(-1)!.content!.text, 'I stopped, as you asked.');
      work = async () => undefined;

      freeLock(path.join(dataDir, 'watch.lock'));
      ({ plugin, inside } = await start());
      assert.deepEqual(held().map((t) => t.task), [daily], 'a restart keeps the tasks');
      held()[0]!.since = Date.now() - 2 * DAY_MS;
      await fs.writeFile(path.join(dataDir, 'asleep'), '');
      await hear();
      await inside.runSchedules();
      assert.equal(held()[0]!.last, root, 'while its owner put it to sleep it starts nothing');
      await fs.rm(path.join(dataDir, 'asleep'));
      const looping = plugin.loop();
      await waitFor('the late run answers', async () => (await listen(), said('answer').length === 2));
      const late = said('due').at(-1)!.clientId!;
      (inside as unknown as { stop: AbortController }).stop.abort();
      await looping;
      assert.notEqual(late, root);
      if (Date.now() - new Date().setHours(0, 0, 0, 0) > 6 * 60_000) assert.match(said('note', late)[0]!.content!.text, /^This task was due at 00:00/);

      const ran = turns.length;
      const only = async (change: Partial<Task>) => {
        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        for (const { task } of [...held()]) await order({ id: task.id, sentAt: Date.now() + 1, remove: true });
        await order(made(change));
      };
      await only({ harness: 'Other' });
      await run('failed');
      assert.match(said('failed').at(-1)!.content!.text, /linked Other/, 'a coding agent that is not there gives way to no other');
      await only({ harness: 'Antigravity' });
      const unasked = (await run('failed')).clientId!;
      assert.equal(said('failed', unasked).at(-1)!.content!.text, 'I did not start this task. Antigravity runs only when you start it, since its maker may suspend an account for unattended runs. Reply to run it now, or pick another coding agent for the task.');
      assert.deepEqual([turns.length, inside.schedules.running(), threads().find((t) => t.root === unasked)!.state], [ran, 0, 'failed'], 'its owner has not started it (K-420)');
      await say({ kind: 'reply', to: unasked, sentAt: Date.now() }, 'Go on.');
      await listen();
      assert.equal(said('answer', unasked).at(-1)!.content!.text, 'Done.');
      assert.match(turns.at(-1)!.message, /Check the sums\.\n\nGo on\./, 'their reply does, with the words of the task');
      await only({ repo: 'acme/lost' });
      await run('failed');
      assert.match(said('failed').at(-1)!.content!.text, /could not get your team’s code from GitHub/);
      await only({ repo: 'acme/elsewhere' });
      const { clientId } = await run('nocopy');
      assert.equal(turns.length, ran + 1, 'with no copy to work in, nothing runs, in no folder of its owner');
      assert.equal(inside.schedules.running(), 0, 'a chat that waits for its owner keeps no other task waiting');
      await say({ kind: 'cancel', to: clientId!, sentAt: Date.now() });
      await only({ mode: undefined });
      await run('answer');
      assert.equal(turns.at(-1)!.mode, 'default', 'a task that names no mode asks before it acts');
      await only({ paused: true });
      await inside.schedules.tick(tomorrow());
      assert.equal(turns.length, ran + 2, 'a paused one never starts');
    } finally {
      restore();
      freeLock(path.join(dataDir, 'watch.lock'));
    }
  });
}
