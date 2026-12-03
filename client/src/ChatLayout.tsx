import { lazy, Suspense, useEffect, useState } from 'react';
import { openConversation } from './chat';
import type { ChatDoc } from './e2ee/keyring';
import { formatRoute, parseRoute, routeOf } from './route';
import { actions, store, useAppState } from './store';
import { Toasts, UrgentAlert } from './components/Alerts';
import { ChatView } from './components/ChatView';
import { ConfirmHost } from './components/ConfirmHost';
import { MembersDialog, type MembersTarget } from './components/MembersDialog';
import { NewChatDialog, type NewChatMode } from './components/NewChatDialog';
import { NotificationDialog } from './components/NotificationDialog';
import { AddPeopleDialog, NewChannelDialog, NewDocDialog, ProjectReposDialog } from './components/ProjectDialogs';
import { clampSide, Rail, Sidebar, SidebarResizer } from './components/Sidebar';
import { TitleBar } from './components/TitleBar';
import { fitToVisualViewport } from './viewport';
import { runSignature } from './agents';
import { followRuns } from './runStatus';

// The panes a chat list does not show at start load when first opened, so a cold signed-in load on a
// phone downloads only the sidebar and the chat (D-181).
const BoardView = lazy(() => import('./components/BoardView').then((m) => ({ default: m.BoardView })));
const DocView = lazy(() => import('./components/DocView').then((m) => ({ default: m.DocView })));
const RenameDialog = lazy(() => import('./components/DocView').then((m) => ({ default: m.RenameDialog })));
const AgentsView = lazy(() => import('./components/AgentsView').then((m) => ({ default: m.AgentsView })));
const GithubView = lazy(() => import('./components/GithubView').then((m) => ({ default: m.GithubView })));
// Everything after sign-in loads only then, so a first visit downloads only the sign-in screen (D-181).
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
  | { kind: 'notifications' }
  | { kind: 'new-channel'; projectId: number }
  | { kind: 'new-doc'; projectId: number }
  | { kind: 'rename-doc'; doc: ChatDoc }
  | { kind: 'add-people'; target: MembersTarget }
  | { kind: 'members'; target: MembersTarget };

// The desktop app on macOS hides its own title bar, so the page draws one (D-186).
const titleBar = window.webchatDesktop?.titleBar === true;

const WIDTH_KEY = 'webchat.sidebarWidth';

function rememberedWidth() {
  try {
    return clampSide(Number(localStorage.getItem(WIDTH_KEY)) || 300);
  } catch {
    return 300;
  }
}

/**
 * Keeps the address hash and the open view in step: opening a view adds a history entry, and a
 * reload, a pasted link, Back or Forward opens the view the hash names. Only mounted once the data
 * has loaded, so the hash can be checked against what this user can see.
 */
function followHash() {
  let opening = false;
  const write = (change: typeof history.pushState) => {
    const hash = formatRoute(routeOf(store.get()));
    if (hash !== location.hash) change.call(history, null, '', location.pathname + location.search + hash);
  };
  const open = () => {
    // The store changes several times on the way; none of them is a new history entry.
    opening = true;
    const route = parseRoute(location.hash);
    const s = store.get();
    if (route?.kind === 'chat' && s.conversations[route.id]) void openConversation(route.id);
    else if (route?.kind === 'doc' && s.docs[route.id]) actions.setDocOpen(route.id);
    else if (route?.kind === 'board' && s.projects[route.id]) actions.setBoardOpen(route.id);
    else if (route?.kind === 'github' && s.projects[route.id]) actions.setGithubOpen(route.id);
    else if (route?.kind === 'agents') {
      actions.setTab('chats');
      actions.setAgentsOpen(true, route.thread);
    } else actions.closePanes();
    opening = false;
    // A hash naming something this user cannot see gives way to the landing pane's.
    write(history.replaceState);
  };
  if (location.hash) open();
  // A notification's /?chat= link may have opened a chat already.
  else write(history.replaceState);
  window.addEventListener('popstate', open);
  const unsubscribe = store.subscribe(() => {
    if (!opening) write(history.pushState);
  });
  return () => {
    window.removeEventListener('popstate', open);
    unsubscribe();
  };
}

function ChatLayout() {
  const activeId = useAppState((s) => s.activeId);
  const active = useAppState((s) => (s.activeId === null ? undefined : s.conversations[s.activeId]));
  const githubOpen = useAppState((s) => s.githubOpen);
  const agentsOpen = useAppState((s) => s.agentsOpen);
  const doc = useAppState((s) => (s.docOpen === null ? undefined : s.docs[s.docOpen]));
  const board = useAppState((s) => (s.boardOpen === null ? undefined : s.projects[s.boardOpen]));
  const reposFor = useAppState((s) => s.reposFor);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const addPeople = (target: MembersTarget) => setDialog({ kind: 'add-people', target });
  const showMembers = (target: MembersTarget) => setDialog({ kind: 'members', target });
  const [sideWidth, setSideWidth] = useState(rememberedWidth);
  const [sideHidden, setSideHidden] = useState(false);
  const resize = (width: number) => {
    setSideWidth(width);
    try {
      localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      // A private window starts at the default width on the next load.
    }
  };

  useEffect(fitToVisualViewport, []);
  useEffect(followHash, []);
  // A card's status line follows its run from any page of its owner's (D-105).
  const runs = useAppState(runSignature);
  useEffect(() => void followRuns().catch(() => undefined), [runs]);

  return (
    <div
      className={`layout ${activeId !== null || githubOpen !== null || agentsOpen || doc || board ? 'has-active' : ''} ${agentsOpen ? 'agents-open' : ''} ${sideHidden ? 'side-hidden' : ''} ${titleBar ? 'has-title-bar' : ''}`}
      style={{ '--side-width': `${sideWidth}px` } as React.CSSProperties}
    >
      {titleBar && <TitleBar onToggleSide={() => setSideHidden(!sideHidden)} />}
      <Rail onNotifications={() => setDialog({ kind: 'notifications' })} />
      <div className="frame">
        {/* Coding agents brings its own sidebar (D-103). */}
        {!agentsOpen && (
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
              onNotifications={() => setDialog({ kind: 'notifications' })}
            />
            <SidebarResizer width={sideWidth} onChange={resize} />
          </>
        )}
        <Suspense fallback={<section className="chat chat-empty" />}>
          {githubOpen !== null ? (
            <GithubView key={githubOpen} projectId={githubOpen} />
          ) : agentsOpen ? (
            <AgentsView />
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
        </Suspense>
      </div>
      {dialog?.kind === 'new-chat' && <NewChatDialog initialMode={dialog.mode} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'notifications' && <NotificationDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'new-channel' && <NewChannelDialog projectId={dialog.projectId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'new-doc' && <NewDocDialog projectId={dialog.projectId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'rename-doc' && (
        <Suspense fallback={null}>
          <RenameDialog doc={dialog.doc} onClose={() => setDialog(null)} />
        </Suspense>
      )}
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
