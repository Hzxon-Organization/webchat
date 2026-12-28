import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { asksAnywhere, LIMITS, listsSessions, takesFiles, takesSchedules, worksApart, type UserDTO } from '../../../shared/types';
import {
  asleep,
  blockedBy,
  folderName,
  ownAgents,
  pinnedFirst,
  seatFor,
  short,
  snoozeChoices,
  snoozedUntil,
  startsAt,
  STARTING,
  THREAD_STATE,
  threadCard,
  threadGroup,
  threadProject,
  threadPull,
  threadTitle,
  unsentNotes,
  useAgentThreads,
  useWorkspaces,
  projectsOf,
  agentTeams,
  codeTitle,
  searchThreads,
  folderOf,
  homeOf,
  sessionCodes,
  type Thread,
} from '../agents';
import { askAgent, loadChat, loadRest, noteLink, notePinned, noteRenamed, noteSettled, noteSnoozed, saveDraft } from '../chat';
import { dragSideways } from '../drag';
import type { ChatConversation } from '../e2ee/keyring';
import type { Attachment } from '../files';
import { useLinkedRepos } from '../linkedRepos';
import { actions, useAppState, type Start } from '../store';
import { Banner } from '../ui/Banner';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { IconButton } from '../ui/IconButton';
import { Menu, MenuGroup, MenuItem } from '../ui/Menu';
import { ConfirmAgent } from './ConfirmAgent';
import { closeTyped } from './ConfirmHost';
import { BackIcon, CheckIcon, CloseIcon, ResetIcon, FolderIcon, ClockIcon, MoreIcon, NewChatIcon, PanelRightIcon, PencilIcon, PinIcon, PlusIcon, SearchIcon, UsersIcon, DownIcon, BoardIcon, GridIcon, UsageIcon } from './icons';
import styles from './Agents.module.css';
import { AgentBrief } from './AgentBrief';
import { ProjectTile } from './Avatar';
import { formatUntil } from './format';
import { pickInTabs } from './Tabs';
import { AgentDialog } from './AgentDialog';
import { AgentAsks, PaneFocus } from './AgentAsks';
import { AgentSetup } from './AgentSetup';
import { AgentThread, Box, BranchIcon, useFileList } from './AgentThread';
import { Schedules } from './Schedules';
import { SessionCard } from './SessionCard';
import { SessionDetails } from './SessionDetails';
import { TerminalSessions } from './TerminalSessions';
import { NewProject } from './NewProject';
import { Unsent } from './Unsent';
import { MachinePick, ModelButton, useStartPick } from './HarnessPicker';
import { Popover, SetupButton } from './SessionControls';

const PANES = { 1: 'One session', 2: 'Two side by side', 4: 'Four in a grid' };

const wideQuery = matchMedia('(min-width: 1100px)');
const useWide = () =>
  useSyncExternalStore(
    (change) => {
      wideQuery.addEventListener('change', change);
      return () => wideQuery.removeEventListener('change', change);
    },
    () => wideQuery.matches,
  );

const back = () => actions.setAgentsOpen(true);

