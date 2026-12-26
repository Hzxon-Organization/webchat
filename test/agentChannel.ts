import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { AgentClient } from '../agent/client.ts';
import type { Harness } from '../agent/harness.ts';
import { Plugin } from '../agent/plugin.ts';
import { Room } from '../agent/room.ts';
import { Channel } from '../desktop/channel.ts';
import { newPairingCode, permitHash, readLive, readMessage } from '../shared/e2ee.ts';
import type { CreateProjectResponse, MessageDTO, PermitDTO } from '../shared/types.ts';
import { approve, KDF_ROUNDS, newChatKey, PASSWORD, waitFor, type World } from './agentHelpers.ts';

export default function channelTests(w: World) {
  test('a message the page hands over through the app starts its turn at once and runs once, is refused as the server’s copy would be, and the agent’s messages, steps and text come straight back (R-077, R-080)', { timeout: 60_000 }, async () => {
    const owner = await AgentClient.signUp(path.join(w.home, 'gina.json'), { server: w.baseUrl, username: 'gina', password: PASSWORD, kdfIterations: KDF_ROUNDS }, 'Gina', 'friends-only');
    const dataDir = path.join(w.home, 'paged', 'laptop');
    const turns: string[] = [];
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
    const direct = (await owner.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(owner, [owner.id, agent.id], 'direct') })).id;
    const project = (await owner.request<CreateProjectResponse>('POST', '/projects', { name: 'Paged', memberIds: [agent.id], key: await newChatKey(owner, [owner.id, agent.id]) })).project.id;
    await owner.sync();
    const client = plugin.client!;
    const sync = client.sync.bind(client);
    let checkIns = 0;
    client.sync = async () => {
      const got = await sync();
      checkIns++;
      return got;
    };
    (client as unknown as { listen: () => Promise<void> }).listen = async () => undefined;
    const serving = plugin.loop().catch(() => undefined);
    await waitFor('it checked in', () => checkIns === 2);

    const heard: Array<{ method: string; params: unknown }> = [];
    const channel = new Channel({ socket: () => file, heard: (method, params) => heard.push({ method, params }), retryMs: 50 });
    channel.open();
    const asks = (sentAt = Date.now()) => ({ kind: 'prompt' as const, sentAt, project, events: true as const });
    const handOver = async (message: MessageDTO) => {
      channel.deliver(message);
      await sleep(300);
    };
    try {
      await waitFor('the page is connected', () => room.paged);
      const sent = await owner.send(direct, { text: 'What does sum.js do?', prompt: asks() });
      channel.deliver(sent);
      await waitFor('the turn starts', () => turns.length === 1);
      assert.equal(checkIns, 2, 'with no check-in');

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

      const copies = await sync();
      assert.equal(copies.some((m) => m.clientId === sent.clientId), false);
      for (const m of copies) plugin.handle(m);
      await handOver(sent);
      await handOver({ ...sent, id: sent.id + 1000 });
      await handOver({ ...sent, clientId: 'forged' });
      await handOver({ ...sent, envelope: null, body: 'Plain' });
      assert.equal(turns.length, 1);

      const late = await owner.send(direct, { text: 'Old', prompt: asks(Date.now() - 11 * 60_000) });
      await handOver(late);
      assert.equal(turns.length, 1);
      await waitFor('it says why', () => answer().some((m) => m.clientId !== null && m.id > late.id));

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
      await waitFor('the turn ends', async () => (await plugin.working()).length === 0);
      await plugin.goToSleep();
      await serving;
      room.close();
    }
  });

  test('the agent tells the desktop channel when it is busy, drops busy while waiting on the owner for a permission, and keeps updater working() intact (R-41, D-289)', { timeout: 60_000 }, async () => {
    const owner = await AgentClient.signUp(path.join(w.home, 'r41-owner.json'), { server: w.baseUrl, username: 'r41owner', password: PASSWORD, kdfIterations: KDF_ROUNDS }, 'R41 Owner', 'friends-only');
    const dataDir = path.join(w.home, 'r41-awake', 'laptop');
    let finishTurn!: () => void;
    const hold = new Promise<void>((resolve) => (finishTurn = resolve));
    const fake = {
      name: 'Fake',
      asks: true,
      refusal: async () => undefined,
      offers: () => ({ knobs: [] }),
      found: async () => ({ path: '/fake' }),
      apply: async () => undefined,
      async turn(t) {
        const reply = await t.ask!({ tool: 'Bash', kind: 'execute', paths: [], detail: 'echo hi' });
        await hold;
        return { reply: reply.allow ? 'Allowed.' : 'Denied.' };
      },
    } as Harness;
    const room = new Room({ version: '1' });
    const file = path.join(w.home, 'r41-awake.sock');
    const code = newPairingCode();
    const plugin = new Plugin({ harnesses: [fake], cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}`, pages: room });
    await room.listen(file, plugin);
    const starting = plugin.start();
    const agent = await approve(owner, code, 'AwakeAgent');
    assert.equal(await starting, true);
    await owner.sync();
    const direct = (await owner.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(owner, [owner.id, agent.id], 'direct') })).id;
    await owner.sync();
    const client = plugin.client!;
    (client as unknown as { listen: () => Promise<void> }).listen = async () => undefined;
    const serving = plugin.loop().catch(() => undefined);

    const busyStates: boolean[] = [];
    const channel = new Channel({
      socket: () => file,
      heard: (method, params) => {
        if (method === 'busy') busyStates.push((params as { busy?: unknown } | undefined)?.busy === true);
      },
      retryMs: 50,
    });
    channel.open();
    try {
      await waitFor('page connects', () => room.paged);
      const sent = await owner.send(direct, { text: 'Run echo hi', prompt: { kind: 'prompt', sentAt: Date.now(), asks: true } });
      channel.deliver(sent);

      await waitFor('agent becomes busy then pauses while waiting on permission', () => busyStates.length >= 2 && busyStates[0] === true && busyStates[1] === false);
      assert.ok((await plugin.working()).length > 0, 'updater busy still counts a turn waiting on permission');

      const messages = await owner.sync();
      const question = messages.find((m) => m.content?.permit?.kind === 'question');
      assert.ok(question && question.clientId, 'permission question was sent');
      const permit = question.content!.permit as Extract<PermitDTO, { kind: 'question' }>;
      const answer = await owner.send(direct, {
        text: 'Allowed',
        permit: { kind: 'answer', to: question.clientId, decision: 'once', seen: await permitHash(permit), sentAt: Date.now() },
      });
      channel.deliver(answer);

      await waitFor('agent becomes busy again after owner answers', () => busyStates.length >= 3 && busyStates[2] === true);
      finishTurn();
      await waitFor('agent clears busy when turn ends', () => busyStates.length >= 4 && busyStates[3] === false);
    } finally {
      finishTurn();
      channel.close();
      await waitFor('turn ends', async () => (await plugin.working()).length === 0);
      await plugin.goToSleep();
      await serving;
      room.close();
    }
  });
}
