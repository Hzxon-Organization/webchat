import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readTurnSpend } from '../shared/e2ee.ts';
import { LIMITS, USAGE_SPANS, type HarnessSpend, type ModelSpend, type PlanLimits, type TurnSpend, type UsageDTO } from '../shared/types.ts';
import type { UsageNote } from './harness.ts';
import { writeState } from './pluginFiles.ts';
import { messageOf } from './runs.ts';
import { NONE, plus, sizeOf } from './spend.ts';

const PLAN_MS = 60_000;

interface UsageEntry extends TurnSpend {
  at: number;
  harness: string;
}

type Plan = PlanLimits & { harness: string; at: number };

function lastDays(entries: UsageEntry[], days: number, now: number) {
  const today = new Date(now);
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + 1).getTime();
  return entries.filter((e) => e.at >= from);
}

const pruned = (entries: UsageEntry[], now: number) => lastDays(entries, LIMITS.usageDays, now);

function grouped<T>(list: T[], keyOf: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of list) {
    const group = groups.get(keyOf(item));
    if (group) group.push(item);
    else groups.set(keyOf(item), [item]);
  }
  return [...groups];
}

const added = (a: ModelSpend, b: ModelSpend): ModelSpend => ({
  model: a.model,
  ...((a.tokens || b.tokens) && { tokens: plus(a.tokens ?? NONE, b.tokens ?? NONE) }),
  ...((a.usd ?? b.usd) !== undefined && { usd: (a.usd ?? 0) + (b.usd ?? 0) }),
});

function byModel(spends: ModelSpend[]) {
  const rows = grouped(spends, (s) => s.model)
    .map(([, same]) => same.reduce(added))
    .sort((a, b) => Number(!a.model) - Number(!b.model) || sizeOf(b.tokens) - sizeOf(a.tokens) || (b.usd ?? 0) - (a.usd ?? 0));
  if (rows.length <= LIMITS.usageModels) return rows;
  return [...rows.slice(0, LIMITS.usageModels - 1), rows.slice(LIMITS.usageModels - 1).reduce(added, { model: '' })];
}

const byHarness = (entries: UsageEntry[]): HarnessSpend[] =>
  grouped(entries, (e) => e.harness)
    .map(([harness, turns]) => ({ harness, turns: turns.length, ms: turns.reduce((sum, t) => sum + t.ms, 0), models: byModel(turns.flatMap((t) => t.models)) }))
    .sort((a, b) => b.turns - a.turns);

const spentIn = (entries: UsageEntry[], now: number): UsageDTO['spent'] => ({
  today: byHarness(lastDays(entries, USAGE_SPANS.today, now)),
  week: byHarness(lastDays(entries, USAGE_SPANS.week, now)),
  month: byHarness(lastDays(entries, USAGE_SPANS.month, now)),
});

function readEntry(line: string): UsageEntry[] {
  try {
    const raw = JSON.parse(line) as { at?: unknown; harness?: unknown } | null;
    const turn = readTurnSpend(raw);
    return turn && Number.isSafeInteger(raw!.at) && typeof raw!.harness === 'string' ? [{ at: raw!.at as number, harness: raw!.harness, ...turn }] : [];
  } catch {
    return [];
  }
}

const textOf = (file: string) =>
  fs.readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });

function readKept(text: string): { account?: string; plans: Plan[] } {
  try {
    const { account, plans } = JSON.parse(text) as { account: string; plans: Plan[] };
    return Array.isArray(plans) ? { account, plans } : { plans: [] };
  } catch {
    return { plans: [] };
  }
}

const linesOf = (entries: UsageEntry[]) => entries.map((e) => `${JSON.stringify(e)}\n`).join('');

export class Usage {
  private readonly plans: Map<string, Plan>;
  private entries: UsageEntry[] = [];
  private entriesInLog = 0;
  private plansAt = 0;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly dir: string,
    private readonly account: string,
    plans: Plan[],
  ) {
    this.plans = new Map(plans.map((plan) => [plan.harness, plan]));
  }

  static async open(dir: string, account: string, now = Date.now()) {
    const kept = readKept(await textOf(path.join(dir, 'usage.json')));
    const usage = new Usage(dir, account, kept.account === account ? kept.plans : []);
    if (kept.account !== account) {
      await fs.rm(usage.log, { force: true });
      await usage.savePlans();
    }
    const text = await textOf(usage.log);
    usage.entries = pruned(text.split('\n').flatMap(readEntry), now);
    if (text === linesOf(usage.entries)) usage.entriesInLog = usage.entries.length;
    else await usage.write(() => usage.saveTurns(now));
    return usage;
  }

  private get log() {
    return path.join(this.dir, 'usage.jsonl');
  }

  hear(harness: string, note: UsageNote, now = Date.now()) {
    if (note.kind === 'turn') {
      this.entries.push({ at: now, harness, ...note.turn });
      return this.write(() => this.saveTurns(now));
    }
    const { at, ...old } = this.plans.get(harness) ?? { at: 0 };
    this.plans.set(harness, { harness, at: now, ...note.plan });
    if (isDeepStrictEqual(old, { harness, ...note.plan }) && now - this.plansAt < PLAN_MS) return this.queue;
    this.plansAt = now;
    return this.write(() => this.savePlans());
  }

  summary(now = Date.now()): UsageDTO {
    return { plans: [...this.plans.values()], spent: spentIn(this.entries, now) };
  }

  private write(save: () => Promise<void>) {
    return (this.queue = this.queue.then(save).catch((error: unknown) => console.error(`webchat: I could not keep the usage: ${messageOf(error)}`)));
  }

  private savePlans() {
    return writeState(path.join(this.dir, 'usage.json'), JSON.stringify({ account: this.account, plans: [...this.plans.values()] }));
  }

  private async saveTurns(now: number) {
    const left = pruned(this.entries, now);
    const from = left.length === this.entries.length ? this.entriesInLog : 0;
    const to = left.length;
    this.entries = left;
    this.entriesInLog = 0;
    if (from) await fs.appendFile(this.log, linesOf(left.slice(from)));
    else await writeState(this.log, linesOf(left));
    this.entriesInLog = to;
  }
}