export function AgentsView() {
  const conversations = useAppState((s) => s.conversations);
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const open = useAppState((s) => s.agentThread);
  const grid = useAppState((s) => s.agentGrid);
  const wide = useWide();
  const brief = useAppState((s) => s.agentBrief);
  const { chats, threads } = useAgentThreads();
  const agents = useMemo(() => ownAgents(users, meId), [users, meId]);
  const spaces = useWorkspaces(agents);
  const thread = threads.find((t) => t.root === open);
  const [dialog, setDialog] = useState<'connect' | 'settings' | 'usage' | 'schedules' | null>(null);
  const timed = agents.filter((a) => takesSchedules(a.protocol));
  const [renaming, setRenaming] = useState<Thread>();
  const begun = useAppState((s) => s.agentStart);
  const agentOf = (t: Thread) => agents.find((a) => conversations[t.conversationId]?.members.some((m) => m.userId === a.id));

  const [found, setFound] = useState<Found>();
  useEffect(() => setFound((f) => (f?.root === open ? f : undefined)), [open]);

  const ids = chats.map((c) => c.id).join();
  useEffect(() => {
    for (const id of ids.split(',').filter(Boolean)) void loadChat(Number(id));
  }, [ids]);

  const gridded = grid && wide;
  const shown = thread || gridded ? 'thread' : brief ? 'brief' : begun ? 'new' : null;
  const [width, setWidth] = useState(300);
  const pane = (t: Thread) => <SessionPane key={t.root} thread={t} agent={agentOf(t)} spaces={spaces} found={found?.root === t.root ? found : undefined} onRename={setRenaming} />;
  const resize = (w: number) => setWidth(Math.max(220, Math.min(480, w)));
  const drag = (e: React.PointerEvent) => dragSideways(e, (by) => resize(width + by));

  return (
    <section className={`chat agents-window${shown ? ' is-main' : ''}`} style={{ '--agents-side': `${width}px` } as React.CSSProperties}>
      <AgentsSidebar
        threads={threads}
        spaces={spaces}
        chats={chats}
        agents={agents}
        selected={thread?.root ?? (brief ? '' : 'new')}
        panes={wide ? grid?.panes : undefined}
        wide={wide}
        onFound={setFound}
        onRename={setRenaming}
        onNew={(at) => actions.startSession(at)}
        onConnect={() => setDialog('connect')}
        onSettings={() => setDialog('settings')}
        onUsage={() => setDialog('usage')}
        onSchedules={timed.length ? () => setDialog('schedules') : undefined}
      />
      <div
        className="agents-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        aria-valuemin={220}
        aria-valuemax={480}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={drag}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0;
          if (d) {
            e.preventDefault();
            resize(width + d);
          }
        }}
      />
      <div className="agents-main">
        {gridded ? (
          <div className={styles.grid}>
            {grid.panes.map((root, at) => {
              const t = threads.find((x) => x.root === root);
              return (
                <PaneFocus.Provider key={at} value={at === grid.focus}>
                  <section
                    className={styles.pane}
                    aria-label={`Pane ${at + 1}`}
                    data-focused={at === grid.focus || undefined}
                    onPointerDown={() => actions.focusPane(at)}
                    onFocus={() => actions.focusPane(at)}
                  >
                    {t ? pane(t) : <p className="agents-empty">Pick a session from the list.</p>}
                  </section>
                </PaneFocus.Provider>
              );
            })}
          </div>
        ) : thread ? (
          pane(thread)
        ) : brief ? (
          <>
            <header className="agents-head">
              <span className="agents-back"><IconButton variant="ghost" label="Back to the list" icon={<BackIcon />} onClick={back} /></span>
              <div className="agents-head-text">
                <strong>Before it starts</strong>
              </div>
            </header>
            <AgentBrief brief={brief} />
          </>
        ) : agents.length === 0 ? (
          <div className="agents-new">
            <h1>Connect your coding agent</h1>
            <p className="agents-empty">
              Your coding agent is Claude Code, Codex or another harness on your machine. It answers your questions about
              your team’s code and works on the roadmap cards you hand it.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => setDialog('connect')}>
              Connect agent
            </button>
          </div>
        ) : (
          <NewChat key={begun?.n ?? 0} start={begun ?? {}} send={begun?.send} threads={threads} spaces={spaces} onClose={back} />
        )}
      </div>
      {dialog === 'connect' && <AgentDialog onClose={() => setDialog(null)} />}
      {(dialog === 'settings' || dialog === 'usage') && <AgentSetup usage={dialog === 'usage'} onClose={() => setDialog(null)} />}
      {dialog === 'schedules' && timed.length > 0 && <Schedules agents={timed} threads={threads} onClose={() => setDialog(null)} />}
      {renaming && <RenameChat thread={renaming} onClose={() => setRenaming(undefined)} />}
    </section>
  );
}

export function RenameChat({ thread, onClose }: { thread: Thread; onClose: () => void }) {
  const title = threadTitle(thread).replace(/\s+/g, ' ').slice(0, LIMITS.docTitleLength);
  const [name, setName] = useState(title);
  return (
    <Dialog title="Rename chat" onClose={() => void closeTyped(name !== title, onClose)}>
      <form
        className={styles.rename}
        onSubmit={(e) => {
          e.preventDefault();
          if (name !== title) void noteRenamed(thread.conversationId, thread.root, name.trim());
          onClose();
        }}
      >
        <Field label="Name" description="Leave it empty to show the first message." value={name} maxLength={LIMITS.docTitleLength} onChange={setName} onFocus={(e) => e.currentTarget.select()} data-autofocus />
        <button type="submit" className="btn btn-primary">
          Save
        </button>
      </form>
    </Dialog>
  );
}

const SessionPane = memo(function SessionPane({ thread, agent, spaces, found, onRename }: { thread: Thread; agent: UserDTO | undefined; spaces: Spaces; found: Found | undefined; onRename: (thread: Thread) => void }) {
  const meId = useAppState((s) => s.me?.id);
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const [rail, setRail] = useState(false);
  const card = thread.kind === 'card' ? threadCard(thread, docs, conversations) : undefined;
  const space = spaces.find((s) => s.id === thread.workspace);
  return (
    <>
      <ThreadHead
        thread={thread}
        agent={agent}
        space={folderOf(projectsOf(spaces), thread.workspace)?.title}
        onBack={back}
        card={card}
        rail={rail}
        onRail={() => setRail(!rail)}
        onRename={() => onRename(thread)}
      />
      <AgentThread
        thread={thread}
        found={found}
        rail={
          rail &&
          ((send) => (
            <>
              {card && <SessionCard docId={card.docId} section={card.section} onOpen={() => actions.setBoardOpen(card.projectId, card.section)} />}
              <SessionDetails thread={thread} folder={space?.folder} repo={thread.repo || space?.repo} agent={agent} send={send} />
            </>
          ))
        }
        seat={agent && seatFor(agent, thread.repo)}
        agentId={conversations[thread.conversationId]?.members.find((m) => m.userId !== meId)?.userId ?? 0}
      />
    </>
  );
});

