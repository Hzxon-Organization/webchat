// What a session runs with, beside its timeline (R-072): the agent's plan, the files it changed, the
// harness with its plugins, skills and hooks, its branch, how much of the plan's limits is used, and how much
// context the newest turn sent. Its MCP servers stay out: a harness can name dozens.
// All of it is the harness's own text, shown as plain text.
import { Fragment, useMemo } from 'react';
import type { Thread } from '../agents';
import { BranchIcon } from './AgentThread';
import { List, ListItem } from '../ui/List';
import styles from './Agents.module.css';

const PLAN_MARKS: Record<string, string> = { '[x]': 'Done', '[~]': 'Doing', '[ ]': 'To do' };

const HOUR_MS = 3_600_000;
/** Each limit by its label and how long its window runs. */
const LIMIT_ROWS = [
  { key: 'session', label: 'Session', span: 5 * HOUR_MS },
  { key: 'week', label: 'Weekly', span: 7 * 24 * HOUR_MS },
  { key: 'fable', label: 'Weekly · Fable', span: 7 * 24 * HOUR_MS },
] as const;

/** Tokens in short, such as 316k or 1m. */
const tokens = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}m` : `${Math.round(n / 1000)}k`);

/** A share as a bar, with a mark at how far its window has run when that is known. */
const Bar = ({ used, ran }: { used: number; ran?: number }) => (
  <span className={styles.bar}>
    <span style={{ width: `${used}%` }} />
    {ran !== undefined && <span className={styles.tick} style={{ left: `${ran}%` }} />}
  </span>
);

/** A count in words, or nothing when the harness did not say. */
const counted = (n: number | undefined, one: string) => (n === undefined ? undefined : `${n} ${one}${n === 1 ? '' : 's'}`);

export function SessionDetails({ thread }: { thread: Thread }) {
  const { plan, changed } = useMemo(() => {
    const events = (thread.steps ?? []).flatMap((s) => s.events);
    return {
      plan: events.findLast((e) => e.kind === 'plan')?.detail?.split('\n').filter(Boolean) ?? [],
      changed: [...new Set(events.filter((e) => e.kind === 'edit').map((e) => e.title))],
    };
  }, [thread.steps]);
  const about = thread.about ?? {};
  const now = Date.now();
  const limits = LIMIT_ROWS.flatMap(({ key, label, span }) => {
    const used = about.limits?.[key];
    const left = about.ends?.[key] === undefined ? undefined : about.ends[key]! * 1000 - now;
    // How far the window has run, while it has not ended.
    const ran = left !== undefined && left > 0 && left <= span ? Math.round((1 - left / span) * 100) : undefined;
    return used === undefined ? [] : [{ label, used, ran }];
  });
  const counts = [counted(about.plugins, 'plugin'), counted(about.skills, 'skill'), counted(about.hooks, 'hook')].filter(Boolean);
  return (
    <div className={styles.details}>
      {plan.length > 0 && (
        <List header="Plan" isFlush>
          {plan.map((line, i) => (
            <ListItem key={i} label={line.slice(4)} description={PLAN_MARKS[line.slice(0, 3)]} />
          ))}
        </List>
      )}
      {changed.length > 0 && (
        <List header="Changed files" isFlush>
          {changed.map((file) => (
            <ListItem key={file} label={file} />
          ))}
        </List>
      )}
      <div className={styles.stack1}>
        <p className={styles.strong}>{[thread.harness, about.model].filter(Boolean).join(' · ') || 'Coding agent'}</p>
        {about.own === false ? <p className={styles.muted}>Restricted by WebChat</p> : about.mode && <p className={styles.muted}>Mode: {about.mode}</p>}
        {counts.length > 0 && <p className={styles.muted}>{counts.join(', ')}</p>}
      </div>
      {about.branch && (
        <p className={styles.fact} title="Its branch">
          <BranchIcon />
          {about.branch}
        </p>
      )}
      {limits.length > 0 && (
        <div className={styles.meters}>
          {limits.map(({ label, used, ran }) => (
            <Fragment key={label}>
              <span className={styles.muted}>{label}</span>
              <Bar used={used} ran={ran} />
              <span>{used}%</span>
            </Fragment>
          ))}
        </div>
      )}
      {about.context !== undefined && (
        <div className={styles.meters}>
          <span className={styles.muted}>Context</span>
          {about.window ? (
            <>
              <Bar used={Math.min(100, (about.context / about.window) * 100)} />
              <span>
                {tokens(about.context)} / {tokens(about.window)}
              </span>
            </>
          ) : (
            <span className={styles.wide}>{tokens(about.context)} tokens</span>
          )}
        </div>
      )}
    </div>
  );
}
