// Keeps the page in step with the server and decides how each incoming message alerts the user.
//
// The page checks in with POST /api/sync. A ring on the event stream (rings.ts) or a push from the
// service worker makes it check in at once; otherwise it checks in on a timer that is faster when
// the user is looking and push is off.
//
// Everything the server sends is decrypted on the way in, and every message is encrypted on the
// way out (see e2ee/keyring.ts). The store only ever holds readable text.
import { encryptFile, readLive, readMessage, type MessageContent, type QuotedMessage } from '../../../shared/e2ee';
import { LIMITS, previewOf, showsEveryPush, type ConversationDTO, type DocDTO, type MessageDTO, type PromptDTO, type PublicKeysDTO, type SendMessageInput, type SyncResponse, type UserDTO, type WorkerToPageMessage } from '../../../shared/types';
import { showUnreadInTab, sound } from '../alerts';
import { announceAccountChange, api, ApiError, sendAwayBeacon, setTabUser } from '../api';
import { attention } from '../attention';
import { holdReloadWhile, pageHolds, setReloadTarget } from '../build';
import { fileText, type Attachment } from '../files';
import {
  EncryptionUnavailableError,
  keyring,
  OldKeyCopyError,
  type ChatConversation,
  type ChatDoc,
  type ChatMessage,
  type KeyLookup,
} from '../e2ee/keyring';
import { keystore, type StoredUnsent } from '../e2ee/keystore';
import { refreshGithub, startGithub } from '../github';
import { followRings } from '../rings';
import {
  disablePushHere,
  forgetPushOnServer,
  getPushState,
  oldIos,
  showLocalNotification,
  syncPushSubscription,
} from '../push';
import { keyedQueue } from '../queue';
import { agentChats, agentOf, rememberAppAgent, threadCard, threadsOf } from '../agents';
import { actions, chatTitle, localEditCount, loudUnread, reloadPath, senderName, store, type State } from '../store';


export const newClientId = () =>
  typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const tabId = newClientId();
// While a tab keeps unsent messages, it holds a lock named after it. Each unsent message names its
// tab, so a tab that opens later takes over only those of tabs that have closed (D-051).
const TAB_LOCK = 'webchat-tab:';
/** Ends the lock this tab holds, or null while it holds none. */
let releaseTabLock: (() => void) | null = null;
let running = false;
export let meId = 0;
let cursor = 0;
let stamp = '';
let pushActiveHere = false;
let pushEndpoint: string | null = null;
/** The doc section this tab edits. Each check-in names it, so the server keeps its lock (R-020). */
let editing: { docId: string; section: string } | null = null;
/** Messages already handled, so the overlap that sync re-sends never alerts twice. */
export const seen = new Set<number>();
/** The messages this tab keeps on the device until the server has them, by client id, for a retry (D-051). */
const unsent = new Map<string, StoredUnsent>();
// The server numbers messages as they arrive, so a chat's sends go out one at a time (D-075).
const sendInOrder = keyedQueue();
/**
 * Messages up to this id were in the chats when the page loaded, so they never alert. `seen` starts
 * empty on every load, and sync re-sends the last few seconds of messages as an overlap.
 */
let alertFloor = 0;
/**
 * The desktop app gives up a closed window's page and builds one at the next ring (R-110, D-234).
 * As it unloads, a page leaves the next one its place among the messages: its cursor, and the
 * messages above it that it handled. The next page starts there, so a message that came in between
 * alerts once, where a page that only loads keeps everything before it quiet (D-049).
 */
export const handOver = (userId: number, at: number, handled: Iterable<number>) => JSON.stringify({ userId, cursor: at, seen: [...handled].filter((id) => id > at) });

/** What the page before this one left, when it showed the same account. */
export function handedOver(text: string | undefined, userId: number) {
  const left = text ? (JSON.parse(text) as { userId: number; cursor: number; seen: number[] }) : undefined;
  return left?.userId === userId ? left : undefined;
}

/** What the app handed this page as it started. Only the first start takes it: a later one, after a sign-in, follows messages this page has shown. */
let kept = window.webchatDesktop?.kept;
/** Check-ins in a row that the server answered with `more`. */
let catchUpRounds = 0;
const MAX_CATCH_UP_ROUNDS = 10;
/** How far back each chat's history has been paged, by row id. Reaction rows count too. */
const pagedTo = new Map<number, number>();
/** Pages in a row that may bring only reactions before loadOlder stops and waits for a click. */
const MAX_REACTION_PAGES = 10;
let onSignedOut: () => void = () => undefined;
const cleanups: Array<() => void> = [];
// Bumped on every start, so an older start that is still loading knows to stop.
let generation = 0;

/** Public keys by person: the unlocked keys for oneself, the given server list for everyone else. */
function lookupFrom(users: UserDTO[]): KeyLookup {
  const byId = new Map(users.map((u) => [u.id, u.keys]));
  return (userId) => (userId === meId ? keyring.myKeys() : (byId.get(userId) ?? null));
}

export const currentLookup = () => lookupFrom(Object.values(store.get().users));

const openConversations = (list: ConversationDTO[], keysOf: KeyLookup): Promise<ChatConversation[]> =>
  Promise.all(list.map(async (c) => ({ ...c, lastMessage: c.lastMessage ? await keyring.open(c.lastMessage, c, keysOf) : null })));

/** Decrypts each doc's title. A doc whose chat this page does not list is left out. */
export function openDocs(list: DocDTO[], conversations: ChatConversation[], keysOf: KeyLookup): Promise<ChatDoc[]> {
  const byId = new Map(conversations.map((c) => [c.id, c]));
  return Promise.all(
    list
      .filter((d) => byId.has(d.conversationId))
      .map(async (d) => {
        // Checked as this doc's title, whatever doc and section the row names (D-081).
        const title = d.title && (await keyring.openDoc({ ...d.title, docId: d.id, section: 'title' }, byId.get(d.conversationId)!, keysOf));
        return { ...d, name: title ? title.text || 'Untitled doc' : 'Doc that could not be decrypted', board: title?.board, repo: title?.repo, ...(title?.context && { context: true as const }) };
      }),
  );
}

export function setEditing(section: typeof editing) {
  editing = section;
}

/** How long to wait before the next check-in. */
function syncInterval(): number {
  // Safari gets no push while the user looks (D-047), so its tab checks in as often as one without push.
  if (attention.isAttentive()) return pushActiveHere && !showsEveryPush(pushEndpoint) ? 15_000 : 3_000;
  return pushActiveHere ? 60_000 : 10_000;
}

