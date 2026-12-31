import { useEffect, useRef, useState } from 'react';
import type { WorkerToPageMessage } from '../../../shared/types';
import { dismissUrgent, openConversation, previewText } from '../chat';
import { actions, chatTitle, senderName, useAppState, type Toast } from '../store';
import type { ChatMessage } from '../e2ee/keyring';
import { holdsTyped, useModal } from '../ui/Dialog';
import { IconButton } from '../ui/IconButton';
import { confirmAction } from './ConfirmHost';
import { formatTime } from './format';
import { BellRingIcon, CloseIcon } from './icons';

async function openAsking(conversationId: number, typed: boolean) {
  if (typed && !(await confirmAction({ title: 'Leave the open window?', body: 'What you typed in it may be lost.', confirmLabel: 'Leave' }))) return;
  await openConversation(conversationId);
}

export function openFromNotification({ data }: Pick<MessageEvent<WorkerToPageMessage>, 'data'>) {
  if (data?.type === 'open-conversation') void openAsking(data.conversationId, holdsTyped());
}

export function UrgentAlert() {
  const urgent = useAppState((s) => s.urgent);
  return urgent[0] ? <UrgentDialog first={urgent[0]} more={urgent.length - 1} /> : null;
}

function UrgentDialog({ first, more }: { first: ChatMessage; more: number }) {
  const users = useAppState((s) => s.users);
  const conversations = useAppState((s) => s.conversations);
  const dialog = useRef<HTMLDialogElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  // Only a modal dialog shows above another one.
  useModal(dialog);
  useEffect(() => open.current?.focus(), [first.id]);

  function openChat() {
    const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('dialog[open] textarea, dialog[open] input:is([type="text"], :not([type]))');
    void openAsking(first.conversationId, holdsTyped() || [...fields].some((field) => field.value.trim() !== ''));
  }

  const sender = senderName(users, first.senderId);
  const conversation = conversations[first.conversationId];
  const inGroup = conversation && conversation.type !== 'direct' ? ` in ${chatTitle(conversation)}` : '';

  return (
    <dialog
      ref={dialog}
      className="urgent-overlay"
      role="alertdialog"
      aria-labelledby="urgent-title"
      aria-describedby="urgent-body"
      onCancel={(event) => event.preventDefault()}
      // Chrome closes a modal dialog on a second Back or Escape even when its cancel event is prevented.
      onClose={() => {
        const box = dialog.current;
        if (box?.isConnected && !box.open) box.showModal();
      }}
      onKeyDown={(event) => event.key === 'Escape' && event.preventDefault()}
    >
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
          {more > 0 ? ` · ${more} more urgent` : ''}
        </p>
        <div className="urgent-actions">
          <button type="button" className="btn btn-danger" ref={open} onClick={openChat}>
            Open chat
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => dismissUrgent(first)}>
            Dismiss
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function Toasts() {
  const toasts = useAppState((s) => s.toasts);
  const [leaving, setLeaving] = useState<Toast[]>([]);
  const [prev, setPrev] = useState(toasts);
  if (prev !== toasts) {
    setPrev(toasts);
    setLeaving([...leaving, ...prev.filter((old) => !toasts.some((t) => t.id === old.id))]);
  }
  useEffect(() => {
    if (leaving.length === 0) return;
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
            <span className={toast.preview && 'toast-preview'}>{toast.body}</span>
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