function ThreadHead({
  thread,
  agent,
  space,
  onBack,
  card,
  rail,
  onRail,
  onRename,
}: {
  thread: Thread;
  agent: UserDTO | undefined;
  space: string | undefined;
  onBack: () => void;
  card: ReturnType<typeof threadCard>;
  rail: boolean;
  onRail: () => void;
  onRename: () => void;
}) {
  const projects = useAppState((s) => s.projects);
  const project = projects[card?.projectId ?? thread.project ?? -1];
  const title = threadTitle(thread);
  const code = useAppState(sessionCodes)?.codes.get(thread.root);
  const where =
    thread.kind === 'proposal'
      ? `Proposed in ${short(thread.repo)}`
      : [agent?.displayName, thread.harness].filter(Boolean).join(' · ');
  return (
    <header className="agents-head">
      <span className="agents-back"><IconButton variant="ghost" label="Back to the list" icon={<BackIcon />} onClick={onBack} /></span>
      <div className="agents-head-text" title={where}>
        {project ? <ProjectTile project={project} size={22} /> : <FolderIcon width={18} height={18} />}
        <span className="agents-head-team">{project?.name ?? space ?? (thread.repo ? short(thread.repo) : 'No team')}</span>
        <span className="agents-head-team" aria-hidden="true">/</span>
        {code && <span className={styles.code}>{code}</span>}
        <span className="agents-head-title">{title.length > 50 ? `${title.slice(0, 49)}…` : title}</span>
      </div>
      {thread.kind !== 'card' && <IconButton variant="ghost" size="sm" label="Rename" icon={<PencilIcon width={16} height={16} />} onClick={onRename} />}
      <IconButton variant="ghost" size="sm" className={`agents-rail-toggle${rail ? ' is-on' : ''}`} label={card ? 'Show or hide the card and details' : 'Show or hide details'} aria-pressed={rail} icon={<PanelRightIcon width={16} height={16} />} onClick={onRail} />
    </header>
  );
}

function usePullOf() {
  const pulls = useAppState((s) => s.github?.pulls);
  const drafts = useMemo(
    () => new Map([...(pulls?.authored ?? []), ...(pulls?.reviewRequested ?? [])].map((p) => [`${p.repo.toLowerCase()}#${p.number}`, p.draft])),
    [pulls],
  );
  return (t: Thread) => {
    const pull = threadPull(t);
    if (!pull) return undefined;
    if (t.messages.some((m) => m.run?.kind === 'merged')) return { ...pull, state: 'merged' as const };
    return { ...pull, state: drafts.get(`${pull.repo.toLowerCase()}#${pull.number}`) === false ? ('ready' as const) : ('draft' as const) };
  };
}

function PullMark({ pull }: { pull: { number: number; state: 'draft' | 'ready' | 'merged' } }) {
  const words = { draft: 'Draft pull request', ready: 'Pull request ready for review', merged: 'Merged pull request' }[pull.state];
  return (
    <span className="agents-pr" title={`${words} #${pull.number}`} aria-label={`${words} #${pull.number}`}>
      {pull.state === 'merged' ? (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="18" cy="18" r="3" />
          <circle cx="6" cy="6" r="3" />
          <path d="M6 21V9a9 9 0 0 0 9 9" />
        </svg>
      ) : (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={pull.state === 'draft' ? '3 2.5' : undefined} aria-hidden="true">
          <path d="M6 3v12" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="18" r="3" />
          <path d="M18 15V8a2 2 0 0 0-2-2h-5" />
          <polyline points="13 3 10 6 13 9" />
        </svg>
      )}
      #{pull.number}
    </span>
  );
}

type Spaces = ReturnType<typeof useWorkspaces>;
type Found = { root: string; message: number };

const FOLDS = { done: true, working: true, settled: false };
type FoldGroup = keyof typeof FOLDS;
const foldKey = (group: FoldGroup) => `webchat.agentsFold.${group}`;

function savedFolds() {
  const folds = { ...FOLDS };
  try {
    for (const group of Object.keys(FOLDS) as FoldGroup[]) {
      const saved = localStorage.getItem(foldKey(group));
      if (saved) folds[group] = saved === 'open';
    }
  } catch {
  }
  return folds;
}

function FoldHeader({ name, count, open, onClick }: { name: string; count: number; open: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`agents-side-h ${styles.fold}`} aria-expanded={open} onClick={onClick}>
      <span>{name}</span>
      {count}
      <DownIcon width={14} height={14} />
    </button>
  );
}

