import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { LIMITS, type ModelSpend, type TokenCounts } from '../shared/types.ts';
import { claudeSaid, claudeSpent } from '../agent/claude.ts';
import type { UsageNote } from '../agent/harness.ts';
import { Usage } from '../agent/usage.ts';
import { setEnv } from './agentHelpers.ts';
import { logLines } from './fakes.ts';

const tokens = (input: number, output = 0, cacheRead = 0, cacheWrite = 0): TokenCounts => ({ input, output, cacheRead, cacheWrite });
const spent = (model: string, counts?: TokenCounts, usd?: number): ModelSpend => ({ model, ...(counts && { tokens: counts }), ...(usd !== undefined && { usd }) });
const NOTHING = tokens(0);
const turn = (...models: ModelSpend[]): UsageNote => ({ kind: 'turn', turn: { ms: 1000, models } });

describe('the usage of an agent (R-55)', () => {
  let dir: string;
  let restore: () => void;
  before(() => {
    // Its clocks went back on 25 October 2026, so that day has 25 hours.
    restore = setEnv({ TZ: 'Europe/Berlin' });
  });
  after(() => restore());
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-usage-'));
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));
  const at = (day: number, hour = 12, minute = 0, month = 10) => new Date(2026, month - 1, day, hour, minute).getTime();
  const log = () => path.join(dir, 'usage.jsonl');
  const logged = () => logLines<{ at: number; harness: string }>(log());
  const turnsOf = (usage: Usage, now: number) => {
    const { spent } = usage.summary(now);
    return [spent.today, spent.week, spent.month].map((span) => span.map((h) => h.turns));
  };

  test('a span holds whole days of this machine with today as the last, over a change of the clocks too', async () => {
    const usage = await Usage.open(dir, 'a', at(27));
    for (const when of [at(28, 23, 59, 9), at(28, 0, 0, 9), at(27, 23, 59, 9), at(21), at(21, 0, 0), at(20, 23, 59), at(26, 23, 59), at(27, 0, 0)]) await usage.hear('Codex', turn(), when);
    assert.deepEqual(turnsOf(usage, at(27)), [[1], [4], [7]]);
    assert.deepEqual(turnsOf(usage, at(27, 23, 59)), [[1], [4], [7]]);
    assert.deepEqual(turnsOf(usage, at(28, 0, 0)), [[], [2], [5]], 'midnight starts another day');
  });

  test('sums what each harness and each model spent, the most used first, and leaves out what none of them reported', async () => {
    const usage = await Usage.open(dir, 'a', at(27));
    const now = at(27);
    await usage.hear('Antigravity', turn(spent('gemini-4')), now);
    await usage.hear('Claude Code', turn(spent('haiku', tokens(5, 1), 0.25), spent('opus', tokens(100, 20, 3000, 400), 1)), now);
    await usage.hear('Claude Code', turn(spent('opus', tokens(10, 2, 300, 40), 0.5)), now);
    await usage.hear('Claude Code', turn(spent('opus')), now);
    assert.deepEqual(usage.summary(now).spent.today, [
      { harness: 'Claude Code', turns: 3, ms: 3000, models: [spent('opus', tokens(110, 22, 3300, 440), 1.5), spent('haiku', tokens(5, 1), 0.25)] },
      { harness: 'Antigravity', turns: 1, ms: 1000, models: [spent('gemini-4')] },
    ]);
  });

  test('folds the least used models of a harness into one row without a name', async () => {
    const usage = await Usage.open(dir, 'a', at(27));
    const names = Array.from({ length: LIMITS.usageModels + 2 }, (_, i) => `m${i + 1}`);
    for (const [i, name] of names.entries()) await usage.hear('Codex', turn(spent(name, tokens(i + 1))), at(27));
    await usage.hear('Codex', turn(spent('', tokens(1000))), at(27));
    assert.deepEqual(usage.summary(at(27)).spent.today[0]!.models, [spent('m8', tokens(8)), spent('m7', tokens(7)), spent('m6', tokens(6)), spent('m5', tokens(5)), spent('m4', tokens(4)), spent('', tokens(1000 + 3 + 2 + 1))]);
  });

  test('keeps the last 90 days: older turns go when it starts, and at the first turn of a new day', async () => {
    const [oldest, gone] = [new Date(2026, 9, 27 - LIMITS.usageDays + 1).getTime(), new Date(2026, 9, 27 - LIMITS.usageDays, 23, 59).getTime()];
    const usage = await Usage.open(dir, 'a', at(26));
    for (const when of [gone, oldest]) await usage.hear('Codex', turn(), when);
    await usage.hear('Codex', turn(), at(26));
    assert.deepEqual((await logged()).map((e) => e.at), [gone, oldest, at(26)]);
    await usage.hear('Codex', turn(), at(27));
    assert.deepEqual((await logged()).map((e) => e.at), [oldest, at(26), at(27)]);
    const next = await Usage.open(dir, 'a', at(28));
    assert.deepEqual((await logged()).map((e) => e.at), [at(26), at(27)]);
    assert.deepEqual(turnsOf(next, at(28)), [[], [2], [2]]);
  });

  test('goes on after a restart, past a line that was cut off and lines of something else', async () => {
    const usage = await Usage.open(dir, 'a', at(27));
    await Promise.all([1, 2, 3].map((n) => usage.hear('Codex', turn(spent('gpt', tokens(n))), at(27))));
    assert.equal((await logged()).length, 3, 'turns that end at once are all kept');
    assert.equal((await fs.stat(log())).mode & 0o777, 0o600);
    await fs.appendFile(log(), 'null\n{"at":"now"}\n{"at":1793000000000,"harness":"Codex","ms":10,"mod');
    const again = await Usage.open(dir, 'a', at(27));
    await again.hear('Codex', turn(spent('gpt', tokens(4))), at(27));
    assert.equal((await logged()).length, 4, 'the turn after the cut is a whole line');
    assert.deepEqual((await Usage.open(dir, 'a', at(27))).summary(at(27)).spent.today[0]!.models, [spent('gpt', tokens(10))]);
  });

  test('a turn it could not write goes into the log with the next one, and fails nothing', async (t) => {
    const said = t.mock.method(console, 'error', () => undefined);
    const usage = await Usage.open(dir, 'a', at(27));
    await usage.hear('Codex', turn(), at(27));
    await fs.rm(log());
    await fs.mkdir(log());
    await usage.hear('Codex', turn(), at(27));
    assert.equal(said.mock.callCount(), 1);
    await fs.rmdir(log());
    await usage.hear('Codex', turn(), at(27));
    assert.equal((await logged()).length, 3);
  });

  test('keeps the latest plan of each harness with its time, and writes it again when it changed or a minute passed', async () => {
    const usage = await Usage.open(dir, 'a', at(27));
    const kept = async () => (await Usage.open(dir, 'a', at(27))).summary(at(27)).plans;
    const plan = (session: number): UsageNote => ({ kind: 'plan', plan: { limits: { session }, ends: { session: 1793100000 } } });
    const row = (harness: string, session: number, when: number) => ({ harness, at: when, limits: { session }, ends: { session: 1793100000 } });
    await usage.hear('Claude Code', plan(10), at(27));
    await usage.hear('Codex', plan(70), at(27));
    await usage.hear('Claude Code', plan(10), at(27) + 1000);
    assert.deepEqual(usage.summary(at(27)).plans, [row('Claude Code', 10, at(27) + 1000), row('Codex', 70, at(27))]);
    assert.deepEqual(await kept(), [row('Claude Code', 10, at(27)), row('Codex', 70, at(27))]);
    await usage.hear('Claude Code', plan(11), at(27) + 2000);
    assert.deepEqual((await kept())[0], row('Claude Code', 11, at(27) + 2000));
    await usage.hear('Claude Code', plan(11), at(27) + 62_000);
    assert.deepEqual((await kept())[0], row('Claude Code', 11, at(27) + 62_000));
  });

  test('another account starts with nothing, and the same one keeps its usage', async () => {
    const usage = await Usage.open(dir, 'server 1', at(27));
    await usage.hear('Codex', turn(), at(27));
    await usage.hear('Codex', { kind: 'plan', plan: { limits: { week: 5 } } }, at(27));
    const empty = { plans: [], spent: { today: [], week: [], month: [] } };
    assert.notDeepEqual((await Usage.open(dir, 'server 1', at(27))).summary(at(27)), empty);
    assert.deepEqual((await Usage.open(dir, 'server 2', at(27))).summary(at(27)), empty);
    assert.deepEqual((await Usage.open(dir, 'server 1', at(27))).summary(at(27)), empty, 'it is gone, not hidden');
  });

  test('starts anew when the file that says whose usage it holds is broken, and keeps what comes after', async () => {
    for (const broken of ['{"account":"a","pl', 'null', '{"account":"a"}']) {
      await fs.writeFile(path.join(dir, 'usage.json'), broken);
      const usage = await Usage.open(dir, 'a', at(27));
      await usage.hear('Codex', turn(), at(27));
      assert.deepEqual(turnsOf(await Usage.open(dir, 'a', at(27)), at(27)), [[1], [1], [1]], broken);
    }
  });

  test('drops nothing when it cannot read whose usage it holds', async () => {
    const usage = await Usage.open(dir, 'a', at(27));
    await usage.hear('Codex', turn(), at(27));
    const file = path.join(dir, 'usage.json');
    await fs.rename(file, `${file}.away`);
    await fs.mkdir(file);
    await assert.rejects(Usage.open(dir, 'a', at(27)), { code: 'EISDIR' });
    await fs.rmdir(file);
    await fs.rename(`${file}.away`, file);
    assert.deepEqual(turnsOf(await Usage.open(dir, 'a', at(27)), at(27)), [[1], [1], [1]]);
  });
});

