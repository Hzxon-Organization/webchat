import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { QuotedMessage } from '../../../shared/e2ee';
import { githubCardEvent } from '../../../shared/github';
import { FILE_EXTENSIONS, FILE_TYPE_LIST, GROUPS, isPhotoType, LIMITS, RUN_PICKUP_MS, type CardNoteDTO, type FileDTO, type GithubCardDTO, type PullCardDTO, type PullEvent, type RunReport, type RunRequest, type UserDTO } from '../../../shared/types';
import { mentioned, ownAgents, seatFor } from '../agents';
import { firstEmoji } from '../chatText';
import { sendsOnKey, useDrawAt, useSlashFocus } from '../viewport';
import { holdReloadWhile } from '../build';
import { cancelRun, discardMessage, loadDraft, loadBack, loadFirst, loadOlder, makeNewKey, quoteOf, react, retryMessage, saveDraft, sendFile, sendMessage, setMuted, tooLong } from '../chat';
import { downloadFile, formatSize, isExpired, openedName, openFile, prepareFile, RefusedFileError, type Attachment } from '../files';
import { reducedMotion } from '../appearance';
import type { ChatConversation, ChatMessage } from '../e2ee/keyring';
import { actions, chatTitle, docOf, otherMemberId, senderName, store, useAppState, type MessageReactions, type PendingStatus, type State } from '../store';
import { Banner } from '../ui/Banner';
import { IconButton } from '../ui/IconButton';
import { ImageLightbox } from '../ui/ImageLightbox';
import { JumpToNewest, useFollow } from '../ui/JumpToNewest';
import { Menu, MenuItem } from '../ui/Menu';
import { Avatar, nameColor } from './Avatar';
import { ConfirmAgent } from './ConfirmAgent';
import { chatText, dayLabel, formatTime, presenceText, startOfDay } from './format';
import styles from './ChatView.module.css';
import {
  AlertIcon,
  ArrowUpIcon,
  BackIcon,
  BellIcon,
  BellOffIcon,
  ClockIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  FileIcon,
  LockIcon,
  LockOpenIcon,
  MoreIcon,
  PlusIcon,
  PullRequestIcon,
  ReplyIcon,
  SearchIcon,
  ShieldIcon,
  SmilePlusIcon,
  Ticks,
  UserPlusIcon,
  UsersIcon,
} from './icons';
import { Markdown } from './Markdown';
import type { MembersTarget } from './MembersDialog';
import { PullTags, RUN_TAGS, Tag, type Tone } from './PullTags';
import { receiptState } from './receipts';
import { SecurityCodeDialog } from './SecurityCodeDialog';

const EMPTY: ChatMessage[] = [];
const NO_REACTIONS: Record<number, MessageReactions> = {};
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

const touchOnly = () => window.matchMedia('(hover: none)').matches;

const copyText = (text: string) =>
  navigator.clipboard.writeText(text).then(
    () => actions.addToast({ conversationId: null, title: 'Copied', body: 'The message text is on your clipboard.' }),
    () => actions.addToast({ conversationId: null, title: 'Not copied', body: 'This browser did not allow copying.' }),
  );

const focusTools = (id: number) => document.querySelector<HTMLElement>(`#message-${id} .message-tools button`)?.focus({ preventScroll: true });

function keepTrayInView(tray: HTMLDivElement | null) {
  if (!tray) return;
  const box = tray.getBoundingClientRect();
  const list = tray.closest('.messages')!.getBoundingClientRect();
  if (box.top >= list.top) return;
  const row = tray.parentElement!.getBoundingClientRect();
  const gap = row.top - box.bottom;
  tray.style.bottom = 'auto';
  tray.style.top = `${Math.min(row.bottom + gap, list.bottom - gap - box.height) - row.top}px`;
}

const postOf = (m: ChatMessage) => (m.bot?.kind === 'post' ? m.bot : undefined);

const sameRun = (a: ChatMessage | undefined, b: ChatMessage | undefined) =>
  !!a && !!b && a.senderId === b.senderId && postOf(a)?.bot === postOf(b)?.bot && Math.floor(a.createdAt / 60_000) === Math.floor(b.createdAt / 60_000);

function sendBlockedReason(conversation: ChatConversation, state: Pick<State, 'me' | 'users'>): string | null {
  if (conversation.keyId) return null;
  const missing = conversation.members
    .filter((m) => m.userId !== state.me?.id && !state.users[m.userId]?.keys)
    .map((m) => state.users[m.userId]?.displayName ?? 'Someone');
  if (missing.length === 0) return null;
  return `${missing.join(', ')} must sign in again before you can send encrypted messages here.`;
}

interface ChatViewProps {
  conversation: ChatConversation;
  onAddPeople: (target: MembersTarget) => void;
  onMembers: (target: MembersTarget) => void;
}

