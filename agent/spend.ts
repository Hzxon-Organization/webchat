import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { MODEL_NAME } from '../shared/e2ee.ts';
import { LIMITS, type ModelSpend, type TokenCounts } from '../shared/types.ts';
import type { UsageNote } from './harness.ts';

export const NONE: TokenCounts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const KINDS = Object.keys(NONE) as Array<keyof TokenCounts>;
const each = (count: (kind: keyof TokenCounts) => number) => Object.fromEntries(KINDS.map((kind) => [kind, count(kind)])) as unknown as TokenCounts;

export const plus = (a: TokenCounts, b: TokenCounts) => each((kind) => a[kind] + b[kind]);
export const minus = (a: TokenCounts, b: TokenCounts) => each((kind) => a[kind] - b[kind]);
export const covers = (a: TokenCounts, b: TokenCounts) => KINDS.every((kind) => a[kind] >= b[kind]);
export const sizeOf = (tokens = NONE) => KINDS.reduce((sum, kind) => sum + tokens[kind], 0);

export const countOf = (value: unknown) => (Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : 0);

export const costs = ({ tokens, usd }: ModelSpend) => sizeOf(tokens) > 0 || !!usd;

/** `since` is a time of `performance.now()`. */
export const turnNote = (since: number, models: ModelSpend[]): UsageNote => ({
  kind: 'turn',
  turn: { ms: Math.round(performance.now() - since), models: models.map((m) => (MODEL_NAME.test(m.model) ? m : { ...m, model: '' })) },
});

/** The running totals that a harness last gave for each of its sessions, which its next process may go on from. */
export class Totals<T> {
  constructor(private readonly file: string) {}

  private read() {
    try {
      return new Map(Object.entries(JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, { at: number; total: T }>));
    } catch {
      return new Map<string, { at: number; total: T }>();
    }
  }

  get(session: string) {
    return this.read().get(session)?.total;
  }

  keep(totals: Iterable<[session: string, total: T]>) {
    const at = Date.now();
    const kept = [...this.read()].filter(([, entry]) => entry.at > at - LIMITS.usageDays * 24 * 60 * 60_000);
    try {
      writeFileSync(`${this.file}.tmp`, JSON.stringify(Object.fromEntries([...kept, ...[...totals].map(([session, total]) => [session, { at, total }])])), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
    } catch (error) {
      console.error(`webchat: I could not keep the token totals: ${(error as Error).message}`);
    }
  }
}
