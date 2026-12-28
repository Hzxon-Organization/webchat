import { useSyncExternalStore } from 'react';
import type { BarkDTO, GithubDTO, LiveDTO, ProjectDTO, SessionEventDTO, UserDTO } from '../../shared/types';
import type { ChatConversation, ChatDoc, ChatMessage, ChatUser } from './e2ee/keyring';
import type { PushState } from './push';
import { formatRoute, routeOf, type Grid } from './route';

export interface Toast {
  id: number;
  conversationId: number | null;
  url?: string;
  title: string;
  body: string;
  preview?: true;
}

export type PendingStatus = 'sending' | 'failed';

export interface ReactionMark {
  eventId: number;
  emoji: string;
  senderId?: number;
  clientId?: string;
  last?: ReactionMark;
}

export type MessageReactions = Record<number, ReactionMark>;

export type SidebarTab = 'chats' | 'projects';

export type PullRef = { repo: string; number: number };

export interface State {
  me: UserDTO | null;
  users: Record<number, ChatUser>;
  projects: Record<number, ProjectDTO>;
  conversations: Record<number, ChatConversation>;
  messages: Record<number, ChatMessage[]>;
  reactions: Record<number, Record<number, MessageReactions>>;
  historyComplete: Record<number, boolean>;
  pending: Record<string, PendingStatus>;
  activeId: number | null;
  tab: SidebarTab;
  connected: boolean;
  urgent: ChatMessage[];
  toasts: Toast[];
  push: PushState | null;
  bark: BarkDTO | null;
  files: boolean;
  keyWarnings: Record<number, true>;
  verified: Record<number, true>;
  github: GithubDTO | null;
  githubOpen: number | null;
  githubPull: PullRef | null;
  reposFor: number | null;
  reposLeftOut: boolean;
  docs: Record<string, ChatDoc>;
  docOpen: string | null;
  boardOpen: number | null;
  boardCard: string | null;
  docsSeen: Record<string, number>;
  agentsOpen: boolean;
  agentThread: string | null;
  agentGrid: Grid | null;
  agentBrief: { projectId: number; docId: string; section: string } | null;
  agentStart: (Start & { send?: string; n: number }) | null;
  botsOpen: boolean;
  botView: string | null;
  newCard: { projectId: number; kind: 'R' | 'K' | 'D'; session: string } | null;
  live: Record<string, { events: SessionEventDTO[]; text?: string; thinking?: boolean; doing?: string }>;
}

const initialState: State = {
  me: null,
  users: {},
  projects: {},
  conversations: {},
  messages: {},
  reactions: {},
  historyComplete: {},
  pending: {},
  activeId: null,
  tab: 'chats',
  connected: true,
  urgent: [],
  toasts: [],
  push: null,
  bark: null,
  files: false,
  keyWarnings: {},
  verified: {},
  github: null,
  githubOpen: null,
  githubPull: null,
  reposFor: null,
  reposLeftOut: false,
  docs: {},
  docOpen: null,
  boardOpen: null,
  boardCard: null,
  docsSeen: {},
  agentsOpen: false,
  agentThread: null,
  agentGrid: null,
  agentBrief: null,
  agentStart: null,
  botsOpen: false,
  botView: null,
  newCard: null,
  live: {},
};

let state = initialState;
const listeners = new Set<() => void>();

