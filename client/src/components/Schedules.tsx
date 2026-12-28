import { useEffect, useState } from 'react';
import { attendedOnly, LIMITS, PERMISSION_MODES, type PermissionMode, type UserDTO } from '../../../shared/types';
import { agentOf, awaySince, blockedBy, short, THREAD_STATE, useAgentChats, type Thread } from '../agents';
import { forUnattended, botPick } from '../bots';
import { holdReloadWhile } from '../build';
import { newClientId, tellSchedule, tooLong } from '../chat';
import { DAYS, daysWords, foldSchedules, type Scheduled, type Task } from '../schedules';
import { actions, useAppState } from '../store';
import { Banner } from '../ui/Banner';
import { Checkbox } from '../ui/Checkbox';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { IconButton } from '../ui/IconButton';
import { List, ListItem } from '../ui/List';
import { Menu, MenuItem } from '../ui/Menu';
import { Select } from '../ui/Select';
import { TextArea } from '../ui/TextArea';
import { confirmAction } from './ConfirmHost';
import { formatListTime, formatTime, formatUntil } from './format';
import { effortWord, MODE_WORDS, modelName, offered, useHarnessPick } from './HarnessPicker';
import { MoreIcon, PlusIcon } from './icons';
import styles from './Schedules.module.css';

const STATE_WORDS: Record<NonNullable<Scheduled['state']>, string> = {
  saving: 'Waiting for your agent to save it',
  removing: 'Waiting for your agent to remove it',
  lost: 'Not saved: your agent did not confirm it in time',
  stale: 'Your agent has not confirmed your last change',
};

const stops = (agent: UserDTO | undefined) => awaySince(agent) !== undefined;

function send({ agent, task }: Pick<Scheduled, 'agent' | 'task'>, change: Partial<Task> | 'remove') {
  const sentAt = Math.max(Date.now(), task.sentAt + 1);
  const name = task.text.slice(0, 80);
  if (change === 'remove') return void tellSchedule(agent, { id: task.id, sentAt, remove: true }, `Remove the scheduled task ${name}`);
  void tellSchedule(agent, { ...task, ...change, sentAt }, `Schedule ${name}`);
}

