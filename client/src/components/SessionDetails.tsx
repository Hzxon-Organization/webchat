// What a session runs with, beside its timeline (R-072): the agent's plan, the files it changed, the
// harness with its plugins, skills, hooks and MCP servers, and how much context the newest turn sent.
// All of it is the harness's own text, shown as plain text.
import { useMemo } from 'react';
import type { Thread } from '../agents';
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
  const counts = [counted(about.plugins, 'plugin'), counted(about.skills, 'skill'), counted(about.hooks, 'hook'), counted(about.mcp?.length, 'MCP server')].filter(Boolean);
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
        {about.mcp && about.mcp.length > 0 && <p className={styles.muted}>MCP: {about.mcp.join(', ')}</p>}
        {about.context !== undefined && (
          <p className={styles.muted}>Context: {Math.round(about.context / 1000)}k tokens in the newest turn</p>
        )}
      </div>
    </div>
  );
}