let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight = false;
let again = false;
let failures = 0;

function schedule(delay: number) {
  clearTimeout(timer);
  if (running) timer = setTimeout(() => void syncNow(), delay);
}

/** Checks in with the server now. Calls made while one is running collapse into one more. */
export async function syncNow(): Promise<void> {
  if (!running) return;
  if (inFlight) {
    again = true;
    return;
  }
  inFlight = true;
  clearTimeout(timer);
  try {
    const since = localEditCount();
    const result = await api.sync({ cursor, stamp, attentive: attention.isAttentive(), tabId, endpoint: pushEndpoint, editing });
    failures = 0;
    actions.setConnected(true);
    // An answer this page changed a chat under is dropped whole. Stamp and cursor stay, so the
    // check-in that follows at once brings everything it held again (D-069).
    if (result.changed && !(await applyChanges(result, since))) {
      again = true;
      return;
    }
    stamp = result.stamp;
    cursor = Math.max(cursor, result.cursor);
    // The server holds more than one answer carries: fetch the rest now, for a few rounds at most.
    if (result.changed && result.more && catchUpRounds < MAX_CATCH_UP_ROUNDS) {
      catchUpRounds++;
      again = true;
    } else {
      catchUpRounds = 0;
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      void sessionExpired();
      return;
    }
    failures++;
    actions.setConnected(false);
  } finally {
    inFlight = false;
    if (again) {
      again = false;
      void syncNow();
    } else {
      schedule(failures ? Math.min(30_000, 1000 * 2 ** failures) : syncInterval());
    }
  }
}

/** Notes whose keys changed since this device first saw them, and who is still verified. */
export async function checkKeys(users: UserDTO[]) {
  actions.setKeyWarnings(await keyring.checkKeys(users));
  actions.setVerified(await keyring.verifiedOf(users));
}

/** Returns false when it applied nothing: the page stopped, or changed a chat after `since`. */
async function applyChanges(result: Extract<SyncResponse, { changed: true }>, since: number): Promise<boolean> {
  const keysOf = lookupFrom(result.users);
  await checkKeys(result.users);
  const conversations = await openConversations(result.conversations, keysOf);
  const byId = new Map(conversations.map((c) => [c.id, c]));
  const messages = await Promise.all(
    result.messages.filter((m) => byId.has(m.conversationId)).map((m) => keyring.open(m, byId.get(m.conversationId)!, keysOf)),
  );
  const docs = await openDocs(result.docs, conversations, keysOf);
  if (!running) return false;

  const before = store.get();
  if (!actions.applySync(result.users, result.projects, conversations, messages, docs, since)) return false;
  const fresh = messages.filter((m) => !seen.has(m.id));
  for (const m of fresh) seen.add(m.id);
  for (const message of fresh) if (shouldAlert(message, byId.get(message.conversationId)!)) onIncoming(message);
  // A GitHub card, or a run that opened, merged, closed or saw reverted its draft, means a pull
  // request changed: the Pull requests page catches up now, not on its timer (K-131).
  const pullRuns = ['done', 'merged', 'closed', 'reverted'];
  if (fresh.some((m) => m.id > alertFloor && (m.security === 'github' || pullRuns.includes(m.run?.kind ?? '')))) void refreshGithub(true);
  // The server has these after all, for example from a tab that closed before it heard back.
  for (const message of messages) if (message.senderId === meId && message.clientId) forgetUnsent(message.clientId);

  // Its owner deleted the open chat or removed this user from it. The chat closes, so say why. A
  // toast shows one line of text, so the title names the chat and the text stays short for phones.
  const open = before.activeId === null ? undefined : before.conversations[before.activeId];
  if (open && !byId.has(open.id)) {
    actions.addToast({ conversationId: null, title: chatTitle(open, before), body: 'It was deleted, or you were removed.' });
  }

  // Someone left these chats. The first member's browser to notice gives each a new key; a failure
  // here waits for the next send, which tries again and says why.
  for (const c of conversations) if (c.keyId && c.needsNewKey) replaceChatKey(c.id).catch(() => undefined);
  return true;
}

/**
 * Only a message that is new to this user alerts. Not one from before the page loaded, which sync
 * re-sends as its overlap; not one their read pointer already covers, such as a project's history
 * when they join (D-026); and not one without encryption. The server has refused those since
 * encryption came, so a new one can only come from someone writing to the database (D-019). A
 * card from GitHub alerts like a message.
 */
export function shouldAlert(message: ChatMessage, conversation: ChatConversation): boolean {
  // A session's steps never alert: only its question and its answer do (R-072).
  if (message.senderId === meId || message.kind === 'reaction' || message.kind === 'events' || message.security === 'plain') return false;
  // An agent's entries for a link and its claims are its traffic with the owner's page; a proposal is news (R-040).
  if (message.board && message.board.kind !== 'proposal') return false;
  const readUpTo = conversation.members.find((m) => m.userId === meId)?.lastReadId ?? 0;
  return message.id > alertFloor && message.id > readUpTo;
}

/**
 * Alerts for the urgent messages that came while no page was open (D-078), unless this device
 * dismissed them. Every other message from before the page loaded stays quiet (D-049).
 */
async function alertMissedUrgent(urgent: MessageDTO[], keysOf: KeyLookup, run: number) {
  const dismissed = new Set(await keystore.getDismissed().catch(() => undefined));
  // The server lists each chat's newest unread one from the last 3 days, so the others never come back.
  keystore.setDismissed(urgent.map((m) => m.id).filter((id) => dismissed.has(id))).catch(() => undefined);
  const { conversations } = store.get();
  const missed = await Promise.all(
    urgent
      .filter((m) => conversations[m.conversationId] && !dismissed.has(m.id))
      .map((m) => keyring.open(m, conversations[m.conversationId]!, keysOf)),
  );
  if (run !== generation) return;
  // Only a signature that checks out shows that the sender, not the server, made it urgent (D-016).
  for (const message of missed) if (message.security === 'encrypted') onIncoming(message);
}

/** Clears an urgent alert, and keeps it from alerting again when a page opens on this device (D-078). */
export function dismissUrgent(message: ChatMessage) {
  actions.clearUrgent(message.conversationId, message.id);
  keystore
    .getDismissed()
    .then((ids = []) => keystore.setDismissed([...ids, message.id]))
    .catch(() => undefined);
}