export const store = {
  get: () => state,
  set(update: (current: State) => State) {
    state = update(state);
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** The selector must return existing objects from the state, not build new ones, or React re-renders forever. */
export function useAppState<T>(selector: (current: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(state));
}

const same = (a: object | undefined, b: object) => a !== undefined && JSON.stringify(a) === JSON.stringify(b);

function insertMessages(list: ChatMessage[], added: ChatMessage[]): ChatMessage[] {
  const settled = new Map(list.flatMap((m) => (m.id > 0 ? [[m.id, m]] : [])));
  const fresh = added.filter((m) => !same(settled.get(m.id), m));
  if (fresh.length === 0) return list;
  const sending = list.filter((m) => m.id < 0 && !fresh.some((f) => f.clientId === m.clientId && f.senderId === m.senderId));
  for (const m of fresh) if (m.id > 0) settled.set(m.id, m);
  return [...[...settled.values()].sort((a, b) => a.id - b.id), ...sending, ...fresh.filter((m) => m.id < 0)];
}

const SENDING = Number.MAX_SAFE_INTEGER;

function changeReaction(
  reactions: State['reactions'],
  conversationId: number,
  messageId: number,
  userId: number,
  change: (last: ReactionMark | undefined, sending: ReactionMark | undefined) => ReactionMark | undefined,
): State['reactions'] {
  const chat = reactions[conversationId] ?? {};
  const people = chat[messageId] ?? {};
  const current = people[userId];
  const sending = current?.eventId === SENDING ? current : undefined;
  const mark = change(sending ? sending.last : current, sending);
  return mark ? { ...reactions, [conversationId]: { ...chat, [messageId]: { ...people, [userId]: mark } } } : reactions;
}

const withReaction = (reactions: State['reactions'], conversationId: number, messageId: number, userId: number, mark: ReactionMark) =>
  changeReaction(reactions, conversationId, messageId, userId, (last, sending) =>
    last && last.eventId >= mark.eventId ? undefined : sending ? { ...sending, last: mark } : mark,
  );

function withEvents(current: State, events: ChatMessage[]): Pick<State, 'messages' | 'reactions'> {
  const added = new Map<number, ChatMessage[]>();
  let reactions = current.reactions;
  for (const event of events) {
    if (event.kind === 'reaction') {
      if (event.reaction && event.security !== 'failed' && event.senderId !== null) {
        const { messageId, ...mark } = event.reaction;
        reactions = withReaction(reactions, event.conversationId, messageId, event.senderId, { eventId: event.id, ...mark });
      }
      continue;
    }
    if (!added.has(event.conversationId)) added.set(event.conversationId, []);
    added.get(event.conversationId)!.push(event);
  }
  const changed = [...added].flatMap(([id, events]) => {
    const list = current.messages[id];
    const next = list && insertMessages(list, events);
    return next && next !== list ? [[id, next]] : [];
  });
  return { messages: changed.length ? { ...current.messages, ...Object.fromEntries(changed) } : current.messages, reactions };
}

function withConversation(current: State, id: number, change: (c: ChatConversation) => ChatConversation): State {
  const conversation = current.conversations[id];
  if (!conversation) return current;
  return { ...current, conversations: { ...current.conversations, [id]: change(conversation) } };
}

function withoutChats(current: State, gone: Set<number>): State {
  if (gone.size === 0) return current;
  const keep = <T>(record: Record<number, T>) =>
    Object.fromEntries(Object.entries(record).filter(([id]) => !gone.has(Number(id)))) as Record<number, T>;
  const docs = Object.fromEntries(Object.entries(current.docs).filter(([, d]) => !gone.has(d.conversationId)));
  return {
    ...current,
    docs,
    docOpen: current.docOpen !== null && !docs[current.docOpen] ? null : current.docOpen,
    conversations: keep(current.conversations),
    messages: keep(current.messages),
    reactions: keep(current.reactions),
    historyComplete: keep(current.historyComplete),
    activeId: current.activeId !== null && gone.has(current.activeId) ? null : current.activeId,
    urgent: current.urgent.filter((m) => !gone.has(m.conversationId)),
    toasts: current.toasts.filter((t) => t.conversationId === null || !gone.has(t.conversationId)),
  };
}

let localEdits = 0;
export const localEditCount = () => localEdits;

export type Start = { project?: number; repo?: string; agent?: number };

let starts = 0;

const show = (s: State, pane: Partial<State>): State => ({ ...s, activeId: null, githubOpen: null, docOpen: null, boardOpen: null, agentsOpen: false, agentGrid: null, botsOpen: false, botView: null, ...pane });

function editChats(update: (current: State) => State) {
  localEdits++;
  store.set(update);
}

let toastId = 0;

function keepEqual<T extends { id: number | string }>(was: Record<string, T>, now: T[]): Record<string, T> {
  const next = Object.fromEntries(now.map((item) => [item.id, same(was[item.id], item) ? was[item.id]! : item]));
  return now.length === Object.keys(was).length && now.every((item) => next[item.id] === was[item.id]) ? was : next;
}

function withFlags(s: State, field: 'keyWarnings' | 'verified', ids: Set<number>): State {
  const unchanged = ids.size === Object.keys(s[field]).length && [...ids].every((id) => s[field][id]);
  return unchanged ? s : { ...s, [field]: Object.fromEntries([...ids].map((id) => [id, true as const])) };
}

type KeyMarks = Record<'keyWarnings' | 'verified', Set<number>>;

const withMarks = (s: State, { keyWarnings, verified }: KeyMarks) => withFlags(withFlags(s, 'keyWarnings', keyWarnings), 'verified', verified);

export const actions = {
  reset: () => store.set(() => initialState),

  bootstrap: (data: {
    me: UserDTO;
    users: ChatUser[];
    projects: ProjectDTO[];
    conversations: ChatConversation[];
    docs: ChatDoc[];
    docsSeen: Record<string, number>;
  }) =>
    store.set((s) => ({
      ...s,
      me: data.me,
      users: Object.fromEntries(data.users.map((u) => [u.id, u])),
      projects: Object.fromEntries(data.projects.map((p) => [p.id, p])),
      conversations: Object.fromEntries(data.conversations.map((c) => [c.id, c])),
      docs: Object.fromEntries(data.docs.map((d) => [d.id, d])),
      docsSeen: data.docsSeen,
    })),

  setMe: (me: UserDTO) => store.set((s) => ({ ...s, me })),

  applySync: (
    users: ChatUser[],
    projects: ProjectDTO[],
    conversations: ChatConversation[],
    messages: ChatMessage[],
    docs: ChatDoc[],
    since: number,
    marks: KeyMarks,
  ) => {
    if (since !== localEdits) return false;
    store.set((s) => {
      const listed = new Set(conversations.map((c) => c.id));
      const current = withMarks(withoutChats(s, new Set(Object.keys(s.conversations).map(Number).filter((id) => !listed.has(id)))), marks);
      return {
        ...current,
        ...withEvents(current, messages),
        users: keepEqual(s.users, users),
        projects: keepEqual(s.projects, projects),
        conversations: keepEqual(s.conversations, conversations),
        docs: keepEqual(s.docs, docs),
        docOpen: docs.some((d) => d.id === s.docOpen) ? s.docOpen : null,
      };
    });
    for (const { conversationId } of state.urgent) {
      const mine = state.conversations[conversationId]?.members.find((m) => m.userId === state.me?.id);
      actions.clearUrgent(conversationId, mine?.lastReadId ?? 0);
    }
    return true;
  },

  upsertDoc: (doc: ChatDoc) => editChats((s) => ({ ...s, docs: { ...s.docs, [doc.id]: doc } })),

  dropDoc: (docId: string) =>
    editChats((s) => {
      const docs = { ...s.docs };
      delete docs[docId];
      return { ...s, docs, docOpen: s.docOpen === docId ? null : s.docOpen };
    }),

  setDocOpen: (docOpen: string | null) => store.set((s) => (docOpen === null ? { ...s, docOpen } : show(s, { docOpen, tab: 'projects' }))),

  setBoardOpen: (boardOpen: number | null, boardCard: string | null = null) =>
    store.set((s) => (boardOpen === null ? { ...s, boardOpen } : show(s, { boardOpen, boardCard, tab: 'projects' }))),

  setBoardCard: (boardCard: string | null) => store.set((s) => ({ ...s, boardCard })),

  setDocsSeen: (docsSeen: Record<string, number>) => store.set((s) => ({ ...s, docsSeen })),

  upsertProject: (project: ProjectDTO) => editChats((s) => ({ ...s, projects: { ...s.projects, [project.id]: project } })),

  dropProject: (projectId: number) =>
    editChats((s) => {
      const projects = { ...s.projects };
      delete projects[projectId];
      return { ...withoutChats(s, new Set(channelsOf(s, projectId).map((c) => c.id))), projects };
    }),

  dropConversation: (conversationId: number) => editChats((s) => withoutChats(s, new Set([conversationId]))),

  sendingReaction: (conversationId: number, messageId: number, userId: number, mark: Omit<ReactionMark, 'eventId'>) =>
    store.set((s) => ({
      ...s,
      reactions: changeReaction(s.reactions, conversationId, messageId, userId, (last) => ({ ...mark, eventId: SENDING, ...(last && { last }) })),
    })),

  sentReaction: (conversationId: number, messageId: number, userId: number, mark: ReactionMark) =>
    store.set((s) => ({ ...s, reactions: withReaction(s.reactions, conversationId, messageId, userId, mark) })),

  settleReaction: (conversationId: number, messageId: number, userId: number) =>
    store.set((s) => ({
      ...s,
      reactions: changeReaction(s.reactions, conversationId, messageId, userId, (last, sending) => sending && (last ?? { eventId: 0, emoji: '' })),
    })),

  setConnected: (connected: boolean) => store.set((s) => (s.connected === connected ? s : { ...s, connected })),

  upsertConversation: (conversation: ChatConversation) =>
    editChats((s) => ({ ...s, conversations: { ...s.conversations, [conversation.id]: conversation } })),

  addMessage: (message: ChatMessage, countsAsUnread: boolean) =>
    store.set((s) => {
      if (message.kind === 'reaction') return { ...s, ...withEvents(s, [message]) };
      const list = s.messages[message.conversationId];
      const next = list ? { ...s, messages: { ...s.messages, [message.conversationId]: insertMessages(list, [message]) } } : s;
      return withConversation(next, message.conversationId, (c) => ({
        ...c,
        lastMessage: !c.lastMessage || message.id >= c.lastMessage.id ? message : c.lastMessage,
        updatedAt: Math.max(c.updatedAt, message.createdAt),
        unread: countsAsUnread ? c.unread + 1 : c.unread,
      }));
    }),

  addSending: (message: ChatMessage) =>
    store.set((s) => ({
      ...s,
      pending: { ...s.pending, [message.clientId!]: 'sending' },
      messages: { ...s.messages, [message.conversationId]: insertMessages(s.messages[message.conversationId] ?? [], [message]) },
    })),

  setPending: (clientId: string, status: PendingStatus | null) =>
    store.set((s) => {
      const pending = { ...s.pending };
      if (status) pending[clientId] = status;
      else delete pending[clientId];
      return { ...s, pending };
    }),

  dropSending: (conversationId: number, clientId: string) =>
    store.set((s) => ({
      ...s,
      messages: {
        ...s.messages,
        [conversationId]: (s.messages[conversationId] ?? []).filter((m) => !(m.id < 0 && m.clientId === clientId)),
      },
    })),

  setHistory: (conversationId: number, older: ChatMessage[], complete: boolean, replaceTo = 0) =>
    store.set((s) => {
      const ids = new Set(older.map((m) => m.id));
      const list = s.messages[conversationId]?.filter((m) => m.id < 0 || m.id > replaceTo || ids.has(m.id));
      const withList = { ...s, messages: { ...s.messages, [conversationId]: list ?? [] } };
      return {
        ...s,
        ...withEvents(withList, older),
        historyComplete: { ...s.historyComplete, [conversationId]: complete || !!s.historyComplete[conversationId] },
      };
    }),

  addMessages: (conversationId: number, older: ChatMessage[]) =>
    store.set((s) => ({ ...s, ...withEvents({ ...s, messages: { ...s.messages, [conversationId]: s.messages[conversationId] ?? [] } }, older) })),

  live: (live: LiveDTO | null, end = false) =>
    store.set((s) => {
      if (!live) return { ...s, live: {} };
      const key = `${live.chat}:${live.to}`;
      const { [key]: was = { events: [] }, ...rest } = s.live;
      if (end) return { ...s, live: rest };
      const text = live.text !== undefined && { text: live.text, thinking: !!live.thinking };
      const doing = live.doing !== undefined && { doing: live.doing };
      return { ...s, live: { ...rest, [key]: { ...was, events: [...was.events, ...(live.events ?? [])], ...text, ...doing } } };
    }),

  applyReceipt: (receipt: { conversationId: number; userId: number; lastDeliveredId: number; lastReadId: number }) =>
    store.set((s) => {
      const next = withConversation(s, receipt.conversationId, (c) => ({
        ...c,
        members: c.members.map((m) =>
          m.userId === receipt.userId
            ? { ...m, lastDeliveredId: receipt.lastDeliveredId, lastReadId: receipt.lastReadId }
            : m,
        ),
      }));
      return next;
    }),

  setUnread: (conversationId: number, unread: number) =>
    store.set((s) => withConversation(s, conversationId, (c) => (c.unread === unread ? c : { ...c, unread }))),

  setMuted: (conversationId: number, muted: boolean) => editChats((s) => withConversation(s, conversationId, (c) => ({ ...c, muted }))),

  setPush: (push: PushState) => store.set((s) => ({ ...s, push })),

  setBark: (bark: BarkDTO) => store.set((s) => ({ ...s, bark })),
  setFiles: (files: boolean) => store.set((s) => ({ ...s, files })),

  setKeyMarks: (marks: KeyMarks, users: ChatUser[]) => editChats((s) => ({ ...withMarks(s, marks), users: keepEqual(s.users, users) })),

  setActive: (activeId: number | null) => store.set((s) => (activeId === null ? { ...s, activeId } : show(s, { activeId }))),

  setGithub: (github: GithubDTO) => store.set((s) => ({ ...s, github })),

  setGithubOpen: (githubOpen: number | null, githubPull: PullRef | null = null) =>
    store.set((s) => (githubOpen === null ? { ...s, githubOpen } : show(s, { githubOpen, githubPull, tab: 'projects' }))),

  setGithubPull: (githubPull: PullRef | null) => store.set((s) => ({ ...s, githubPull })),

  setAgentsOpen: (open: boolean, agentThread: string | null = null) =>
    store.set((s) => (open ? show(s, { agentsOpen: true, agentThread, agentBrief: null, agentStart: null }) : { ...s, agentsOpen: false })),

  showGrid: (grid: Grid) =>
    store.set((s) => show(s, { agentsOpen: true, agentGrid: grid, agentThread: grid.panes[grid.focus] || null, agentBrief: null, agentStart: null })),

  setPanes: (count: 1 | 2 | 4) => {
    const { agentGrid: grid, agentThread: open } = store.get();
    if (count === 1) {
      actions.setAgentsOpen(true, open);
      return;
    }
    const panes = [open ?? '', ...(grid?.panes.filter((p) => p && p !== open) ?? []), ...Array<string>(count).fill('')].slice(0, count);
    actions.showGrid({ id: grid?.id ?? Date.now().toString(36), panes, focus: 0 });
  },

  openSession: (root: string) => {
    const grid = store.get().agentGrid;
    const at = grid?.panes.indexOf(root) ?? -1;
    if (!grid) actions.setAgentsOpen(true, root);
    else if (at >= 0) actions.focusPane(at);
    else actions.showGrid({ ...grid, panes: grid.panes.map((p, i) => (i === grid.focus ? root : p)) });
  },

  focusPane: (focus: number) => {
    const grid = store.get().agentGrid!;
    if (grid.focus !== focus) actions.showGrid({ ...grid, focus });
  },

  openBrief: (agentBrief: NonNullable<State['agentBrief']>) => store.set((s) => show(s, { agentsOpen: true, agentThread: null, agentBrief, agentStart: null })),

  startSession: (start: Start = {}, send?: string) =>
    store.set((s) => show(s, { agentsOpen: true, agentThread: null, agentBrief: null, agentStart: { ...start, send, n: ++starts } })),

  openBots: (botView: string | null) => store.set((s) => show(s, { botsOpen: true, botView, tab: 'chats' })),

  openNewCard: (newCard: State['newCard']) =>
    store.set((s) => (newCard ? show(s, { boardOpen: newCard.projectId, boardCard: null, tab: 'projects', newCard }) : { ...s, newCard })),

  closePanes: () => store.set((s) => show(s, {})),

  setReposFor: (reposFor: number | null, reposLeftOut = state.reposLeftOut) => store.set((s) => ({ ...s, reposFor, reposLeftOut })),

  setTab: (tab: SidebarTab) => store.set((s) => (s.tab === tab ? s : { ...s, tab })),

  addUrgent: (message: ChatMessage) =>
    store.set((s) => (s.urgent.some((m) => m.id === message.id) ? s : { ...s, urgent: [...s.urgent, message] })),

  clearUrgent: (conversationId: number, upToId = Number.MAX_SAFE_INTEGER) =>
    store.set((s) => {
      const urgent = s.urgent.filter((m) => !(m.conversationId === conversationId && m.id <= upToId));
      return urgent.length === s.urgent.length ? s : { ...s, urgent };
    }),

  addToast: (toast: Omit<Toast, 'id'>) => {
    const id = ++toastId;
    const replaces = (t: Toast) => toast.conversationId !== null && t.conversationId === toast.conversationId;
    store.set((s) => ({ ...s, toasts: [...s.toasts.filter((t) => !replaces(t)), { ...toast, id }].slice(-3) }));
    setTimeout(() => actions.dismissToast(id), toast.preview ? 5000 : Math.max(5000, toast.body.length * 75));
  },

  dismissToast: (id: number) =>
    store.set((s) => (s.toasts.some((t) => t.id === id) ? { ...s, toasts: s.toasts.filter((t) => t.id !== id) } : s)),
};

export const PICKED_KEY = 'webchat.project';

export function rememberedProject() {
  try {
    return Number(localStorage.getItem(PICKED_KEY)) || null;
  } catch {
    return null;
  }
}

export const docOf = ({ docs }: Pick<State, 'docs'>, id: string) => (Object.hasOwn(docs, id) ? docs[id] : undefined);

export const channelsOf = (state: State, projectId: number) => Object.values(state.conversations).filter((c) => c.type === 'channel' && c.projectId === projectId);

export const generalOf = (state: State, projectId: number) => channelsOf(state, projectId).find((c) => c.general);

export function reloadPath(state: State): string {
  if (state.githubOpen !== null) return `/?github=open&project=${state.githubOpen}`;
  if (state.docOpen) return `/?doc=${state.docOpen}`;
  if (state.boardOpen !== null)
    return `/?board=${state.boardOpen}${state.boardCard ? `&card=${encodeURIComponent(state.boardCard)}` : ''}`;
  if (state.botsOpen || (state.agentsOpen && state.agentGrid)) return `/${formatRoute(routeOf(state))}`;
  if (state.agentsOpen) return `/?agents=${encodeURIComponent(state.agentThread ?? '')}`;
  return state.activeId === null ? '/' : `/?chat=${state.activeId}`;
}

export function senderName(users: State['users'], senderId: number | null, fallback = 'Someone'): string {
  return senderId === null ? 'GitHub' : (users[senderId]?.displayName ?? fallback);
}

export const loudUnread = (c: Pick<ChatConversation, 'muted' | 'unread'>) => (c.muted ? 0 : c.unread);

export const loudUnreadOf = (conversations: State['conversations'], projectId: number) =>
  Object.values(conversations).reduce((n, c) => (c.projectId === projectId ? n + loudUnread(c) : n), 0);

export const activeAtOf = (conversations: State['conversations'], projectId: number) =>
  Object.values(conversations).reduce((at, c) => (c.projectId === projectId ? Math.max(at, c.updatedAt) : at), 0);

export function chatTitle(
  conversation: Pick<ChatConversation, 'type' | 'title' | 'members' | 'projectId'>,
  current: State = state,
): string {
  if (conversation.type === 'group') return conversation.title ?? 'Group';
  if (conversation.type === 'channel') {
    const project = conversation.projectId === null ? undefined : current.projects[conversation.projectId];
    return `#${conversation.title ?? 'channel'}${project ? ` · ${project.name}` : ''}`;
  }
  const other = conversation.members.find((m) => m.userId !== current.me?.id);
  return (other && current.users[other.userId]?.displayName) ?? 'Unknown';
}

export function otherMemberId(conversation: Pick<ChatConversation, 'type' | 'members'>, meId: number | undefined): number | undefined {
  return conversation.type === 'direct' ? conversation.members.find((m) => m.userId !== meId)?.userId : undefined;
}
