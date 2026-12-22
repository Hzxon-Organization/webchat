import { formatRoute, type Route } from './route';
import type { State } from './store';

/** A tab of the desktop app (R-113): the view it shows, and the views behind and ahead of it for Back and Forward. */
export interface Tab {
  route: Route;
  back: Route[];
  forward: Route[];
}

export const newTab = (route: Route): Tab => ({ route, back: [], forward: [] });

/** How many views a tab keeps behind it. */
const HISTORY = 50;

/**
 * The tab a view belongs to: its team's for a channel, a doc, the board or the pull requests, its own
 * for a coding-agent session or a grid of them, the New session tab for the Ask your agent form, and
 * none for a chat or the Bots page. A grid is a session's kind, so a session's tab turns into the grid it starts.
 */
export function tabKey(s: Pick<State, 'conversations' | 'docs' | 'projects'>, route: Route | null): string | null {
  if (!route || route.kind === 'bots') return null;
  if (route.kind === 'agents') return `session:${route.grid ? `grid:${route.grid.id}` : (route.thread ?? '')}`;
  const project =
    route.kind === 'board' || route.kind === 'github'
      ? route.id
      : s.conversations[route.kind === 'chat' ? route.id : (s.docs[route.id]?.conversationId ?? -1)]?.projectId;
  return project != null && s.projects[project] ? `team:${project}` : null;
}

const kindOf = (key: string | null) => key?.split(':')[0];

/**
 * The tabs once the page shows `route`, coming from the tab at `from`, or -1 from no tab. The tab of
 * its team or session takes it. Else the tab it came from does, when that holds the same kind, so
 * the team switcher and the session list change the open tab; its history then starts over, since
 * Back to the old team would show that team in two tabs once it has one of its own. Else a new tab
 * after it does.
 */
export function follow(tabs: Tab[], from: number, route: Route | null, keyOf: (route: Route) => string | null): Tab[] {
  const key = route && keyOf(route);
  if (!route || !key) return tabs;
  const at = tabs.findIndex((t) => keyOf(t.route) === key);
  if (at < 0 && from >= 0 && kindOf(keyOf(tabs[from]!.route)) === kindOf(key)) return tabs.map((t, i) => (i === from ? newTab(route) : t));
  if (at < 0) {
    const place = from < 0 ? tabs.length : from + 1;
    return [...tabs.slice(0, place), newTab(route), ...tabs.slice(place)];
  }
  const tab = tabs[at]!;
  if (formatRoute(tab.route) === formatRoute(route)) return tabs;
  return tabs.map((t, i) => (i === at ? { route, back: [...t.back, t.route].slice(-HISTORY), forward: [] } : t));
}

/** The tab one step back (-1) or forward (1) in its own history, or undefined at its end. */
export function step(tab: Tab, by: -1 | 1): Tab | undefined {
  const to = (by < 0 ? tab.back : tab.forward).at(-1);
  if (!to) return undefined;
  return by < 0
    ? { route: to, back: tab.back.slice(0, -1), forward: [...tab.forward, tab.route] }
    : { route: to, back: [...tab.back, tab.route], forward: tab.forward.slice(0, -1) };
}

export function offered<T extends { title: string; team?: string; at: number }>(offers: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  const recent = [...offers].sort((a, b) => b.at - a.at);
  if (!q) return recent.slice(0, 6);
  const rank = (offer: T) => {
    const title = offer.title.toLowerCase();
    if (title.startsWith(q)) return 0;
    if (title.split(/[^\p{L}\p{N}#]+/u).some((word) => word.startsWith(q))) return 1;
    if (title.includes(q)) return 2;
    return offer.team?.toLowerCase().includes(q) ? 3 : -1;
  };
  return recent
    .map((offer) => ({ offer, rank: rank(offer) }))
    .filter((o) => o.rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 8)
    .map((o) => o.offer);
}
