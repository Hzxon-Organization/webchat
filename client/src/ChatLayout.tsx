import { useEffect, useState } from 'react';
import type { ChatDoc } from './e2ee/keyring';
import { catchFiles } from './drop';
import { lazily } from './lazily';
import { formatRoute, parseRoute, routeOf } from './route';
import { desktopApp } from './push';
import { actions, store, useAppState } from './store';
import { Toasts, UrgentAlert } from './components/Alerts';
import { ChatView } from './components/ChatView';
import { ConfirmHost } from './components/ConfirmHost';
import { MembersDialog, type MembersTarget } from './components/MembersDialog';
import { NewChatDialog, type NewChatMode } from './components/NewChatDialog';
import { AddPeopleDialog, NewChannelDialog, NewDocDialog, ProjectReposDialog } from './components/ProjectDialogs';
import { clampSide, Rail, Sidebar, SidebarResizer } from './components/Sidebar';
import { followTabs, showRoute } from './components/Tabs';
import type { SettingsSection } from './components/SettingsDialog';
import { TitleBar } from './components/TitleBar';
import { fitToVisualViewport } from './viewport';
import { runSignature } from './agents';
import { followRuns } from './runStatus';
import { holdBack } from './ui/Dialog';

const pane = <section className="chat chat-empty" />;
const BoardView = lazily(() => import('./components/BoardView').then((m) => m.BoardView), pane);
const DocView = lazily(() => import('./components/DocView').then((m) => m.DocView), pane);
const RenameDialog = lazily(() => import('./components/DocView').then((m) => m.RenameDialog));
const AgentsView = lazily(() => import('./components/AgentsView').then((m) => m.AgentsView), pane);
const BotsView = lazily(() => import('./components/BotsView').then((m) => m.BotsView), pane);
const GithubView = lazily(() => import('./components/GithubView').then((m) => m.GithubView), pane);
const SettingsDialog = lazily(() => import('./components/SettingsDialog').then((m) => m.SettingsDialog));

const PANES_AFTER_MS = 1500;

export default function SignedIn() {
  return (
    <>
      <ChatLayout />
      <ConfirmHost />
    </>
  );
}

type OpenDialog =
  | { kind: 'new-chat'; mode: NewChatMode }
  | { kind: 'settings'; section: SettingsSection }
  | { kind: 'new-channel'; projectId: number }
  | { kind: 'new-doc'; projectId: number }
  | { kind: 'rename-doc'; doc: ChatDoc }
  | { kind: 'add-people'; target: MembersTarget }
  | { kind: 'members'; target: MembersTarget };

const titleBar = window.webchatDesktop?.titleBar === true;

const WIDTH_KEY = 'webchat.sidebarWidth';

function rememberedWidth() {
  try {
    return clampSide(Number(localStorage.getItem(WIDTH_KEY)) || 300);
  } catch {
    return 300;
  }
}

function followHash() {
  let opening = false;
  const write = (change: typeof history.pushState) => {
    const hash = formatRoute(routeOf(store.get()));
    if (hash !== location.hash) change.call(history, null, '', location.pathname + location.search + hash);
  };
  const open = () => {
    opening = true;
    showRoute(parseRoute(location.hash));
    opening = false;
    write(history.replaceState);
  };
  if (location.hash) open();
  else write(history.replaceState);
  const back = () => (holdBack() ? write(history.pushState) : open());
  window.addEventListener('popstate', back);
  const unsubscribe = store.subscribe(() => {
    if (!opening) write(history.pushState);
  });
  return () => {
    window.removeEventListener('popstate', back);
    unsubscribe();
  };
}