describe('what one turn of Claude Code spent, from totals that run over its session (R-55)', () => {
  const opus = (n: number, usd = n / 1000) => spent('opus', tokens(n, n, n, n), usd);
  const haiku = (n: number) => spent('haiku', tokens(n, n, n, n), n / 1000);
  const own = (n: number) => tokens(n, n, n, n);
  const rows: Array<[says: string, said: Parameters<typeof claudeSpent>[0], last: ModelSpend[] | undefined, turn: ModelSpend[], next: ModelSpend[] | undefined]> = [
    ['the first turn of a session', { own: own(100), total: [opus(100)] }, [], [opus(100)], [opus(100)]],
    ['the second turn in one process, or after a resume that brought the totals back', { own: own(50), total: [opus(150)] }, [opus(100)], [opus(50)], [opus(150)]],
    ['a resume that starts at zero', { own: own(50), total: [opus(50)] }, [opus(100)], [opus(50)], [opus(50)]],
    ['a resume that starts at zero, with a turn bigger than all before it', { own: own(150), total: [opus(150)] }, [opus(100)], [opus(150)], [opus(150)]],
    ['a resume that starts at zero and no longer knows a model', { own: own(150), total: [opus(300)] }, [opus(100), haiku(10)], [opus(300)], [opus(300)]],
    ['a fork or a resume with nothing known: the turn’s own count, which has no cost', { own: own(50), total: [opus(150)] }, undefined, [spent('live', own(50))], [opus(150)]],
    ['a zeroed last result, which leaves the totals as they were', { own: NOTHING, total: [] }, [opus(100)], [spent('live')], [opus(100)]],
    ['a result of a process that says no totals', { own: own(50), total: [] }, [opus(100)], [spent('live', own(50))], [opus(100)]],
    ['a subagent on another model, which the turn’s own count leaves out', { own: own(50), total: [opus(150), haiku(30)] }, [opus(100)], [opus(50), haiku(30)], [opus(150), haiku(30)]],
    ['a model that this turn did not use', { own: own(50), total: [opus(150), haiku(30)] }, [opus(100), haiku(30)], [opus(50)], [opus(150), haiku(30)]],
  ];
  for (const [says, said, last, turn, next] of rows) {
    test(says, () => {
      const { models, last: kept } = claudeSpent(said, last, 'live');
      const rounded = models.map((m) => ({ ...m, ...(m.usd !== undefined && { usd: Number(m.usd.toFixed(6)) }) }));
      assert.deepEqual([rounded, kept], [turn, next]);
    });
  }

  test('a zeroed result between two others is not counted twice', () => {
    const totals = [[opus(100)], [], [opus(130)]];
    let last: ModelSpend[] | undefined = [];
    const sizes = totals.map((total) => {
      const said = claudeSpent({ own: total.length ? own(30) : NOTHING, total }, last, 'opus');
      last = said.last;
      return said.models[0]!.tokens?.input ?? 0;
    });
    assert.deepEqual(sizes, [100, 0, 30]);
  });

  test('reads a result line, and takes no model that spent nothing', () => {
    const line = { type: 'result', usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 }, total_cost_usd: 0.5, modelUsage: { opus: { inputTokens: 5, outputTokens: 6, cacheReadInputTokens: 7, cacheCreationInputTokens: 8, costUSD: 0.5, contextWindow: 200000 }, haiku: { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0 } } };
    assert.deepEqual(claudeSaid(JSON.stringify(line)), { own: tokens(1, 2, 3, 4), total: [spent('opus', tokens(5, 6, 7, 8), 0.5)] });
    assert.deepEqual(claudeSaid('{"type":"result","is_error":true}'), { own: NOTHING, total: [] });
  });
});
