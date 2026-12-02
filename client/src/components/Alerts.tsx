import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { dismissUrgent, openConversation, previewText } from '../chat';
import { actions, chatTitle, senderName, useAppState, type Toast } from '../store';
import { formatTime } from './format';
import { BellRingIcon, CloseIcon } from './icons';

/** Full-screen alert for urgent messages. It stays, and the page keeps ringing, until acknowledged. */
export function UrgentAlert() {
  const urgent = useAppState((s) => s.urgent);
  const users = useAppState((s) => s.users);
  const conversations = useAppState((s) => s.conversations);
  const first = urgent[0];
  const open = useRef<HTMLButtonElement>(null);
  useEffect(() => open.current?.focus(), [first?.id]);
  if (!first) return null;

  const sender = senderName(users, first.senderId);
  const conversation = conversations[first.conversationId];
  const inGroup = conversation && conversation.type !== 'direct' ? ` in ${chatTitle(conversation)}` : '';

  return (
    <div className="urgent-overlay" role="alertdialog" aria-labelledby="urgent-title" aria-describedby="urgent-body">
      <div className="urgent-card">
        <div className="urgent-pulse">
          <BellRingIcon width={30} height={30} />
        </div>
        <p className="urgent-kicker">Urgent message</p>
        <h2 id="urgent-title">
          {sender}
          {inGroup}
        </h2>
        <p id="urgent-body" className="urgent-text">
          {previewText(first)}
        </p>
        <p className="urgent-time">
          {formatTime(first.createdAt)}
          {urgent.length > 1 ? ` · ${urgent.length - 1} more urgent` : ''}
        </p>
        <div className="urgent-actions">
          <Button
            variant="destructive"
            ref={open}
            label="Open chat"
            onClick={() => void openConversation(first.conversationId)}
          />
          <Button label="Dismiss" onClick={() => dismissUrgent(first)} />
        </div>
      </div>
    </div>
  );
}

/** Small pop-ups for messages in other chats while the user is looking at the app. */
export function Toasts() {
  const toasts = useAppState((s) => s.toasts);
  // A dismissed toast stays a moment to play its exit. It is kept during render, not in an
  // effect, so React reuses its node instead of mounting a new one that would enter again.
  const [leaving, setLeaving] = useState<Toast[]>([]);
  const [prev, setPrev] = useState(toasts);
  if (prev !== toasts) {
    setPrev(toasts);
    setLeaving([...leaving, ...prev.filter((old) => !toasts.some((t) => t.id === old.id))]);
  }
  useEffect(() => {
    if (leaving.length === 0) return;
    // Matches --duration-exit, the length of the leaving transition in chat.css.
    const timer = setTimeout(() => setLeaving([]), 175);
    return () => clearTimeout(timer);
  }, [leaving]);
  const shown = [...toasts, ...leaving].sort((a, b) => a.id - b.id);
  return (
    <div className="toasts" aria-live="polite">
      {shown.map((toast) => (
        <div key={toast.id} className={leaving.includes(toast) ? 'toast is-leaving' : 'toast'} inert={leaving.includes(toast)}>
          <button
            className="toast-main"
            onClick={() => {
              actions.dismissToast(toast.id);
              if (toast.url) window.open(toast.url, '_blank', 'noopener,noreferrer');
              else if (toast.conversationId !== null) void openConversation(toast.conversationId);
            }}
          >
            <strong>{toast.title}</strong>
            <span>{toast.body}</span>
          </button>
          <IconButton
            variant="ghost"
            size="sm"
            label="Dismiss"
            onClick={() => actions.dismissToast(toast.id)}
            icon={<CloseIcon width={16} height={16} />}
          />
        </div>
      ))}
    </div>
  );
}