/** Fetches everything again, for when this device missed a change such as a new chat key. */
export async function reloadAll() {
  // Its callers go on with what it loads, so a load this page changed a chat under is fetched again.
  for (;;) {
    const since = localEditCount();
    const data = await api.bootstrap();
    const applied = await applyChanges(
      {
        changed: true,
        stamp: data.stamp,
        cursor: data.cursor,
        users: data.users,
        projects: data.projects,
        conversations: data.conversations,
        messages: [],
        more: false,
        docs: data.docs,
      },
      since,
    );
    if (applied || !running) return;
  }
}

export type StartResult = { status: 'ready' } | { status: 'locked'; me: UserDTO } | { status: 'stale' };

/**
 * Loads the account's data, starts checking in, and wires up alerts. Returns "locked" when this
 * device does not hold the account's keys yet; the user then unlocks with their password.
 */
/** `hasAccount` runs once the server knows the session, before the keys load and the chats decrypt. */
export async function startChat(signedOut: () => void, hasAccount?: () => void): Promise<StartResult> {
  const run = ++generation;
  teardown();
  onSignedOut = signedOut;
  const data = await api.bootstrap();
  if (run !== generation) return { status: 'stale' };
  setTabUser(data.me.id);
  hasAccount?.();
  if (!(await keyring.load(data.me.id))) return { status: 'locked', me: data.me };

  meId = data.me.id;
  const keysOf = lookupFrom(data.users);
  await checkKeys(data.users);
  const conversations = await openConversations(data.conversations, keysOf);
  const docs = await openDocs(data.docs, conversations, keysOf);
  const docsSeen = (await keystore.getDocsSeen().catch(() => undefined)) ?? {};
  if (run !== generation) return { status: 'stale' };

  actions.bootstrap({ me: data.me, users: data.users, projects: data.projects, conversations, docs, docsSeen });
  // After a page the desktop app gave up, the first check-in brings what came since, and it alerts (D-234).
  const left = handedOver(kept, data.me.id);
  kept = undefined;
  cursor = left?.cursor ?? data.cursor;
  alertFloor = cursor;
  for (const id of left?.seen ?? []) seen.add(id);
  // With no fingerprint the server answers in full, with the messages since that cursor.
  stamp = left ? '' : data.stamp;
  running = true;

  const onAway = () => {
    sendAwayBeacon(tabId);
    window.webchatDesktop?.keep?.(handOver(meId, cursor, seen));
  };
  window.addEventListener('pagehide', onAway);
  window.addEventListener('online', syncNow);
  cleanups.push(
    () => window.removeEventListener('pagehide', onAway),
    () => window.removeEventListener('online', syncNow),
    store.subscribe(syncAlerts),
    followRings(() => void syncNow()),
    warnWhileSending(),
    // A reload after a deploy waits while an alert rings or a message is not sent yet (D-040).
    holdReloadWhile(() => {
      const state = store.get();
      return state.urgent.length > 0 || Object.keys(state.pending).length > 0 || editing !== null;
    }),
    // After a deploy, the reload opens the same chat, pane or board again, as a notification click would.
    setReloadTarget(() => reloadPath(store.get())),
    attention.subscribe((attentive) => {
      // Tell the server right away, so pushes switch between this tab and the phone.
      void syncNow();
      const state = store.get();
      if (attentive) viewedChats(state).forEach(markRead);
    }),
  );

  if ('serviceWorker' in navigator) {
    const onWorkerMessage = (event: MessageEvent<WorkerToPageMessage>) => {
      if (event.data?.type === 'open-conversation') void openConversation(event.data.conversationId);
      // A push means something new: fetch it now instead of waiting for the timer.
      if (event.data?.type === 'push') void (event.data.payload.kind === 'github' ? refreshGithub() : syncNow());
      // The same steps as at start. Saving the subscription again from here names this tab's
      // account (D-008) and covers a save the worker could not finish.
      if (event.data?.type === 'subscription-changed') void syncPushSubscription().then(refreshPushState).then(() => syncNow());
    };
    navigator.serviceWorker.addEventListener('message', onWorkerMessage);
    cleanups.push(() => navigator.serviceWorker.removeEventListener('message', onWorkerMessage));
  }

  void syncPushSubscription()
    .then(refreshPushState)
    .then(() => syncNow());
  // Once per load, not per check-in (D-004): only these phones' banner depends on Bark (K-1).
  if (oldIos) void api.bark().then(actions.setBark, () => undefined);
  void api.config().then(({ files }) => actions.setFiles(files), () => undefined);
  cleanups.push(startGithub(() => pushActiveHere));
  // The page before this one rang for those it had, and the first check-in brings the rest.
  if (!left) void alertMissedUrgent(data.urgent, keysOf, run);

  // A notification click on a closed app opens /?chat=<id>.
  const query = new URLSearchParams(location.search);
  const requested = Number(query.get('chat'));
  let opening = Promise.resolve();
  if (requested && store.get().conversations[requested]) {
    history.replaceState(null, '', '/');
    opening = openConversation(requested);
  }
  const doc = query.get('doc');
  if (doc && store.get().docs[doc]) {
    history.replaceState(null, '', '/');
    actions.setDocOpen(doc);
  }
  const board = Number(query.get('board'));
  if (board && store.get().projects[board]) {
    history.replaceState(null, '', '/');
    actions.setBoardOpen(board, query.get('card'));
  }
  const agents = query.get('agents');
  if (agents !== null) {
    history.replaceState(null, '', '/');
    actions.setAgentsOpen(true, agents || null);
  }
  // After the chat above, so the two never load the same history at once. The Coding agents row
  // shows the newest conversation, so the chats with agents load too (D-103).
  void opening.catch(() => undefined).then(async () => {
    const chats = agentChats(store.get());
    await Promise.all(chats.map((chat) => (store.get().messages[chat.id] ? undefined : loadOlder(chat.id).catch(() => undefined))));
    await restoreUnsent(run);
    // A proposal draft waits on the board however many messages came after it, so the rest of each
    // agent chat loads too, last; a failed page stops it until the next load (R-047).
    const rest = async (id: number) => {
      while (store.get().conversations[id] && !store.get().historyComplete[id]) await loadOlder(id);
    };
    await Promise.all(chats.map((chat) => rest(chat.id).catch(() => undefined)));
  });
  return { status: 'ready' };
}

