import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import type { OpenedMessage } from '../agent/client.ts';
import { codexHarness } from '../agent/codex.ts';
import { Plugin } from '../agent/plugin.ts';
import { newPairingCode } from '../shared/e2ee.ts';
import { steersTurns, type PromptDTO } from '../shared/types.ts';
import { approve, newChatKey, setEnv, waitFor, type World } from './agentHelpers.ts';
import { FAKE_CODEX, logLines } from './fakes.ts';

export default (w: World) => {
  test('gives a queued message to the turn that runs when its owner says so, and answers it next when that turn just ended (R-50)', { timeout: 60_000 }, async () => {
    const dir = path.join(w.home, 'steer');
    const [program, log, go] = ['codex', 'codex.log', 'go'].map((name) => path.join(dir, name)) as [string, string, string];
    await fs.mkdir(dir);
    await fs.writeFile(program, FAKE_CODEX, { mode: 0o755 });
    const restore = setEnv({ FAKE_CODEX_LOG: log, FAKE_CODEX_HOLD: go, FAKE_CODEX_STEER: '', CODEX_HOME: path.join(dir, 'home') });
    const dataDir = path.join(dir, 'laptop');
    const codex = codexHarness(program, dataDir);
    const code = newPairingCode();
    const plugin = new Plugin({ harnesses: [codex], cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}` });
    try {
      const starting = plugin.start();
      const agent = await approve(w.alice, code, 'Steered');
      assert.equal(await starting, true);
      await (plugin as unknown as { updateLevel: () => Promise<void> }).updateLevel();
      assert.ok(steersTurns(plugin.client!.protocol), 'its check-in says that a turn of it takes a message');
      await w.alice.sync();
      const direct = (await w.alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(w.alice, [w.alice.id, agent.id], 'direct') })).id;
      await w.alice.sync();
      await plugin.client!.sync();
      const tell = async (text: string, prompt: object) => {
        const { clientId } = await w.alice.send(direct, { text, prompt: { ...prompt, sentAt: Date.now() } as PromptDTO });
        for (const m of await plugin.client!.sync()) void plugin.handle(m);
        return clientId!;
      };
      const heard: OpenedMessage[] = [];
      const said = async () => {
        heard.push(...(await w.alice.sync()).filter((m) => m.senderId === agent.id));
        return heard.flatMap(({ content }): { step?: string; took?: string; answer?: string; queue?: string[] }[] => {
          const prompt = content?.prompt;
          if (prompt?.kind === 'events') return prompt.took ? [{ took: prompt.took }] : prompt.events.map((e) => ({ step: e.title }));
          return prompt?.kind === 'answer' ? [{ answer: content!.text, ...(prompt.queue && { queue: prompt.queue }) }] : [];
        });
      };
      const turns = async () => (await logLines<{ method: string; input?: string }>(log)).filter((e) => e.method === 'turn/start');

      const root = await tell('Fix the sums', { kind: 'prompt', harness: 'Codex', events: true });
      await waitFor('the turn runs', async () => (await turns()).length === 1);
      const first = await tell('Use tabs', { kind: 'reply', to: root });
      await tell('Now', { kind: 'steer', to: root, message: first });
      await waitFor('the turn took it', async () => (await said()).some((s) => 'took' in s));
      assert.deepEqual(await said(), [{ step: 'npm test' }, { took: first }], 'after the step that came before it, though steps wait to be sent together');
      await fs.writeFile(go, '');
      await waitFor('the turn answers', async () => (await said()).some((s) => 'answer' in s));
      assert.deepEqual((await said()).slice(2), [{ step: 'npm run build' }, { answer: 'It adds. Then: Use tabs' }]);
      assert.equal((await turns()).length, 1, 'no turn of its own');

      await fs.rm(go);
      setEnv({ FAKE_CODEX_STEER: 'ended' });
      await tell('And the test', { kind: 'reply', to: root });
      await waitFor('the next turn runs', async () => (await turns()).length === 2);
      const late = await tell('Use spaces', { kind: 'reply', to: root });
      await tell('Now', { kind: 'steer', to: root, message: late });
      await waitFor('a turn of its own runs', async () => (await turns()).length === 3);
      await fs.writeFile(go, '');
      await waitFor('both turns answered', async () => (await said()).filter((s) => 'answer' in s).length === 3);
      assert.deepEqual((await said()).filter((s) => 'answer' in s || 'took' in s).slice(2), [{ answer: 'It adds.', queue: [late] }, { answer: 'It adds.' }]);
      assert.match((await turns()).at(-1)!.input!, /Your owner replies:\n\nUse spaces/);
    } finally {
      restore();
      await codex.end?.();
    }
  });
};
