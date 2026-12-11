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
import { Room } from '../agent/room.ts';
import { REQUEST_TTL_MS } from '../agent/runs.ts';
import { newPairingCode, type MessageContent } from '../shared/e2ee.ts';
import { type AskDTO, type CreateProjectResponse, type SetupChoice } from '../shared/types.ts';
import { sh, git, connect, newChatKey, approve, waitFor } from './agentHelpers.ts';
import type { World } from './agentHelpers.ts';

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
    const carols = (await w.carol.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.carol, [w.carol.id, agent.id]) })).id;
    const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.alice, [w.alice.id, agent.id]) })).id;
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
    // What a person types in the folder, then the serving agent's tick: the request Alice sees, and its client id.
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

    // The real command, typed in a terminal, files a request and returns: nothing changes.
    // It asks the keyholder over its socket, which here is the terminal's plugin.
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
    // A second command for the repository while one waits sends no second request.
    await terminal.requestConnect(folder, 'acme/app');
    await plugin.sendAsks();
    assert.deepEqual(await said(), []);
    // Not the owner's word: Carol's in her own chat with the agent, Alice's outside her direct chat, a request nobody made, and one signed too long ago.
    const open: Asked = { request: first!.ask as Asked['request'], to: Object.keys(pending())[0]! };
    await answer(w.carol, carols, 'approve', open);
    await answer(w.alice, group, 'approve', open);
    await answer(w.alice, direct, 'approve', { ...open, to: 'nobody' });
    await answer(w.alice, direct, 'approve', open, { sentAt: Date.now() - REQUEST_TTL_MS - 1000 });
    await nothing('only the owner, in the direct chat, lately, and for a request that was made');
    // Her approve connects the folder the laptop recorded, once.
    const approving = await answer(w.alice, direct, 'approve', open);
    assert.equal(await fs.readFile(mark, 'utf8'), await fs.realpath(folder), 'the folder the command ran in');
    assert.deepEqual(plugin.client!.repos, ['acme/app']);
    assert.equal((await said()).at(-1)?.ask?.step, 'done');
    // The same message again, or another that names the same request, connects nothing once it is disconnected.
    await fs.rm(mark);
    await plugin.handle(approving.find((m) => m.content?.ask)!);
    await answer(w.alice, direct, 'approve', open);
    await nothing('an approval counts once');

    // A request left past 10 minutes by the agent's clock fails with a note.
    const lapsed = await ask();
    pending()[lapsed.to]!.at -= REQUEST_TTL_MS + 1000;
    await answer(w.alice, direct, 'approve', lapsed);
    await nothing('a lapsed request');
    await said();
    assert.match(failures.at(-1)!, /older than 10 minutes/);
    // An approval for another folder or repository than the request showed, and a folder that moved to another repository, connect nothing.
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
    // A decline connects nothing, and the request cannot be approved after it.
    const declined = await ask();
    await answer(w.alice, direct, 'decline', declined);
    await answer(w.alice, direct, 'approve', declined);
    await nothing('a decline');
    await said();
    assert.equal(failures.length, 4, 'each refusal is said, and a decline or an approval of nothing is not');
    // A folder its owner picked in the desktop app's own window connects with no approval, and the agent says so (R-082, D-177).
    // Even a checkout of a team's repository joins as a workspace: only a request naming the repository makes its folder (D-185).
    await plugin.connectPicked('relative/app');
    await nothing('a relative folder');
    await plugin.connectPicked(folder);
    await nothing('a pick is a workspace');
    const told = (await w.alice.sync()).filter((m) => m.senderId === agent.id && !m.content?.ask).map((m) => m.content?.text ?? '');
    assert.match(told.at(-1)!, /^Connected a project: I work in /);
    // A folder connected already asks nothing.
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
    // This file runs with WebChat's sandbox on, where a workspace runs only in the owner's own setup (D-185).
    (plugin as unknown as { setup: { choice: SetupChoice } }).setup.choice.own = ['Fake'];
    await w.alice.sync();
    const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.alice, [w.alice.id, agent.id]) })).id;
    await w.alice.sync();
    await plugin.client!.sync();
    const fromAgent = async () => (await w.alice.sync()).filter((m) => m.senderId === agent.id);
    const handle = async () => {
      for (const m of await plugin.client!.sync()) await plugin.handle(m);
    };
    const listed = (messages: OpenedMessage[]) => messages.findLast((m) => m.content?.workspaces)?.content?.workspaces;

    // A folder with no git, picked in the desktop app, is a workspace: the owner learns it sealed, the server not at all.
    const notes = path.join(w.home, 'spaces-notes');
    await fs.mkdir(notes);
    await plugin.connectPicked(notes);
    const [space] = listed(await fromAgent())!;
    assert.deepEqual([space?.folder, space?.repo], [notes, undefined]);
    assert.deepEqual(plugin.client!.repos, []);
    const rows = await w.instance.sql.query<Record<string, unknown>>('SELECT * FROM webchat.messages WHERE sender_id = $1', [agent.id]);
    assert.ok(!JSON.stringify(rows).includes('spaces-notes'), 'the server holds the list sealed');

    // A prompt that names it runs there; one that names a workspace the laptop lacks says so.
    await w.alice.send(direct, { text: 'What is here?', prompt: { kind: 'prompt', sentAt: Date.now(), workspace: space!.id, own: true } });
    await handle();
    await waitFor('the turn ran', async () => turns.length === 1);
    assert.equal(turns[0], notes);
    await w.alice.send(direct, { text: 'And there?', prompt: { kind: 'prompt', sentAt: Date.now(), workspace: '0'.repeat(16), own: true } });
    await handle();
    // A sync returns each message once, so what each try heard adds up.
    const seen: string[] = [];
    await waitFor('the failure is said', async () => (seen.push(...(await fromAgent()).map((m) => m.content?.text ?? '')), seen.some((t) => /no longer connected/.test(t))));

    // A pick never makes a repository's folder, even its first checkout: both become workspaces.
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

    // The owner makes a project of two of them: a name, the main folder, and the other its chats work in too (R-088).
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
    // A folder already in a project, or one not connected, makes no other project.
    await w.alice.send(direct, { text: 'Again', project: { workspace: space!.id, name: 'Notes', also: [other.id], sentAt: Date.now() } });
    await handle();
    assert.ok((await fromAgent()).some((m) => /could not make the project Notes/.test(m.content?.text ?? '')));
    assert.equal(existsSync(path.join(dataDir, 'workspaces', space!.id, 'project.json')), false);

    // Forget takes the workspace's mark, never its files.
    await w.alice.send(direct, { text: 'Forget', forget: { workspace: space!.id, sentAt: Date.now() } });
    await handle();
    assert.deepEqual(listed(await fromAgent())!.map((s) => s.folder).sort(), [first, second].sort());
    assert.ok(existsSync(notes));

    // From a terminal or a page's pick, a folder with no repository asks to connect with none, and the owner's approval repeats that.
    assert.match(await plugin.requestConnect(notes), /Asked your agent's owner to connect .*spaces-notes/);
    await plugin.sendAsks();
    const request = (await fromAgent()).find((m) => m.content?.ask?.step === 'request')!;
    const ask = request.content!.ask as Extract<AskDTO, { kind: 'connect'; step: 'request' }>;
    assert.deepEqual([ask.repo, ask.folder], [undefined, notes]);
    await w.alice.send(direct, { text: 'Approve it', ask: { kind: 'connect', step: 'approve', to: request.clientId!, sentAt: Date.now(), folder: ask.folder } });
    await handle();
    assert.deepEqual(listed(await fromAgent())!.map((s) => s.folder).sort(), [notes, first, second].sort());
  });
}
