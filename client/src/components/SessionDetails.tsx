import { Fragment, useMemo, useState } from 'react';
import { showsChanges, type UserDTO } from '../../../shared/types';
import { blockedBy, folderName, UPDATE, useAgentChats, type Thread } from '../agents';
import { BranchIcon } from './AgentThread';
import { ChangesDialog } from './ChangesDialog';
import { BotIcon, FolderIcon } from './icons';
import { List, ListItem } from '../ui/List';
import styles from './Agents.module.css';

const PLAN_MARKS: Record<string, string> = { '[x]': 'Done', '[~]': 'Doing', '[ ]': 'To do' };

const HOUR_MS = 3_600_000;
const LIMIT_ROWS = [
  { key: 'session', label: 'Session', span: 5 * HOUR_MS },
  { key: 'week', label: 'Weekly', span: 7 * 24 * HOUR_MS },
  { key: 'fable', label: 'Weekly · Fable', span: 7 * 24 * HOUR_MS },
] as const;

const tokens = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}m` : `${Math.round(n / 1000)}k`);

const Bar = ({ used, ran }: { used: number; ran?: number }) => (
  <span className={styles.bar}>
    <span style={{ width: `${used}%` }} />
    {ran !== undefined && <span className={styles.tick} style={{ left: `${ran}%` }} />}
  </span>
);

const counted = (n: number | undefined, one: string) => (n === undefined ? undefined : `${n} ${one}${n === 1 ? '' : 's'}`);

export function SessionDetails({ thread, folder, agent }: { thread: Thread; folder?: string; agent?: UserDTO }) {
  const [viewing, setViewing] = useState(false);
  const machine = agent?.displayName;
  const blocked = blockedBy(agent) || (showsChanges(agent!.protocol) ? '' : UPDATE);
  const { plan, changed } = useMemo(() => {
    const events = (thread.steps ?? []).flatMap((s) => s.events);
    return {
      plan: events.findLast((e) => e.kind === 'plan')?.detail?.split('\n').filter(Boolean) ?? [],
      changed: [...new Set(events.filter((e) => e.kind === 'edit').map((e) => e.title))],
    };
  }, [thread.steps]);
  const about = thread.about ?? {};
  const ran = thread.messages.findLast((m) => m.run && 'branch' in m.run && m.run.branch)?.run;
  const branch = about.branch ?? (ran && 'branch' in ran ? ran.branch : undefined);
  const asked = thread.messages[0]!.prompt;
  const apart = (thread.task || (asked?.kind === 'prompt' && asked.worktree)) && !!about.branch;
  const place = folder ? folderName(folder) : thread.repo;
  const where = thread.kind === 'card' ? `The worktree of ${thread.repo}` : thread.kind === 'question' && (apart ? `Its own copy of ${place}` : place);
  const several = useAgentChats().length > 1;
  const now = Date.now();
  const limits = LIMIT_ROWS.flatMap(({ key, label, span }) => {
    const used = about.limits?.[key];
    const left = about.ends?.[key] === undefined ? undefined : about.ends[key]! * 1000 - now;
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
      {where && (
        <div className={styles.stack1}>
          <button type="button" className="btn btn-secondary sm" disabled={!!blocked} onClick={() => setViewing(true)}>
            See changes
          </button>
          {blocked && <p className={styles.muted}>{blocked}</p>}
          {viewing && <ChangesDialog thread={thread} agentId={agent!.id} where={where} onClose={() => setViewing(false)} />}
        </div>
      )}
      <div className={styles.stack1}>
        <p className={styles.strong}>{[thread.harness, about.model].filter(Boolean).join(' · ') || 'Coding agent'}</p>
        {about.own === false ? <p className={styles.muted}>Restricted by WebChat</p> : about.mode && <p className={styles.muted}>Mode: {about.mode}</p>}
        {counts.length > 0 && <p className={styles.muted}>{counts.join(', ')}</p>}
      </div>
      {(folder || branch || (several && machine)) && (
        <div className={styles.stack1}>
          {folder && (
            <p className={styles.fact} title={folder}>
              <FolderIcon width={16} height={16} />
              {folderName(folder)}
            </p>
          )}
          {apart && <p className={styles.muted}>Works in its own copy</p>}
          {branch && (
            <p className={styles.fact} title="Its branch">
              <BranchIcon />
              {branch}
            </p>
          )}
          {several && machine && (
            <p className={styles.fact} title="Its agent: one per machine, with its own account">
              <BotIcon width={16} height={16} />
              {machine}
            </p>
          )}
        </div>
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
