import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { codeTitle, sessionCodes, THREAD_STATE, useAgentThreads } from '../agents';
import { openConversation } from '../chat';
import { formatRoute, parseRoute, routeOf, type Route } from '../route';
import { desktopApp } from '../push';
import { actions, docOf, generalOf, loudUnreadOf, store, useAppState } from '../store';
import { commandKey } from '../viewport';
import { follow, newTab, step, tabKey, type Tab } from '../tabs';
import { IconButton } from '../ui/IconButton';
import { Menu, MenuItem } from '../ui/Menu';
import { BotIcon, CloseIcon, DownIcon, GridIcon, PlusIcon } from './icons';
import { ProjectTile } from './Avatar';
import { Launcher, type Open, type Picked } from './Launcher';
import styles from './Tabs.module.css';

export function showRoute(route: Route | null) {
  const s = store.get();
  if (route?.kind === 'chat' && s.conversations[route.id]) void openConversation(route.id);
  else if (route?.kind === 'doc' && docOf(s, route.id)) actions.setDocOpen(route.id);
  else if (route?.kind === 'board' && s.projects[route.id]) actions.setBoardOpen(route.id);
  else if (route?.kind === 'github' && s.projects[route.id]) actions.setGithubOpen(route.id);
  else if (route?.kind === 'agents') {
    actions.setTab('chats');
    if (route.grid) actions.showGrid(route.grid);
    else actions.setAgentsOpen(true, route.thread);
  } else if (route?.kind === 'bots') actions.openBots(route.view);
  else actions.closePanes();
}

let tabs: Tab[] = [];
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const keyOf = (route: Route) => tabKey(store.get(), route);
const savedKey = () => `webchat.tabs.${store.get().me?.id}`;
const openIndex = () => {
  const key = tabKey(store.get(), routeOf(store.get()));
  return key ? tabs.findIndex((t) => keyOf(t.route) === key) : -1;
};

function setTabs(next: Tab[]) {
  tabs = next;
  try {
    localStorage.setItem(savedKey(), JSON.stringify({ routes: tabs.map((t) => formatRoute(t.route)), open: openIndex() }));
  } catch {
  }
  for (const listener of listeners) listener();
}

export function followTabs() {
  let saved: { routes?: string[]; open?: number } = {};
  try {
    saved = JSON.parse(localStorage.getItem(savedKey()) ?? '{}');
  } catch {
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

function toTab(route: Route | null, add: boolean, view = false) {
  if (!route) return false;
  const tab = tabs.find((t) => keyOf(t.route) === keyOf(route));
  if (!tab && !add) return false;
  if (!tab) setTabs([...tabs, newTab(route)]);
  showRoute(view ? route : (tab?.route ?? route));
  return true;
}

export const teamRoute = (projectId: number): Route | null => {
  const general = generalOf(store.get(), projectId);
  return general ? { kind: 'chat', id: general.id } : null;
};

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

function openFrom({ route, start, send }: Picked, open: Open) {
  if (open === 'here') showRoute(route);
  else toTab(route, true, open === 'view');
  if (start) actions.startSession(start, send);
}

export function goInTab(by: -1 | 1) {
  const at = openIndex();
  if (at < 0) return by < 0 ? history.back() : history.forward();
  const moved = step(tabs[at]!, by);
  if (!moved) return;
  setTabs(tabs.map((t, i) => (i === at ? moved : t)));
  showRoute(moved.route);
}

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

const DOTS = { warn: styles.warn, danger: styles.danger, ok: styles.ok } as Record<string, string | undefined>;

export function TabStrip() {
  const list = useSyncExternalStore(subscribe, () => tabs);
  const open = useAppState((s) => tabKey(s, routeOf(s)));
  const projects = useAppState((s) => s.projects);
  const conversations = useAppState((s) => s.conversations);
  const docs = useAppState((s) => s.docs);
  const { threads } = useAgentThreads();
  const codes = useAppState(sessionCodes)?.codes;
  const [launching, setLaunching] = useState(false);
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
      if (event.defaultPrevented || event.altKey) return;
      const at = openIndex();
      const key = event.key.toLowerCase();
      const command = commandKey(event) && !event.shiftKey;
      const by = event.shiftKey ? -1 : 1;
      const go = (to: Tab | undefined) => to && showRoute(to.route);
      let act: () => unknown;
      if (event.ctrlKey && key === 'tab') act = () => go(tabs.at(at < 0 ? Math.min(by, 0) : (at + by) % tabs.length));
      else if (command && /^[1-9]$/.test(key)) act = () => go(key === '9' ? tabs.at(-1) : tabs[Number(key) - 1]);
      else if (command && key === 't') act = () => setLaunching(true);
      else if (commandKey(event) && event.shiftKey && key === 't') act = reopen;
      else if (command && key === 'w' && at >= 0) act = () => close(at);
      else return;
      event.preventDefault();
      if (!document.querySelector('dialog[open]')) act();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const state = { projects, conversations, docs };
  const keys = list.map((t) => tabKey(state, t.route));
  const label = (route: Route, key: string) => {
    if (route.kind === 'agents') {
      if (route.grid) return { name: route.grid.panes.filter(Boolean).map((root) => codes?.get(root) ?? 'Session').join(' · ') || 'Sessions', grid: true };
      if (!route.thread) return { name: 'New session', fresh: true };
      const thread = threads.find((t) => t.root === route.thread);
      const tone = thread && THREAD_STATE[thread.state].tone;
      return { name: thread ? codeTitle(codes?.get(thread.root), thread) : 'Session', working: tone === 'info', dot: tone && DOTS[tone], state: thread && THREAD_STATE[thread.state].label };
    }
    const project = projects[Number(key.slice('team:'.length))]!;
    const view =
      route.kind === 'chat' ? `#${conversations[route.id]?.title ?? 'channel'}` : route.kind === 'doc' ? docs[route.id]?.name : route.kind === 'board' ? 'Board' : 'Pull requests';
    const unread = loudUnreadOf(conversations, project.id) > 0;
    return { project, name: project.name, view, dot: unread ? styles.accent : undefined, state: unread ? 'New messages' : undefined };
  };

  return (
    <nav className={styles.strip} aria-label="Tabs">
      <div ref={scroller} className={styles.tabs}>
        {list.map((tab, at) => {
          const key = keys[at];
          if (!key) return null;
          const { name, view, project, working, fresh, grid, dot, state: said } = label(tab.route, key);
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
                onAuxClick={(event) => event.button === 1 && close(at)}
              >
                <span className={styles.icon}>
                  {project ? <ProjectTile project={project} size={16} /> : working ? <span className={styles.spinner} /> : fresh ? <PlusIcon width={15} height={15} /> : grid ? <GridIcon width={15} height={15} /> : <BotIcon width={15} height={15} />}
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
      <IconButton variant="ghost" size="sm" label="New tab" aria-haspopup="dialog" icon={<PlusIcon width={16} height={16} />} onClick={() => setLaunching(true)} />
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
      {launching && <Launcher tabKeys={keys} onOpen={openFrom} onClose={() => setLaunching(false)} />}
    </nav>
  );
}
