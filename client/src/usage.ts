import type { HarnessState, ModelSpend, PlanLimits, TokenCounts, UsageDTO } from '../../shared/types';
import { formatTime, startOfDay } from './components/format';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY_MINUTES = 24 * 60;

const LIMIT_ROWS = [
  { key: 'session', label: 'Session', span: 5 * HOUR },
  { key: 'week', label: 'Weekly', span: 7 * 24 * HOUR },
  { key: 'fable', label: 'Weekly · Fable', span: 7 * 24 * HOUR },
] as const;

export interface PlanWindow {
  label: string;
  used: number;
  ran?: number;
  end?: number;
}

export const windowsOf = ({ limits, ends }: Partial<PlanLimits>, now: number) =>
  LIMIT_ROWS.flatMap(({ key, label, span }): PlanWindow[] => {
    const used = limits?.[key];
    const end = ends?.[key] === undefined ? undefined : ends[key]! * 1000;
    const left = end === undefined ? undefined : end - now;
    const ran = left !== undefined && left > 0 && left <= span ? Math.round((1 - left / span) * 100) : undefined;
    return used === undefined ? [] : [{ label, used, ran, end }];
  });

const NONE_YET = new Map([
  ['Claude Code', 'Claude Code reports them as it answers, when it signs in with a plan.'],
  ['Codex', 'Codex has none when it signs in with an API key.'],
]);

export const planOf = ({ name, knobs }: Pick<HarnessState, 'name' | 'knobs'>, { plans }: UsageDTO) =>
  plans.find((plan) => plan.harness === name) ??
  (knobs.includes('limits') ? ['No limits reported yet.', NONE_YET.get(name)].filter(Boolean).join(' ') : 'Not reported by harness');

const joined = (...parts: Array<[number, string]>) => parts.filter(([n]) => n).map(([n, unit]) => `${n} ${unit}`).join(' ');
const hourWords = (minutes: number) => joined([Math.floor(minutes / 60), 'h'], [minutes % 60, 'min']);

export function resetWords(end: number, now: number) {
  const minutes = Math.ceil((end - now) / MINUTE);
  if (minutes <= 0) return 'Has reset since';
  return `Resets in ${minutes < DAY_MINUTES ? hourWords(minutes) : joined([Math.floor(minutes / DAY_MINUTES), 'd'], [Math.floor((minutes % DAY_MINUTES) / 60), 'h'])}`;
}

export const asOf = (at: number, now: number) =>
  `As of ${startOfDay(at) === startOfDay(now) ? formatTime(at) : new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;

export const workedWords = (ms: number) => (ms < MINUTE ? `${Math.max(1, Math.round(ms / 1000))} s` : hourWords(Math.round(ms / MINUTE)));

export const tokens = (n: number) =>
  n < 1000 ? `${n}` : n < 1e6 ? `${Math.round(n / 1000)}k` : n < 1e9 ? `${+(n / 1e6).toFixed(1)}m` : `${+(n / 1e9).toFixed(1)}b`;

export function hitRate({ input, cacheRead, cacheWrite }: TokenCounts) {
  const sent = input + cacheRead + cacheWrite;
  return sent ? `${Math.round((cacheRead / sent) * 100)}%` : undefined;
}

export const money = (usd: number) =>
  usd > 0 && usd < 0.01 ? '<$0.01' : `$${usd.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function costOf(models: ModelSpend[]) {
  const known = models.flatMap(({ usd }) => usd ?? []);
  if (!known.length) return;
  return `${money(known.reduce((sum, usd) => sum + usd, 0))}${known.length < models.length ? ' for some of its models' : ''}`;
}
