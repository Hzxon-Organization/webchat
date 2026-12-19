import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { THREAD_STATE, threadTitle, useAgentThreads } from '../agents';
import { openConversation } from '../chat';
import { formatRoute, parseRoute, routeOf, type Route } from '../route';
import { desktopApp } from '../push';
import { actions, generalOf, store, unreadOf, useAppState } from '../store';
import { follow, newTab, step, tabKey, type Tab } from '../tabs';
import { IconButton } from '../ui/IconButton';
import { Menu, MenuGroup, MenuItem } from '../ui/Menu';
import { BotIcon, CloseIcon, DownIcon, PlusIcon } from './icons';
import { ProjectTile } from './Avatar';
import styles from './Tabs.module.css';

/** Opens the view a route names, or the landing pane when it names nothing this user can see. */
export function showRoute(route: Route | null) {
  const s = store.get();
  if (route?.kind === 'chat' && s.conversations[route.id]) void openConversation(route.id);
  else if (route?.kind === 'doc' && s.docs[route.id]) actions.setDocOpen(route.id);
  else if (route?.kind === 'board' && s.projects[route.id]) actions.setBoardOpen(route.id);
  else if (route?.kind === 'github' && s.projects[route.id]) actions.setGithubOpen(route.id);
  else if (route?.kind === 'agents') {
    actions.setTab('chats');
    actions.setAgentsOpen(true, route.thread);
  } else actions.closePanes();
}

let tabs: Tab[] = [];
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const keyOf = (route: Route) => tabKey(store.get(), route);
const savedKey = () => `webchat.tabs.${store.get().me?.id}`;
/** The index of the tab the page shows, or -1. */
const openIndex = () => {
  const key = tabKey(store.get(), routeOf(store.get()));
  return key ? tabs.findIndex((t) => keyOf(t.route) === key) : -1;
};

function setTabs(next: Tab[]) {
  tabs = next;
  try {
    localStorage.setItem(savedKey(), JSON.stringify({ routes: tabs.map((t) => formatRoute(t.route)), open: openIndex() }));
  } catch {
    // A private window starts with no tabs.
  }
  for (const listener of listeners) listener();
}

/**
 * Keeps the tabs in step with the view the page shows, and brings back the account's tabs, and the
 * one that was open, after a restart (R-113). Mounted once the data has loaded, as followHash is.
 */
export function followTabs() {
  let saved: { routes?: string[]; open?: number } = {};
  try {
    saved = JSON.parse(localStorage.getItem(savedKey()) ?? '{}');
  } catch {
    // Tabs that cannot be read start over.
  }
  tabs = (saved.routes ?? []).flatMap((hash) => {
    const route = parseRoute(hash);
    return route && keyOf(route) ? [newTab(route)] : [];
  });
  const reopen = tabs[saved.open ?? -1];
  if (!routeOf(store.get()) && reopen) showRoute(reopen.route);
  let last: Route | null = null;
  const update = () => {
    const route = routeOf(store.get());
    if (last && formatRoute(route) === formatRoute(last)) return;
    // A tab whose team was left or deleted goes.
    const kept = tabs.filter((t) => keyOf(t.route));
    const lastKey = last && keyOf(last);
    const from = lastKey ? kept.findIndex((t) => keyOf(t.route) === lastKey) : -1;
    last = route;
    setTabs(follow(kept, from, route, keyOf));
  };
  update();
  const unsubscribe = store.subscribe(update);
  return () => void unsubscribe();
}

/** Shows the tab of the route's team or session, as that tab left it; with `add`, opens one when none has it. Says whether a tab shows it. */
function toTab(route: Route | null, add: boolean) {
  if (!route) return false;
  const tab = tabs.find((t) => keyOf(t.route) === keyOf(route));
  if (!tab && !add) return false;
  if (!tab) setTabs([...tabs, newTab(route)]);
  showRoute(tab?.route ?? route);
  return true;
}

/** A team's tab opens on its #general. */
export const teamRoute = (projectId: number): Route | null => {
  const general = generalOf(store.get(), projectId);
  return general ? { kind: 'chat', id: general.id } : null;
};

/**
 * In the desktop app a team or a session picked from a list goes to its tab, as that tab left it, and
 * with Cmd-click, or Ctrl-click off macOS, to a new tab when none has it. Says whether a tab took it.
 */
