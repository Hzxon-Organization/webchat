import { Fragment, useMemo, useState } from 'react';
import { LIMITS, publishesBranches, showsChanges, type UserDTO } from '../../../shared/types';
import { blockedBy, folderName, threadPull, threadTitle, UPDATE, useAgentChats, type Thread } from '../agents';
import { askPublish } from '../chat';
import { BranchIcon } from './AgentThread';
import { ChangesDialog } from './ChangesDialog';
import { confirmAction } from './ConfirmHost';
import { BotIcon, FolderIcon } from './icons';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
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

function Publish({ thread, agent, repo, branch, onView }: { thread: Thread; agent: UserDTO; repo?: string; branch: string; onView?: () => void }) {
  const asked = thread.messages.findLast((m) => m.prompt?.kind === 'publish')?.prompt;
  const last = asked?.kind === 'publish' ? asked.title : threadTitle(thread).replace(/\s+/g, ' ').slice(0, LIMITS.docTitleLength);
  const [title, setTitle] = useState<string>();
  const pull = threadPull(thread);
  const blocked =
    blockedBy(agent) ||
    (thread.state === 'working' || thread.state === 'asking' ? 'Wait until your agent has answered.' : thread.about?.tasks?.length ? 'Wait until what runs in the background has ended, or press Stop.' : '');
  const name = pull ? 'Publish new commits' : 'Open a pull request';

  async function close() {
    if (title === last || (await confirmAction({ title: 'Discard this title?', body: 'What you typed is lost.', confirmLabel: 'Discard' }))) setTitle(undefined);
  }

  return (
    <div className={styles.stack1}>
      {pull && (
        <a href={`https://github.com/${pull.repo}/pull/${pull.number}`} target="_blank" rel="noopener noreferrer">
          {pull.repo}#{pull.number}
        </a>
      )}
      {thread.state !== 'ended' && publishesBranches(agent.protocol) && (
        <>
          <button type="button" className="btn btn-secondary sm" disabled={!!blocked} onClick={() => setTitle(last)}>
            {name}
          </button>
          {blocked && <p className={styles.muted}>{blocked}</p>}
        </>
      )}
      {title !== undefined && (
        <Dialog title={name} onClose={() => void close()} asks>
          <form
            className={styles.rename}
            onSubmit={(e) => {
              e.preventDefault();
              void askPublish(thread.conversationId, thread.root, title, `${name}: ${title}`);
              setTitle(undefined);
            }}
          >
            <p className={styles.muted}>
              Your agent commits and pushes <strong>every file in its copy that Git does not ignore</strong>, also files that a command made.
            </p>
            <p className={styles.muted}>
              {pull ? (
                <>
                  The commits go to <strong>{pull.repo}#{pull.number}</strong>. If it is merged or closed, your agent opens a new draft with this title.
                </>
              ) : (
                <>
                  It also writes the description and opens a draft in <strong>{repo}</strong> from the branch {branch}.
                </>
              )}
            </p>
            {onView && (
              <button type="button" className="btn btn-secondary" onClick={onView}>
                See what changed
              </button>
            )}
            <Field label="Title" value={title} maxLength={LIMITS.docTitleLength} onChange={setTitle} data-autofocus />
            <button type="submit" className="btn btn-primary" disabled={!title.trim() || !!blocked}>
              {pull ? 'Publish' : 'Open a draft'}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  );
}

export function SessionDetails({ thread, folder, repo, agent, send }: { thread: Thread; folder?: string; repo?: string; agent?: UserDTO; send: (text: string) => unknown }) {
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
          {viewing && <ChangesDialog thread={thread} agentId={agent!.id} where={where} send={send} onClose={() => setViewing(false)} />}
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
          {apart && agent && <Publish thread={thread} agent={agent} repo={repo} branch={branch!} onView={blocked ? undefined : () => setViewing(true)} />}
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
