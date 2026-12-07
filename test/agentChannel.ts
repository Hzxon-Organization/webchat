// The desktop app's local channel (R-077, R-080): the page hands the agent its stored messages
// through the app, and the agent's messages, steps and text come straight back, with the server
// still the whole road for everything that is stored.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { AgentClient } from '../agent/client.ts';
import type { Harness } from '../agent/harness.ts';
import { Plugin } from '../agent/plugin.ts';
import { Room } from '../agent/room.ts';
import { Channel } from '../desktop/channel.ts';
import { newPairingCode, readLive, readMessage } from '../shared/e2ee.ts';
import type { CreateProjectResponse, MessageDTO } from '../shared/types.ts';
import { approve, KDF_ROUNDS, newChatKey, PASSWORD, waitFor, type World } from './agentHelpers.ts';

export default function channelTests(w: World) {
  test('a message the page hands over through the app starts its turn at once and runs once, is refused as the server’s copy would be, and the agent’s messages, steps and text come straight back (R-077, R-080)', { timeout: 60_000 }, async () => {
    const owner = await AgentClient.signUp(path.join(w.home, 'gina.json'), { server: w.baseUrl, username: 'gina', password: PASSWORD, kdfIterations: KDF_ROUNDS }, 'Gina', 'friends-only');
    const dataDir = path.join(w.home, 'paged', 'laptop');
    const turns: string[] = [];
    // A harness that reads a file and writes its answer in two goes, as a streaming one does.
    const fake = {
      name: 'Fake',
      asks: false,
      refusal: async () => undefined,
      offers: () => ({ knobs: [] }),
      found: async () => ({ path: '/fake' }),
      apply: async () => undefined,
      async turn(t) {
        turns.push(t.message);
        t.text?.('Sum adds, I think', true);
        t.events?.({ kind: 'read', title: 'sum.js', at: Date.now() });
        t.text?.('It a');
        t.text?.('It adds.');
        return { reply: 'It adds.' };
      },
    } as Harness;
    const room = new Room({ version: '1' });
    const file = path.join(w.home, 'paged.sock');
    const code = newPairingCode();
    const plugin = new Plugin({ harnesses: [fake], cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}`, pages: room });
    await room.listen(file, plugin);
    const starting = plugin.start();
    const agent = await approve(owner, code, 'Paged');
    assert.equal(await starting, true);
    await owner.sync();
    const direct = (await owner.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(owner, [owner.id, agent.id]) })).id;
    const project = (await owner.request<CreateProjectResponse>('POST', '/projects', { name: 'Paged', memberIds: [agent.id], key: await newChatKey(owner, [owner.id, agent.id]) })).project.id;
    await owner.sync();
    // Counts the agent's check-ins, so a turn that starts without one shows.
    const client = plugin.client!;
    const sync = client.sync.bind(client);
    let checkIns = 0;
    client.sync = async () => {
      const got = await sync();
      checkIns++;
      return got;
    };
    // The ring stream is down, so a check-in is the only road the server has: a ring would make one
    // as soon as the owner's message lands, and the test could no longer tell the channel's road apart.
    const fetched = globalThis.fetch;
    globalThis.fetch = async (input, init) => (String(input).endsWith('/api/events') ? new Response(null, { status: 404 }) : fetched(input, init));
    const serving = plugin.loop().catch(() => undefined);
    // Its first check-in and the watch's, then nothing for 15 seconds.
    await waitFor('it checked in', () => checkIns === 2);

    // The app's end of the channel, as desktop/main.ts holds it.
    const heard: Array<{ method: string; params: unknown }> = [];
    const channel = new Channel({ socket: () => file, heard: (method, params) => heard.push({ method, params }), retryMs: 50 });
    channel.open();
    const asks = (sentAt = Date.now()) => ({ kind: 'prompt' as const, sentAt, project, events: true as const });
    const handOver = async (message: MessageDTO) => {
      channel.deliver(message);
      // The socket is quick; a turn would start within this.
      await sleep(300);
    };
    try {
      await waitFor('the page is connected', () => room.paged);
      const sent = await owner.send(direct, { text: 'What does sum.js do?', prompt: asks() });
      channel.deliver(sent);
      await waitFor('the turn starts', () => turns.length === 1);
      assert.equal(checkIns, 2, 'with no check-in');

      // The agent's messages come back as the server stored them, and its steps and text as they happen.
      const answer = () => heard.flatMap(({ method, params }) => (method === 'message' ? [readMessage((params as { message: unknown }).message)!] : []));
      await waitFor('the answer comes through the app', () => answer().length >= 2);
      const live = heard.filter((h) => h.method === 'live').map((h) => readLive(h.params));
      assert.deepEqual(live.map((l) => [l?.chat, l?.to, l?.events?.[0]?.title, l?.text, l?.thinking]), [
        [direct, sent.clientId, undefined, 'Sum adds, I think', true],
        [direct, sent.clientId, 'sum.js', undefined, undefined],
        [direct, sent.clientId, undefined, 'It a', undefined],
        [direct, sent.clientId, undefined, 'It adds.', undefined],
      ]);
      const stored = (await owner.sync()).filter((m) => m.senderId === agent.id);
      assert.deepEqual(
        answer().map((m) => m.id),
        stored.map((m) => m.id),
        'the same messages, by the ids the server gave them, so the page counts each once',
      );
      assert.deepEqual(stored.map((m) => [m.content?.prompt?.kind, m.content?.text]), [
        ['events', 'One step of the session'],
        ['answer', 'It adds.'],
      ]);
      assert.ok(!stored.some((m) => JSON.stringify(m.content).includes('It a"')), 'the text it wrote on the way never reached the server');
      assert.ok(!stored.some((m) => JSON.stringify(m.content).includes('I think')), 'nor its reasoning');

      // The check-in copy is a copy, and comes to nothing.
      const copies = await sync();
      assert.equal(copies.some((m) => m.clientId === sent.clientId), false);
      for (const m of copies) plugin.handle(m);
      // The same message again, and under an id the server never gave it, runs nothing.
      await handOver(sent);
      await handOver({ ...sent, id: sent.id + 1000 });
      // A client id the owner did not sign, and a message with no seal.
      await handOver({ ...sent, clientId: 'forged' });
      await handOver({ ...sent, envelope: null, body: 'Plain' });
      assert.equal(turns.length, 1);

      // A prompt signed 11 minutes ago is refused as it is from the server, and says so.
      const late = await owner.send(direct, { text: 'Old', prompt: asks(Date.now() - 11 * 60_000) });
      await handOver(late);
      assert.equal(turns.length, 1);
      await waitFor('it says why', () => answer().some((m) => m.clientId !== null && m.id > late.id));

      // With no channel, the server is the whole road: the turn waits for a check-in.
      channel.close();
      await waitFor('the page is gone', () => !room.paged);
      await owner.send(direct, { text: 'And now?', prompt: asks() });
      await sleep(300);
      assert.equal(turns.length, 1);
      for (const m of await sync()) plugin.handle(m);
      await waitFor('the check-in runs it', () => turns.length === 2);
      assert.equal(checkIns, 2);
    } finally {
      channel.close();
      // A turn or a loop left running writes into the home the suite's after hook removes. Sleep
      // ends the loop at once only when nothing runs.
      await waitFor('the turn ends', async () => (await plugin.working()).length === 0);
      await plugin.goToSleep();
      await serving;
      globalThis.fetch = fetched;
      room.close();
    }
  });
}