export const pickInTabs = (route: Route | null, event: { metaKey: boolean; ctrlKey: boolean }) =>
  desktopApp && toTab(route, event.metaKey || event.ctrlKey);

const closed: Array<{ tab: Tab; at: number }> = [];

function close(at: number) {
  closed.push({ tab: tabs[at]!, at });
  const open = openIndex() === at;
  const next = tabs.filter((_, i) => i !== at);
  setTabs(next);
  if (open) showRoute((next[at] ?? next[at - 1])?.route ?? null);
}

function reopen() {
  for (let last = closed.pop(); last; last = closed.pop()) {
    const key = keyOf(last.tab.route);
    if (!key || tabs.some((t) => keyOf(t.route) === key)) continue;
    setTabs([...tabs.slice(0, last.at), last.tab, ...tabs.slice(last.at)]);
    return showRoute(last.tab.route);
  }
}

function move(key: string, to: number) {
  const from = tabs.findIndex((t) => keyOf(t.route) === key);
  if (from < 0 || from === to) return;
  const next = tabs.filter((_, i) => i !== from);
  next.splice(to, 0, tabs[from]!);
  setTabs(next);
}

/** Back and Forward walk the open tab's own history, and the page's when no tab is open. */
export function goInTab(by: -1 | 1) {
  const at = openIndex();
  if (at < 0) return by < 0 ? history.back() : history.forward();
  const moved = step(tabs[at]!, by);
  if (!moved) return;
  setTabs(tabs.map((t, i) => (i === at ? moved : t)));
  showRoute(moved.route);
}

// The page's own history, for when no tab is open; ChatLayout's followHash writes it.
const onHistory = (change: () => void) => {
  navigation.addEventListener('currententrychange', change);
  return () => navigation.removeEventListener('currententrychange', change);
};

export function useCanGo() {
  const list = useSyncExternalStore(subscribe, () => tabs);
  const open = useAppState((s) => tabKey(s, routeOf(s)));
  const back = useSyncExternalStore(onHistory, () => navigation.canGoBack);
  const forward = useSyncExternalStore(onHistory, () => navigation.canGoForward);
  const tab = open ? list.find((t) => keyOf(t.route) === open) : undefined;
  return tab ? { back: tab.back.length > 0, forward: tab.forward.length > 0 } : { back, forward };
}

const NEW_TAB = 'new-tab';
const DOTS = { warn: styles.warn, danger: styles.danger, ok: styles.ok } as Record<string, string | undefined>;

