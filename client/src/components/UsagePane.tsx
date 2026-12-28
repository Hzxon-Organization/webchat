import { useEffect, useState } from 'react';
import { LIMITS, type HarnessState, type ModelSpend, type TokenCounts, type UsageDTO, type UsageSpan } from '../../../shared/types';
import { UPDATE } from '../agents';
import { SegmentedControl, SegmentedControlItem } from '../ui/SegmentedControl';
import { asOf, costOf, hitRate, money, planOf, resetWords, tokens, windowsOf, workedWords, type PlanWindow } from '../usage';
import { HarnessLogo, modelName } from './HarnessPicker';
import styles from './Agents.module.css';
import css from './UsagePane.module.css';

const SPANS: Array<[UsageSpan, string, string]> = [
  ['today', 'Today', 'today'],
  ['week', '7 days', 'in the last 7 days'],
  ['month', '30 days', 'in the last 30 days'],
];

const COUNTS: Array<[string, (counts: TokenCounts) => string | undefined]> = [
  ['Input', ({ input }) => tokens(input)],
  ['Output', ({ output }) => tokens(output)],
  ['Cache read', ({ cacheRead }) => tokens(cacheRead)],
  ['Cache write', ({ cacheWrite }) => tokens(cacheWrite)],
  ['Cache hit rate', hitRate],
];

export const Bar = ({ used, ran, warn }: { used: number; ran?: number; warn?: boolean }) => (
  <span className={styles.bar}>
    <span className={warn ? styles.warn : undefined} style={{ width: `${used}%` }} />
    {ran !== undefined && <span className={styles.tick} style={{ left: `${ran}%` }} />}
  </span>
);

const Name = ({ harness, children }: { harness: string; children?: string }) => (
  <div className={css.name}>
    <h4>
      <span aria-hidden="true">
        <HarnessLogo name={harness} size={16} />
      </span>
      {harness}
    </h4>
    {children && <span className={styles.muted}>{children}</span>}
  </div>
);

function Window({ window: { label, used, ran, end }, now }: { window: PlanWindow; now: number }) {
  const over = end !== undefined && end <= now;
  const resets = end === undefined ? undefined : resetWords(end, now);
  const share = over ? undefined : `${used}%`;
  return (
    <div className={css.window} role="img" aria-label={`${label}: ${[share && `${share} used`, resets?.toLowerCase()].filter(Boolean).join(', ')}`}>
      <span>{label}</span>
      <Bar used={over ? 0 : used} ran={ran} warn={used >= 80} />
      <span>{share}</span>
      {end !== undefined && (
        <span className={styles.muted} title={new Date(end).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' })}>
          {resets}
        </span>
      )}
    </div>
  );
}

function Plan({ harness, usage, now }: { harness: HarnessState; usage: UsageDTO; now: number }) {
  const plan = planOf(harness, usage);
  if (typeof plan === 'string')
    return (
      <div className={css.block}>
        <Name harness={harness.name} />
        <p className={styles.muted}>{plan}</p>
      </div>
    );
  return (
    <div className={css.block}>
      <Name harness={harness.name}>{asOf(plan.at, now)}</Name>
      {windowsOf(plan, now).map((window) => (
        <Window key={window.label} window={window} now={now} />
      ))}
    </div>
  );
}

const Unreported = () => <span className={styles.muted}>Not reported</span>;

const Models = ({ models }: { models: ModelSpend[] }) => (
  <table className={css.models}>
    <thead>
      <tr>
        {['Model', ...COUNTS.map(([label]) => label), 'Cost'].map((label) => (
          <th key={label} scope="col">
            {label}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {models.map(({ model, tokens: counts, usd }) => (
        <tr key={model}>
          <th scope="row">{model ? modelName(model) : models.length > 1 ? 'Other models' : 'Model not reported'}</th>
          {counts ? (
            COUNTS.map(([label, words]) => (
              <td key={label} data-label={label}>
                {words(counts)}
              </td>
            ))
          ) : (
            <td colSpan={COUNTS.length} data-label="Tokens">
              <Unreported />
            </td>
          )}
          <td data-label="Cost">{usd === undefined ? <Unreported /> : money(usd)}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

export function UsagePane({ usage, harnesses, machine }: { usage?: UsageDTO; harnesses: HarnessState[]; machine: string }) {
  const [span, setSpan] = useState<UsageSpan>('today');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  if (!usage) return <p className={styles.muted}>{UPDATE}</p>;
  const linked = harnesses.filter((h) => h.linked);
  const spent = usage.spent[span];
  return (
    <>
      <section>
        <h3 className="setup-help-h">Plan limits</h3>
        {linked.map((h) => (
          <Plan key={h.name} harness={h} usage={usage} now={now} />
        ))}
        {linked.length === 0 && <p className={styles.muted}>No coding agent is linked on {machine}.</p>}
      </section>
      <section>
        <div className={css.head}>
          <h3 className="setup-help-h">Usage</h3>
          <SegmentedControl label="Period" size="sm" value={span} onChange={(value) => setSpan(value as UsageSpan)}>
            {SPANS.map(([value, label]) => (
              <SegmentedControlItem key={value} value={value} label={label} />
            ))}
          </SegmentedControl>
        </div>
        {spent.map(({ harness, turns, ms, models }) => (
          <div key={harness} className={css.block}>
            <Name harness={harness}>
              {[`${turns.toLocaleString('en')} turn${turns === 1 ? '' : 's'}`, `worked ${workedWords(ms)}`, costOf(models)].filter(Boolean).join(' · ')}
            </Name>
            {models.length > 0 ? <Models models={models} /> : <p className={styles.muted}>Not reported by harness</p>}
          </div>
        ))}
        {spent.length === 0 && <p className={styles.muted}>No turns ran through WebChat {SPANS.find(([value]) => value === span)![2]}.</p>}
      </section>
      <p className={styles.finePrint}>
        This counts only turns that ran through WebChat on {machine}, by the days of that machine’s clock, and is kept there for{' '}
        {LIMITS.usageDays} days. A cost is the coding agent’s own estimate at API prices, not a bill. A turn that reported no tokens or no
        cost adds none.
      </p>
    </>
  );
}