function ChatLayout() {
  const activeId = useAppState((s) => s.activeId);
  const active = useAppState((s) => (s.activeId === null ? undefined : s.conversations[s.activeId]));
  const githubOpen = useAppState((s) => s.githubOpen);
  const agentsOpen = useAppState((s) => s.agentsOpen);
  const botsOpen = useAppState((s) => s.botsOpen);
  const ownSide = agentsOpen || botsOpen;
  const doc = useAppState((s) => (s.docOpen === null ? undefined : s.docs[s.docOpen]));
  const board = useAppState((s) => (s.boardOpen === null ? undefined : s.projects[s.boardOpen]));
  const reposFor = useAppState((s) => s.reposFor);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const target = dialog && ('target' in dialog ? dialog.target : dialog);
  const gone = useAppState((s) => !!target && (('projectId' in target && !s.projects[target.projectId]) || ('conversationId' in target && !s.conversations[target.conversationId])));
  useEffect(() => {
    if (gone) setDialog(null);
  }, [gone]);
  const addPeople = (target: MembersTarget) => setDialog({ kind: 'add-people', target });
  const showMembers = (target: MembersTarget) => setDialog({ kind: 'members', target });
  const showSettings = (section: SettingsSection) => setDialog({ kind: 'settings', section });
  const [sideWidth, setSideWidth] = useState(rememberedWidth);
  const [sideHidden, setSideHidden] = useState(false);
  const resize = (width: number) => {
    setSideWidth(width);
    try {
      localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
    }
  };

  useEffect(fitToVisualViewport, []);
  useEffect(catchFiles, []);
  useEffect(followHash, []);
  useEffect(() => {
    const timer = setTimeout(() => [AgentsView, BoardView, BotsView, DocView, GithubView].forEach((view) => view.load().catch(() => undefined)), PANES_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => (desktopApp ? followTabs() : undefined), []);
  const runs = useAppState(runSignature);
  useEffect(() => void followRuns().catch(() => undefined), [runs]);

  return (
    <div
      className={`layout ${activeId !== null || githubOpen !== null || ownSide || doc || board ? 'has-active' : ''} ${ownSide ? 'agents-open' : ''} ${sideHidden ? 'side-hidden' : ''} ${desktopApp ? 'has-title-bar' : ''}`}
      style={{ '--side-width': `${sideWidth}px` } as React.CSSProperties}
    >
      {desktopApp && <TitleBar mac={titleBar} onToggleSide={() => setSideHidden(!sideHidden)} />}
      <Rail onSettings={showSettings} />
      <div className="frame">
        {!ownSide && (
          <>
            <Sidebar
              onNewChat={() => setDialog({ kind: 'new-chat', mode: 'person' })}
              onNewProject={() => setDialog({ kind: 'new-chat', mode: 'project' })}
              onNewChannel={(projectId) => setDialog({ kind: 'new-channel', projectId })}
              onAddPeople={(projectId) => addPeople({ kind: 'project', projectId })}
              onMembers={(projectId) => showMembers({ kind: 'project', projectId })}
              onRepos={(projectId) => actions.setReposFor(projectId)}
              onNewDoc={(projectId) => setDialog({ kind: 'new-doc', projectId })}
              onRenameDoc={(doc) => setDialog({ kind: 'rename-doc', doc })}
              onSettings={showSettings}
            />
            <SidebarResizer width={sideWidth} onChange={resize} />
          </>
        )}
        {githubOpen !== null ? (
          <GithubView key={githubOpen} projectId={githubOpen} />
        ) : agentsOpen ? (
          <AgentsView />
        ) : botsOpen ? (
          <BotsView />
        ) : doc ? (
          <DocView key={doc.id} doc={doc} />
        ) : board ? (
          <BoardView key={board.id} project={board} />
        ) : active ? (
          <ChatView key={active.id} conversation={active} onAddPeople={addPeople} onMembers={showMembers} />
        ) : (
          <section className="chat chat-empty">
            <div className="chat-empty-card">
              <p>End-to-end encrypted chats, team channels and boards. Pick one from the sidebar to start.</p>
            </div>
          </section>
        )}
      </div>
      {dialog?.kind === 'new-chat' && <NewChatDialog initialMode={dialog.mode} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'settings' && <SettingsDialog section={dialog.section} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'new-channel' && <NewChannelDialog projectId={dialog.projectId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'new-doc' && <NewDocDialog projectId={dialog.projectId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'rename-doc' && <RenameDialog doc={dialog.doc} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'add-people' && <AddPeopleDialog target={dialog.target} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'members' && (
        <MembersDialog target={dialog.target} onAdd={() => addPeople(dialog.target)} onClose={() => setDialog(null)} />
      )}
      {reposFor !== null && <ProjectReposDialog projectId={reposFor} onClose={() => actions.setReposFor(null)} />}
      <UrgentAlert />
      <Toasts />
    </div>
  );
}