export function ChatView({ conversation, onAddPeople, onMembers }: ChatViewProps) {
  const me = useAppState((s) => s.me);
  const meId = me?.id;
  const users = useAppState((s) => s.users);
  const warnings = useAppState((s) => s.keyWarnings);
  const verified = useAppState((s) => s.verified);
  const project = useAppState((s) => (conversation.projectId === null ? undefined : s.projects[conversation.projectId]));
  const [showCodes, setShowCodes] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const closeSearch = (event: { currentTarget: Element }) => {
    event.currentTarget.closest('section')!.querySelector<HTMLElement>('[data-search]')?.focus();
    setQuery(null);
  };
  useEffect(() => setQuery(null), [conversation.id]);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [dropped, setDropped] = useState<File | null>(null);

  const isChannel = conversation.type === 'channel';
  const title = isChannel ? `#${conversation.title ?? 'channel'}` : chatTitle(conversation);
  const otherId = otherMemberId(conversation, meId);
  const people = conversation.members.length;
  const namesOf = (ids: number[]) => ids.map((id) => (id === meId ? 'You' : senderName(users, id, 'Unknown'))).join(', ');
  const names = namesOf(conversation.members.map((m) => m.userId));
  const { unproven = [] } = conversation;
  const whom = unproven.length > 3 ? `${unproven.length} people` : namesOf(unproven);
  const unsure = unproven.length > 0 ? `cannot confirm ${whom}` : conversation.needsNewKey && 'saw nobody leave';
  const subtitle = isChannel
    ? `${project?.name ?? 'Team'} · ${people} ${people === 1 ? 'member' : 'members'}`
    : otherId !== undefined
      ? presenceText(users[otherId])
      : names;
  const others = conversation.members.filter((m) => m.userId !== meId);
  const allVerified = others.length > 0 && others.every((m) => verified[m.userId]);
  const changed = conversation.members
    .filter((m) => warnings[m.userId])
    .map((m) => users[m.userId]?.displayName ?? 'Someone');
  const group: MembersTarget | null = conversation.type === 'group' ? { kind: 'group', conversationId: conversation.id } : null;

  return (
    <section
      className="chat"
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const file = e.dataTransfer.files[0];
        if (!file) return;
        e.preventDefault();
        setDropped(file);
      }}
    >
      <header className="chat-header">
        <IconButton
          className="back-button"
          variant="ghost"
          label="Back to chats"
          onClick={() => actions.setActive(null)}
          icon={<BackIcon />}
        />
        {isChannel ? (
          <Avatar name={project?.name ?? '#'} seed={(project?.id ?? 0) + 5} size={36} square />
        ) : (
          <Avatar name={title} seed={otherId ?? conversation.id + 3} size={36} online={otherId ? users[otherId]?.online : false} />
        )}
        <div className="chat-header-text">
          <strong>
            {title}
            {allVerified && (
              <small className={styles.verified}>
                <ShieldIcon width={12} height={12} />
                Verified
              </small>
            )}
          </strong>
          <span>{subtitle}</span>
        </div>
        <div className={styles.tools}>
          <span className="chat-search-toggle">
            <IconButton
              variant="ghost"
              label="Search this chat"
              data-search
              onClick={() => setQuery((q) => (q === null ? '' : null))}
              icon={<SearchIcon />}
            />
          </span>
          <Menu placement="below-end" renderTrigger={(trigger) => <IconButton {...trigger} variant="ghost" label="More" icon={<MoreIcon />} />}>
            {group && (
              <>
                <MenuItem label="Members" icon={<UsersIcon />} onClick={() => onMembers(group)} />
                <MenuItem label="Add people" icon={<UserPlusIcon />} onClick={() => onAddPeople(group)} />
              </>
            )}
            <MenuItem
              label={conversation.muted ? 'Unmute' : 'Mute'}
              icon={conversation.muted ? <BellIcon /> : <BellOffIcon />}
              onClick={() => void setMuted(conversation.id, !conversation.muted)}
            />
            <MenuItem label="Encryption and security codes" icon={<ShieldIcon />} onClick={() => setShowCodes(true)} />
          </Menu>
        </div>
      </header>
      {changed.length > 0 && (
        <Banner
          status="warning"
          container="section"
          title={`${changed.join(', ')}’s security code changed. Check it with them before trusting new messages.`}
          endContent={
            <button type="button" className="btn btn-secondary sm" onClick={() => setShowCodes(true)}>
              Check
            </button>
          }
        />
      )}
      {otherId !== undefined && users[otherId]?.unconfirmed && <ConfirmAgent user={users[otherId]} />}
      {conversation.keyByHand && (
        <Banner
          status="warning"
          container="section"
          title="Nobody can send here until a member makes a new key"
          description={`${unsure ? `This device ${unsure}, so check` : 'Check'} who gets the key. It opens the whole chat for: ${names}.`}
          endContent={
            <button
              type="button"
              className="btn btn-secondary sm"
              onClick={() => makeNewKey(conversation.id).catch((error: Error) => actions.addToast({ conversationId: null, title: 'No new key', body: error.message }))}
            >
              Make a new key
            </button>
          }
        />
      )}
      {query !== null && (
        <div className="chat-search">
          <label className="side-search">
            <SearchIcon width={16} height={16} />
            <input
              type="search"
              aria-label="Search this chat"
              placeholder="Search this chat"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && closeSearch(e)}
            />
          </label>
          <IconButton variant="ghost" label="Close search" onClick={closeSearch} icon={<CloseIcon />} />
        </div>
      )}
      <MessageList conversation={conversation} filter={query?.trim().toLowerCase() ?? ''} onShowCodes={() => setShowCodes(true)} onReply={setReplyTo} />
      <Composer
        conversationId={conversation.id}
        addressee={otherId !== undefined ? title.split(' ')[0] : title}
        blockedReason={sendBlockedReason(conversation, { me, users })}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        dropped={dropped}
      />
      {showCodes && <SecurityCodeDialog conversation={conversation} onClose={() => setShowCodes(false)} />}
    </section>
  );
}

