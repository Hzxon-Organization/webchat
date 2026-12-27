import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pkg from '../package.json' with { type: 'json' };
import { before, mock, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { claudeAbout, claudeCompacted, claudeEvents, claudeResult, claudeSessions } from '../agent/claude.ts';
import { AgentClient } from '../agent/client.ts';
import type { Harness, Turn } from '../agent/harness.ts';
import { LocalBench } from '../agent/bench.ts';
import { Permits, SHOT } from '../agent/permits.ts';
import { connectRunner, Room } from '../agent/room.ts';
import type { Final } from '../agent/runner.ts';
import { REQUEST_TTL_MS, Runs, type Runner } from '../agent/runs.ts';
import { decryptFile, keyFingerprint, newKeyId, readAbout, textHash } from '../shared/e2ee.ts';
import { briefText, LIMITS, type BootstrapDTO, type DocDTO, type RunDTO } from '../shared/types.ts';
import { newChatKey } from './agentHelpers.ts';
import type { World } from './agentHelpers.ts';

export default function runTests(w: World) {
  before(async () => {
    const doc = { id: newKeyId(), conversationId: w.generalId };
    w.cardId = newKeyId().slice(0, 11);
    w.k2 = newKeyId().slice(0, 11);
    await w.alice.request('POST', '/docs', {
      ...doc,
      revisions: [
        { section: 'title', envelope: await w.alice.sealDoc(doc, 'title', { text: 'Roadmap', board: 'roadmap' }) },
        { section: w.cardId, envelope: await w.alice.sealDoc(doc, w.cardId, { text: w.cardText, pos: 1 }) },
        { section: w.k2, envelope: await w.alice.sealDoc(doc, w.k2, { text: w.k2Text, pos: 2 }) },
      ],
    });
    for (const client of [w.alice, w.bot, w.carol]) await client.sync();
    const boards = await w.bot.boardDocs(w.projectId);
    assert.equal(boards.roadmap?.id, doc.id);
    assert.equal(boards.decisions, undefined);
    w.roadmap = boards.roadmap as DocDTO;
  });

  test('edits a board card under the section lock', async () => {
    const card = w.cardId;
    const text = w.cardText;
    assert.deepEqual(await w.bot.sections(w.roadmap), [
      { id: card, text, pos: 1, authorId: w.alice.id },
      { id: w.k2, text: w.k2Text, pos: 2, authorId: w.alice.id },
    ]);

    const edited = text.replace('Status: Open.', 'Status: In progress on branch agent/k1-bad-keys.');
    await w.bot.editSection(w.roadmap, card, () => ({ text: edited, pos: 1 }));
    await w.alice.sync();
    assert.deepEqual((await w.alice.sections(w.roadmap)).map((s) => s.text), [edited, w.k2Text]);
    await w.alice.editSection(w.roadmap, card, () => ({ text, pos: 1 }));
    assert.deepEqual((await w.bot.sections(w.roadmap)).map((s) => s.text), [text, w.k2Text]);
  });

  test('runs a card its owner hands to it, whoever wrote the card, and reports in #general', async () => {
    const jobs: Parameters<Runner>[0][] = [];
    const runs = new Runs(w.bot, async (job) => {
      jobs.push(job);
      return { branch: 'agent/k1-bad-keys', pull: { repo: 'acme/app', number: 9 }, note: 'Two files changed.' };
    });
    const ask = async (from: AgentClient, run: RunDTO) => {
      const id = (await from.send(w.generalId, { text: 'Run K-1 with Bot', run })).id;
      for (const m of await w.bot.sync()) await runs.handle(m);
      const heard = await w.alice.sync();
      return heard.filter((m) => m.content?.run?.kind !== 'request' && m.content?.run?.request === id).map((m) => [m.content?.run?.kind, m.content?.text]);
    };
    const written = `${w.cardText}\n\nAlso on a tablet.`;
    await w.carol.editSection(w.roadmap, w.cardId, () => ({ text: written, pos: 1 }));

    assert.deepEqual(await ask(w.carol, await w.runOf()), [['failed', 'I could not run K-1: Only Alice hands cards to me.']]);
    const stale = [['failed', 'I could not run K-1: I got this more than 10 minutes after you sent it. Open the card again and press Start.']];
    assert.deepEqual(await ask(w.alice, await w.runOf({ sentAt: 0 })), stale);
    assert.deepEqual(await ask(w.alice, await w.runOf({ sentAt: Date.now() - REQUEST_TTL_MS - 1000 })), stale);
    const before = await textHash(briefText(w.cardText, []));
    assert.deepEqual(await ask(w.alice, await w.runOf({ hash: before })), [['failed', 'I could not run K-1: The card or a decision changed since you opened it. Open the card again and press Start.']]);
    assert.equal(jobs.length, 0);

    assert.deepEqual(await ask(w.alice, await w.runOf()), [
      ['claimed', 'I am on K-1: Pushes with bad keys'],
      ['done', 'I finished K-1 on agent/k1-bad-keys (acme/app#9). Two files changed.'],
    ]);
    assert.deepEqual(jobs.map((j) => [j.request.card, j.card, j.projectId]), [['K-1', written, w.projectId]]);
    assert.deepEqual(runs.running, []);
    assert.deepEqual((await w.alice.sections(w.roadmap)).map((s) => s.text), [written, w.k2Text]);
    await w.alice.editSection(w.roadmap, w.cardId, () => ({ text: w.cardText, pos: 1 }));
  });

  test('runs a card once when two requests for it come in one check-in', async () => {
    const reports = async () => (await w.alice.sync()).filter((m) => m.content?.run?.kind !== 'request').map((m) => m.content?.text);
    let jobs = 0;
    const runs = new Runs(w.bot, async () => {
      jobs++;
      return { branch: 'agent/k1' };
    });
    await w.alice.send(w.generalId, { text: 'Run K-1 with Bot', run: await w.runOf() });
    await w.alice.send(w.generalId, { text: 'Run K-1 with Bot again', run: await w.runOf() });
    await Promise.all((await w.bot.sync()).map((m) => runs.handle(m)));
    assert.deepEqual((await reports()).sort(), ['I am on K-1: Pushes with bad keys', 'I could not run K-1: K-1 is already running.', 'I finished K-1 on agent/k1.']);
    assert.equal(jobs, 1);
  });

  test("sends a run's progress, a question's ending and a setup answer as quiet sync messages, and its report of the end as news (K-96, D-139)", async () => {
    const unread = async () => (await w.alice.request<BootstrapDTO>('GET', '/bootstrap')).conversations.find((c) => c.id === w.generalId)!.unread;
    const before = await unread();
    const notes = [
      { text: 'Reading the tests', run: { kind: 'progress' as const, request: 1, note: 'Reading the tests' } },
      { text: 'Allowed.', permit: { kind: 'settled' as const, to: 'q1', outcome: 'allowed' as const } },
      { text: 'My runs load nothing.', setupState: { to: 's1', claudeMd: false, skills: [], choice: { claudeMd: false, skills: [], noAttribution: false }, harnesses: [] } },
    ];
    for (const note of notes) await w.bot.send(w.generalId, note);
    assert.equal(await unread(), before, 'the notes for the pane are not unread');
    await w.bot.send(w.generalId, { text: 'I finished K-1 on agent/k1.', run: { kind: 'done', request: 1, branch: 'agent/k1' } });
    assert.equal(await unread(), before + 1, 'the end of a run is');
    const heard = (await w.alice.sync()).filter((m) => m.senderId === w.bot.id).slice(-4);
    assert.deepEqual(heard.map((m) => m.kind), ['sync', 'sync', 'sync', 'message'], 'the pane still gets all of them');
    assert.deepEqual(heard.map((m) => m.content?.text), [...notes.map((n) => n.text), 'I finished K-1 on agent/k1.']);
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
  });

  test('refuses a second request for the card it runs, however late it comes, runs another card beside it, and runs the card again once it ended (K-51, R-037)', async () => {
    let end!: () => void;
    const gate = new Promise<void>((resolve) => (end = resolve));
    const jobs: string[] = [];
    const runs = new Runs(w.bot, async ({ request }) => {
      jobs.push(request.card);
      await gate;
      throw new Error('Not today.');
    });
    const ask = async (run: RunDTO) => (await w.alice.send(w.generalId, { text: `Run ${run.kind === 'request' ? run.card : ''} with Bot`, run })).id;
    const handle = async () => {
      for (const m of await w.bot.sync()) await runs.handle(m);
    };
    const first = await ask(await w.runOf());
    const handled = Promise.all((await w.bot.sync()).map((m) => runs.handle(m)));
    while (!jobs.length) await sleep(10);
    const twice = await ask(await w.runOf());
    const elsewhere = await ask(await w.runOfK2());
    const beside = Promise.all((await w.bot.sync()).map((m) => runs.handle(m)));
    while (jobs.length < 2) await sleep(10);
    assert.deepEqual(runs.running.map((r) => r.card), ['K-1', 'K-2'], 'both cards run at once');
    end();
    await Promise.all([handled, beside]);
    const again = await ask(await w.runOf());
    await handle();

    const heard = await w.alice.sync();
    const on = (id: number) => heard.filter((m) => m.content?.run?.kind !== 'request' && m.content?.run?.request === id).map((m) => m.content?.text);
    assert.deepEqual(on(first), ['I am on K-1: Pushes with bad keys', 'I could not run K-1: Not today.']);
    assert.deepEqual(on(twice), ['I could not run K-1: K-1 is already running.']);
    assert.deepEqual(on(elsewhere), ['I am on K-2: Sums are off', 'I could not run K-2: Not today.']);
    assert.deepEqual(on(again), ['I am on K-1: Pushes with bad keys', 'I could not run K-1: Not today.']);
    assert.deepEqual(jobs, ['K-1', 'K-2', 'K-1']);
  });

  test('runs a request once, however often the server posts it (K-47)', async () => {
    let jobs = 0;
    const runs = new Runs(w.bot, async () => (jobs++, { branch: 'agent/k1' }));
    await w.alice.send(w.generalId, { text: 'Run K-1 with Bot', run: await w.runOf() });
    const [request] = await w.bot.sync();
    await runs.handle(request!);
    await runs.handle({ ...request!, id: request!.id + 1000 });
    await new Runs(await AgentClient.load(w.botFile), async () => (jobs++, { branch: 'agent/k1' })).handle({ ...request!, id: request!.id + 2000 });
    assert.equal(jobs, 1);
    const reports = (await w.alice.sync()).filter((m) => m.content?.run?.kind !== 'request').map((m) => m.content?.text);
    assert.deepEqual(reports, ['I am on K-1: Pushes with bad keys', 'I finished K-1 on agent/k1.']);
  });

  test('pins the keys its owner checked, so a card a teammate with new keys wrote runs (K-57, D-110)', async () => {
    await fs.writeFile(w.botFile, JSON.stringify({ ...JSON.parse(await fs.readFile(w.botFile, 'utf8')), pins: { [w.alice.id]: await keyFingerprint(w.alice.identity.publicKeys), [w.carol.id]: 'old' } }));
    w.bot = await AgentClient.load(w.botFile);
    await w.bot.sync();
    const pinned = async () => JSON.parse(await fs.readFile(w.botFile, 'utf8')).pins[w.carol.id];
    assert.equal(await pinned(), 'old');
    const written = `${w.cardText}\n\nCarol saw it too.`;
    await w.carol.editSection(w.roadmap, w.cardId, () => ({ text: written, pos: 1 }));
    const runs = new Runs(w.bot, async () => ({ branch: 'agent/k1' }));
    const start = async () => {
      const id = (await w.alice.send(w.generalId, { text: 'Run K-1 with Bot', run: await w.runOf() })).id;
      for (const m of await w.bot.sync()) await runs.handle(m);
      return (await w.alice.sync()).filter((m) => m.content?.run?.kind !== 'request' && m.content?.run?.request === id).map((m) => m.content?.text);
    };
    assert.deepEqual(await start(), ['I could not run K-1: I can’t find that card on the board anymore. Open it again and press Start.']);

    const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: w.bot.id, key: await newChatKey(w.alice, [w.alice.id, w.bot.id], 'direct') })).id;
    const fingerprint = await keyFingerprint(w.carol.identity.publicKeys);
    const trust = (from: AgentClient, chat: number, trusted: { fingerprint?: string; sentAt?: number } = {}) =>
      from.send(chat, { text: 'I checked Carol’s security code.', trust: { user: w.carol.id, fingerprint, sentAt: Date.now(), ...trusted } });
    await w.alice.sync();
    await w.carol.sync();
    await trust(w.carol, w.generalId);
    await trust(w.alice, w.generalId);
    await trust(w.alice, direct, { fingerprint: 'other' });
    await w.bot.sync();
    assert.equal(await pinned(), 'old');

    const sentAt = Date.now() - REQUEST_TTL_MS - 1000;
    const checked = await trust(w.alice, direct, { sentAt });
    await w.bot.sync();
    assert.equal(await pinned(), fingerprint);
    assert.deepEqual(await start(), ['I am on K-1: Pushes with bad keys', 'I finished K-1 on agent/k1.']);

    await fs.writeFile(w.botFile, JSON.stringify({ ...JSON.parse(await fs.readFile(w.botFile, 'utf8')), pins: { [w.alice.id]: await keyFingerprint(w.alice.identity.publicKeys), [w.carol.id]: 'old' } }));
    const older = await trust(w.alice, direct, { sentAt: sentAt - 1 });
    w.bot = await AgentClient.load(w.botFile);
    await w.bot.sync();
    assert.ok(older.id > checked.id);
    assert.equal(await pinned(), 'old');
    await w.alice.editSection(w.roadmap, w.cardId, () => ({ text: w.cardText, pos: 1 }));
    await trust(w.alice, direct);
    await w.bot.sync();
  });

  test("sends a run's images to its owner through the socket, sealed, as photos in the run's thread, and refuses any other file with a line that says why (R-046, R-129)", { timeout: 30_000 }, async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(w.home, 'shots-')));
    const work = path.join(root, 'work');
    await fs.mkdir(work);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const wide = Buffer.from(png);
    wide.writeUInt32BE(LIMITS.photoPixels + 1, 16);
    await fs.writeFile(path.join(work, 'desktop.png'), png);
    await fs.writeFile(path.join(work, 'wide.png'), wide);
    await fs.writeFile(path.join(work, 'photo.png'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]));
    await fs.writeFile(path.join(root, 'outside.png'), png);
    await fs.writeFile(path.join(work, 'huge.png'), png);
    await fs.truncate(path.join(work, 'huge.png'), LIMITS.fileBytes + 1);
    const keys = path.join(root, 'keys');
    const away = path.resolve('/usr/away.png');
    await fs.mkdir(keys);
    await fs.writeFile(path.join(keys, 'secret.png'), png);
    await fs.symlink(away, path.join(work, 'link.png'));
    await fs.symlink(keys, path.join(work, 'link'));
    const secret = 'That folder holds secrets the WebChat plugin keeps from the model.';
    const shots: Array<[string, string]> = [
      ['desktop.png', SHOT.sent],
      [path.join(root, 'outside.png'), SHOT.sent],
      ['photo.png', SHOT.type],
      ['.', SHOT.type],
      ['wide.png', SHOT.size],
      ['huge.png', SHOT.size],
      ['gone.png', SHOT.missing],
      [away, SHOT.outside],
      ['link.png', SHOT.outside],
      [path.join(keys, 'secret.png'), secret],
      ['link/secret.png', secret],
    ];
    const harness = {
      name: 'Claude Code',
      asks: true,
      refusal: async () => undefined,
      offers: () => ({ knobs: ['own'] }),
      found: async () => ({}),
      apply: async () => undefined,
      turn: async (t: Turn) => {
        const replies = [];
        for (const [file] of shots) replies.push(await t.shot!(file, path.parse(file).name));
        return { replies };
      },
    } as unknown as Harness;
    const room = new Room({ version: pkg.version });
    const file = path.join(root, 'k.sock');
    await room.listen(file, {} as Parameters<Room['listen']>[1]);
    const runner = await connectRunner({ file, bench: new LocalBench([harness], undefined, keys), version: pkg.version });
    try {
      const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: w.bot.id, key: await newChatKey(w.alice, [w.alice.id, w.bot.id], 'direct') })).id;
      await w.bot.sync();
      const permits = new Permits(w.bot, () => false);
      const schema = { type: 'object', properties: { replies: { type: 'array' } }, required: ['replies'] };
      const job = { harness: 'Claude Code', cwd: work, session: 'shots', resume: false, message: 'Check the page.', schema, schemas: [schema], setup: { claudeMd: false, skills: [], noAttribution: false } };
      for (const own of [undefined, true] as const) {
        const { answer } = await room.bench.turn({ ...job, ...(own && { own }) }, { signal: new AbortController().signal, permit: () => permits.forTurn({ session: 'shots', chat: direct, thread: { request: 4242 } }) });
        assert.deepEqual((answer as { replies: string[] }).replies, shots.map(([, reply]) => reply), own ? 'own setup' : 'restricted');
      }

      const photos = (await w.alice.sync()).filter((m) => m.senderId === w.bot.id && m.content?.file);
      assert.deepEqual(photos.map((m) => m.content!.text), ['📷 desktop', '📷 outside', '📷 desktop', '📷 outside']);
      const { file: sent, run, text } = photos[0]!.content!;
      assert.deepEqual([run, text, sent!.name, sent!.type, sent!.size, sent!.width, sent!.height], [{ kind: 'note', request: 4242 }, '📷 desktop', 'image.png', 'image/png', png.length, 1, 1]);
      const { url } = await w.alice.request<{ url: string }>('GET', `/files/${sent!.id}`);
      const sealed = new Uint8Array(await (await fetch(new URL(url, w.baseUrl))).arrayBuffer());
      assert.deepEqual(Buffer.from(await decryptFile(sent!, sealed)), png);
      const stored = Buffer.concat(await Promise.all((await fs.readdir(path.join(w.home, 'files'))).map((f) => fs.readFile(path.join(w.home, 'files', f)))));
      assert.ok(!stored.includes(png.subarray(8, 24)), 'the store holds ciphertext');
      const rows = JSON.stringify([await w.instance.sql.query('SELECT * FROM webchat.files'), await w.instance.sql.query('SELECT * FROM webchat.messages WHERE id = $1', [photos[0]!.id])]);
      for (const secret of ['image.png', sent!.key, 'desktop', '\\rIHDR', png.toString('base64', 0, 24)]) assert.ok(!rows.includes(secret), secret);
    } finally {
      runner.close();
      room.close();
    }
  });

  test('stops a run when its owner cancels it, and for nobody else (R-030)', async () => {
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    const runs = new Runs(w.bot, ({ signal }) => {
      started();
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('the owner cancelled the run.'))));
    });
    const id = (await w.alice.send(w.generalId, { text: 'Run K-1 with Bot', run: await w.runOf() })).id;
    const handled = Promise.all((await w.bot.sync()).map((m) => runs.handle(m)));
    await running;
    await w.carol.send(w.generalId, { text: 'Cancel K-1 with Bot', run: { kind: 'cancel', request: id } });
    for (const m of await w.bot.sync()) await runs.handle(m);
    assert.deepEqual(runs.running.map((r) => r.card), ['K-1'], "a teammate's cancel stops nothing");
    await w.alice.send(w.generalId, { text: 'Cancel K-1 with Bot', run: { kind: 'cancel', request: id } });
    for (const m of await w.bot.sync()) await runs.handle(m);
    await handled;
    await w.bot.sync();
    const reports = (await w.alice.sync()).filter((m) => m.senderId === w.bot.id).map((m) => m.content?.text);
    assert.deepEqual(reports, ['I am on K-1: Pushes with bad keys', 'I could not run K-1: the owner cancelled the run.']);
  });

  test('reports each run that a restart cut short as failed (K-46, R-037)', async () => {
    const sent = [
      await w.alice.send(w.generalId, { text: 'Run K-1 with Bot', run: await w.runOf() }),
      await w.alice.send(w.generalId, { text: 'Run K-2 with Bot', run: await w.runOfK2() }),
    ];
    const ids = sent.map((m) => m.id);
    let started = 0;
    const runs = new Runs(w.bot, () => (started++, new Promise(() => {})));
    for (const m of await w.bot.sync()) void runs.handle(m);
    while (started < 2) await sleep(10);
    const saved = async () => JSON.parse(await fs.readFile(w.botFile, 'utf8')).running;
    assert.deepEqual(await saved(), [
      { message: ids[0], conversation: w.generalId, card: 'K-1', clientId: sent[0]!.clientId },
      { message: ids[1], conversation: w.generalId, card: 'K-2', clientId: sent[1]!.clientId },
    ]);

    w.bot = await AgentClient.load(w.botFile);
    assert.deepEqual(await w.bot.sync(), []);
    const restarted = new Runs(w.bot, async () => ({ branch: 'agent/k1' }));
    await restarted.recover();
    assert.deepEqual(await saved(), []);
    await restarted.recover();
    const heard = await w.alice.sync();
    const on = (id: number) => heard.filter((m) => m.content?.run?.kind !== 'request' && m.content?.run?.request === id).map((m) => [m.content?.run?.kind, m.content?.text]);
    assert.deepEqual(on(ids[0]!), [
      ['claimed', 'I am on K-1: Pushes with bad keys'],
      ['failed', 'I could not run K-1: The daemon stopped during the run.'],
    ]);
    assert.deepEqual(on(ids[1]!), [
      ['claimed', 'I am on K-2: Sums are off'],
      ['failed', 'I could not run K-2: The daemon stopped during the run.'],
    ]);
  });

  test('reads the one run that a file from before R-037 kept', async () => {
    const old = path.join(w.home, 'old-account.json');
    const taken = { message: 1, conversation: w.generalId, card: 'K-1' };
    await fs.writeFile(old, JSON.stringify({ ...JSON.parse(await fs.readFile(w.botFile, 'utf8')), running: taken }));
    assert.deepEqual((await AgentClient.load(old)).running, [taken]);
  });

  test("reads Claude Code's final word from its output lines", () => {
    const last = (lines: string[]) => lines.reduce<Final | undefined>((kept, line) => claudeResult(line) ?? kept, undefined);
    assert.deepEqual(last(['not json', '{"type":"system"}', '{"type":"result","result":"Done.","is_error":false,"session_id":"s-1","structured_output":{"reply":"Hi"}}']), {
      text: 'Done.',
      error: false,
      session: 's-1',
      answer: { reply: 'Hi' },
    });
  });

  test("reads a session's steps from Claude Code's output lines, a command with its output (R-072)", () => {
    const open = new Map();
    const line = (type: string, content: unknown[]) => JSON.stringify({ type, message: { content } });
    const steps = [
      line('assistant', [{ type: 'text', text: 'Let me look.\nThen test.' }, { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/w/sum.js', old_string: 'a - b', new_string: 'a + b' } }]),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] }, tool_use_result: { structuredPatch: [{ oldStart: 3, oldLines: 2, newStart: 3, newLines: 2, lines: [' sum(a, b) {', '-  return a - b;', '+  return a + b;'] }] } }),
      line('assistant', [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }]),
      line('user', [{ type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'ok' }] }]),
      line('user', [{ type: 'tool_result', tool_use_id: 'unknown', content: 'ignored' }]),
      line('assistant', [{ type: 'tool_use', id: 't3', name: 'AskUserQuestion', input: { questions: [] } }]),
      line('assistant', [{ type: 'tool_use', id: 't4', name: 'StructuredOutput', input: { reply: 'Done.' } }]),
      'not json',
    ].flatMap((l) => claudeEvents(l, '/w', open, 1));
    assert.deepEqual(steps, [
      { kind: 'text', title: 'Let me look.', detail: 'Let me look.\nThen test.', at: 1 },
      { kind: 'edit', title: 'sum.js', detail: '@@ -3,2 +3,2 @@\n sum(a, b) {\n-  return a - b;\n+  return a + b;', at: 1 },
      { kind: 'command', title: 'npm test', label: 'Run the tests', detail: 'ok', at: 1 },
    ]);
    assert.equal(open.size, 0, 'the edit and the command left the open list with their results');
    const answered = [
      line('assistant', [{ type: 'text', text: 'Let me look.' }]),
      line('assistant', [{ type: 'tool_use', id: 't5', name: 'Read', input: { file_path: '/w/sum.js' } }]),
      line('assistant', [{ type: 'text', text: 'It adds `a` and `b`.' }]),
      line('assistant', [{ type: 'tool_use', id: 't6', name: 'StructuredOutput', input: { reply: 'It adds `a` and `b`.' } }]),
    ].flatMap((l) => claudeEvents(l, '/w', open, 1));
    assert.deepEqual(answered, [
      { kind: 'text', title: 'Let me look.', detail: 'Let me look.', at: 1 },
      { kind: 'read', title: 'sum.js', at: 1 },
    ]);
    assert.equal(open.size, 0, 'the answer dropped the words it follows');
    const enforced = [
      line('assistant', [{ type: 'text', text: 'It adds `a` and `b`.' }]),
      JSON.stringify({ type: 'user', message: { content: '[structured-output-enforce] You MUST call the StructuredOutput tool.' } }),
      line('assistant', [{ type: 'thinking', thinking: 'Call the tool.' }]),
      line('assistant', [{ type: 'tool_use', id: 't10', name: 'StructuredOutput', input: { reply: 'It adds `a` and `b`.' } }]),
    ].flatMap((l) => claudeEvents(l, '/w', open, 1));
    assert.deepEqual(enforced, [{ kind: 'thinking', title: 'Call the tool.', detail: 'Call the tool.', at: 1 }], 'words Claude Code made into the answer show once (K-160)');
    const slow = [
      line('assistant', [{ type: 'tool_use', id: 't11', name: 'Bash', input: { command: 'npm test' } }]),
      JSON.stringify({ type: 'system', subtype: 'task_notification', task_id: 'b2', tool_use_id: 't11', status: 'completed', output_file: '', summary: 'npm test' }),
      line('user', [{ type: 'tool_result', tool_use_id: 't11', content: 'ok' }]),
    ].flatMap((l) => claudeEvents(l, '/w', open, 1));
    assert.deepEqual(slow, [{ kind: 'command', title: 'npm test', detail: 'ok', at: 1 }], 'a command that runs for seconds also ends as a task, and shows once');
    const skill = line('assistant', [{ type: 'tool_use', id: 't7', name: 'Skill', input: { skill: 'hzxon-prompting' } }]);
    assert.deepEqual(claudeEvents(skill, '/w', open, 1), [{ kind: 'tool', title: 'Skill hzxon-prompting', at: 1 }]);
    const edit = line('assistant', [{ type: 'tool_use', id: 't8', name: 'Edit', input: { file_path: '/w/sum.js', old_string: 'a\nb', new_string: 'c' } }]);
    assert.deepEqual(claudeEvents(edit, '/w', open, 1), [], 'an edit waits for the hunks Claude Code reports after it');
    const refused = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't8', is_error: true, content: 'String not found' }] }, tool_use_result: 'Error: String not found' });
    assert.deepEqual(claudeEvents(refused, '/w', open, 1), [{ kind: 'edit', title: 'sum.js', detail: '- a\n- b\n+ c', at: 1 }], 'with no hunks it shows the texts it was given');
    const mcp = line('assistant', [{ type: 'tool_use', id: 't9', name: 'mcp__browser__click', input: { ref: 'ref_3', keys: ['shift'] } }]);
    assert.deepEqual(claudeEvents(mcp, '/w', open, 1), [{ kind: 'tool', title: 'click (browser)', detail: 'ref: ref_3\nkeys: ["shift"]', at: 1 }]);
    const todo = line('assistant', [{ type: 'tool_use', id: 't3', name: 'TodoWrite', input: { todos: [{ content: 'Read', status: 'completed' }, { content: 'Fix', status: 'in_progress' }, { content: 'Test', status: 'pending' }] } }]);
    assert.deepEqual(claudeEvents(todo, '/w', open, 1), [{ kind: 'plan', title: 'Plan', detail: '[x] Read\n[~] Fix\n[ ] Test', at: 1 }]);
  });

  test("shows what a subagent does, and never its words, thinking or context as the session's own", () => {
    const open = new Map();
    const line = (type: string, content: object, parent: string | null = 'toolu_agent') => JSON.stringify({ type, message: { content: [content], usage: { input_tokens: 5 } }, parent_tool_use_id: parent });
    const lines = [
      line('assistant', { type: 'text', text: 'It adds.' }, null),
      line('assistant', { type: 'thinking', thinking: 'The user wants me to test.' }),
      line('assistant', { type: 'text', text: 'Testing now.' }),
      line('assistant', { type: 'tool_use', id: 's1', name: 'Bash', input: { command: 'npm test' } }),
      line('user', { type: 'tool_result', tool_use_id: 's1', content: 'ok' }),
      line('assistant', { type: 'tool_use', id: 'a1', name: 'StructuredOutput', input: { reply: 'It adds.' } }, null),
    ];
    assert.deepEqual(lines.flatMap((l) => claudeEvents(l, '/w', open, 1)), [{ kind: 'command', title: 'npm test', detail: 'ok', at: 1 }], "the answer still drops the session's own words it follows");
    assert.deepEqual(lines.map((l) => claudeAbout(l)?.context), [5, undefined, undefined, undefined, undefined, 5]);
  });

  test('reads background commands, Monitors, their ends and the tasks still running from Claude Code 2.1.353 (R-123)', () => {
    const open = new Map();
    const line = (type: string, content: unknown[]) => JSON.stringify({ type, message: { content } });
    const steps = [
      line('assistant', [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'npm test', description: 'Run the tests', run_in_background: true } }]),
      line('user', [{ type: 'tool_result', tool_use_id: 'b1', content: 'Command running in background with ID: bu87m3f3m. Output is being written to: /private/tmp/x/tasks/bu87m3f3m.output.' }]),
      line('assistant', [{ type: 'tool_use', id: 'm1', name: 'Monitor', input: { description: 'PR #12 checks', timeout_ms: 60000, command: 'gh pr checks 12 --watch' } }]),
      JSON.stringify({ type: 'system', subtype: 'task_notification', task_id: 'bu87m3f3m', status: 'completed', output_file: '/private/tmp/x', summary: 'Background command "Run the tests" completed (exit code 0)', duration_ms: 8033 }),
      JSON.stringify({ type: 'system', subtype: 'task_notification', task_id: 'h1', status: 'completed', output_file: '/private/tmp/y', summary: 'Housekeeping', skip_transcript: true }),
    ].flatMap((l) => claudeEvents(l, '/w', open, 1));
    assert.deepEqual(steps, [
      { kind: 'task', title: 'npm test', label: 'Run the tests', detail: 'Running in the background', at: 1 },
      { kind: 'task', title: 'gh pr checks 12 --watch', label: 'PR #12 checks', detail: 'Watching in the background', at: 1 },
      { kind: 'task', title: 'Background command "Run the tests" completed (exit code 0)', at: 1 },
    ], 'one line each, with no temporary path, and no line for a task Claude Code keeps out of its transcript');
    const tasks = (list: object[]) => claudeAbout(JSON.stringify({ type: 'system', subtype: 'background_tasks_changed', tasks: list }));
    assert.deepEqual(tasks([{ task_id: 'b', task_type: 'local_bash', description: 'Run the tests' }, { task_id: 'w', task_type: 'local_bash', description: 'Watch the files', ambient: true }]), { tasks: ['Run the tests'] }, 'a task that is not activity is left out');
    assert.deepEqual(tasks([]), { tasks: [] }, 'an empty list says none runs');
    const result = { type: 'result', subtype: 'success', is_error: false, result: '', structured_output: { reply: 'Done.' } };
    assert.equal(claudeResult(JSON.stringify(result))?.unprompted, undefined, "the owner's turn");
    assert.equal(claudeResult(JSON.stringify({ ...result, origin: { kind: 'task-notification', producer: 'session-task' } }))?.unprompted, true, 'a turn Claude Code started on its own');
  });

  test("lists a terminal's Claude Code sessions in a folder, newest first, by their first prompt, and none that WebChat started (R-072, R-36)", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'claude-sessions-'));
    const [older, newer] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
    const lines = (...entries: object[]) => entries.map((e) => JSON.stringify(e)).join('\n');
    const cli = { entrypoint: 'cli' };
    await fs.writeFile(path.join(dir, `${older}.jsonl`), lines({ type: 'user', isMeta: true, message: { content: 'Caveat' }, ...cli }, { type: 'user', message: { content: [{ type: 'text', text: 'Fix the sums\nin sum.js' }] }, ...cli }));
    // A session that WebChat went on with stays the terminal's.
    await fs.writeFile(path.join(dir, `${newer}.jsonl`), lines({ type: 'user', message: { content: '<command-name>/clear</command-name>' }, ...cli }, { type: 'user', message: { content: 'Plan the CSV export' }, ...cli }, { type: 'user', message: { content: 'Your owner replies' }, entrypoint: 'sdk-cli' }));
    await fs.writeFile(path.join(dir, 'notes.txt'), 'not a session');
    await fs.utimes(path.join(dir, `${older}.jsonl`), new Date(1000), new Date(1000));
    await fs.utimes(path.join(dir, `${newer}.jsonl`), new Date(2000), new Date(2000));
    for (let i = 0; i < 12; i++) await fs.writeFile(path.join(dir, `33333333-3333-4333-8333-${String(i).padStart(12, '0')}.jsonl`), lines({ type: 'user', message: { content: 'What does sum.js do?' }, entrypoint: 'sdk-cli' }));
    assert.deepEqual((await claudeSessions(dir)).map((s) => [s.id, s.title]), [[newer, 'Plan the CSV export'], [older, 'Fix the sums']], 'twelve newer sessions of WebChat take none of the ten places');
    assert.deepEqual((await claudeSessions(dir, 1)).map((s) => s.id), [newer]);
    assert.deepEqual(await claudeSessions(path.join(dir, 'missing')), []);
  });

  test('tells a compaction from the line Claude Code writes for it, and from no other (K-122)', () => {
    const mark = { type: 'system', subtype: 'compact_boundary', session_id: 's', compact_metadata: { trigger: 'auto', pre_tokens: 900000 } };
    assert.equal(claudeCompacted(JSON.stringify(mark)), true);
    assert.equal(claudeCompacted(JSON.stringify({ ...mark, compact_metadata: { trigger: 'manual', pre_tokens: 1 } })), true, 'a manual one too');
    assert.equal(claudeCompacted(JSON.stringify({ type: 'system', subtype: 'status', status: 'compacting' })), false, 'the status line comes before the boundary, and may be followed by none');
    assert.equal(claudeCompacted(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'a "compact_boundary" line' }] } })), false, 'words about it are no mark');
    assert.equal(claudeCompacted('not json "compact_boundary"'), false);
  });

  test('reads what a Claude Code session runs with: its start line, the context of each answer, and its limits (R-072)', () => {
    const init = JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-x', permissionMode: 'acceptEdits', plugins: [{ name: 'a' }, { name: 'b' }], skills: ['s'], mcp_servers: [{ name: 'github', status: 'connected' }] });
    assert.deepEqual(claudeAbout(init), { model: 'claude-x', mode: 'Accept edits', plugins: 2, skills: 1, mcp: ['github'], commands: ['s'] }, 'its skills are commands the box offers too');
    const answer = JSON.stringify({ type: 'assistant', message: { content: [], usage: { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 20000, output_tokens: 5 } } });
    assert.deepEqual(claudeAbout(answer), { context: 21010 });
    const limit = JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 0.29, resetsAt: 1796324400, status: 'allowed' }, seven_day: { utilization: 0.674, status: 'allowed' }, seven_day_overage_included: { utilization: 0.69, resetsAt: 1796626800 } } } });
    assert.deepEqual(claudeAbout(limit), { limits: { session: 29, week: 67, fable: 69 }, ends: { session: 1796324400, fable: 1796626800 } }, 'the share of each limit used, as a percentage, and when each window ends');
    const noted: string[] = [];
    const error = mock.method(console, 'error', (line: string) => noted.push(line));
    try {
      assert.equal(claudeAbout(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } })), undefined);
      assert.equal(claudeAbout(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } })), undefined);
      assert.equal(claudeAbout(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five: { utilization: 0.5 } } } })), undefined);
    } finally {
      error.mock.restore();
    }
    assert.equal(noted.length, 2, 'a line with no usable window is logged once for each shape of its windows');
    assert.match(noted[0]!, /K-101/);
    assert.match(noted[1]!, /windows: five\b/);
    const result = JSON.stringify({ type: 'result', modelUsage: { 'claude-haiku-5-5': { contextWindow: 200000 }, 'claude-opus-5-5': { contextWindow: 1000000 } } });
    assert.deepEqual(claudeAbout(result), { window: 1000000 });
    assert.deepEqual(claudeAbout(result, 'claude-haiku-5-5'), { window: 200000 }, "the session's own model, not a helper's with more room");
    assert.equal(claudeAbout(JSON.stringify({ type: 'result', result: 'Done.' })), undefined);
    assert.deepEqual(readAbout({ limits: { session: 29, week: 101 } }), { limits: { session: 29 } }, 'a share past 100 is dropped');
    assert.deepEqual(readAbout({ limits: { fable: 69 }, ends: { session: 1796324400, week: -1, fable: 'soon' }, window: 1000000 }), { limits: { fable: 69 }, ends: { session: 1796324400 }, window: 1000000 });
    assert.equal(claudeAbout('{"type":"user"}'), undefined);
  });

  test('starts again from its file, and signs in again when its session ends', async () => {
    const again = await AgentClient.load(w.botFile);
    assert.equal(again.id, w.bot.id);
    await w.alice.send(w.generalId, { text: 'Still there?' });
    assert.deepEqual((await again.sync()).map((m) => m.content?.text), ['Still there?']);

    await again.api.request('POST', '/auth/logout');
    await w.alice.send(w.generalId, { text: 'And now?' });
    assert.deepEqual((await again.sync()).map((m) => m.content?.text), ['And now?']);
    const file = JSON.parse(await fs.readFile(w.botFile, 'utf8')) as { cookie: string };
    assert.equal(file.cookie, again.api.cookie, 'the new session is on disk');
  });
}