/**
 * The desktop app asks a closed window's page to go (D-234). The page says it may once a check-in
 * after the question has brought everything, so the app's own stream hears whatever comes later,
 * and only while it holds nothing that would go with it. Otherwise it stays, and is asked again.
 */
window.webchatDesktop?.onLeave?.(async () => {
  await syncNow();
  // A check-in that was under way started before the question: the one it queued is the one that counts.
  while (inFlight) await new Promise((resolve) => setTimeout(resolve, 50));
  if (running && failures === 0 && !pageHolds()) window.webchatDesktop?.mayGo?.();
});

/**
 * Asks before the tab closes or reloads while a message is still on its way. The message would come
 * back as not sent (D-051), but the person it is for would wait until this device opens WebChat again.
 */
function warnWhileSending(): () => void {
  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    // For older browsers, such as Chrome before 119.
    event.returnValue = true;
  };
  // Listening only while needed: some browsers keep a page that listens out of the back/forward cache.
  let listening = false;
  const unsubscribe = store.subscribe(() => {
    const sending = Object.values(store.get().pending).includes('sending');
    if (sending === listening) return;
    listening = sending;
    if (sending) window.addEventListener('beforeunload', onBeforeUnload);
    else window.removeEventListener('beforeunload', onBeforeUnload);
  });
  return () => {
    unsubscribe();
    window.removeEventListener('beforeunload', onBeforeUnload);
  };
}

/** Ids of the tabs open on this device now, from the locks they hold. */
async function openTabs(): Promise<Set<string>> {
  const held = (await navigator.locks?.query().catch(() => undefined))?.held ?? [];
  return new Set(held.flatMap((lock) => (lock.name?.startsWith(TAB_LOCK) ? [lock.name.slice(TAB_LOCK.length)] : [])));
}

/**
 * Brings back the messages that tabs now closed never heard the server confirm (D-051). Each shows
 * in its chat as not sent, unless the chat's history shows that the server has it after all.
 */
async function restoreUnsent(run: number) {
  const [entries, open] = await Promise.all([keystore.getUnsent().catch((): StoredUnsent[] => []), openTabs()]);
  const byChat = new Map<number, StoredUnsent[]>();
  for (const entry of entries) {
    if (entry.userId !== meId || (entry.tabId !== tabId && open.has(entry.tabId))) continue;
    // The chat is gone, or this user is no longer in it.
    if (!store.get().conversations[entry.conversationId]) {
      keystore.deleteUnsent(entry.clientId).catch(() => undefined);
      continue;
    }
    byChat.set(entry.conversationId, [...(byChat.get(entry.conversationId) ?? []), entry]);
  }
  for (const [conversationId, list] of byChat) {
    if (!store.get().messages[conversationId]) {
      // A failure leaves an empty list, as when a chat opens, and "Show earlier messages" tries again.
      await loadOlder(conversationId).catch(() => actions.setHistory(conversationId, [], false));
    }
    const conversation = store.get().conversations[conversationId];
    if (run !== generation || !conversation) return;
    const settled = new Set(store.get().messages[conversationId]?.map((m) => m.clientId));
    const left = list.filter((entry) => !settled.has(entry.clientId));
    for (const entry of list) if (settled.has(entry.clientId)) keystore.deleteUnsent(entry.clientId).catch(() => undefined);
    for (const entry of left) {
      rememberUnsent({ ...entry, tabId });
      actions.addSending(unsentMessage(entry));
      actions.setPending(entry.clientId, 'failed');
    }
    if (left.length > 0) {
      const body = left.length === 1 ? 'A message you wrote was not sent.' : `${left.length} messages you wrote were not sent.`;
      actions.addToast({ conversationId, title: chatTitle(conversation), body });
    }
  }
}

/** Why a text cannot go as one message, or nothing when it fits. A box says this and keeps the text, since one cut to fit would send words nobody saw go (D-223). */
export const tooLong = (text: string) => (text.length > LIMITS.messageLength ? `This is ${(text.length - LIMITS.messageLength).toLocaleString('en')} characters too long to send in one message.` : undefined);

/** The draft this device keeps for a chat or a doc section, or an empty string (D-051). */
export async function loadDraft(name: number | string): Promise<string> {
  const draft = await keystore.getDraft(name).catch(() => undefined);
  return draft?.userId === meId ? draft.text : '';
}

/** Keeps what a chat's message box or a doc section's editor holds, so closing the tab loses nothing. */
export function saveDraft(name: number | string, text: string) {
  const write = text.trim() ? keystore.setDraft(name, { userId: meId, text }) : keystore.deleteDraft(name);
  write.catch(() => undefined);
}

export async function refreshPushState() {
  const state = await getPushState();
  pushActiveHere = state.subscribed;
  pushEndpoint = state.endpoint;
  actions.setPush(state);
  return state;
}

/** The text to show for a message in a toast, a notification or the chat list. */
export function previewText(message: ChatMessage): string {
  if (message.security === 'failed') return 'Encrypted message. Open the chat to read it.';
  if (message.security === 'plain') return `Not encrypted: ${message.text}`;
  if (message.github) return message.text;
  return previewOf(message);
}

/** The chats the user has in view: the open chat, or every chat with their agents while that pane shows. */
const viewedChats = (state: State) => (state.agentsOpen ? agentChats(state).map((c) => c.id) : state.activeId === null ? [] : [state.activeId]);

export function onIncoming(message: ChatMessage) {
  const state = store.get();
  if (attention.isAttentive() && viewedChats(state).includes(message.conversationId)) {
    markRead(message.conversationId);
    return;
  }
  // A run's progress, how a question ended and an agent's answers to the pane's asks are notes for
  // the pane: read above while in view, since the server counts them, but never news (D-136).
  if (message.run?.kind === 'progress' || message.permit?.kind === 'settled' || message.setupState || message.sessionList || message.fileList || message.workspaces) return;
  // Nor is one whose signature does not check out: the server could have made it, or made it urgent (D-016).
  if (message.security === 'failed') return;

  const conversation = state.conversations[message.conversationId];
  // Urgent ones ignore mute, as their push does (the mute decision, proposed).
  if (!conversation || (conversation.muted && !message.urgent)) return;
  const sender = senderName(state.users, message.senderId);
  const isGroup = conversation.type !== 'direct';
  const title = isGroup ? chatTitle(conversation) : sender;
  const body = isGroup ? `${sender}: ${previewText(message)}` : previewText(message);

  if (message.urgent) actions.addUrgent(message);
  else sound.message();

  if (attention.isAttentive()) {
    if (!message.urgent) actions.addToast({ conversationId: message.conversationId, title, body });
  } else if (!pushActiveHere) {
    // Without push on this browser, the server cannot reach it. Show the notification from the page.
    void showLocalNotification(
      message.urgent ? `URGENT from ${title}` : title,
      body,
      message.urgent ? `urgent-${message.id}` : `chat-${message.conversationId}`,
      message.urgent,
      { conversationId: message.conversationId },
    );
  }
}