interface MessageListProps {
  conversation: ChatConversation;
  filter: string;
  onShowCodes: () => void;
  onReply: (message: ChatMessage) => void;
}

function MessageList({ conversation, filter, onShowCodes, onReply }: MessageListProps) {
  const meId = useAppState((s) => s.me?.id);
  const users = useAppState((s) => s.users);
  const otherId = otherMemberId(conversation, meId);
  const readers = otherId !== undefined ? `you and ${senderName(users, otherId).split(' ')[0]}` : 'the people in this chat';
  const messages = useAppState((s) => s.messages[conversation.id] ?? EMPTY);
  const reactions = useAppState((s) => s.reactions[conversation.id] ?? NO_REACTIONS);
  const complete = useAppState((s) => s.historyComplete[conversation.id] ?? false);
  const loaded = useAppState((s) => s.messages[conversation.id] !== undefined);
  const pending = useAppState((s) => s.pending);
  const scroller = useRef<HTMLDivElement>(null);
  const restoreFrom = useRef<number | null>(null);
  const lastKey = useRef<string | number>(undefined);
  const { stick, away, jump } = useFollow(scroller, conversation.id);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [trayFor, setTrayFor] = useState<number | null>(null);
  const [flashId, setFlashId] = useState<number | null>(null);
  const flashTimer = useRef<number>(undefined);
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const { reports, shown } = useMemo(() => {
    const reports = new Map<number, RunReport>();
    const ahead = new Map<number, string>();
    const shown: ChatMessage[] = [];
    for (const m of messages) {
      const report = m.run?.kind === 'request' || m.run?.kind === 'cancel' || m.run?.kind === 'fix' || m.run?.kind === 'clone' ? null : m.run;
      const request = report ? byId.get(report.request)?.run : null;
      if (!report || request?.kind !== 'request' || request.runtime !== m.senderId) {
        if (m.kind !== 'sync') shown.push(m);
        continue;
      }
      const words = (ahead.get(report.request) ?? '') + m.text;
      if (report.more) {
        ahead.set(report.request, words);
        continue;
      }
      ahead.delete(report.request);
      reports.set(report.request, report.note ? { ...report, note: words } : report);
    }
    return { reports, shown: filter ? shown.filter((m) => m.text.toLowerCase().includes(filter)) : shown };
  }, [messages, byId, filter]);
  const [hidden, setHidden] = useState(() => Math.max(0, shown.length - LIMITS.pageSize));
  const drawn = filter ? shown : shown.slice(hidden);
  const more = !complete || hidden > 0;
  const lastUnderOldKey = drawn.findLastIndex((m) => m.envelope && m.envelope.kid !== conversation.keyId);
  const maker = conversation.myKey?.wrappedBy;
  const newKeyLine = !filter && maker !== undefined && (lastUnderOldKey >= 0 || (!more && conversation.keyLinks.length > 0)) && (
    <div className="day-pill">{maker === meId ? 'You made a new key for this chat' : `This chat has a new key from ${senderName(users, maker)}`}</div>
  );

  useEffect(() => {
    if (trayFor === null) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.activeElement?.closest('.reaction-tray')) focusTools(trayFor);
      setTrayFor(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [trayFor]);

  const jumpTo = useCallback(async (id: number) => {
    if (!store.get().messages[conversation.id]?.some((m) => m.id === id)) {
      setLoadingOlder(true);
      await loadBack(conversation.id, id).catch((error: Error) => actions.addToast({ conversationId: null, title: 'Message not loaded', body: error.message }));
      setLoadingOlder(false);
      await new Promise((resolve) => setTimeout(resolve));
    }
    if (!document.getElementById(`message-${id}`)) flushSync(() => setHidden(0));
    const el = document.getElementById(`message-${id}`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    for (const flash of el.querySelector('.bubble')?.getAnimations() ?? []) flash.currentTime = 0;
    clearTimeout(flashTimer.current);
    setFlashId(id);
    flashTimer.current = window.setTimeout(() => setFlashId(null), 1600);
  }, [conversation.id]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const last = messages.at(-1);
    const key = last && (last.clientId ?? last.id);
    const sent = last?.senderId === meId && key !== lastKey.current;
    lastKey.current = key;
    if (restoreFrom.current !== null) {
      el.scrollTop = el.scrollHeight - restoreFrom.current;
      restoreFrom.current = null;
    } else if (stick.current || sent) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, reactions, meId, hidden]);

  async function showOlder() {
    const el = scroller.current;
    if (!el) return;
    restoreFrom.current = el.scrollHeight - el.scrollTop;
    if (hidden) {
      setHidden(Math.max(0, hidden - LIMITS.pageSize));
      return;
    }
    setLoadingOlder(true);
    try {
      await loadFirst(conversation.id);
      await loadOlder(conversation.id);
    } finally {
      setLoadingOlder(false);
    }
  }

  return (
    <div
      className="messages"
      ref={scroller}
      onClick={(e) => {
        if (trayFor !== null && !(e.target as Element).closest('.reaction-tray, .message-tools, .bubble')) setTrayFor(null);
      }}
    >
      {(!more || !conversation.keyId) && (
        <button className={`encryption-notice ${conversation.keyId ? '' : 'is-unencrypted'}`} onClick={onShowCodes}>
          <LockIcon width={14} height={14} />
          {conversation.keyId
            ? `Messages are end-to-end encrypted. Only ${readers} can read them.`
            : 'Messages you send here will be end-to-end encrypted. Earlier ones were sent before encryption.'}
        </button>
      )}
      {loaded && more && (
        <button type="button" className={`btn btn-ghost ${styles.older}`} onClick={() => void showOlder()} disabled={loadingOlder}>
          Show earlier messages
        </button>
      )}
      {filter && shown.length === 0 && (
        <p className={styles.empty}>No loaded message matches.</p>
      )}
      {!filter && shown.length === 0 && complete && (
        <p className={styles.empty}>No messages yet. Say hello.</p>
      )}
      {lastUnderOldKey < 0 && newKeyLine}
      {drawn.map((message, i) => {
        const previous = drawn[i - 1];
        const newDay = !previous || startOfDay(previous.createdAt) !== startOfDay(message.createdAt);
        const mine = message.senderId === meId;
        const firstOfRun = !sameRun(previous, message);
        const lastOfRun = !sameRun(message, drawn[i + 1]);
        const name = senderName(users, message.senderId, 'Unknown');
        const fromAgent = message.senderId !== null && users[message.senderId]?.agentOwner != null;
        const bot = fromAgent && postOf(message)?.name;
        return (
          <Fragment key={(mine && message.clientId) || message.id}>
            {newDay && <div className="day-pill">{dayLabel(message.createdAt)}</div>}
            <MessageRow
              message={message}
              meId={meId}
              firstOfRun={firstOfRun}
              lastOfRun={lastOfRun}
              sender={conversation.type === 'direct' || mine || !firstOfRun ? undefined : bot ? `${bot} (${name})` : name}
              fromAgent={fromAgent}
              original={message.replyTo ? byId.get(message.replyTo.id) : undefined}
              report={reports.get(message.id)}
              marks={reactions[message.id]}
              status={mine && message.clientId ? pending[message.clientId] : undefined}
              receipt={mine && lastOfRun && message.id > 0 ? receiptState(conversation, message.id, meId) : undefined}
              tray={trayFor === message.id}
              flash={flashId === message.id}
              onTray={setTrayFor}
              onJump={!message.replyTo || !complete || byId.has(message.replyTo.id) ? jumpTo : undefined}
              onReply={onReply}
            />
            {i === lastUnderOldKey && newKeyLine}
          </Fragment>
        );
      })}
      <JumpToNewest shown={away} onJump={jump} />
    </div>
  );
}

interface MessageRowProps {
  message: ChatMessage;
  meId: number | undefined;
  firstOfRun: boolean;
  lastOfRun: boolean;
  sender: string | undefined;
  fromAgent: boolean;
  original: ChatMessage | undefined;
  report: RunReport | undefined;
  marks: MessageReactions | undefined;
  status: PendingStatus | undefined;
  receipt: ReturnType<typeof receiptState> | undefined;
  tray: boolean;
  flash: boolean;
  onTray: (id: number | null) => void;
  onJump?: (id: number) => void;
  onReply: (message: ChatMessage) => void;
}

const MessageRow = memo(function MessageRow({ message, meId, firstOfRun, lastOfRun, sender, fromAgent, original, report, marks, status, receipt, tray, flash, onTray, onJump, onReply }: MessageRowProps) {
  const mine = message.senderId === meId;
  const canAct = message.id > 0 && message.security !== 'failed';
  const copyable = !message.file && message.text !== '';
  const rowClass = [
    'bubble-row',
    mine ? 'mine' : 'theirs',
    firstOfRun ? 'first' : '',
    tray ? 'is-selected' : '',
    flash ? 'is-flash' : '',
  ].join(' ');

  function onBubbleClick(event: MouseEvent) {
    if ((event.target as Element).closest('a, button') || !window.getSelection()?.isCollapsed) return;
    onTray(touchOnly() && !tray ? message.id : null);
  }

  return (
    <div className={rowClass} id={message.id > 0 ? `message-${message.id}` : undefined}>
      <div className="bubble-line">
        <div
          className={`bubble ${message.urgent ? 'bubble-urgent' : ''}`}
          onClick={canAct ? onBubbleClick : undefined}
        >
          {sender !== undefined && (
            <span className="bubble-sender" style={{ color: nameColor(message.senderId ?? 0) }}>
              {sender}
            </span>
          )}
          {message.urgent && <span className="bubble-urgent-label">Urgent</span>}
          {message.replyTo && (
            <Quote quote={message.replyTo} original={original} onJump={onJump && (() => onJump(message.replyTo!.id))} />
          )}
          {message.security === 'failed' ? (
            <span className="bubble-text bubble-failed">
              <LockIcon width={13} height={13} /> This message could not be decrypted. It may have been altered.
            </span>
          ) : message.github ? (
            <GithubCard card={message.github} />
          ) : message.run?.kind === 'request' ? (
            <RunCard
              run={message.run}
              state={report ?? null}
              onCancel={mine ? () => void cancelRun({ ...message, run: message.run as RunRequest }).catch(() => undefined) : undefined}
            />
          ) : message.card ? (
            <CardNote note={message.card} text={message.text} />
          ) : message.file ? (
            <FileBubble file={message.file} sentAt={message.createdAt} />
          ) : message.pull ? (
            <PullCard pull={message.pull} />
          ) : message.prompt?.kind === 'answer' && fromAgent ? (
            <Markdown text={message.text} />
          ) : (
            <span className="bubble-text">{chatText(message.text)}</span>
          )}
          {(lastOfRun || message.security === 'plain' || message.security === 'github' || status === 'sending') && (
            <span className="bubble-meta">
              {message.security === 'plain' && (
                <span className="not-encrypted" title="Sent before end-to-end encryption was turned on">
                  <LockOpenIcon width={11} height={11} /> Not encrypted
                </span>
              )}
              {message.security === 'github' && (
                <span className="not-encrypted" title="WebChat wrote this from what GitHub sent, so it is not end-to-end encrypted">
                  <LockOpenIcon width={11} height={11} /> Not encrypted
                </span>
              )}
              {lastOfRun && formatTime(message.createdAt)}
              {mine && status === 'sending' && <ClockIcon width={13} height={13} aria-label="sending" />}
              {receipt && !status && <Ticks state={receipt} />}
            </span>
          )}
        </div>
        {canAct && (
          <span className="message-tools">
            <IconButton
              size="sm"
              label="React"
              onClick={() => onTray(tray ? null : message.id)}
              icon={<SmilePlusIcon width={17} height={17} />}
            />
            <IconButton size="sm" label="Reply" onClick={() => onReply(message)} icon={<ReplyIcon width={17} height={17} />} />
            {copyable && (
              <IconButton size="sm" label="Copy text" onClick={() => void copyText(message.text)} icon={<CopyIcon width={17} height={17} />} />
            )}
          </span>
        )}
      </div>
      {tray && (
        <div ref={keepTrayInView} className="reaction-tray" role="menu" aria-label="React or reply">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              role="menuitem"
              className={`tray-emoji ${meId !== undefined && marks?.[meId]?.emoji === emoji ? 'is-mine' : ''}`}
              onClick={(event) => {
                if (event.detail === 0) focusTools(message.id);
                onTray(null);
                void react(message, emoji);
              }}
              aria-label={`React with ${emoji}`}
            >
              {emoji}
            </button>
          ))}
          <input
            className="tray-any"
            aria-label="React with another emoji"
            placeholder="+"
            title="Type or pick any emoji"
            onChange={(e) => {
              const emoji = firstEmoji(e.target.value);
              if (!emoji) return;
              focusTools(message.id);
              onTray(null);
              void react(message, emoji);
            }}
          />
          <button
            role="menuitem"
            className="tray-reply"
            onClick={() => {
              onTray(null);
              onReply(message);
            }}
          >
            <ReplyIcon width={16} height={16} /> Reply
          </button>
          {copyable && (
            <button
              role="menuitem"
              className="tray-reply"
              onClick={(event) => {
                if (event.detail === 0) focusTools(message.id);
                onTray(null);
                void copyText(message.text);
              }}
            >
              <CopyIcon width={16} height={16} /> Copy
            </button>
          )}
        </div>
      )}
      {marks && <ReactionChips marks={marks} target={message} onToggle={(emoji) => void react(message, emoji)} />}
      {status === 'failed' && (
        <div className={`${styles.failed} ${mine ? styles.mine : ''}`}>
          <button type="button" className="btn btn-ghost" onClick={() => retryMessage(message)}>
            <AlertIcon width={14} height={14} />
            Not sent. Try again
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => discardMessage(message)}>
            Remove
          </button>
        </div>
      )}
    </div>
  );
});