/** The desktop app's tabs and their keys: Cmd+T, Cmd+W, Shift+Cmd+T, Cmd+1 to Cmd+9 and Ctrl+Tab (R-113, R-115). */
export function TabStrip() {
  const list = useSyncExternalStore(subscribe, () => tabs);
  const open = useAppState((s) => tabKey(s, routeOf(s)));
  const projects = useAppState((s) => s.projects);
  const conversations = useAppState((s) => s.conversations);
  const docs = useAppState((s) => s.docs);
  const { threads } = useAgentThreads();
  const scroller = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const dragging = useRef<string | null>(null);

  useLayoutEffect(() => {
    const box = scroller.current!;
    const observer = new ResizeObserver(() => {
      setOverflows(box.scrollWidth > box.clientWidth);
      box.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [list, open]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A picker that takes Cmd+1 to Cmd+9 for itself has said so.
      if (event.defaultPrevented || event.altKey) return;
      const at = openIndex();
      const key = event.key.toLowerCase();
      const command = (event.metaKey || event.ctrlKey) && !event.shiftKey;
      const by = event.shiftKey ? -1 : 1;
      let to: Tab | undefined;
      if (event.ctrlKey && key === 'tab') to = tabs.at(at < 0 ? Math.min(by, 0) : (at + by) % tabs.length);
      else if (command && /^[1-9]$/.test(key)) to = key === '9' ? tabs.at(-1) : tabs[Number(key) - 1];
      else if (command && key === 't') document.getElementById(NEW_TAB)?.click();
      else if ((event.metaKey || event.ctrlKey) && event.shiftKey && key === 't') reopen();
      else if (command && key === 'w' && at >= 0) close(at);
      else return;
      if (to) showRoute(to.route);
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const state = { projects, conversations, docs };
  const keys = list.map((t) => tabKey(state, t.route));
  const label = (route: Route, key: string) => {
    if (route.kind === 'agents') {
      const thread = threads.find((t) => t.root === route.thread);
      const tone = thread && THREAD_STATE[thread.state].tone;
      return { name: thread ? threadTitle(thread) : 'Session', working: tone === 'info', dot: tone && DOTS[tone], state: thread && THREAD_STATE[thread.state].label };
    }
    const project = projects[Number(key.slice('team:'.length))]!;
    const view =
      route.kind === 'chat' ? `#${conversations[route.id]?.title ?? 'channel'}` : route.kind === 'doc' ? docs[route.id]?.name : route.kind === 'board' ? 'Board' : 'Pull requests';
    const unread = unreadOf(conversations, project.id) > 0;
    return { project, name: project.name, view, dot: unread ? styles.accent : undefined, state: unread ? 'New messages' : undefined };
  };

  return (
    <nav className={styles.strip} aria-label="Tabs">
      <div ref={scroller} className={styles.tabs}>
        {list.map((tab, at) => {
          const key = keys[at];
          if (!key) return null;
          const { name, view, project, working, dot, state: said } = label(tab.route, key);
          return (
            <div
              key={key}
              className={styles.tab}
              aria-current={key === open ? 'page' : undefined}
              draggable
              onDragStart={(event) => {
                dragging.current = key;
                event.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnter={() => dragging.current && move(dragging.current, at)}
              onDragOver={(event) => dragging.current && event.preventDefault()}
              onDragEnd={() => (dragging.current = null)}
            >
              <button
                type="button"
                className={styles.pick}
                title={[name, view, said].filter(Boolean).join(' · ')}
                onClick={() => showRoute(tab.route)}
                // The middle button closes a tab, as in a browser.
                onAuxClick={(event) => event.button === 1 && close(at)}
              >
                <span className={styles.icon}>
                  {project ? <ProjectTile project={project} size={16} /> : working ? <span className={styles.spinner} /> : <BotIcon width={15} height={15} />}
                  {dot && <span className={`${styles.dot} ${dot}`} role="img" aria-label={said} />}
                </span>
                <span className={styles.name}>
                  {name}
                  {view && <span className={styles.view}> · {view}</span>}
                </span>
              </button>
              <button type="button" className={styles.close} aria-label={`Close ${name}`} title="Close tab" onClick={() => close(at)}>
                <CloseIcon width={12} height={12} />
              </button>
            </div>
          );
        })}
      </div>
      <Menu
        placement="below-end"
        width="300px"
        renderTrigger={(trigger) => (
          <IconButton {...trigger} id={NEW_TAB} variant="ghost" size="sm" label="New tab" icon={<PlusIcon width={16} height={16} />} />
        )}
      >
        <MenuGroup title="Teams">
          {Object.values(projects)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((p) => (
              <MenuItem
                key={p.id}
                icon={<ProjectTile project={p} size={20} />}
                label={p.name}
                end={keys.includes(`team:${p.id}`) && <span className={styles.has}>Open</span>}
                onClick={() => toTab(teamRoute(p.id), true)}
              />
            ))}
        </MenuGroup>
        {threads.some((t) => t.kind !== 'proposal') && (
          <MenuGroup title="Sessions">
            {threads
              .filter((t) => t.kind !== 'proposal')
              .slice(0, 8)
              .map((t) => (
                <MenuItem
                  key={t.root}
                  icon={<BotIcon width={16} height={16} />}
                  label={threadTitle(t)}
                  description={THREAD_STATE[t.state].label}
                  end={keys.includes(`session:${t.root}`) && <span className={styles.has}>Open</span>}
                  onClick={() => toTab({ kind: 'agents', thread: t.root }, true)}
                />
              ))}
          </MenuGroup>
        )}
      </Menu>
      <Menu
        placement="below-end"
        width="300px"
        renderTrigger={(trigger) => (
          <IconButton
            {...trigger}
            className={overflows ? undefined : styles.unneeded}
            variant="ghost"
            size="sm"
            label="All tabs"
            icon={<DownIcon width={16} height={16} />}
          />
        )}
      >
        {list.map((tab, at) => {
          const key = keys[at];
          if (!key) return null;
          const { name, view, project, state: said } = label(tab.route, key);
          return (
            <MenuItem
              key={key}
              icon={project ? <ProjectTile project={project} size={20} /> : <BotIcon width={16} height={16} />}
              label={name}
              description={view ?? said}
              onClick={() => showRoute(tab.route)}
            />
          );
        })}
      </Menu>
    </nav>
  );
}
