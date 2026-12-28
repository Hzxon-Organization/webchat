import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };
import { test } from 'node:test';
import { claudeHarness } from '../agent/claude.ts';
import { AgentClient, type OpenedMessage } from '../agent/client.ts';
import type { Harness } from '../agent/harness.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock } from '../agent/pluginFiles.ts';
import { Room } from '../agent/room.ts';
import { REQUEST_TTL_MS } from '../agent/runs.ts';
import { newPairingCode, type MessageContent } from '../shared/e2ee.ts';
import { LIMITS, type AskDTO, type CreateProjectResponse, type MessageDTO, type SetupChoice } from '../shared/types.ts';
import { sh, git, connect, newChatKey, approve, waitFor } from './agentHelpers.ts';
import type { World } from './agentHelpers.ts';

const clientAgents = '../client/src/agents.ts';
const { workspacesOf } = await import(clientAgents);

export default function connectTests(w: World) {
  test('connects a folder only on its owner\'s signed approval, within 10 minutes and once (D-153)', { timeout: 60_000 }, async () => {
    const dataDir = path.join(w.home, 'connector', 'laptop');
    const folder = path.join(w.home, 'connector-app');
    await sh('git', ['init', '-q', folder]);
    const setOrigin = (repo: string) => git(folder, 'remote', 'set-url', 'origin', `https://github.com/${repo}.git`);
    await git(folder, 'remote', 'add', 'origin', 'https://github.com/acme/app.git');
    const options = { harnesses: [claudeHarness('', dataDir)], cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: '' };
    const terminal = new Plugin(options);
    assert.match(await new Plugin({ ...options, dataDir: path.join(w.home, 'unpaired') }).requestConnect(folder, 'acme/app'), /Pair first/);
    const code = newPairingCode();
    const plugin = new Plugin({ ...options, code: `${w.baseUrl}#${code}` });
    const starting = plugin.start();
    const agent = await approve(w.alice, code, 'Connector');
    assert.equal(await starting, true);
    await w.alice.sync();
    await w.carol.sync();
    const carols = (await w.carol.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.carol, [w.carol.id, agent.id], 'direct') })).id;
    const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.alice, [w.alice.id, agent.id], 'direct') })).id;
    const group = (await w.alice.request<CreateProjectResponse>('POST', '/projects', { name: 'Connect', memberIds: [agent.id], key: await newChatKey(w.alice, [w.alice.id, agent.id]) })).channel.id;
    await w.alice.sync();
    await w.carol.sync();
    await plugin.client!.sync();
    const mark = path.join(dataDir, 'repos', 'acme__app', 'connected');
    const pending = () => (plugin as unknown as { setup: { asks?: Record<string, { at: number }> } }).setup.asks ?? {};
    const heard = async () => {
      const messages = await plugin.client!.sync();
      await Promise.all(messages.map((m) => plugin.handle(m)));
      return messages;
    };
    const failures: string[] = [];
    const said = async () => {
      const asks = (await w.alice.sync()).filter((m) => m.senderId === agent.id && m.content?.ask).map((m) => m.content!);
      failures.push(...asks.filter((c) => c.ask?.step === 'failed').map((c) => c.text));
      return asks.filter((c) => c.ask?.step !== 'failed');
    };
    const ask = async () => {
      assert.match(await terminal.requestConnect(folder, 'acme/app'), /Asked your agent's owner to connect acme\/app/);
      await plugin.sendAsks();
      const [sent] = await said();
      assert.equal(sent?.ask?.step, 'request');
      return { request: sent!.ask as Extract<AskDTO, { kind: 'connect'; step: 'request' }>, to: Object.keys(pending()).at(-1)! };
    };
    type Asked = Awaited<ReturnType<typeof ask>>;
    const answer = async (from: AgentClient, chat: number, step: 'approve' | 'decline', asked: Asked, extra: object = {}) => {
      const { repo, folder: shown } = asked.request;
      await from.send(chat, { text: 'Answer', ask: { kind: 'connect', step, to: asked.to, sentAt: Date.now(), ...(step === 'approve' && { repo, folder: shown }), ...extra } as MessageContent['ask'] });
      return heard();
    };
    const nothing = async (why: string) => {
      await plugin.scan();
      assert.equal(existsSync(mark), false, why);
      assert.deepEqual(plugin.client!.repos, [], why);
    };

    const room = new Room({ version: pkg.version });
    await room.listen(path.join(w.home, 'connector', 'keyholder.sock'), terminal);
    const run = await sh(process.execPath, ['--import', import.meta.resolve('tsx'), fileURLToPath(new URL('../agent/index.ts', import.meta.url)), 'connect'], {
      cwd: folder,
      // On Electron's Node, where CI runs these tests too (K-149), a program started without the last one opens as an app.
      env: { PATH: '/usr/bin:/bin', HOME: path.join(w.home, 'connector'), WEBCHAT_AGENT_HOME: path.join(w.home, 'connector'), WEBCHAT_SOCKET: path.join(w.home, 'connector', 'keyholder.sock'), ...(process.versions.electron && { ELECTRON_RUN_AS_NODE: '1' }) },
    }).finally(() => room.close());
    assert.match(run.stdout, /Asked your agent's owner to connect acme\/app/);
    await nothing('a typed connect marks nothing');
    await plugin.sendAsks();
    const [first] = await said();
    assert.deepEqual([first?.ask?.step, (first?.ask as { repo?: string })?.repo], ['request', 'acme/app']);
    await nothing('a request marks nothing');
    await terminal.requestConnect(folder, 'acme/app');
    await plugin.sendAsks();
    assert.deepEqual(await said(), []);
    const open: Asked = { request: first!.ask as Asked['request'], to: Object.keys(pending())[0]! };
    await answer(w.carol, carols, 'approve', open);
    await answer(w.alice, group, 'approve', open);
    await answer(w.alice, direct, 'approve', { ...open, to: 'nobody' });
    await answer(w.alice, direct, 'approve', open, { sentAt: Date.now() - REQUEST_TTL_MS - 1000 });
    await nothing('only the owner, in the direct chat, lately, and for a request that was made');
    const approving = await answer(w.alice, direct, 'approve', open);
    assert.equal(await fs.readFile(mark, 'utf8'), await fs.realpath(folder), 'the folder the command ran in');
    assert.deepEqual(plugin.client!.repos, ['acme/app']);
    assert.equal((await said()).at(-1)?.ask?.step, 'done');
    await fs.rm(mark);
    await plugin.handle(approving.find((m) => m.content?.ask)!);
    await answer(w.alice, direct, 'approve', open);
    await nothing('an approval counts once');

    const lapsed = await ask();
    pending()[lapsed.to]!.at -= REQUEST_TTL_MS + 1000;
    await answer(w.alice, direct, 'approve', lapsed);
    await nothing('a lapsed request');
    await said();
    assert.match(failures.at(-1)!, /older than 10 minutes/);
    const another = await ask();
    await answer(w.alice, direct, 'approve', another, { folder: `${another.request.folder}-other` });
    await nothing('another folder');
    const elsewhere = await ask();
    await answer(w.alice, direct, 'approve', elsewhere, { repo: 'acme/other' });
    await nothing('another repository');
    const moved = await ask();
    await setOrigin('acme/other');
    await answer(w.alice, direct, 'approve', moved);
    await setOrigin('acme/app');
    await nothing('a folder that pushes elsewhere now');
    const declined = await ask();
    await answer(w.alice, direct, 'decline', declined);
    await answer(w.alice, direct, 'approve', declined);
    await nothing('a decline');
    await said();
    assert.equal(failures.length, 4, 'each refusal is said, and a decline or an approval of nothing is not');
    await plugin.connectPicked('relative/app');
    await nothing('a relative folder');
    await plugin.connectPicked(folder);
    await nothing('a pick is a workspace');
    const told = (await w.alice.sync()).filter((m) => m.senderId === agent.id && !m.content?.ask).map((m) => m.content?.text ?? '');
    assert.match(told.at(-1)!, /^Connected a project: I work in /);
    await connect(dataDir, 'acme/app', folder);
    assert.match(await terminal.requestConnect(folder, 'acme/app'), /connected to this folder already/);
  });

  test('connects any folder as a workspace, lists it to its owner sealed, and answers in it (R-085, D-185)', { timeout: 60_000 }, async () => {
    const dataDir = path.join(w.home, 'spaces', 'laptop');
    const turns: string[] = [];
    const alsos: (string[] | undefined)[] = [];
    const fake = {
      name: 'Fake',
      asks: false,
      refusal: async () => undefined,
      offers: () => ({ knobs: ['own'] }),
      found: async () => ({ path: '/fake' }),
      apply: async () => undefined,
      async turn(t) {
        turns.push(t.cwd);
        alsos.push(t.also);
        return { reply: 'Done.' };
      },
    } as Harness;
    const code = newPairingCode();
    const plugin = new Plugin({ harnesses: [fake], cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}` });
    const starting = plugin.start();
    const agent = await approve(w.alice, code, 'Spaces');
    assert.equal(await starting, true);
    (plugin as unknown as { setup: { choice: SetupChoice } }).setup.choice.own = ['Fake'];
    await w.alice.sync();
    const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.alice, [w.alice.id, agent.id], 'direct') })).id;
    await w.alice.sync();
    await plugin.client!.sync();
    const fromAgent = async () => (await w.alice.sync()).filter((m) => m.senderId === agent.id);
    const handle = async () => {
      for (const m of await plugin.client!.sync()) await plugin.handle(m);
    };
    const listed = (messages: OpenedMessage[]) => messages.findLast((m) => m.content?.workspaces)?.content?.workspaces;

    const notes = path.join(w.home, 'spaces-notes');
    await fs.mkdir(notes);
    await plugin.connectPicked(notes);
    const [space] = listed(await fromAgent())!;
    assert.deepEqual([space?.folder, space?.repo], [notes, undefined]);
    assert.deepEqual(plugin.client!.repos, []);
    const rows = await w.instance.sql.query<Record<string, unknown>>('SELECT * FROM webchat.messages WHERE sender_id = $1', [agent.id]);
    assert.ok(!JSON.stringify(rows).includes('spaces-notes'), 'the server holds the list sealed');

    await w.alice.send(direct, { text: 'What is here?', prompt: { kind: 'prompt', sentAt: Date.now(), workspace: space!.id, own: true } });
    await handle();
    await waitFor('the turn ran', async () => turns.length === 1);
    assert.equal(turns[0], notes);
    await w.alice.send(direct, { text: 'And there?', prompt: { kind: 'prompt', sentAt: Date.now(), workspace: '0'.repeat(16), own: true } });
    await handle();
    const seen: string[] = [];
    await waitFor('the failure is said', async () => (seen.push(...(await fromAgent()).map((m) => m.content?.text ?? '')), seen.some((t) => /no longer connected/.test(t))));

    const first = path.join(w.home, 'spaces-app');
    const second = path.join(w.home, 'spaces-app-2');
    for (const dir of [first, second]) {
      await sh('git', ['init', '-q', dir]);
      await git(dir, 'remote', 'add', 'origin', 'https://github.com/acme/app.git');
    }
    await plugin.connectPicked(first);
    await plugin.connectPicked(second);
    assert.equal(existsSync(path.join(dataDir, 'repos', 'acme__app', 'connected')), false);
    const both = listed(await fromAgent())!;
    assert.deepEqual(both.map((s) => `${s.folder} ${s.repo ?? ''}`).sort(), [`${notes} `, `${first} acme/app`, `${second} acme/app`].sort());
    assert.deepEqual(plugin.client!.repos, [], 'the check-in names no workspace');

    const [main, other] = [both.find((s) => s.folder === first)!, both.find((s) => s.folder === second)!];
    await w.alice.send(direct, { text: 'Make the project App', project: { workspace: main.id, name: 'App', also: [other.id], sentAt: Date.now() } });
    await handle();
    const made = await fromAgent();
    assert.ok(made.some((m) => m.content?.text === `Made the project App: I work in ${first}, and also in ${second}.`));
    assert.deepEqual(listed(made)!.find((s) => s.id === main.id), { id: main.id, folder: first, repo: 'acme/app', name: 'App', also: [other.id] });
    await w.alice.send(direct, { text: 'What is in both?', prompt: { kind: 'prompt', sentAt: Date.now(), workspace: main.id, own: true } });
    await handle();
    await waitFor('the project turn ran', async () => turns.length === 2);
    assert.deepEqual([turns[1], alsos[1]], [first, [second]]);
    await w.alice.send(direct, { text: 'Again', project: { workspace: space!.id, name: 'Notes', also: [other.id], sentAt: Date.now() } });
    await handle();
    assert.ok((await fromAgent()).some((m) => /could not make the project Notes/.test(m.content?.text ?? '')));
    assert.equal(existsSync(path.join(dataDir, 'workspaces', space!.id, 'project.json')), false);

    await w.alice.send(direct, { text: 'Forget', forget: { workspace: space!.id, sentAt: Date.now() } });
    await handle();
    assert.deepEqual(listed(await fromAgent())!.map((s) => s.folder).sort(), [first, second].sort());
    assert.ok(existsSync(notes));

    assert.match(await plugin.requestConnect(notes), /Asked your agent's owner to connect .*spaces-notes/);
    await plugin.sendAsks();
    const request = (await fromAgent()).find((m) => m.content?.ask?.step === 'request')!;
    const ask = request.content!.ask as Extract<AskDTO, { kind: 'connect'; step: 'request' }>;
    assert.deepEqual([ask.repo, ask.folder], [undefined, notes]);
    await w.alice.send(direct, { text: 'Approve it', ask: { kind: 'connect', step: 'approve', to: request.clientId!, sentAt: Date.now(), folder: ask.folder } });
    await handle();
    assert.deepEqual(listed(await fromAgent())!.map((s) => s.folder).sort(), [notes, first, second].sort());
  });

  test('the newest page of a chat holds the folders, whoever made the chat long, and the first two requests do while the agent sleeps (K-359)', { timeout: 60_000 }, async () => {
    const dataDir = path.join(w.home, 'long', 'laptop');
    const options = { harnesses: [], cloneRoot: path.join(w.home, 'WebChat'), dataDir };
    const pair = async () => {
      const code = newPairingCode();
      const plugin = new Plugin({ ...options, code: `${w.baseUrl}#${code}` });
      const [agent] = await Promise.all([approve(w.alice, code, 'Long'), plugin.start()]);
      await w.alice.sync();
      const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.alice, [w.alice.id, agent.id], 'direct') })).id;
      await w.alice.sync();
      await plugin.client!.sync();
      return { plugin, agent, direct };
    };
    let { plugin, agent, direct } = await pair();
    const notes = path.join(w.home, 'long-notes');
    await fs.mkdir(notes);
    await plugin.connectPicked(notes);

    let lists = 0;
    const look = async () => {
      for (const m of await plugin.client!.sync()) await plugin.handle(m);
      await Promise.all([plugin.scan(), plugin.scan()]);
      const heard = (await w.alice.sync()).filter((m) => m.content?.workspaces);
      assert.ok(heard.every((m) => m.kind === 'sync'), 'a list alerts nobody');
      lists += heard.length;
    };
    const write = async (from: AgentClient, count: number, { kind = 'message', asleep = false }: { kind?: 'message' | 'sync' | 'events'; asleep?: boolean } = {}) => {
      for (let left = count; left > 0; left -= 25) {
        await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
        await Promise.all(Array.from({ length: Math.min(left, 25) }, () => from.send(direct, { text: 'A line' }, { kind })));
        if (asleep) continue;
        await look();
        assert.deepEqual(await offered(), [notes]);
      }
    };
    const offered = async (requests = 1) => {
      const page = (query: string) => w.alice.request<MessageDTO[]>('GET', `/conversations/${direct}/messages?${query}`);
      const newest = await page('');
      const rows = [...(requests > 1 ? await page(`before=${newest[0]!.id}&long=1`) : []), ...newest];
      const messages = await Promise.all(rows.map(async (m) => ({ ...m, ...(await w.alice.open(m)).content })));
      const { users, id, conversations } = w.alice;
      return workspacesOf({ users: Object.fromEntries(users), me: { id }, conversations: Object.fromEntries(conversations), messages: { [direct]: messages }, pending: {} }, [agent]).map((s: { folder: string }) => s.folder);
    };

    await look();
    assert.equal(lists, 1, 'a list near the end is not sent again');
    await write(w.alice, 100);
    assert.equal(lists, 3, 'one more for each 50 messages, also when two looks run at once');
    await write(plugin.client!, 100, { kind: 'sync' });
    assert.equal(lists, 5, 'its own messages count too');
    assert.equal(w.alice.conversations.get(direct)!.unread, 0);
    lists = 0;
    await write(plugin.client!, 50, { kind: 'events' });
    assert.equal(lists, 0, 'no page of the chat holds the steps of a session');

    await write(w.alice, 38);
    freeLock(path.join(dataDir, 'watch.lock'));
    plugin = new Plugin({ ...options, code: '' });
    assert.equal(await plugin.start(), true);
    await look();
    assert.equal(lists, 0, 'a restart sends no list that is near the end');
    await write(w.alice, LIMITS.longPageSize, { asleep: true });
    assert.deepEqual(await offered(2), [notes], 'its owner wrote 200 messages while it slept');
    await write(w.alice, LIMITS.pageSize, { asleep: true });
    assert.deepEqual(await offered(2), []);
    await look();
    assert.deepEqual(await offered(), [notes], 'it woke');

    freeLock(path.join(dataDir, 'watch.lock'));
    ({ plugin, agent, direct } = await pair());
    lists = 0;
    await look();
    assert.equal(lists, 1, 'a laptop that is paired again tells its new chat');
  });
}