function CardNote({ note, text }: { note: CardNoteDTO; text: string }) {
  const projectId = useAppState((s) => {
    const doc = docOf(s, note.docId);
    return (doc && s.conversations[doc.conversationId]?.projectId) ?? null;
  });
  if (projectId === null) return <span className="bubble-text">{text}</span>;
  return (
    <button
      type="button"
      className="pull-card card-note"
      onClick={(e) => {
        e.stopPropagation();
        actions.setBoardOpen(projectId, note.section);
      }}
    >
      {text}
    </button>
  );
}

export function AttachmentChip({ attachment: { file }, onRemove }: { attachment: Attachment; onRemove: () => void }) {
  return (
    <div className="composer-attachment">
      {file.preview ? <img src={file.preview} alt="" /> : <FileIcon width={22} height={22} />}
      <span className="file-about">
        <span className="file-name">{file.name}</span>
        <span className="file-size">{formatSize(file.size)} · Kept for 7 days</span>
      </span>
      <IconButton variant="ghost" label="Remove file" onClick={onRemove} icon={<CloseIcon width={18} height={18} />} />
    </div>
  );
}

export function FileBubble({ file, sentAt }: { file: FileDTO; sentAt: number }) {
  const photo = isPhotoType(file.type);
  const gone = isExpired(sentAt);
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  const fail = (error: unknown) => setProblem(error instanceof RefusedFileError ? error.message : 'The file could not be opened. Try again.');
  useEffect(() => {
    setUrl(null);
    setProblem(null);
    setViewing(false);
    if (!photo || gone || !file.id) return;
    let current = true;
    openFile(file).then((opened) => current && setUrl(opened), (error: unknown) => current && fail(error));
    return () => {
      current = false;
    };
  }, [openedName(file)]);
  const about = (
    <span className="file-about">
      <span className="file-name">{file.name}</span>
      <span className="file-size">{formatSize(file.size)}</span>
    </span>
  );
  const photoStyle = file.width && file.height ? { aspectRatio: `${file.width} / ${file.height}` } : undefined;
  return (
    <span className="file-bubble" onClick={(e) => e.stopPropagation()}>
      {photo ? (
        url && !gone ? (
          <button
            type="button"
            className="file-photo file-photo-button"
            style={photoStyle}
            aria-label={`View ${file.name}`}
            onClick={(e) => {
              e.currentTarget.focus();
              setViewing(true);
            }}
          >
            <img src={url} alt={file.name} />
          </button>
        ) : (
          <span className="file-photo" style={photoStyle}>
            {file.preview && <img className="file-preview" src={file.preview} alt="" />}
          </span>
        )
      ) : (
        <span className="file-card">
          <FileIcon width={22} height={22} />
          {about}
          {!gone && (
            <button
              type="button"
              className="btn btn-secondary sm"
              disabled={!file.id}
              onClick={() => void downloadFile(file).catch(fail)}
              aria-label={`Download ${file.name}`}
            >
              <DownloadIcon width={16} height={16} />
              Download
            </button>
          )}
        </span>
      )}
      {photo && gone && about}
      {gone && <span className="file-note">No longer on the server</span>}
      {problem && <span className="file-note">{problem}</span>}
      {viewing && url && !gone && (
        <ImageLightbox src={url} name={file.name} width={file.width} height={file.height} onClose={() => setViewing(false)} />
      )}
    </span>
  );
}