let lastAlertState = '';

/** Keeps the tab title, favicon, app badge and urgent ringing in step with the store. */
function syncAlerts() {
  const state = store.get();
  const unread = Object.values(state.conversations).reduce((sum, c) => sum + loudUnread(c), 0);
  const first = state.urgent[0];
  const urgentFrom = first ? senderName(state.users, first.senderId) : null;
  const key = `${unread}|${urgentFrom}`;
  if (key === lastAlertState) return;
  lastAlertState = key;
  showUnreadInTab(unread, urgentFrom);
  if (urgentFrom) sound.startRinging();
  else sound.stopRinging();
}

export function markRead(conversationId: number) {
  const state = store.get();
  const conversation = state.conversations[conversationId];
  const newest = conversation?.lastMessage;
  const meId = state.me?.id;
  // Never mark read what the chat does not show: its history is still loading, or its first page
  // failed, which left an empty list to take new messages, and no page has come since.
  const failed = state.historyComplete[conversationId] === false && !pagedTo.has(conversationId);
  if (!conversation || !newest || meId === undefined || !state.messages[conversationId] || failed) return;
  actions.clearUrgent(conversationId, newest.id);
  const mine = conversation.members.find((m) => m.userId === meId);
  if (conversation.unread === 0 && mine && mine.lastReadId >= newest.id) return;
  actions.setUnread(conversationId, 0);
  actions.applyReceipt({
    conversationId,
    userId: meId,
    lastDeliveredId: Math.max(mine?.lastDeliveredId ?? 0, newest.id),
    lastReadId: newest.id,
  });
  api.markRead(conversationId, newest.id).catch((error: unknown) => console.warn('Could not mark read', error));
}

export async function openConversation(conversationId: number) {
  // A notification can name a chat this page has not synced yet, or one that is gone.
  if (!store.get().conversations[conversationId]) await reloadAll().catch(() => undefined);
  const conversation = store.get().conversations[conversationId];
  if (!conversation) {
    actions.addToast({ conversationId: null, title: 'Chat not available', body: 'It was deleted, or you were removed.' });
    return;
  }
  actions.setTab(conversation.type === 'channel' ? 'projects' : 'chats');
  // The user's chat with their own coding agent shows as conversations in its pane (D-103).
  const agent = agentOf(store.get(), conversation);
  if (!agent) actions.setActive(conversationId);
  else actions.setAgentsOpen(true);
  await loadChat(conversationId);
  // A notification is for the chat's newest message, so it opens that message's conversation, unless
  // the user went elsewhere while it loaded. A request has none: it waits in the list. A card's run
  // opens on its card in the board, which shows the run beside it (the card-run-in-peek decision).
  const now = store.get();
  const list = now.messages[conversationId] ?? [];
  if (!agent || !now.agentsOpen || now.agentThread !== null) return;
  const thread = list.at(-1)?.ask ? undefined : threadsOf(list, meId, agent.id, now.pending)[0];
  const card = thread && threadCard(thread, now.docs, now.conversations);
  if (card) actions.setBoardOpen(card.projectId, card.section);
  else actions.setAgentsOpen(true, thread?.root ?? null);
}

/** Loads a chat's newest messages when the page has none yet, and marks it read while the user looks. */
export async function loadChat(conversationId: number) {
  const conversation = store.get().conversations[conversationId];
  if (conversation && !store.get().messages[conversationId]) {
    try {
      await loadOlder(conversationId);
    } catch {
      // An empty list still takes new messages, and "Show earlier messages" tries again.
      actions.setHistory(conversationId, [], false);
      actions.addToast({ conversationId: null, title: chatTitle(conversation), body: 'Could not load the messages. Try again.' });
    }
  }
  if (attention.isAttentive()) markRead(conversationId);
}

/**
 * Loads the page of history before what the chat shows. A page counts reaction rows, which the
 * list leaves out, so it pages from the oldest row fetched and keeps going while pages bring no
 * message. Otherwise a run of reactions would return the same page on every click.
 */
export async function loadOlder(conversationId: number) {
  const conversation = store.get().conversations[conversationId];
  if (!conversation || store.get().historyComplete[conversationId]) return;
  if (!store.get().messages[conversationId]) pagedTo.delete(conversationId);
  for (let pages = 0; pages < MAX_REACTION_PAGES; pages++) {
    const before = pagedTo.get(conversationId) ?? store.get().messages[conversationId]?.find((m) => m.id > 0)?.id;
    const raw: MessageDTO[] = await api.messages(conversationId, before);
    if (raw.length > 0) pagedTo.set(conversationId, raw[0]!.id);
    const keysOf = currentLookup();
    const page = await Promise.all(raw.map((m) => keyring.open(m, conversation, keysOf)));
    const complete = raw.length < LIMITS.pageSize;
    actions.setHistory(conversationId, page, complete);
    if (complete || page.some((m) => m.kind !== 'reaction')) return;
  }
}

/** How far back each chat's session steps are loaded, by the oldest row fetched, and the load under way (R-072). */
const stepsPagedTo = new Map<number, number>();
const stepsLoading = new Map<number, Promise<void>>();

/**
 * Loads the steps of an agent's sessions in a chat back to `since`, a thread's first message id,
 * page by page. They page apart from the history, which therefore does not grow with them (R-072).
 * Two threads of one chat wait for one load, then go further back if they need to.
 */
export async function loadSteps(conversationId: number, since: number): Promise<void> {
  const running = stepsLoading.get(conversationId);
  if (running) return running.then(() => loadSteps(conversationId, since));
  const load = pageSteps(conversationId, since).finally(() => stepsLoading.delete(conversationId));
  stepsLoading.set(conversationId, load);
  return load;
}

async function pageSteps(conversationId: number, since: number) {
  const conversation = store.get().conversations[conversationId];
  while (conversation && (stepsPagedTo.get(conversationId) ?? Infinity) > since) {
    const raw: MessageDTO[] = await api.messages(conversationId, stepsPagedTo.get(conversationId), true);
    const keysOf = currentLookup();
    actions.addMessages(conversationId, await Promise.all(raw.map((m) => keyring.open(m, conversation, keysOf))));
    stepsPagedTo.set(conversationId, raw.length < LIMITS.pageSize ? 0 : raw[0]!.id);
  }
}

