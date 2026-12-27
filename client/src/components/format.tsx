import { Fragment, type ReactNode } from 'react';
import type { UserDTO } from '../../../shared/types';
import { chatSpans } from '../chatText';
import { HighlightedCode, MathFormula } from './RichText';

const DAY = 24 * 3600_000;

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

let clock: { zone: number; format: Intl.DateTimeFormat } | undefined;

// A formatter costs far more to make than to use, and keeps the time zone it was made in.
export function formatTime(ts: number) {
  const zone = new Date().getTimezoneOffset();
  if (clock?.zone !== zone) clock = { zone, format: new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' }) };
  return clock.format.format(ts);
}

export const formatSince = (ts: number) => (startOfDay(ts) === startOfDay(Date.now()) ? formatTime(ts) : new Date(ts).toLocaleDateString());

export const formatUntil = (ts: number) =>
  startOfDay(ts) === startOfDay(Date.now()) ? formatTime(ts) : new Date(ts).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });

export function formatListTime(ts: number): string {
  const days = Math.round((startOfDay(Date.now()) - startOfDay(ts)) / DAY);
  if (days === 0) return formatTime(ts);
  if (days === 1) return 'Yesterday';
  if (days < 7) return new Date(ts).toLocaleDateString([], { weekday: 'long' });
  return new Date(ts).toLocaleDateString();
}

export function formatAgo(ts: number): string {
  const minutes = Math.floor((Date.now() - ts) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  const days = Math.round((startOfDay(Date.now()) - startOfDay(ts)) / DAY);
  if (days <= 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(ts).toLocaleDateString();
}

export function dayLabel(ts: number): string {
  const days = Math.round((startOfDay(Date.now()) - startOfDay(ts)) / DAY);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return new Date(ts).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function presenceText(user: UserDTO | undefined): string {
  if (!user) return '';
  if (user.online) return 'Online';
  if (!user.lastSeen) return 'Offline';
  const days = Math.round((startOfDay(Date.now()) - startOfDay(user.lastSeen)) / DAY);
  const time = formatTime(user.lastSeen);
  const minutes = Math.floor((Date.now() - user.lastSeen) / 60_000);
  if (minutes < 60) return `Active ${Math.max(minutes, 1)} min ago`;
  if (days === 0) return `Last seen today at ${time}`;
  if (days === 1) return `Last seen yesterday at ${time}`;
  return `Last seen ${new Date(user.lastSeen).toLocaleDateString()}`;
}

const URL_PATTERN = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/g;

export function linkify(text: string): ReactNode[] {
  return text.split(URL_PATTERN).map((part, i) =>
    i % 2 === 1 ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer">
        {part}
      </a>
    ) : (
      part
    ),
  );
}

const MESSAGE_ROOM = 2_500;

export function chatText(text: string): ReactNode[] {
  const room = { left: MESSAGE_ROOM, strict: true };
  return chatSpans(text).map(({ style, text, lang, raw, display }, i) =>
    style === 'plain' ? (
      <Fragment key={i}>{linkify(text)}</Fragment>
    ) : style === 'bold' ? (
      <strong key={i}>{linkify(text)}</strong>
    ) : style === 'italic' ? (
      <em key={i}>{linkify(text)}</em>
    ) : style === 'math' ? (
      <MathFormula key={i} tex={text} raw={raw ?? `$$${text}$$`} display={Boolean(display)} inlineWrapper room={room} />
    ) : style === 'block' ? (
      <HighlightedCode key={i} code={text} lang={lang ?? ''} className="chat-code-block" room={room} />
    ) : (
      <code key={i} className="chat-code">
        {text}
      </code>
    ),
  );
}