function useSnoozeEnds(threads: Thread[]) {
  const next = Math.min(...threads.map((t) => snoozedUntil(t) ?? startsAt(t) ?? Infinity));
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    if (next === Infinity) return;
    const draw = () => setDrawn(Date.now());
    const timer = setTimeout(draw, next - Date.now());
    // A timer can stand still while the computer sleeps.
    document.addEventListener('visibilitychange', draw);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', draw);
    };
  }, [next, drawn]);
}

function SnoozeItems({ onPick }: { onPick: (until: number) => void }) {
  return (
    <MenuGroup title="Snooze">
      {snoozeChoices().map(({ label, until }) => (
        <MenuItem key={label} label={label} description={formatUntil(until)} onClick={() => onPick(until)} />
      ))}
    </MenuGroup>
  );
}

function AgentsSidebar({
  threads: all,
  spaces,
  chats,
  agents,
  selected,
  panes,
  wide,
  onFound,
  onRename,
  onNew,
  onConnect,
  onSettings,
  onUsage,
  onSchedules,
}: {
  threads: Thread[];
  spaces: Spaces;
  chats: ChatConversation[];
  agents: UserDTO[];
  selected: string;
  panes: string[] | undefined;
  wide: boolean;
  onFound: (found: Found | undefined) => void;
  onRename: (thread: Thread) => void;
  onNew: (at?: Start) => void;
  onConnect: () => void;
  onSettings: () => void;
  onUsage: () => void;
  onSchedules: (() => void) | undefined;
}) {
  const meId = useAppState((s) => s.me?.id);
  const users = useAppState((s) => s.users);
  const projects = useAppState((s) => s.projects);
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const partial = useAppState((s) => chats.filter((c) => s.messages[c.id] && !s.historyComplete[c.id]).map((c) => c.id).join());
  const unsearched = useAppState((s) => chats.some((c) => !s.historyComplete[c.id]));
  const pullOf = usePullOf();
  const messages = useAppState((s) => s.messages);
  const sending = useAppState((s) => s.pending);
  const notes = useMemo(() => unsentNotes({ messages, pending: sending }, chats), [messages, sending, chats]);
  const [query, setQuery] = useState<string | null>(null);
  const q = query?.trim();
  const codes = useAppState(sessionCodes)?.codes;
  const { threads: shown, lines } = useMemo(() => (q ? searchThreads(all, q, codes) : { threads: all, lines: undefined }), [all, q, codes]);
  const [menu, setMenu] = useState<'gear' | 'project' | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  const folderProjects = useMemo(() => projectsOf(spaces.filter((w) => !pending.includes(w.id))), [spaces, pending]);
  const toggle = (m: NonNullable<typeof menu>) => setMenu(menu === m ? null : m);
  const homes = useMemo(() => {
    const teams = agentTeams(projects, meId, agents.map((a) => a.id)).map((p) => p.id);
    return new Map(all.map((t) => [t.root, homeOf(threadProject(t, docs, conversations), t.workspace, teams, folderProjects)]));
  }, [all, docs, conversations, projects, meId, agents, folderProjects]);
  useSnoozeEnds(all);
  const groups: Record<ReturnType<typeof threadGroup>, Thread[]> = { waiting: [], working: [], done: [], settled: [] };
  for (const t of q ? shown : pinnedFirst(shown)) {
    const group = threadGroup(t, pullOf(t)?.state === 'merged');
    groups[group].push(t);
  }
  const [folds, setFolds] = useState(savedFolds);
  const fold = (group: FoldGroup) => {
    const open = !folds[group];
    setFolds({ ...folds, [group]: open });
    try {
      localStorage.setItem(foldKey(group), open ? 'open' : 'closed');
    } catch {
    }
  };
  const [swiped, setSwiped] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const awake = agents.some((a) => a.online);
  const status =
    agents.length === 0
      ? 'No agent connected'
      : awake
        ? undefined
        : agents.some((a) => a.lastSeen === null)
          ? STARTING
          : asleep(Math.max(0, ...agents.map((a) => a.lastSeen ?? 0)) || null);

  const row = (t: Thread, start?: ReactNode, end?: ReactNode, settle?: boolean) => {
    const pull = pullOf(t);
    const until = snoozedUntil(t);
    const line = lines?.get(t.root);
    const pane = panes?.indexOf(t.root) ?? -1;
    const home = homes.get(t.root)!;
    const team = home.startsWith('t:') ? projects[Number(home.slice(2))] : undefined;
    const folder = home.startsWith('f:') ? folderProjects.find((w) => `f:${w.id}` === home) : undefined;
    const button = (
      <button
        type="button"
        className={`agents-row${line ? ` ${styles.foundRow}` : ''}`}
        aria-current={selected === t.root || undefined}
        onClick={(event) => {
          onFound(line && { root: t.root, message: line.message });
          ((!panes || event.metaKey || event.ctrlKey) && pickInTabs({ kind: 'agents', thread: t.root }, event)) || actions.openSession(t.root);
        }}
      >
        {start ?? (team ? <ProjectTile project={team} size={18} /> : folder && <FolderIcon width={18} height={18} />)}
        <span className="agents-row-title" title={team?.name ?? folder?.title}>
          {codes?.get(t.root) && <span className={styles.code}>{codes.get(t.root)} </span>}
          {threadTitle(t)}
        </span>
        {t.mark?.pinned && <PinIcon width={13} height={13} className="agents-row-end" role="img" aria-hidden={undefined} aria-label="Pinned" />}
        {end ?? (until ? <span className="agents-row-end">Until {formatUntil(until)}</span> : pull && <PullMark pull={pull} />)}
        {pane >= 0 && (
          <span className={styles.paneMark} title={`In pane ${pane + 1}`}>
            {pane + 1}
          </span>
        )}
        {line && (
          <span className={styles.found}>
            {line.before}
            <mark>{line.match}</mark>
            {line.after}
          </span>
        )}
      </button>
    );
    const pinned = !!t.mark?.pinned;
    const title = codeTitle(codes?.get(t.root), t);
    return (
      <div
        key={t.root}
        className={styles.settleRow}
        data-swiped={swiped === t.root || undefined}
        style={{ '--actions': settle === undefined ? 1 : 2 } as React.CSSProperties}
        onTouchStart={(e) => (touch.current = e.touches.length > 1 ? null : { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY })}
        onTouchEnd={(e) => {
          if (!touch.current || e.touches.length) return;
          const dx = e.changedTouches[0]!.clientX - touch.current.x;
          if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(e.changedTouches[0]!.clientY - touch.current.y)) return;
          e.preventDefault();
          setSwiped(dx < 0 ? t.root : null);
        }}
      >
        {button}
        <span>
          <Menu placement="below-end" renderTrigger={(trigger) => <IconButton {...trigger} variant="ghost" size="sm" label={`More for ${title}`} icon={<MoreIcon width={16} height={16} />} />}>
            {t.kind !== 'card' && <MenuItem label="Rename" icon={<PencilIcon />} onClick={() => (setSwiped(null), onRename(t))} />}
            <MenuItem label={pinned ? 'Unpin' : 'Pin'} icon={<PinIcon />} onClick={() => (setSwiped(null), void notePinned(t.conversationId, t.root, !pinned))} />
            <SnoozeItems onPick={(end) => (setSwiped(null), void noteSnoozed(t.conversationId, t.root, end))} />
          </Menu>
          {settle !== undefined && (
            <IconButton
              variant="ghost"
              size="sm"
              label={`${settle ? 'Settle' : until ? 'End the snooze of' : 'Unsettle'} ${title}`}
              icon={settle ? <CheckIcon width={16} height={16} /> : <ResetIcon width={16} height={16} />}
              onClick={() => (setSwiped(null), void (until ? noteSnoozed(t.conversationId, t.root, 0) : noteSettled(t.conversationId, t.root, title, settle)))}
            />
          )}
        </span>
      </div>
    );
  };

  return (
    <aside className="agents-side" aria-label="Coding agents">
      <header className="agents-side-head">
        <div className="agents-side-title">
          <strong>Coding agents</strong>
          {status && (
            <span>
              <span className="agents-dot" aria-hidden="true" />
              {status}
            </span>
          )}
        </div>
        {wide && agents.length > 0 && (
          <Menu placement="below-end" renderTrigger={(trigger) => <IconButton {...trigger} variant="ghost" label="Panes" icon={<GridIcon width={18} height={18} />} />}>
            {([1, 2, 4] as const).map((count) => (
              <MenuItem key={count} label={PANES[count]} checked={(panes?.length ?? 1) === count} onClick={() => actions.setPanes(count)} />
            ))}
          </Menu>
        )}
        <IconButton
          variant="ghost"
          label="Search chats"
          data-search
          aria-expanded={query !== null}
          icon={<SearchIcon width={18} height={18} />}
          onClick={() => setQuery(query === null ? '' : null)}
        />
        <span className="agents-gear-wrap">
          <IconButton
            variant="ghost"
            label="Agent options"
            aria-haspopup="menu"
            aria-expanded={menu === 'gear'}
            icon={<GearIcon />}
            onClick={() => toggle('gear')}
          />
          {menu === 'gear' && (
            <Popover className="agents-gear-menu" role="menu" label="Agent options" onClose={() => setMenu(null)}>
              <button type="button" role="menuitem" className="agents-row" onClick={() => (setMenu(null), onConnect())}>
                <PlusIcon width={18} height={18} />
                Connect agent
              </button>
              {agents.length > 0 && (
                <button type="button" role="menuitem" className="agents-row" onClick={() => (setMenu(null), onSettings())}>
                  <BotIcon />
                  Agent settings
                </button>
              )}
              {agents.length > 0 && (
                <button type="button" role="menuitem" className="agents-row" onClick={() => (setMenu(null), onUsage())}>
                  <UsageIcon width={18} height={18} />
                  Usage
                </button>
              )}
              {agents.length > 0 && (
                <button type="button" role="menuitem" className="agents-row" onClick={() => setMenu('project')}>
                  <FolderIcon width={18} height={18} />
                  New project
                </button>
              )}
            </Popover>
          )}
        </span>
      </header>
      {query !== null && (
        <label className="agents-folder-search agents-side-search">
          <SearchIcon width={16} height={16} />
          <input
            type="search"
            autoFocus
            value={query}
            placeholder="Search chats"
            aria-label="Search chats"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.currentTarget.closest('aside')!.querySelector<HTMLElement>('[data-search]')?.focus();
              setQuery(null);
            }}
          />
        </label>
      )}
      <div className="agents-side-list">
        <Unsent messages={notes} one="change to your sessions" many="changes to your sessions" />
        {Object.values(users).map((u) => u.unconfirmed && !u.deleted && <ConfirmAgent key={u.id} user={u} />)}
        <button
          type="button"
          className="agents-row"
          aria-current={selected === 'new' || undefined}
          onClick={() => onNew()}
        >
          <NewChatIcon width={18} height={18} />
          Ask your agent
        </button>
        {onSchedules && (
          <button type="button" className="agents-row" onClick={onSchedules}>
            <ClockIcon width={18} height={18} />
            Scheduled tasks
          </button>
        )}
        {q && unsearched && <p className={styles.unsearched}>Older messages are not searched yet.</p>}
        {groups.waiting.length + groups.done.length > 0 && (
          <>
            <FoldHeader name="Done" count={groups.waiting.length + groups.done.length} open={folds.done || !!q} onClick={() => fold('done')} />
            {(folds.done || q) && (
              <>
                {groups.waiting.map((t) => row(t, <AskIcon />, <span className="agents-row-end is-warn">{THREAD_STATE[t.state].label}</span>, true))}
                {groups.done.map((t) => row(t, undefined, t.state !== 'answered' && !pullOf(t) ? <span className="agents-row-end">{THREAD_STATE[t.state].label}</span> : undefined, true))}
              </>
            )}
          </>
        )}
        {groups.working.length > 0 && (
          <>
            <FoldHeader name="Working" count={groups.working.length} open={folds.working || !!q} onClick={() => fold('working')} />
            {(folds.working || q) && groups.working.map((t) => row(t, undefined, startsAt(t) && <span className="agents-row-end">Until {formatUntil(startsAt(t)!)}</span>, t.kind === 'card' || undefined))}
          </>
        )}
        {partial && (
          <button
            type="button"
            className="btn btn-ghost sm"
            disabled={loading}
            onClick={() => {
              setLoading(true);
              void Promise.all(partial.split(',').map((id) => loadRest(Number(id)).catch(() => undefined))).finally(() => setLoading(false));
            }}
          >
            Show earlier chats
          </button>
        )}
        {groups.settled.length > 0 && (
          <div className={styles.settledGroup}>
            <FoldHeader name="Settled" count={groups.settled.length} open={folds.settled || !!q} onClick={() => fold('settled')} />
            {(folds.settled || q) && groups.settled.map((t) => row(t, undefined, undefined, false))}
          </div>
        )}
      </div>
      {menu === 'project' && <NewProject
          agents={agents}
          spaces={spaces}
          onPick={setPending}
          onClose={() => {
            setPending([]);
            setMenu(null);
          }}
        />}
    </aside>
  );
}

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