/** Adds a chat the server just returned, keeping the key this device created for it. */
export async function adoptConversation(dto: ConversationDTO, created?: { keyId: string; key: CryptoKey }) {
  if (created && dto.keyId === created.keyId) await keyring.remember(dto.id, created.keyId, created.key);
  const [conversation] = await openConversations([dto], currentLookup());
  actions.upsertConversation(conversation!);
  return dto.id;
}

export const warnedIds = () => new Set(Object.keys(store.get().keyWarnings).map(Number));

/** Someone to wrap a chat key for: this user with their unlocked keys, anyone else with the keys the server lists. */
export function keyRecipient(id: number) {
  const user = store.get().users[id];
  return id === meId
    ? { id, name: 'You', keys: keyring.myKeys() }
    : { id, name: user?.displayName ?? 'Someone', keys: user?.keys ?? null };
}

/** A new chat's first key, made for the id the server reserves for the chat, since its copies name it (D-111). */
export async function firstChatKey(members: Array<{ id: number; name: string; keys: PublicKeysDTO | null }>) {
  const { id } = await api.reserveConversationId();
  const { input, key } = await keyring.createChatKey(id, members, warnedIds());
  return { input: { ...input, conversationId: id }, key };
}

/** Opens the direct chat with a person, creating it with a fresh encrypted key if needed. */
export async function startDirectChat(userId: number): Promise<number> {
  const state = store.get();
  const existing = Object.values(state.conversations).find(
    (c) => c.type === 'direct' && c.members.some((m) => m.userId === userId),
  );
  if (existing) return existing.id;
  const other = state.users[userId];
  if (!other) throw new Error('Person not found.');
  const { input, key } = await firstChatKey([
    { id: meId, name: 'You', keys: keyring.myKeys() },
    { id: other.id, name: other.displayName, keys: other.keys },
  ]);
  return adoptConversation(await api.openDirect(userId, input), { keyId: input.keyId, key });
}

export async function startGroupChat(title: string, memberIds: number[]): Promise<number> {
  const state = store.get();
  const members = [
    { id: meId, name: 'You', keys: keyring.myKeys() },
    ...memberIds.map((id) => ({ id, name: state.users[id]?.displayName ?? 'Someone', keys: state.users[id]?.keys ?? null })),
  ];
  const { input, key } = await firstChatKey(members);
  return adoptConversation(await api.createGroup(title, memberIds, input), { keyId: input.keyId, key });
}

/** Key replacements running in this tab, by chat, so a check-in and a send never make two. */
const replacing = new Map<number, Promise<void>>();

/**
 * Gives a chat that someone left a new key for everyone still in it, with the old key inside, so
 * the history stays readable. When another member's browser was first, takes their key instead.
 * `oldCopy` replaces a key nobody left, whose copy names no chat (K-65).
 */
function replaceChatKey(conversationId: number, oldCopy = false): Promise<void> {
  let pending = replacing.get(conversationId);
  if (!pending) {
    pending = (async () => {
      const conversation = store.get().conversations[conversationId];
      if (!conversation?.keyId || !(conversation.needsNewKey || oldCopy)) return;
      const members = conversation.members.map((m) => keyRecipient(m.userId));
      const { input, key } = await keyring.rotateChatKey(conversation, currentLookup(), members, warnedIds());
      try {
        await adoptConversation(await api.replaceChatKey(conversationId, input), { keyId: input.keyId, key });
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'stale_key')) throw error;
        await reloadAll();
      }
    })().finally(() => replacing.delete(conversationId));
    replacing.set(conversationId, pending);
  }
  return pending;
}

/**
 * Returns the chat's key. Gives a chat that someone left a new key first, and a chat from before
 * encryption its first key if it has none.
 */
export async function ensureChatKey(conversationId: number, retried = false): Promise<{ key: CryptoKey; keyId: string }> {
  const state = store.get();
  const conversation = state.conversations[conversationId];
  if (!conversation) throw new Error('Chat not found.');
  const keysOf = currentLookup();
  if (conversation.keyId && conversation.needsNewKey) {
    // Never send with a key that someone who left holds.
    if (retried) throw new EncryptionUnavailableError('Someone left this chat, and its new key is not ready yet. Try again.');
    await replaceChatKey(conversationId);
    return ensureChatKey(conversationId, true);
  }
  if (conversation.keyId) {
    try {
      const key = await keyring.sealingKey(conversation, keysOf);
      if (!key) throw new EncryptionUnavailableError('This chat has no key for you. Reload the page.');
      return { key, keyId: conversation.keyId };
    } catch (error) {
      // A key from another chat could be posing as this one's: give the chat a key that names it (K-65).
      if (retried || !(error instanceof OldKeyCopyError)) throw error;
      await replaceChatKey(conversationId, true);
      return ensureChatKey(conversationId, true);
    }
  }
  const members = conversation.members.map((m) => ({
    id: m.userId,
    name: m.userId === meId ? 'You' : (state.users[m.userId]?.displayName ?? 'Someone'),
    keys: keysOf(m.userId),
  }));
  const { input, key } = await keyring.createChatKey(conversationId, members, warnedIds());
  try {
    await adoptConversation(await api.setChatKey(conversationId, input), { keyId: input.keyId, key });
    return { key, keyId: input.keyId };
  } catch (error) {
    // Another member set a key first, or the members changed: reload, then use the key or try again.
    if (!retried && error instanceof ApiError && (error.code === 'has_key' || error.code === 'stale_group')) {
      await reloadAll();
      return ensureChatKey(conversationId, true);
    }
    throw error;
  }
}

/**
 * Seals and sends something with the chat's key. When the chat got a new key meanwhile, or someone
 * left it, this reloads and tries once more with the chat's next key.
 */
export async function withChatKey<T>(conversationId: number, work: (key: CryptoKey, keyId: string) => Promise<T>, retried = false): Promise<T> {
  const { key, keyId } = await ensureChatKey(conversationId);
  try {
    return await work(key, keyId);
  } catch (error) {
    if (retried || !(error instanceof ApiError && (error.code === 'stale_key' || error.code === 'needs_new_key'))) throw error;
    await reloadAll();
    return withChatKey(conversationId, work, true);
  }
}

