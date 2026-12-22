import type { State } from './store';

/** Sessions side by side (R-127): each pane's session, '' for an empty one, and the pane with focus. `id` names its tab. */
export interface Grid {
  id: string;
  panes: string[];
  focus: number;
}

export type Route =
  | { kind: 'chat'; id: number }
  | { kind: 'doc'; id: string }
  | { kind: 'board'; id: number }
  | { kind: 'agents'; thread: string | null; grid?: Grid }
  | { kind: 'bots'; view: string | null }
  | { kind: 'github'; id: number };

const ID = /^[1-9]\d*$/;
const GRID_SIZES = [2, 4];

export function parseRoute(hash: string): Route | null {
  let parts: string[];
  try {
    parts = hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  } catch {
    return null;
  }
  const [kind, value, ...extra] = parts;
  if (kind === 'grid') {
    const [focus = '', ...panes] = extra;
    if (!value || !/^\d$/.test(focus) || !GRID_SIZES.includes(panes.length) || Number(focus) >= panes.length) return null;
    return { kind: 'agents', thread: panes[Number(focus)] || null, grid: { id: value, panes, focus: Number(focus) } };
  }
  if (extra.length > 0) return null;
  if ((kind === 'chat' || kind === 'board' || kind === 'github') && value && ID.test(value)) return { kind, id: Number(value) };
  if (kind === 'doc' && value) return { kind, id: value };
  if (kind === 'agents') return { kind, thread: value || null };
  if (kind === 'bots') return { kind, view: value || null };
  return null;
}

export function formatRoute(route: Route | null): string {
  if (!route) return '';
  if (route.kind === 'agents' && route.grid) return `#/grid/${[route.grid.id, route.grid.focus, ...route.grid.panes].map(encodeURIComponent).join('/')}`;
  if (route.kind === 'agents') return route.thread ? `#/agents/${encodeURIComponent(route.thread)}` : '#/agents';
  if (route.kind === 'bots') return route.view ? `#/bots/${encodeURIComponent(route.view)}` : '#/bots';
  return `#/${route.kind}/${encodeURIComponent(route.id)}`;
}

export function routeOf(s: Pick<State, 'githubOpen' | 'agentsOpen' | 'agentThread' | 'agentGrid' | 'botsOpen' | 'botView' | 'docOpen' | 'boardOpen' | 'activeId'>): Route | null {
  if (s.githubOpen !== null) return { kind: 'github', id: s.githubOpen };
  if (s.agentsOpen) return s.agentGrid ? { kind: 'agents', thread: s.agentThread, grid: s.agentGrid } : { kind: 'agents', thread: s.agentThread };
  if (s.botsOpen) return { kind: 'bots', view: s.botView };
  if (s.docOpen) return { kind: 'doc', id: s.docOpen };
  if (s.boardOpen !== null) return { kind: 'board', id: s.boardOpen };
  return s.activeId === null ? null : { kind: 'chat', id: s.activeId };
}