function NewChat({ start, send, threads, spaces, onClose }: { start: Start; send?: string; threads: Thread[]; spaces: Spaces; onClose: () => void }) {
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const myName = useAppState((s) => s.me?.displayName);
  const projects = useAppState((s) => s.projects);
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const [picked, setPicked] = useState<Start>(start);
  const [apart, setApart] = useState(false);
  const agents = useMemo(() => ownAgents(users, meId), [users, meId]);
  const mine = useMemo(
    () =>
      Object.values(projects)
        .filter((p) => meId !== undefined && p.memberIds.includes(meId))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [projects, meId],
  );
  const linked = useLinkedRepos(mine.map((p) => p.id));
  const membersOf = (projectId: number) => agents.filter((a) => projects[projectId]?.memberIds.includes(a.id));
  const agentIn = (projectId: number) => membersOf(projectId).find((a) => a.id === picked.agent) ?? membersOf(projectId)[0];
  const reposOf = (projectId: number) => {
    const view = linked[projectId];
    return view && !view.configured ? (agentIn(projectId)?.agentRepos.map((s) => s.repo) ?? []) : (view?.repos ?? []);
  };
  const choicesOf = (projectId: number) => {
    const repos = reposOf(projectId);
    return repos.length && linked[projectId]?.configured !== false ? repos : [...repos, ''];
  };
  const askable = mine.filter((p) => agentIn(p.id));
  const spaceList = projectsOf(spaces);
  const folders: Array<{ key: string; agent: UserDTO; name: string; path: string; repo?: string; workspace?: string; teams?: number[]; hosted?: boolean }> = [
    ...agents.flatMap((a) => a.agentRepos.map((s) => ({ key: `${a.id} ${s.repo}`, agent: a, name: short(s.repo), path: s.repo, repo: s.repo }))),
    ...spaceList.map((w) => ({ key: `${w.agent.id} ${w.id}`, agent: w.agent, name: w.title, path: w.folder, workspace: w.id, teams: w.teams, hosted: !!w.repo })),
  ];
  const last = threads[0];
  const lastSpace = folderOf(spaceList, last?.workspace);
  const lastFolder = lastSpace ? `${lastSpace.agent.id} ${lastSpace.id}` : folders.find((f) => last?.repo && f.repo === last.repo)?.key;
  const at = picked.project === undefined && last && !threadProject(last, docs, conversations) && lastFolder ? { project: 0, repo: lastFolder } : picked;
  const outside = at.project === 0 || !askable.length;
  const project = outside
    ? undefined
    : (askable.find((p) => p.id === at.project) ??
      askable.find((p) => threads[0] && p.id === threadProject(threads[0], docs, conversations)) ??
      askable[0]);
  const folder = outside ? (folders.find((f) => f.key === at.repo) ?? (at.repo === '' ? undefined : folders[0])) : undefined;
  const repos = project ? choicesOf(project.id) : [];
  const spacesHere = project ? folders.filter((f) => f.workspace && f.agent.id === agentIn(project.id)?.id) : [];
  const local = spacesHere.filter((f) => f.teams?.includes(project!.id));
  const inFolder = local.find((f) => f.key === at.repo);
  const where = folder ?? inFolder;
  const repo = outside ? folder?.repo : inFolder ? undefined : (repos.find((r) => r === at.repo) ?? repos[0]);
  const agent = folder?.agent ?? (outside ? (agents.find((a) => a.id === picked.agent) ?? agents[0]) : project && agentIn(project.id));
  const machines = folder ? [folder.agent] : project ? membersOf(project.id) : agents;
  const { harness, model, effort, mode, setMode, button } = useStartPick(agent, true);
  const fileList = useFileList(agent, where?.workspace ? { workspace: where.workspace } : { repo });
  const canApart = !!agent && worksApart(agent.protocol) && !!(repo || where?.hosted);
  const blocked = !agent
    ? 'Connect your agent first: Connect agent, in the gear menu above the list.'
    : agent.lastSeen === null
      ? STARTING
      : outside && !repo && !folder?.workspace && !asksAnywhere(agent.protocol)
        ? 'Your agent is too old to answer with no folder. Run webchat-agent setup in a terminal on your machine to update it.'
        : blockedBy(seatFor(agent, repo ?? ''));
  const loading = !!project && !linked[project.id];
  const target = project?.name ?? folder?.name;

  async function ask(text: string, attachments: Attachment[]) {
    try {
      actions.setAgentsOpen(
        true,
        await askAgent(agent!.id, project?.id, repo || undefined, text, {
          harness,
          ...(model && { model }),
          ...(effort && { effort }),
          own: true,
          mode,
          ...(where?.workspace && { workspace: where.workspace }),
          ...(apart && canApart && { worktree: true as const }),
          attachments,
        }),
      );
    } catch (err) {
      actions.addToast({ conversationId: null, title: 'Question not sent', body: (err as Error).message });
      throw err;
    }
  }

  const first = useRef(send);
  useEffect(() => {
    const text = first.current;
    if (!text || loading || (!blocked && !harness)) return;
    first.current = undefined;
    if (!blocked) void ask(text, []).then(() => saveDraft('agents:ask', ''), () => undefined);
  }, [harness, blocked, loading]);

  const modelButton = button && <ModelButton up {...button} />;
  const modeButton = <SetupButton own mode={mode} onMode={setMode} />;

  return (
    <div className="agents-new">
      <header className="agents-head agents-new-head">
        <IconButton variant="ghost" label="Close" icon={<CloseIcon />} onClick={onClose} />
        <div className="agents-head-text">
          <strong>Ask your agent</strong>
        </div>
      </header>
      <div className="agents-new-body">
        <AgentAsks />
        <h1>
          {myName && <span className="agents-new-hello">{greeting()}, {myName.split(' ')[0]}</span>}
          What should your agent look at?
        </h1>
        <div className="agents-new-form">
          {agent && repo && listsSessions(seatFor(agent, repo)?.protocol ?? 0) && (
            <div className="agents-new-sessions">
              <TerminalSessions key={`${agent.id}:${project?.id ?? ''}:${repo}`} agent={agent} project={project} repo={repo} />
            </div>
          )}
          {blocked && <Banner status={blocked === STARTING ? 'info' : 'warning'} title={blocked} />}
          <div className="agents-new-chips">
            {modelButton}
            {modeButton}
          </div>
          <div className="agents-new-box">
            <Box
              name="agents:ask"
              first={send}
              pill
              placeholder={target ? `Ask in ${target}…` : 'Ask anything'}
              canSend={!blocked && !loading}
              onSend={ask}
              attach={!!agent && takesFiles(agent.protocol)}
              commands={harness ? fileList.commands?.[harness] : undefined}
              files={fileList.files}
              onWant={fileList.want}
              model={modelButton}
            />
          </div>
          {(project || (outside && agent)) && (
            <div className="agents-where agents-new-where">
              <span className="agents-pick" title={folder?.path}>
                {project ? <UsersIcon width={16} height={16} /> : <FolderIcon width={16} height={16} />}
                <select
                  aria-label="Team or project"
                  value={project ? String(project.id) : `f:${folder?.key ?? ''}`}
                  onChange={(e) => {
                    const v = e.target.value;
                    setPicked({ ...(v.startsWith('f:') ? { project: 0, repo: v.slice(2) } : { project: Number(v) }), agent: agent?.id });
                  }}
                >
                  {askable.length > 0 && (
                    <optgroup label="Teams">
                      {askable.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Projects">
                    {folders.map((f) => (
                      <option key={f.key} value={`f:${f.key}`}>
                        {f.name}
                      </option>
                    ))}
                  </optgroup>
                  <option value="f:">No team</option>
                </select>
                <DownIcon className="agents-pick-arrow" />
              </span>
              {project && (
                <span className="agents-pick">
                  {inFolder ? <FolderIcon width={16} height={16} /> : repo ? <BranchIcon /> : <BoardIcon />}
                  <select
                    aria-label="Repository or folder"
                    value={inFolder?.key ?? repo ?? ''}
                    onChange={(e) => {
                      const v = e.target.value;
                      const drop = v.startsWith('-') && local.find((f) => f.key === v.slice(1));
                      if (drop) return void noteLink(drop.agent.id, drop.workspace!, project.id, false, `Disconnect ${drop.name} from ${project.name}`);
                      const add = v.startsWith('+') && spacesHere.find((f) => f.key === v.slice(1));
                      if (add) void noteLink(add.agent.id, add.workspace!, project.id, true, `Connect ${add.name} to ${project.name}`);
                      setPicked({ project: project.id, repo: add ? add.key : v, agent: agent?.id });
                    }}
                  >
                    {repos.filter(Boolean).map((r) => (
                      <option key={r} value={r}>
                        {short(r)}
                      </option>
                    ))}
                    {local.length > 0 && (
                      <optgroup label="My folders">
                        {local.map((f) => (
                          <option key={f.key} value={f.key}>
                            {f.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {spacesHere.length > local.length && (
                      <optgroup label="Connect a folder, for you only">
                        {spacesHere
                          .filter((f) => !local.includes(f))
                          .map((f) => (
                            <option key={f.key} value={`+${f.key}`}>
                              {f.name}
                            </option>
                          ))}
                      </optgroup>
                    )}
                    {repos.includes('') && <option value="">Board only</option>}
                    {local.length > 0 && (
                      <optgroup label="Disconnect from this team">
                        {local.map((f) => (
                          <option key={f.key} value={`-${f.key}`}>
                            {f.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  <DownIcon className="agents-pick-arrow" />
                </span>
              )}
              {where?.workspace && folderName(where.path).toLowerCase() !== where.name.toLowerCase() && (
                <span className="agents-where-path" title={where.path}>
                  {folderName(where.path)}
                </span>
              )}
              {canApart && (
                <span className="agents-pick">
                  {apart ? <BranchIcon /> : <FolderIcon width={16} height={16} />}
                  <select aria-label="Where the agent works" value={apart ? 'copy' : ''} onChange={(e) => setApart(e.target.value === 'copy')}>
                    <option value="">Your folder</option>
                    <option value="copy">Its own copy</option>
                  </select>
                  <DownIcon className="agents-pick-arrow" />
                </span>
              )}
              {agent && <MachinePick agents={machines} agent={agent} onPick={(id) => setPicked({ ...at, agent: id })} />}
              {modeButton}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const icon = (children: ReactNode) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
const AskIcon = () =>
  icon(
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.3 2.4c-.5.2-.8.6-.8 1.1v.5" />
      <circle cx="12" cy="17" r=".6" fill="currentColor" />
    </>,
  );
const BotIcon = () =>
  icon(
    <>
      <path d="M12 8V4H8" />
      <rect x="4" y="8" width="16" height="12" rx="2" />
      <path d="M2 14h2" />
      <path d="M20 14h2" />
      <path d="M15 13v2" />
      <path d="M9 13v2" />
    </>,
  );
const GearIcon = () =>
  icon(
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>,
  );