/** Encrypts and sends a message or reaction. */
const sealAndSend = (
  conversationId: number,
  meta: { urgent: boolean; clientId: string; kind: NonNullable<SendMessageInput['kind']> },
  content: MessageContent,
): Promise<MessageDTO> =>
  withChatKey(conversationId, async (key, keyId) => {
    const envelope = await keyring.seal(key, keyId, { conversationId, ...meta }, content);
    const message = await api.sendMessage(conversationId, { envelope, ...meta, fileId: content.file?.id, fileIds: content.prompt && 'files' in content.prompt ? content.prompt.files?.map((f) => f.id) : undefined });
    // This device knows what it sent, so it never needs to decrypt it.
    keyring.rememberContent(message.id, { conversationId, senderId: meId, ...meta }, envelope, content);
    // In the desktop app, an agent of the user's in the chat gets it at once, not at its next check-in (R-077).
    const state = store.get();
    if (state.conversations[conversationId]?.members.some((m) => state.users[m.userId]?.agentOwner === meId)) window.webchatDesktop?.deliver?.(message).catch(() => undefined);
    return message;
  });

/** What a reply carries of the message it answers. A card from GitHub has no sender, so it quotes 0. */
export const quoteOf = (message: ChatMessage): QuotedMessage => ({
  id: message.id,
  senderId: message.senderId ?? 0,
  text: message.text.slice(0, LIMITS.quoteLength),
});

/** `prompt` makes it a prompt to the user's agent that it mentions in a group or a channel (R-078). */
export function sendMessage(conversationId: number, body: string, urgent: boolean, replyTo: QuotedMessage | null = null, prompt?: PromptDTO) {
  const text = body.trim();
  if (!text) return Promise.resolve();
  return sendContent(conversationId, { text, ...(replyTo && { replyTo }), ...(prompt && { prompt }) }, urgent);
}

/**
 * What the user's agent on this laptop says through the desktop app (R-077): a message it sent, which
 * opens and shows as its check-in copy would and counts once by its id, or what a session shows now,
 * which only shows (R-080). When the app loses the agent, the live sessions go.
 */
async function fromAgent(method: string, params: unknown) {
  // The device's, not the session's, so it holds before sign-in too.
  if (method === 'self') return rememberAppAgent(Number((params as { id?: unknown } | null)?.id));
  if (!running || method === 'closed') return actions.live(null);
  if (method === 'live') {
    const live = readLive(params);
    if (live && store.get().conversations[live.chat]) actions.live(live);
    return;
  }
  const raw = method === 'message' ? readMessage((params as { message?: unknown } | null)?.message) : undefined;
  const conversation = raw && store.get().conversations[raw.conversationId];
  if (!conversation) return;
  const message = await keyring.open(raw, conversation, currentLookup());
  if (!running) return;
  // Into a chat already loaded, as a check-in puts it; one not loaded yet loads its history whole when opened.
  if (store.get().messages[message.conversationId]) actions.addMessages(message.conversationId, [message]);
  // Its answer, or how its turn failed, ends what the session showed live.
  const { prompt } = message;
  if (prompt?.kind === 'answer' || prompt?.kind === 'failed') actions.live({ chat: message.conversationId, to: prompt.to }, true);
  if (seen.has(message.id)) return;
  seen.add(message.id);
  if (shouldAlert(message, conversation)) onIncoming(message);
}
window.webchatDesktop?.onAgent?.((method, params) => void fromAgent(method, params));

/** How a message the server has not confirmed shows in its chat, while it sends and after it failed. */
function unsentMessage(entry: StoredUnsent): ChatMessage {
  return {
    id: -entry.createdAt,
    conversationId: entry.conversationId,
    senderId: entry.userId,
    kind: 'message',
    body: '',
    envelope: null,
    urgent: entry.urgent,
    createdAt: entry.createdAt,
    clientId: entry.clientId,
    text: entry.content.text,
    replyTo: entry.content.replyTo ?? null,
    reaction: null,
    pull: entry.content.pull ?? null,
    github: null,
    run: entry.content.run ?? null,
    prompt: entry.content.prompt ?? null,
    added: entry.content.added ?? null,
    dismissed: entry.content.dismissed ?? null,
    link: entry.content.link ?? null,
    use: entry.content.use ?? null,
    setupState: null,
    sessionList: null,
    fileList: null,
    workspaces: null,
    board: entry.content.board ?? null,
    ask: entry.content.ask ?? null,
    permit: entry.content.permit ?? null,
    card: entry.content.card ?? null,
    file: entry.content.file ?? null,
    security: 'encrypted',
  };
}

// Writes go to the device in the order they are made, so a quick confirmation cannot be overtaken.
function rememberUnsent(entry: StoredUnsent) {
  unsent.set(entry.clientId, entry);
  holdTabLock();
  keystore.setUnsent(entry).catch(() => undefined);
}

function forgetUnsent(clientId: string) {
  if (!unsent.delete(clientId)) return;
  keystore.deleteUnsent(clientId).catch(() => undefined);
  if (unsent.size === 0) dropTabLock();
}

// Held only while needed: some browsers keep a page that holds a lock out of the back/forward cache.
function holdTabLock() {
  if (releaseTabLock || !navigator.locks) return;
  const held = new Promise<void>((resolve) => {
    releaseTabLock = resolve;
  });
  navigator.locks.request(`${TAB_LOCK}${tabId}`, () => held).catch(() => undefined);
}

function dropTabLock() {
  releaseTabLock?.();
  releaseTabLock = null;
}

/**
 * Encrypts and sends one message, showing it as sending until the server has it. Until then it
 * also stays on the device, so closing or reloading the tab does not lose it (D-051).
 */
export async function sendContent(conversationId: number, content: MessageContent, urgent: boolean, clientId = newClientId(), blob?: Blob) {
  const me = store.get().me;
  if (!me) return;
  const entry: StoredUnsent = { userId: me.id, tabId, conversationId, clientId, urgent, createdAt: Date.now(), content, ...(blob && { blob }) };
  const sending = unsentMessage(entry);
  actions.addSending(sending);
  rememberUnsent(entry);
  const send = () => sealAndSend(conversationId, { urgent, clientId, kind: 'message' }, content);
  try {
    const message = await sendInOrder(conversationId, async () => {
      if (!blob) return send();
      if (!content.file!.id) await uploadFile(entry, blob);
      try {
        return await send();
      } catch (error) {
        // Uploaded too long ago, before a send that failed: the server dropped it, so upload again.
        if (!(error instanceof ApiError && error.code === 'file_gone')) throw error;
        await uploadFile(entry, blob);
        return send();
      }
    });
    seen.add(message.id);
    actions.addMessage({ ...sending, ...message }, false);
    actions.setPending(clientId, null);
    forgetUnsent(clientId);
    // Check back soon, so "delivered" shows up without waiting for the regular timer.
    schedule(2500);
  } catch (error) {
    actions.setPending(clientId, 'failed');
    if (error instanceof EncryptionUnavailableError || (error instanceof ApiError && error.status >= 400)) {
      actions.addToast({ conversationId, title: 'Message not sent', body: error.message });
    }
  }
}

