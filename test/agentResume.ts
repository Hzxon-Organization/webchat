import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { claudeHarness } from '../agent/claude.ts';
import type { OpenedMessage } from '../agent/client.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock } from '../agent/pluginFiles.ts';
import { newPairingCode } from '../shared/e2ee.ts';
import { resumesLater, type PromptDTO } from '../shared/types.ts';
import { approve, newChatKey, setEnv, waitFor, type World } from './agentHelpers.ts';
import { FAKE_CLAUDE, logLines } from './fakes.ts';

const clientAgents = '../client/src/agents.ts';
const { limitResets, startsAt, threadsOf } = await import(clientAgents);

export default (w: World) => {
  test('a chat whose limit is used up offers its reset, and goes on at the time its owner signs, also after a restart (R-44)', { timeout: 60_000 }, async () => {
    const dataDir = path.join(w.home, 'resume');
    const [program, log, file] = ['claude', 'claude.log', 'laptop/conversations.json'].map((name) => path.join(dataDir, name)) as [string, string, string];
    await fs.mkdir(dataDir);
    await fs.writeFile(program, FAKE_CLAUDE, { mode: 0o755 });
    const reset = Math.floor(Date.now() / 1000) + 3 * 24 * 60 * 60;
    const windows = { five_hour: { utilization: 0.4, resetsAt: reset - 1000 }, seven_day: { utilization: 1, resetsAt: reset } };
    const restore = setEnv({ FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_COMMIT: '0', FAKE_CLAUDE_ANSWER: JSON.stringify({ reply: 'It adds.' }), FAKE_CLAUDE_LIMIT: JSON.stringify(windows) });
    const harnesses: ReturnType<typeof claudeHarness>[] = [];
    type Inside = { updateLevel: () => Promise<void>; runSchedules: () => Promise<void> };
    const open = async (code?: string) => {
      const harness = claudeHarness(program, dataDir);
      harnesses.push(harness);
      const plugin = new Plugin({ harnesses: [harness], cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: code ? `${w.baseUrl}#${code}` : '' });
      const starting = plugin.start();
      const agent = code && (await approve(w.alice, code, 'Resumed'));
      assert.equal(await starting, true);
      return { plugin, inside: plugin as unknown as Inside, agent: agent as { id: number } };
    };
    try {
      let { plugin, inside, agent } = await open(newPairingCode());
      await inside.updateLevel();
      assert.ok(resumesLater(plugin.client!.protocol), 'its check-in says that it keeps a message for later');
      await w.alice.sync();
      const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.alice, [w.alice.id, agent.id], 'direct') })).id;
      await w.alice.sync();
      await plugin.client!.sync();
      const chat: OpenedMessage[] = [];
      const tell = async (text: string, prompt: object) => {
        const sent = { ...prompt, sentAt: Date.now() } as PromptDTO;
        chat.push({ ...(await w.alice.send(direct, { text, prompt: sent })), content: { text, prompt: sent }, security: 'encrypted' } as OpenedMessage);
        for (const m of await plugin.client!.sync()) void plugin.handle(m);
        return chat.at(-1)!.clientId!;
      };
      const thread = async () => {
        chat.push(...(await w.alice.sync()).filter((m) => m.senderId === agent.id));
        return threadsOf(chat.map((m) => ({ ...m, ...m.content })), w.alice.id, agent.id)[0];
      };
      const inputs = async () => (await logLines<{ input: string }>(log)).map((l) => l.input);

      const to = await tell('Fix the sums', { kind: 'prompt', events: true });
      await waitFor('the turn fails', async () => (await thread()).state === 'failed');
      assert.equal(limitResets(await thread()), reset * 1000);

      const startAt = Date.now() + 2000;
      await tell('Continue where you stopped.', { kind: 'reply', to, startAt });
      await waitFor('it is saved', async () => (await fs.readFile(file, 'utf8')).includes('"waits"'));
      freeLock(path.join(dataDir, 'watch.lock'));
      ({ plugin, inside } = await open());
      await plugin.client!.sync();
      setEnv({ FAKE_CLAUDE_LIMIT: '' });
      assert.deepEqual([(await thread()).state, startsAt(await thread())], ['later', startAt]);
      let early = 0;
      await waitFor('its turn runs', async () => {
        const before = Date.now();
        await inside.runSchedules();
        const ran = (await inputs()).length > 1;
        if (!ran && before < startAt) early++;
        return ran;
      });
      assert.ok(Date.now() >= startAt && early > 0);
      await waitFor('it answers', async () => (await thread()).state === 'answered');
      await inside.runSchedules();
      const ran = await inputs();
      assert.equal(ran.length, 2);
      assert.match(ran[1]!, /Fix the sums\n\nContinue where you stopped\./);
    } finally {
      restore();
      for (const harness of harnesses) await harness.end?.();
      freeLock(path.join(dataDir, 'watch.lock'));
    }
  });
};
