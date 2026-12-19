// The Coding agents window (R-035, D-103): a sidebar of what waits for the user and one team's or
// project's conversations and card runs, grouped by state (R-105), beside the open conversation or
// a new question. A conversation is a prompt and the messages that name it, in the user's direct
// chat with the agent (D-102). On a phone the list, a conversation and a new question each take the
// whole screen.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { asksAnywhere, listsSessions, takesFiles, TERMINAL, type UserDTO } from '../../../shared/types';
import {
  asleep,
  blockedBy,
  folderName,
  ownAgents,
  seatFor,
  short,
  STARTING,
  THREAD_STATE,
  threadCard,
  threadGroup,
  threadProject,
  threadTitle,
  useAgentThreads,
  useWorkspaces,
  projectsOf,
  type Thread,
} from '../agents';
import { askAgent, loadChat, loadOlder, noteLink } from '../chat';
import type { ChatConversation } from '../e2ee/keyring';
import type { Attachment } from '../files';
import { useLinkedRepos } from '../linkedRepos';
import { actions, useAppState } from '../store';
import { Banner } from '../ui/Banner';
import { IconButton } from '../ui/IconButton';
import { Menu, MenuDivider, MenuGroup, MenuItem, MenuRadioGroup, MenuRadioItem } from '../ui/Menu';
import { BackIcon, BellIcon, CloseIcon, FolderIcon, NewChatIcon, PanelRightIcon, PlusIcon, SearchIcon, UsersIcon, DownIcon, BoardIcon, CardIcon } from './icons';
import styles from './Agents.module.css';
import { AgentBrief } from './AgentBrief';
import { Avatar } from './Avatar';
import { pickInTabs } from './Tabs';
import { AgentDialog } from './AgentDialog';
import { AgentAsks } from './AgentAsks';
import { AgentSetup } from './AgentSetup';
import { AgentThread, Box, BranchIcon, useFileList } from './AgentThread';
import { useNarrow } from './BoardParts';
import { SessionCard } from './SessionCard';
import { SessionDetails } from './SessionDetails';
import { TerminalSessions } from './TerminalSessions';
import { NewProject } from './NewProject';
import { MachinePick, ModelButton, useStartPick } from './HarnessPicker';
import { Popover, SetupButton } from './SessionControls';

const SCOPE_KEY = 'webchat.agentsScope';

/** A part the right sidebar of a conversation shows. */
type Rail = 'details' | 'card';