export function Schedules({ agents, threads, onClose }: { agents: UserDTO[]; threads: Thread[]; onClose: () => void }) {
  const chats = useAgentChats();
  const users = useAppState((s) => s.users);
  const me = useAppState((s) => s.me);
  const messages = useAppState((s) => s.messages);
  const pending = useAppState((s) => s.pending);
  const loading = useAppState((s) => chats.some((c) => !s.historyComplete[c.id]));
  const [, setDrawn] = useState(0);
  const [edited, setEdited] = useState<Scheduled | 'new'>();
  useEffect(() => {
    const timer = setInterval(() => setDrawn(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const rows = chats.flatMap((chat) => {
    const agent = agents.find((a) => a.id === agentOf({ users, me }, chat)?.id);
    return agent ? foldSchedules(messages[chat.id] ?? [], me!.id, agent.id, pending, Date.now(), awaySince(agent)) : [];
  });
  if (edited) return <TaskForm agents={agents} rows={rows} row={edited === 'new' ? undefined : edited} onBack={() => setEdited(undefined)} onClose={onClose} />;

  return (
    <Dialog
      title="Scheduled tasks"
      onClose={onClose}
      width={600}
      footer={
        <button type="button" className="btn btn-primary" disabled={loading} onClick={() => setEdited('new')}>
          <PlusIcon width={16} height={16} /> New task
        </button>
      }
    >
      {[...new Set(agents.map((a) => blockedBy(a)))].map((why) => why && <Banner key={why} status="warning" title={why} />)}
      {rows.some((row) => stops(users[row.agent])) && <Banner status="info" title="You can still pause or remove a task. It counts before your agent starts one." />}
      {rows.length === 0 && <p className={styles.note}>{loading ? 'Loading your tasks…' : 'No tasks yet. At the times you choose, your agent starts a chat and works in its own copy of a repository.'}</p>}
      {rows.length > 0 && (
        <List hasDividers isFlush>
          {rows.map((row) => (
            <TaskRow
              key={row.task.id}
              row={row}
              machine={agents.length > 1 ? users[row.agent]?.displayName : undefined}
              blocked={!!blockedBy(users[row.agent])}
              stops={row.state !== 'lost' && stops(users[row.agent])}
              last={threads.filter((t) => t.task?.id === row.task.id).sort((a, b) => b.messages[0]!.id - a.messages[0]!.id)[0]}
              onEdit={() => setEdited(row)}
              onOpen={(root) => {
                onClose();
                actions.openSession(root);
              }}
            />
          ))}
        </List>
      )}
    </Dialog>
  );
}

function TaskRow({ row, machine, blocked, stops, last, onEdit, onOpen }: { row: Scheduled; machine?: string; blocked: boolean; stops: boolean; last?: Thread; onEdit: () => void; onOpen: (root: string) => void }) {
  const { task, state, next, skipped } = row;
  const due = last?.messages[0]!.prompt;
  const ran = due?.kind === 'due' && `Last run: ${formatListTime(due.at)}${last!.state === 'ended' ? '' : ` (${THREAD_STATE[last!.state].label})`}`;
  const facts = [`${daysWords(task.days)} at ${formatTime(new Date(`2026-01-01T${task.at}`).getTime())}`, short(task.repo), task.harness, task.model && modelName(task.model), task.effort && effortWord(task.effort), task.mode && MODE_WORDS[task.mode][0], machine];
  const waits = !!next && next < Date.now();
  const times = [task.paused ? 'Paused' : next && `${waits ? 'Due since' : 'Next run:'} ${formatUntil(next)}`, ran];
  return (
    <ListItem
      label={<span className={styles.text}>{task.text}</span>}
      description={
        <>
          <span className={styles.line}>{facts.filter(Boolean).join(' · ')}</span>
          <span className={styles.line}>{times.filter(Boolean).join(' · ')}</span>
          {waits && <span className={styles.line}>It starts once its last run has ended and fewer than {LIMITS.scheduledRuns} other tasks work.</span>}
          {skipped && <span className={styles.line}>Skipped: {formatListTime(skipped)}. Your computer was off, or other runs took too long.</span>}
          {state && <strong className={`${styles.line} ${styles[state] ?? ''}`}>{STATE_WORDS[state]}</strong>}
        </>
      }
      endContent={
        (last || !blocked || stops) && (
          <Menu placement="below-end" renderTrigger={(trigger) => <IconButton {...trigger} variant="ghost" size="sm" label={`More for ${task.text.slice(0, 80)}`} icon={<MoreIcon width={16} height={16} />} />}>
            {last && <MenuItem label="Open the last run" onClick={() => onOpen(last.root)} />}
            {(!blocked || stops) && (
              <>
                {!blocked && <MenuItem label="Change" onClick={onEdit} />}
                {(!blocked || !task.paused || state === 'saving') && <MenuItem label={task.paused ? 'Resume' : 'Pause'} onClick={() => send(row, { paused: task.paused ? undefined : true })} />}
                <MenuItem
                  label="Remove"
                  destructive
                  onClick={() => void confirmAction({ title: 'Remove this task?', body: 'It never runs again. The chats it started stay.', confirmLabel: 'Remove' }).then((yes) => yes && send(row, 'remove'))}
                />
              </>
            )}
          </Menu>
        )
      }
    />
  );
}

function TaskForm({ agents, rows, row, onBack, onClose }: { agents: UserDTO[]; rows: Scheduled[]; row?: Scheduled; onBack: () => void; onClose: () => void }) {
  const [start] = useState(() => ({ agent: row?.agent ?? (agents.find((a) => a.online) ?? agents[0]!).id, task: row?.task ?? { id: newClientId(), sentAt: 0, at: '09:00', days: [1, 2, 3, 4, 5], text: '', repo: '', mode: 'auto' as const, asks: true as const, events: true as const } }));
  const [form, setForm] = useState<{ agent: number; task: Task }>(start);
  const { task } = form;
  const change = (next: Partial<Task>) => setForm({ ...form, task: { ...task, ...next } });
  const agent = agents.find((a) => a.id === form.agent) ?? agents[0]!;
  const list = forUnattended(useHarnessPick(agent, true).list);
  const pick = botPick(list, task, offered);
  const attended = list?.find((h) => h.reason === attendedOnly(h.name));
  const { models, efforts } = list?.find((h) => h.name === pick.harness) ?? {};
  const levels = efforts?.[pick.model ?? ''] ?? efforts?.[''] ?? [];
  const repos = [...new Set([...agent.agentRepos.map((s) => s.repo), ...(row ? [row.task.repo] : [])])];
  const repo = task.repo || repos[0];
  const mode = task.mode ?? 'default';
  const full = !row && rows.filter((r) => r.agent === agent.id && r.state !== 'lost').length >= LIMITS.schedules;
  const problem = blockedBy(agent) || (full && `Your agent holds ${LIMITS.schedules} tasks, which is the most it can. Remove one first.`) || (!repo && 'Connect a folder of a GitHub repository to your agent first.');
  const dirty = form !== start;
  useEffect(() => (dirty ? holdReloadWhile(() => true) : undefined), [dirty]);
  const leave = async (then: () => void) => {
    if (!dirty || (await confirmAction({ title: 'Leave without saving?', body: 'What you changed in this task is lost.', confirmLabel: 'Leave' }))) then();
  };
  return (
    <Dialog
      title={row ? 'Change task' : 'New task'}
      maxHeight="min(760px, 90dvh)"
      onClose={() => void leave(onClose)}
      asks
      width={600}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={() => void leave(onBack)}>
            Cancel
          </button>
          <button type="submit" form="task-form" className="btn btn-primary" disabled={!!problem || !task.text.trim() || !!tooLong(task.text) || !task.days.length || !task.at || !list || !pick.canRun}>
            Save
          </button>
        </>
      }
    >
      <form
        id="task-form"
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          send({ agent: agent.id, task }, { text: task.text.trim(), repo, harness: pick.harness, model: pick.model, effort: pick.effort, mode });
          onBack();
        }}
      >
        {problem && <Banner status="warning" title={problem} />}
        <TextArea label="What should your agent do?" rows={4} value={task.text} placeholder="Check for outdated dependencies and say which are safe to update." description={tooLong(task.text)} onChange={(text) => change({ text })} data-autofocus />
        <fieldset className={styles.days}>
          <legend>Days</legend>
          {DAYS.map(([day, name]) => (
            <Checkbox key={day} label={name} checked={task.days.includes(day)} onChange={(on) => change({ days: on ? [...task.days, day].sort() : task.days.filter((d) => d !== day) })} />
          ))}
        </fieldset>
        <Field label="Time" type="time" required value={task.at} description="By the clock of the computer it runs on, which must be awake." onChange={(at) => change({ at })} />
        {!row && agents.length > 1 && <Select label="Runs on" value={String(agent.id)} options={agents.map((a) => ({ value: String(a.id), label: a.displayName }))} onChange={(id) => setForm({ agent: Number(id), task: { ...task, repo: '', harness: undefined, model: undefined, effort: undefined } })} />}
        <Select label="Repository" value={repo} options={repos.map((r) => ({ value: r, label: r }))} onChange={(r) => change({ repo: r })} />
        {list && !pick.canRun && <Banner status="warning" title={attended ? `${attended.reason}. Link another one in Agent settings.` : 'No coding agent is linked on this machine. Link one in Agent settings.'} />}
        <div className={styles.pair}>
          <Select label="Coding agent" value={pick.harness} placeholder={list ? undefined : 'Loading…'} options={(list ?? []).map((h) => ({ value: h.name, label: h.name, description: h.reason, disabled: !!h.reason }))} onChange={(harness) => change({ harness, model: undefined, effort: undefined })} />
          {models && <Select label="Model" value={pick.model} options={models.map((m) => ({ value: m, label: modelName(m) }))} onChange={(model) => change({ harness: pick.harness, model, effort: pick.effort })} />}
          {levels.length > 0 && <Select label="Effort" value={pick.effort} options={levels.map((e) => ({ value: e, label: effortWord(e) }))} onChange={(effort) => change({ harness: pick.harness, model: pick.model, effort })} />}
          <Select label="Permissions" value={mode} options={PERMISSION_MODES.map((m) => ({ value: m, label: MODE_WORDS[m][0] }))} onChange={(m) => change({ mode: m as PermissionMode })} />
        </div>
        <p className={styles.note}>
          {MODE_WORDS[mode][1]}
          {mode !== 'auto' && ' A run that asks waits for you, and the next runs of this task wait for it.'}
        </p>
      </form>
    </Dialog>
  );
}
