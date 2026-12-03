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
  const limits = Object.entries({ Session: about.limits?.session, Weekly: about.limits?.week }).filter((l): l is [string, number] => l[1] !== undefined);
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
      {(limits.length > 0 || about.context !== undefined) && (
        <div className={styles.meters}>
          {limits.map(([label, used]) => (
            <Fragment key={label}>
              <span className={styles.muted}>{label}</span>
              <span className={styles.bar}>
                <span style={{ width: `${used}%` }} />
              </span>
              <span>{used}%</span>
            </Fragment>
          ))}
          {about.context !== undefined && (
            <>
              <span className={styles.muted}>Context</span>
              <span className={styles.wide}>{Math.round(about.context / 1000)}k tokens</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