export function AgentsView() {
  const conversations = useAppState((s) => s.conversations);
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const open = useAppState((s) => s.agentThread);
  const brief = useAppState((s) => s.agentBrief);
  const { chats, threads } = useAgentThreads();
  const agents = useMemo(() => ownAgents(users, meId), [users, meId]);
  // Read once here, as it scans every agent chat, and handed to the parts that list folders.
  const spaces = useWorkspaces(agents);
  const thread = threads.find((t) => t.root === open);
  const [dialog, setDialog] = useState<'connect' | 'settings' | null>(null);
  // A new question: the main pane's default on a wide screen, a screen of its own on a phone.
  const [composing, setComposing] = useState(false);
  // The team or project a new question starts in, when it was started from that row.
  const [start, setStart] = useState<Start>({});
  // Each click opens a fresh box, so a row's + sets its team or folder again even after a change in the box.
  const [opened, setOpened] = useState(0);
  useEffect(() => {
    if (open || brief) setComposing(false);
  }, [open, brief]);
  const agentOf = (t: Thread) => agents.find((a) => conversations[t.conversationId]?.members.some((m) => m.userId === a.id));
  // Where a conversation is answered: its agent's folder of the repository its prompt names, or its laptop.
  const seatOf = (t: Thread) => {
    const agent = agentOf(t);
    return agent && seatFor(agent, t.repo);
  };

  // The window shows every chat with an agent, so it loads them, and they count as read while it shows.
  const ids = chats.map((c) => c.id).join();
  useEffect(() => {
    for (const id of ids.split(',').filter(Boolean)) void loadChat(Number(id));
  }, [ids]);

  const back = () => {
    setComposing(false);
    actions.setAgentsOpen(true);
  };
  const shown = thread ? 'thread' : brief ? 'brief' : composing ? 'new' : null;
  const [width, setWidth] = useState(300);
  // The right sidebar of the open conversation: its card (R-104) or what it runs with (R-072).
  const docs = useAppState((s) => s.docs);
  const narrow = useNarrow();
  const card = thread?.kind === 'card' ? threadCard(thread, docs, conversations) : undefined;
  const hasDetails = !!thread && (!!thread.about || !!thread.steps?.length);
  // A choice holds for the conversation it was made in. Any other opens with its card, or else its
  // details; on a phone, where the sidebar takes the timeline's place, it opens closed.
  const [picked, setPicked] = useState<{ root: string; rail: Rail | null }>();
  const rail = picked && picked.root === thread?.root ? picked.rail : narrow ? null : card ? 'card' : hasDetails ? 'details' : null;
  const resize = (w: number) => setWidth(Math.max(220, Math.min(480, w)));
  const drag = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    const move = (ev: PointerEvent) => resize(w0 + ev.clientX - x0);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <section className={`chat agents-window${shown ? ' is-main' : ''}`} style={{ '--agents-side': `${width}px` } as React.CSSProperties}>
      <AgentsSidebar
        threads={threads}
        spaces={spaces}
        chats={chats}
        agents={agents}
        selected={thread?.root ?? (brief ? '' : 'new')}
        onNew={(at = {}) => {
          setStart(at);
          setOpened((n) => n + 1);
          actions.setAgentsOpen(true);
          setComposing(true);
        }}
        onConnect={() => setDialog('connect')}
        onSettings={() => setDialog('settings')}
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
        {thread ? (
          <>
            <ThreadHead
              thread={thread}
              agent={agentOf(thread)}
              space={projectsOf(spaces).find((p) => p.id === thread.workspace || p.also?.includes(thread.workspace!))?.title}
              onBack={back}
              card={card}
              hasDetails={hasDetails}
              rail={rail}
              onRail={(to) => setPicked({ root: thread.root, rail: rail === to ? null : to })}
            />
            <AgentThread
              key={thread.root}
              thread={thread}
              rail={rail === 'card' && card ? <SessionCard docId={card.docId} section={card.section} /> : rail === 'details' && <SessionDetails thread={thread} />}
              seat={seatOf(thread)}
              folder={spaces.find((s) => s.id === thread.workspace)?.folder}
              agentId={conversations[thread.conversationId]?.members.find((m) => m.userId !== meId)?.userId ?? 0}
            />
          </>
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
          <NewChat key={opened} start={start} threads={threads} spaces={spaces} onClose={back} />
        )}
      </div>
      {dialog === 'connect' && <AgentDialog onClose={() => setDialog(null)} />}
      {dialog === 'settings' && <AgentSetup onClose={() => setDialog(null)} />}
    </section>
  );
}