/**
 * Encrypts a file with a key of its own and uploads the ciphertext, then keeps its id and key with
 * the unsent message. The upload goes straight to the address, not through `request`, whose timer
 * would cut a slow upload after a minute (D-077).
 */
async function uploadFile(entry: StoredUnsent, blob: Blob) {
  const { id, key } = await uploadSealed(entry.conversationId, new Uint8Array(await blob.arrayBuffer()));
  entry.content.file = { ...entry.content.file!, id, key };
  // Only while this tab keeps it: a sign-out meanwhile removed it, plain bytes and all (D-051).
  if (unsent.has(entry.clientId)) keystore.setUnsent(entry).catch(() => undefined);
}

/** Encrypts bytes with a key of their own and uploads the ciphertext; with `keep`, for a team's context (R-091). */
export async function uploadSealed(conversationId: number, plain: Uint8Array<ArrayBuffer>, keep?: true) {
  const sealed = await encryptFile(plain);
  const { id, url } = await api.uploadAddress(conversationId, sealed.data.length, keep);
  const res = await fetch(url, { method: 'PUT', body: sealed.data }).catch(() => null);
  if (!res?.ok) throw new ApiError(res?.status ?? 0, 'The file did not upload. Check your connection and try again.');
  return { id, key: sealed.key };
}

/**
 * Uploads the photos and files of a message to a coding agent before it is sent, which then names
 * them all in its sealed prompt (R-092). A retry later than an hour finds them gone.
 */
export const uploadAll = (conversationId: number, attachments: Attachment[]) =>
  Promise.all(attachments.map(async ({ blob, file }) => ({ ...file, ...(await uploadSealed(conversationId, new Uint8Array(await blob.arrayBuffer()))) })));

/** Sends a photo or file (R-005) as a message of its own. Its text says the same in words. */
export function sendFile(conversationId: number, { blob, file }: Attachment, urgent: boolean, replyTo: QuotedMessage | null) {
  return sendContent(conversationId, { text: fileText(file), file, ...(replyTo && { replyTo }) }, urgent, newClientId(), blob);
}

/** Takes a message that was not sent out of its chat and off this device, which keeps it until then. */
export function discardMessage(message: ChatMessage) {
  actions.dropSending(message.conversationId, message.clientId!);
  actions.setPending(message.clientId!, null);
  forgetUnsent(message.clientId!);
}

/**
 * Sends a message that was not sent again, under the same client id. When the server had stored it
 * after all and only its answer was lost, it answers with that copy instead of a second one (D-061).
 * It sends the stored content: the chat's copy of the message lacks some of its sealed fields.
 */
export function retryMessage(message: ChatMessage) {
  const { content, blob } = unsent.get(message.clientId!)!;
  // Fresh send times, or the agent would refuse a retry made 10 minutes later. The client id still makes it one message (D-061, K-47).
  const now = Date.now();
  const fresh = Object.entries(content).map(([field, value]) => [field, typeof value === 'object' && 'sentAt' in value ? { ...value, sentAt: now } : value]);
  void sendContent(message.conversationId, Object.fromEntries(fresh) as MessageContent, message.urgent, message.clientId!, blob);
}

/** Puts an emoji on a message, or takes it back when it is already this user's reaction there. */
export async function react(message: ChatMessage, emoji: string) {
  const state = store.get();
  const me = state.me;
  if (!me || message.id <= 0) return;
  const { conversationId } = message;
  const previous = state.reactions[conversationId]?.[message.id]?.[me.id] ?? { eventId: 0, emoji: '' };
  const mark = { emoji: previous.emoji === emoji ? '' : emoji, senderId: message.senderId ?? 0, ...(message.clientId && { clientId: message.clientId }) };
  actions.setMyReaction(conversationId, message.id, me.id, { eventId: Number.MAX_SAFE_INTEGER, ...mark });
  try {
    const content = { text: '', reaction: { messageId: message.id, ...mark } };
    const event = await sealAndSend(conversationId, { urgent: false, clientId: newClientId(), kind: 'reaction' }, content);
    seen.add(event.id);
    actions.setMyReaction(conversationId, message.id, me.id, { eventId: event.id, ...mark });
  } catch (error) {
    actions.setMyReaction(conversationId, message.id, me.id, previous);
    actions.addToast({ conversationId, title: 'Reaction not sent', body: (error as Error).message });
  }
}

function teardown() {
  running = false;
  setTabUser(null);
  clearTimeout(timer);
  for (const cleanup of cleanups.splice(0)) cleanup();
  seen.clear();
  unsent.clear();
  dropTabLock();
  pagedTo.clear();
  stepsPagedTo.clear();
  cursor = 0;
  alertFloor = 0;
  catchUpRounds = 0;
  stamp = '';
  editing = null;
  sound.stopRinging();
  showUnreadInTab(0, null);
  lastAlertState = '';
  actions.reset();
}

async function endSession() {
  teardown();
  // The keys stay usable only while signed in on this device.
  await keyring.forget();
  onSignedOut();
}

/** For a 401 at load or at a check-in: the session expired, often while every tab was closed. */
export async function sessionExpired() {
  // The expired session cannot remove this browser's subscription on the server, so end it in
  // the browser. The push service then refuses the server's next push, and the server deletes
  // the row. Until then, the next person here would see the old account's notifications (K-18).
  void disablePushHere();
  await endSession();
}

/** Deletes the account on the server (R-028), then ends the session here as signing out does. */
export async function deleteAccount() {
  await api.deleteAccount();
  await endSession();
  announceAccountChange();
}

export async function signOut() {
  sendAwayBeacon(tabId);
  await forgetPushOnServer();
  await api.logout().catch(() => undefined);
  await endSession();
  announceAccountChange();
}
