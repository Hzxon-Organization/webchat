// The harness adapters of Claude Code and Codex, run against the fake harnesses, for what the
// adapters' own tests in agentHarness.ts do not reach without the agent client's server.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { claudeHarness } from '../agent/claude.ts';
import { codexHarness } from '../agent/codex.ts';
import { FAKE_CLAUDE, FAKE_CODEX } from './fakes.ts';

const SCHEMA = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };

for (const [name, fake, harnessOf] of [['Codex', FAKE_CODEX, codexHarness], ['Claude Code', FAKE_CLAUDE, claudeHarness]] as const) {
  test(`${name}: a cancel while the process opens fails the turn before it starts`, async () => {
    const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-cancel-')));
    const [program, log] = [path.join(dir, 'harness'), path.join(dir, 'log')];
    await fs.writeFile(program, fake, { mode: 0o755 });
    Object.assign(process.env, { FAKE_CODEX_LOG: log, FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_COMMIT: '0', CODEX_HOME: path.join(dir, 'codex') });
    const harness = harnessOf(program, dir);
    try {
      const stop = new AbortController();
      const turn = harness.turn({ cwd: dir, session: 's-1', resume: false, message: 'Go', schema: SCHEMA, setup: {}, signal: stop.signal });
      // The adapter waits on the disk before it starts the process, so this lands while it opens.
      stop.abort();
      await assert.rejects(turn, /the owner cancelled the run/);
      // Each fake logs a turn it takes with its input.
      const turns = (await fs.readFile(log, 'utf8').catch(() => '')).split('\n').filter((line) => line && 'input' in JSON.parse(line));
      assert.deepEqual(turns, [], 'no turn reached the harness');
    } finally {
      await harness.end?.();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
}