/** The open conversation's head, as a path: its project, then its title. Where it runs shows on hover. */
function ThreadHead({
  thread,
  agent,
  space,
  onBack,
  card,
  hasDetails,
  rail,
  onRail,
}: {
  thread: Thread;
  agent: UserDTO | undefined;
  /** The title of the folder project (R-085) a chat with no team runs in. */
  space: string | undefined;
  onBack: () => void;
  card: ReturnType<typeof threadCard>;
  hasDetails: boolean;
  /** What the right sidebar shows now. */
  rail: Rail | null;
  /** Shows a part in the right sidebar, or hides the one that shows. */
  onRail: (to: Rail) => void;
}) {
  const projects = useAppState((s) => s.projects);
  const project = projects[card?.projectId ?? thread.project ?? -1];
  // Where it runs, as "Ann's laptop · Claude Code"; a proposal is its repository's.
  const title = threadTitle(thread);
  const where =
    thread.kind === 'proposal'
      ? `Proposed in ${short(thread.repo)}`
      : [agent?.displayName, thread.harness].filter(Boolean).join(' · ');
  return (
    <header className="agents-head">
      <span className="agents-back"><IconButton variant="ghost" label="Back to the list" icon={<BackIcon />} onClick={onBack} /></span>
      <div className="agents-head-text" title={where}>
        {project ? <Avatar name={project.name} seed={project.id + 5} size={22} square /> : <FolderIcon width={18} height={18} />}
        <span>{project?.name ?? space ?? (thread.repo ? short(thread.repo) : 'No team')}</span>
        <span aria-hidden="true">/</span>
        <span className="agents-head-title">{title.length > 50 ? `${title.slice(0, 49)}…` : title}</span>
      </div>
      {card && (
        <button type="button" className="btn btn-secondary" onClick={() => actions.setBoardOpen(card.projectId, card.section)}>
          Open card
        </button>
      )}
      {hasDetails && <IconButton variant="ghost" size="sm" className={`agents-rail-toggle${rail === 'details' ? ' is-on' : ''}`} label="Show or hide details" aria-pressed={rail === 'details'} icon={<PanelRightIcon width={16} height={16} />} onClick={() => onRail('details')} />}
      {card && <IconButton variant="ghost" size="sm" className={`agents-rail-toggle${rail === 'card' ? ' is-on' : ''}`} label="Show or hide the card" aria-pressed={rail === 'card'} icon={<CardIcon width={16} height={16} />} onClick={() => onRail('card')} />}
    </header>
  );
}