function PullCard({ pull, event }: { pull: PullCardDTO; event?: [Tone, string] }) {
  const login = useAppState((s) => s.github?.account?.login);
  return (
    <a className="pull-card" href={pull.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
      <span className="pull-card-head">
        <PullRequestIcon width={14} height={14} />
        {pull.repo}#{pull.number}
      </span>
      <span className="pull-title">{pull.title}</span>
      <span className="pull-tags">{event ? <Tag tone={event[0]}>{event[1]}</Tag> : <PullTags pull={pull} />}</span>
      {!event && pull.reviewers && <PullPeople label="Reviewers" names={pull.reviewers} login={login} />}
      {!event && pull.assignees && pull.assignees.length > 0 && (
        <PullPeople label="Assignees" names={pull.assignees} login={login} />
      )}
    </a>
  );
}

const EVENT_TAGS: Record<Exclude<PullEvent, 'opened'>, [Tone, string]> = {
  ready: ['ok', 'Ready for review'],
  reopened: ['muted', 'Reopened'],
  merged: ['ok', 'Merged'],
  closed: ['muted', 'Closed'],
};

export function RunCard({ run, state, onCancel }: { run: RunRequest; state: RunReport | null; onCancel?: () => void }) {
  const users = useAppState((s) => s.users);
  const due = (run.sentAt ?? 0) + RUN_PICKUP_MS;
  const unanswered = !state && due < Date.now();
  useDrawAt(state ? 0 : due);
  const [tone, label] = state ? RUN_TAGS[state.kind] : ((['muted', unanswered ? 'No answer' : 'Waiting for the agent']) as [Tone, string]);
  const going = (!state && !unanswered) || state?.kind === 'claimed' || state?.kind === 'fixing' || state?.kind === 'progress';
  const agent = users[run.runtime];
  const seat = run.repo && agent ? seatFor(agent, run.repo) : agent;
  const offline = going && !seat?.online;
  return (
    <span className="pull-card">
      <span className="pull-card-head">
        {run.card} · {senderName(users, run.runtime)}
        {run.repo && ` in ${run.repo}`}
      </span>
      <span className="pull-title">{run.title}</span>
      <span className="pull-tags">
        <Tag tone={tone}>{label}</Tag>
        {offline && <Tag tone="warn">Agent offline</Tag>}
        {state?.branch && <code>{state.branch}</code>}
        {state?.pull && (
          <a href={`https://github.com/${state.pull.repo}/pull/${state.pull.number}`} target="_blank" rel="noopener noreferrer">
            {state.pull.repo}#{state.pull.number}
          </a>
        )}
      </span>
      {state?.note && <span className="pull-people">{state.note}</span>}
      {going && onCancel && (
        <button
          type="button"
          className="btn btn-secondary sm"
          onClick={(e) => {
            e.stopPropagation();
            onCancel();
          }}
        >
          Cancel
        </button>
      )}
    </span>
  );
}

function GithubCard({ card }: { card: GithubCardDTO }) {
  return (
    <>
      <span className="bubble-text">{githubCardEvent(card)}</span>
      <PullCard pull={card.pull} event={card.event === 'opened' ? undefined : EVENT_TAGS[card.event]} />
    </>
  );
}

function PullPeople({ label, names, login }: { label: string; names: string[]; login?: string }) {
  const mine = login?.toLowerCase();
  return (
    <span className="pull-people">
      <span className="pull-people-label">{label}:</span>{' '}
      {names.length === 0 ? (
        'none asked yet'
      ) : (
        names.map((name, i) => (
          <Fragment key={name}>
            {i > 0 && ', '}
            {name.toLowerCase() === mine ? <strong className="pull-you">you</strong> : `@${name}`}
          </Fragment>
        ))
      )}
    </span>
  );
}

function Quote({ quote, original, onJump }: { quote: QuotedMessage; original?: ChatMessage; onJump?: () => void }) {
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const readable = original && original.security !== 'failed' ? original : undefined;
  const trusted =
    readable && (readable.senderId ?? 0) === quote.senderId && readable.text.slice(0, LIMITS.quoteLength) === quote.text ? readable : undefined;
  const senderId = quote.senderId || null;
  const text = trusted?.text ?? quote.text;
  const name = senderId === meId ? 'You' : senderName(users, senderId);
  const color = nameColor(senderId ?? 0);
  const body = (
    <>
      <span className="quote-sender" style={{ color }}>
        {name}
      </span>
      <span className="quote-text">{text}</span>
    </>
  );
  return onJump && trusted === readable ? (
    <button type="button" className="quote" style={{ borderColor: color }} onClick={onJump} title="Show the original message">
      {body}
    </button>
  ) : (
    <span className="quote" style={{ borderColor: color }}>
      {body}
    </span>
  );
}

function ReactionChips({ marks, target, onToggle }: { marks: MessageReactions; target: ChatMessage; onToggle: (emoji: string) => void }) {
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const groups = useMemo(() => {
    const byEmoji = new Map<string, { emoji: string; userIds: number[]; first: number }>();
    for (const [id, mark] of Object.entries(marks)) {
      if (!mark.emoji) continue;
      if (mark.senderId !== undefined && (mark.senderId !== (target.senderId ?? 0) || mark.clientId !== (target.clientId ?? undefined))) continue;
      const group = byEmoji.get(mark.emoji) ?? { emoji: mark.emoji, userIds: [], first: mark.eventId };
      group.userIds.push(Number(id));
      group.first = Math.min(group.first, mark.eventId);
      byEmoji.set(mark.emoji, group);
    }
    return [...byEmoji.values()].sort((a, b) => b.userIds.length - a.userIds.length || a.first - b.first);
  }, [marks, target.senderId, target.clientId]);

  if (groups.length === 0) return null;
  return (
    <div className="reactions">
      {groups.map(({ emoji, userIds }) => {
        const names = userIds.map((id) => (id === meId ? 'You' : (users[id]?.displayName ?? 'Someone')));
        const mine = meId !== undefined && userIds.includes(meId);
        return (
          <button
            key={emoji}
            className={`reaction ${mine ? 'is-mine' : ''}`}
            onClick={() => onToggle(emoji)}
            title={names.join(', ')}
            aria-label={`${emoji} from ${names.join(', ')}${mine ? '. Tap to take yours back.' : ''}`}
          >
            <span className="reaction-emoji">{emoji}</span>
            {userIds.length > 1 && <span className="reaction-count">{userIds.length}</span>}
          </button>
        );
      })}
    </div>
  );
}

interface ComposerProps {
  conversationId: number;
  addressee: string;
  blockedReason: string | null;
  replyTo: ChatMessage | null;
  onCancelReply: () => void;
  dropped: File | null;
}

export function useAutoGrow(input: RefObject<HTMLTextAreaElement | null>, text: string) {
  useLayoutEffect(() => {
    const el = input.current;
    if (!el || CSS.supports('field-sizing', 'content')) return;
    const grow = () => {
      el.style.height = 'auto';
      const height = el.scrollHeight + el.offsetHeight - el.clientHeight;
      el.style.height = `${Math.min(height, 150)}px`;
      el.style.overflowY = height > 150 ? 'auto' : 'hidden';
    };
    grow();
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      grow();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [input, text]);
}

export function useDraft(name: number | string) {
  const [text, setText] = useState('');
  const draft = useRef('');
  useEffect(() => {
    draft.current = text;
  }, [text]);
  useEffect(() => holdReloadWhile(() => draft.current.trim() !== '', true), []);
  useEffect(() => {
    let current = true;
    setText('');
    void loadDraft(name).then((saved) => {
      if (current && saved) setText((typed) => typed || saved);
    });
    return () => {
      current = false;
    };
  }, [name]);
  const edit = (value: string) => {
    setText(value);
    saveDraft(name, value);
  };
  return [text, edit] as const;
}

function Composer({ conversationId, addressee, blockedReason, replyTo, onCancelReply, dropped }: ComposerProps) {
  const [text, edit] = useDraft(conversationId);
  const long = tooLong(text);
  const [urgent, setUrgent] = useState(false);
  const filesOn = useAppState((s) => s.files);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [notMember, setNotMember] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useSlashFocus(input);

  useEffect(() => {
    setUrgent(false);
    setAttachment(null);
    setFileProblem(null);
    setNotMember(null);
    if (!touchOnly()) input.current?.focus();
  }, [conversationId]);

  useEffect(() => {
    if (replyTo) input.current?.focus();
  }, [replyTo]);

  useAutoGrow(input, text);

  const canAttach = filesOn && blockedReason === null;
  useEffect(() => {
    if (dropped && canAttach) void pick(dropped);
  }, [dropped]);

  async function pick(picked: File | undefined) {
    setFileProblem(null);
    if (!picked) return;
    try {
      setAttachment(await prepareFile(picked));
    } catch (error) {
      setFileProblem(error instanceof Error ? error.message : 'The file could not be read.');
    }
  }

  function submit() {
    if ((!text.trim() && !attachment) || blockedReason || long) return;
    const alone = !text.trim();
    const { conversations, users, me } = store.get();
    const chat = conversations[conversationId]!;
    const own = ownAgents(users, me?.id);
    const theirs = chat.members.map((m) => users[m.userId]).filter((u) => u && u.agentOwner !== null && u.agentOwner !== me?.id && !u.deleted) as UserDTO[];
    const agent = GROUPS.on && chat.type !== 'direct' && !alone ? mentioned(text, [...own, ...theirs]) : undefined;
    if (agent && !chat.members.some((m) => m.userId === agent.id)) {
      setNotMember(`${agent.displayName} is not in this ${chat.type}, so it cannot answer. Add it as a member first, then send again.`);
      return;
    }
    setNotMember(null);
    const quote = replyTo ? quoteOf(replyTo) : null;
    if (attachment) void sendFile(conversationId, attachment, alone && urgent, alone ? quote : null);
    setAttachment(null);
    const prompt = agent && { kind: 'prompt' as const, agent: agent.id, sentAt: Date.now(), ...(own.includes(agent) && { own: true as const }), ...(chat.projectId !== null && { project: chat.projectId }) };
    if (!alone) void sendMessage(conversationId, text, urgent, quote, prompt);
    edit('');
    setUrgent(false);
    onCancelReply();
    input.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Escape' && replyTo) {
      event.preventDefault();
      onCancelReply();
      return;
    }
    if (sendsOnKey(event)) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <footer className="composer">
      {blockedReason && <Banner status="warning" title={blockedReason} />}
      {long && <Banner status="warning" title={long} />}
      {replyTo && (
        <div className="composer-reply">
          <Quote quote={quoteOf(replyTo)} original={replyTo} />
          <IconButton variant="ghost" label="Cancel reply" onClick={onCancelReply} icon={<CloseIcon width={18} height={18} />} />
        </div>
      )}
      {fileProblem && (
        <p className={styles.note}>{fileProblem}</p>
      )}
      {notMember && <Banner status="warning" title={notMember} />}
      {attachment && <AttachmentChip attachment={attachment} onRemove={() => setAttachment(null)} />}
      {urgent && (
        <button type="button" className="urgent-toggle" aria-pressed title="Send as usual" onClick={() => setUrgent(false)}>
          <BellIcon width={16} height={16} />
          Urgent
          <CloseIcon width={14} height={14} />
        </button>
      )}
      <div className="composer-row">
        <Menu
          placement="above"
          renderTrigger={(trigger) => (
            <button {...trigger} type="button" className="composer-attach" aria-label="More" title="More" disabled={blockedReason !== null}>
              <PlusIcon width={18} height={18} />
            </button>
          )}
        >
          {filesOn && <MenuItem label="Attach a photo or file" icon={<FileIcon />} onClick={() => picker.current?.click()} />}
          <MenuItem
            label="Mark as urgent"
            description="Their device keeps ringing until they see it, even in a muted chat"
            icon={<BellIcon />}
            checked={urgent}
            onClick={() => setUrgent((u) => !u)}
          />
        </Menu>
        {filesOn && (
          <>
            <input
              ref={picker}
              type="file"
              hidden
              accept={[...FILE_EXTENSIONS, ...FILE_TYPE_LIST].join(',')}
              onChange={(e) => {
                void pick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </>
        )}
        <textarea
          ref={input}
          rows={1}
          value={text}
          aria-label="Message"
          placeholder={`Message ${addressee}`}
          enterKeyHint="enter"
          onChange={(e) => edit(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            // Text copied from an office app comes with a picture of itself; the text is what was meant.
            const file = e.clipboardData.files[0];
            if (!file || !canAttach || e.clipboardData.types.includes('text/plain')) return;
            e.preventDefault();
            void pick(file);
          }}
        />
        <button
          type="button"
          className="composer-send"
          aria-label="Send"
          title="Send"
          onClick={submit}
          disabled={(!text.trim() && !attachment) || blockedReason !== null || !!long}
        >
          <ArrowUpIcon width={18} height={18} />
        </button>
      </div>
    </footer>
  );
}