/** The pull request a card's run opened, and whether it is a draft, ready, or merged. */
function usePullOf() {
  const pulls = useAppState((s) => s.github?.pulls);
  const drafts = useMemo(
    () => new Map([...(pulls?.authored ?? []), ...(pulls?.reviewRequested ?? [])].map((p) => [`${p.repo.toLowerCase()}#${p.number}`, p.draft])),
    [pulls],
  );
  return (t: Thread) => {
    const run = t.messages.findLast((m) => m.run && 'pull' in m.run && m.run.pull)?.run;
    const pull = run && 'pull' in run ? run.pull : undefined;
    if (!pull) return undefined;
    if (t.messages.some((m) => m.run?.kind === 'merged')) return { ...pull, state: 'merged' as const };
    // A run opens its pull request as a draft; GitHub's list says once it is ready.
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

/**
 * The window's sidebar (R-038, R-105): New chat, what waits for the user in every team and project,
 * then the conversations and card runs of the one its head picked, by state. Its foot holds the
 * agents' own actions; on a phone they drop from the gear in its head instead.
 */
type Spaces = ReturnType<typeof useWorkspaces>;

function AgentsSidebar({
  threads: all,
  spaces,
  chats,
  agents,
  selected,
  onNew,
  onConnect,
  onSettings,
}: {
  threads: Thread[];
  spaces: Spaces;
  chats: ChatConversation[];
  agents: UserDTO[];
  selected: string;
  onNew: (at?: Start) => void;
  onConnect: () => void;
  onSettings: () => void;
}) {
  const meId = useAppState((s) => s.me?.id);
  const projects = useAppState((s) => s.projects);
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  // Which chats have loaded only their newest page, as one string, so a new message renders nothing here.
  const partial = useAppState((s) => chats.filter((c) => s.messages[c.id] && !s.historyComplete[c.id]).map((c) => c.id).join());
  const pullOf = usePullOf();
  // Searching narrows every list to the chats whose title holds the words.
  const [query, setQuery] = useState<string | null>(null);
  const q = query?.trim().toLowerCase();
  const shown = useMemo(() => (q ? all.filter((t) => threadTitle(t).toLowerCase().includes(q)) : all), [all, q]);
  const [menu, setMenu] = useState<'gear' | 'project' | null>(null);
  // A folder picked in New project is no project until Create names it (K-125, D-193).
  const [pending, setPending] = useState<string[]>([]);
  const folderProjects = useMemo(() => projectsOf(spaces.filter((w) => !pending.includes(w.id))), [spaces, pending]);
  const toggle = (m: NonNullable<typeof menu>) => setMenu(menu === m ? null : m);
  // Only projects one of the user's agents is in: an agent reads a project's board only as its member (rule 5).
  const mine = useMemo(
    () =>
      Object.values(projects)
        .filter((p) => meId !== undefined && p.memberIds.includes(meId) && agents.some((a) => p.memberIds.includes(a.id)))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [projects, meId, agents],
  );
  // Where each conversation lives: `t:` and its team, `f:` and its folder project (R-085), or `none`.
  const homes = useMemo(() => {
    // A chat in a folder that joined a project later shows under that project (R-088).
    const space = new Map(folderProjects.flatMap((p) => [p.id, ...(p.also ?? [])].map((id) => [id, p.id] as const)));
    return new Map(
      all.map((t) => {
        // A team's chat stays under its team, even when it ran in one of the agent's local folders.
        const id = threadProject(t, docs, conversations);
        if (id != null && mine.some((p) => p.id === id)) return [t.root, `t:${id}`];
        const folder = t.workspace && space.get(t.workspace);
        return [t.root, folder ? `f:${folder}` : 'none'];
      }),
    );
  }, [all, docs, conversations, mine, folderProjects]);
  const hasLoose = [...homes.values()].includes('none');
  // The team or project the list shows, kept per browser; the newest conversation's until one is picked.
  const [picked, setPicked] = useState(() => {
    try {
      return localStorage.getItem(SCOPE_KEY);
    } catch {
      return null;
    }
  });
  const known = picked === 'all' || mine.some((p) => `t:${p.id}` === picked) || folderProjects.some((w) => `f:${w.id}` === picked) || (picked === 'none' && hasLoose);
  const scope = (known ? picked : all[0] && homes.get(all[0].root)) ?? 'all';
  const pick = (to: string) => {
    setPicked(to);
    try {
      localStorage.setItem(SCOPE_KEY, to);
    } catch {
      // Private browsing: the choice lasts for this visit.
    }
  };
  // A conversation opened from anywhere, such as the bell or a board's peek, brings its team's list with it.
  const home = homes.get(selected);
  useEffect(() => {
    if (home && home !== scope && scope !== 'all') pick(home);
  }, [selected, home]);
  const team = mine.find((p) => `t:${p.id}` === scope);
  const folder = folderProjects.find((w) => `f:${w.id}` === scope);
  const groups: Record<ReturnType<typeof threadGroup>, Thread[]> = { waiting: [], working: [], done: [], settled: [] };
  for (const t of shown) {
    const group = threadGroup(t, pullOf(t)?.state === 'merged');
    // What waits for the user shows whatever the list is on, and a search looks everywhere.
    if (group === 'waiting' || q || scope === 'all' || homes.get(t.root) === scope) groups[group].push(t);
  }
  const waitingAll = all.filter((t) => threadGroup(t, false) === 'waiting');
  const [settledOpen, setSettledOpen] = useState(false);
  const busy = new Map<string, number>();
  for (const t of all) if (t.state === 'working') busy.set(homes.get(t.root)!, (busy.get(homes.get(t.root)!) ?? 0) + 1);
  const working = (at: string) => (busy.has(at) ? `${busy.get(at)} working` : undefined);

  const awake = agents.some((a) => a.online);
  // An agent runs several cards at once, so the head says how many go (R-037).
  const running = all.filter((t) => t.kind === 'card' && t.state === 'working').length;
  const status =
    agents.length === 0
      ? 'No agent connected'
      : awake
        ? `Online${running ? ` · ${running} ${running === 1 ? 'card' : 'cards'} running` : ''}`
        : agents.some((a) => a.lastSeen === null)
          ? STARTING
          : asleep(Math.max(0, ...agents.map((a) => a.lastSeen ?? 0)) || null);

  const row = (t: Thread, start?: ReactNode, end?: ReactNode) => {
    const pull = pullOf(t);
    return (
      <button
        key={t.root}
        type="button"
        className="agents-row"
        aria-current={selected === t.root || undefined}
        onClick={(event) => pickInTabs({ kind: 'agents', thread: t.root }, event) || actions.setAgentsOpen(true, t.root)}
      >
        {start}
        <span className="agents-row-title">{threadTitle(t)}</span>
        {end ?? (pull && <PullMark pull={pull} />)}
      </button>
    );
  };
  // The agents' own actions: in the foot, or on a phone in the gear's menu.
  const own = (role?: 'menuitem') => (
    <>
      <button type="button" role={role} className="agents-row" onClick={() => (setMenu(null), onConnect())}>
        <PlusIcon width={18} height={18} />
        Connect agent
      </button>
      {agents.length > 0 && (
        <button type="button" role={role} className="agents-row" onClick={() => (setMenu(null), onSettings())}>
          <BotIcon />
          Agent settings
        </button>
      )}
    </>
  );

  return (
    <aside className="agents-side" aria-label="Coding agents">
      <header className="agents-side-head">
        <div className="agents-side-title">
          <Menu
            width="260px"
            renderTrigger={(trigger) => (
              <button type="button" {...trigger} className={styles.scope} title={folder && `${folder.folders.join(' · ')} · ${folder.agent.displayName}`}>
                <strong>{team?.name ?? folder?.title ?? (scope === 'none' ? 'No team' : 'Coding agents')}</strong>
                <DownIcon width={16} height={16} />
              </button>
            )}
          >
            <MenuRadioGroup label="Team or project" value={scope} onChange={pick}>
              <MenuRadioItem value="all" label="All teams and projects" />
              {mine.length > 0 && (
                <MenuGroup title="Teams">
                  {mine.map((p) => (
                    <MenuRadioItem key={p.id} value={`t:${p.id}`} label={p.name} icon={<UsersIcon />} description={working(`t:${p.id}`)} />
                  ))}
                </MenuGroup>
              )}
              {/* A local folder joins only through New project, as a workspace, which screens call a project, never under teams (D-188, R-088). */}
              <MenuGroup title="Projects">
                {folderProjects.map((w) => (
                  <MenuRadioItem
                    key={w.id}
                    value={`f:${w.id}`}
                    label={w.title}
                    icon={<FolderIcon />}
                    description={[working(`f:${w.id}`), w.folders.length > 1 && w.folders.map(folderName).join(' · ')].filter(Boolean).join(' · ') || undefined}
                  />
                ))}
                <MenuItem label="New project" icon={<PlusIcon />} onClick={() => setMenu('project')} />
              </MenuGroup>
              {hasLoose && <MenuRadioItem value="none" label="No team" description={working('none')} />}
            </MenuRadioGroup>
            {!!folder?.teams.length && <MenuDivider />}
            {folder?.teams.map((id) => (
              <MenuItem key={id} label={`Disconnect from ${projects[id]?.name ?? 'a team you left'}`} onClick={() => void noteLink(folder.agent.id, folder.id, id, false, `Disconnect ${folder.title} from ${projects[id]?.name ?? 'a team'}`)} />
            ))}
          </Menu>
          <span>
            <span className={`agents-dot${awake ? ' is-on' : ''}`} aria-hidden="true" />
            {status}
          </span>
        </div>
        {/* The bell opens the oldest chat that waits for the user. */}
        <span className="agents-bell">
          <IconButton
            variant="ghost"
            label={`What waits for you, ${waitingAll.length}`}
            icon={<BellIcon width={18} height={18} />}
            disabled={waitingAll.length === 0}
            onClick={() => actions.setAgentsOpen(true, waitingAll.at(-1)!.root)}
          />
          {waitingAll.length > 0 && <span className="agents-bell-dot" aria-hidden="true" />}
        </span>
        <IconButton
          variant="ghost"
          label="Search chats"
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
              {own('menuitem')}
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
            onKeyDown={(e) => e.key === 'Escape' && setQuery(null)}
          />
        </label>
      )}
      <div className="agents-side-list">
        <button
          type="button"
          className="agents-row"
          aria-current={selected === 'new' || undefined}
          onClick={() => onNew(team ? { project: team.id } : folder ? { project: 0, repo: `${folder.agent.id} ${folder.id}` } : undefined)}
        >
          <NewChatIcon width={18} height={18} />
          Ask your agent
        </button>
        {groups.waiting.length > 0 && (
          <>
            <h3 className="agents-side-h">Waiting for you</h3>
            {groups.waiting.map((t) => row(t, <AskIcon />, <span className="agents-row-end is-warn">{THREAD_STATE[t.state].label}</span>))}
          </>
        )}
        {groups.working.length > 0 && (
          <>
            <h3 className="agents-side-h">Working</h3>
            {groups.working.map((t) => row(t))}
          </>
        )}
        {groups.done.length > 0 && (
          <>
            <h3 className="agents-side-h">Done</h3>
            {/* An answer needs no word; a draft or a failure says which it is, unless its pull request's mark does. */}
            {groups.done.map((t) => row(t, undefined, t.state !== 'answered' && !pullOf(t) ? <span className="agents-row-end">{THREAD_STATE[t.state].label}</span> : undefined))}
          </>
        )}
        {/* A chat loads its newest page first, so older conversations wait for a tap. */}
        {partial && (
          <button type="button" className="btn btn-ghost sm" onClick={() => partial.split(',').forEach((id) => void loadOlder(Number(id)))}>
            Show earlier chats
          </button>
        )}
        {groups.settled.length > 0 && (
          <div className={styles.settledGroup}>
            <button type="button" className={`agents-side-h ${styles.settled}`} aria-expanded={settledOpen || !!q} onClick={() => setSettledOpen(!settledOpen)}>
              <span>Settled</span>
              {groups.settled.length}
              <DownIcon width={14} height={14} />
            </button>
            {(settledOpen || q) && groups.settled.map((t) => row(t))}
          </div>
        )}
      </div>
      <footer className="agents-side-foot">{own()}</footer>
      {/* Outside the list, whose scrolling would cut them. */}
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

/** A new question's team, 0 for none, its repository, or with no team the key of its folder or workspace, and the machine picked. */
type Start = { project?: number; repo?: string; agent?: number };

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

/**
 * A new question (R-038): the box asks in one of the user's projects, about one of its repositories
 * or its board alone, or in No project, about one of the agent's folders or none, with the harness and model picked, in the user's own setup (D-165).
 */
function NewChat({ start, threads, spaces, onClose }: { start: Start; threads: Thread[]; spaces: Spaces; onClose: () => void }) {
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const myName = useAppState((s) => s.me?.displayName);
  const projects = useAppState((s) => s.projects);
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const [picked, setPicked] = useState<Start>(start);
  const agents = useMemo(() => ownAgents(users, meId), [users, meId]);
  const mine = useMemo(
    () =>
      Object.values(projects)
        .filter((p) => meId !== undefined && p.memberIds.includes(meId))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [projects, meId],
  );
  const linked = useLinkedRepos(mine.map((p) => p.id));
  // The agents that can work in a project: the user's own that are members, since one reads a board only as one (rule 5).
  const membersOf = (projectId: number) => agents.filter((a) => projects[projectId]?.memberIds.includes(a.id));
  const agentIn = (projectId: number) => membersOf(projectId).find((a) => a.id === picked.agent) ?? membersOf(projectId)[0];
  // A project's repositories: those it links (D-050), or on a server with no GitHub App, the agent's folders.
  const reposOf = (projectId: number) => {
    const view = linked[projectId];
    return view && !view.configured ? (agentIn(projectId)?.agentRepos.map((s) => s.repo) ?? []) : (view?.repos ?? []);
  };
  // What a question can be about: a repository, or '' for the board alone, which a project that links
  // none always offers, and on a server with no GitHub App, every project.
  const choicesOf = (projectId: number) => {
    const repos = reposOf(projectId);
    return repos.length && linked[projectId]?.configured !== false ? repos : [...repos, ''];
  };
  const askable = mine.filter((p) => agentIn(p.id));
  // Outside every project, a chat runs in one of the user's agents' folders or workspaces (R-085), or
  // with No folder in an empty one on the laptop of the agent picked, with no board in its brief.
  const spaceList = projectsOf(spaces);
  const folders: Array<{ key: string; agent: UserDTO; name: string; path: string; repo?: string; workspace?: string; teams?: number[] }> = [
    ...agents.flatMap((a) => a.agentRepos.map((s) => ({ key: `${a.id} ${s.repo}`, agent: a, name: short(s.repo), path: s.repo, repo: s.repo }))),
    ...spaceList.map((w) => ({ key: `${w.agent.id} ${w.id}`, agent: w.agent, name: w.title, path: w.folder, workspace: w.id, teams: w.teams })),
  ];
  // With nothing picked, a question starts where the newest one ran: in its folder or folder project when it had no team.
  const last = threads[0];
  const lastSpace = last?.workspace ? spaceList.find((p) => p.id === last.workspace || p.also?.includes(last.workspace!)) : undefined;
  const lastFolder = lastSpace ? `${lastSpace.agent.id} ${lastSpace.id}` : folders.find((f) => last?.repo && f.repo === last.repo)?.key;
  const at = picked.project === undefined && last && !threadProject(last, docs, conversations) && lastFolder ? { project: 0, repo: lastFolder } : picked;
  const outside = at.project === 0 || !askable.length;
  // The project picked, else the newest conversation's, else the first; then its repository picked, or its first.
  const project = outside
    ? undefined
    : (askable.find((p) => p.id === at.project) ??
      askable.find((p) => threads[0] && p.id === threadProject(threads[0], docs, conversations)) ??
      askable[0]);
  const folder = outside ? (folders.find((f) => f.key === at.repo) ?? (at.repo === '' ? undefined : folders[0])) : undefined;
  const repos = project ? choicesOf(project.id) : [];
  // A team's question can also run in a folder of its agent's that the user connected to the team, for them alone.
  const spacesHere = project ? folders.filter((f) => f.workspace && f.agent.id === agentIn(project.id)?.id) : [];
  const local = spacesHere.filter((f) => f.teams?.includes(project!.id));
  // A folder's key holds a space, which no repository's name does, so one value names either.
  const inFolder = local.find((f) => f.key === at.repo);
  const where = folder ?? inFolder;
  const repo = outside ? folder?.repo : inFolder ? undefined : (repos.find((r) => r === at.repo) ?? repos[0]);
  const agent = folder?.agent ?? (outside ? (agents.find((a) => a.id === picked.agent) ?? agents[0]) : project && agentIn(project.id));
  // A folder is on one machine; a team offers its member agents, and No folder any of the user's.
  const machines = folder ? [folder.agent] : project ? membersOf(project.id) : agents;
  const { harness, model, effort, mode, setMode, button } = useStartPick(agent, true);
  const fileList = useFileList(agent, where?.workspace ? { workspace: where.workspace } : { repo });
  // With no repository, the agent answers from the board alone, on its laptop (R-038).
  const blocked = !agent
    ? 'Connect your agent first: Connect agent, below the list.'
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
          attachments,
        }),
      );
    } catch (err) {
      actions.addToast({ conversationId: null, title: 'Question not sent', body: (err as Error).message });
      throw err;
    }
  }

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
          {/* A terminal's session, continued here, in the user's own setup (R-072), once a later version turns it on. */}
          {TERMINAL.on && agent && repo && listsSessions(seatFor(agent, repo)?.protocol ?? 0) && (
            <div className="agents-new-sessions">
              <TerminalSessions key={`${project?.id ?? ''}:${repo}`} agent={agent} project={project} repo={repo} />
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
              {/* One picker for both homes a chat can have: a team, or a project that is a folder on the agent's machine (R-085). */}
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
                  </select>
                  <DownIcon className="agents-pick-arrow" />
                </span>
              )}
              {/* A repository's key names no path, only a workspace's does. */}
              {where?.workspace && folderName(where.path).toLowerCase() !== where.name.toLowerCase() && (
                <span className="agents-where-path" title={where.path}>
                  {folderName(where.path)}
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
