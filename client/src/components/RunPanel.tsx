import { createContext, useContext, useEffect, useState, type ReactNode, type Ref } from 'react';
import { LaneIcon } from './BoardParts';
import type { Tone } from './PullTags';

export const RunAgent = createContext('Your agent');

export function RunPanel({
  started,
  footer,
  listRef,
  children,
}: {
  started: string;
  state?: { tone: Tone; label: string };
  footer?: ReactNode;
  listRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <>
      <header className="run-head">
        <strong>{useContext(RunAgent)}</strong>
        <span>Started {started}</span>
      </header>
      <div className="agents-session">
        <div className="messages is-panel" ref={listRef}>
          {children}
        </div>
      </div>
      {footer && <footer className="composer">{footer}</footer>}
    </>
  );
}

export function RunStep({
  time,
  isMine,
  isFailed,
  children,
}: {
  time: string;
  isMine?: boolean;
  isFailed?: boolean;
  children: ReactNode;
}) {
  if (isMine)
    return (
      <div className="run-step is-mine" title={time}>
        {children}
      </div>
    );
  return (
    <div className={`run-step${isFailed ? ' is-failed' : ''}`}>
      <span className="run-step-mark">
        <LaneIcon kind={isFailed ? 'dropped' : 'done'} />
      </span>
      <div className="run-step-body">{children}</div>
      <time className="run-step-time">{time}</time>
    </div>
  );
}

const ANSWERS = [
  ['once', 'Allow'],
  ['run', 'Allow for this run'],
  ['deny', 'Deny'],
] as const;

export function RunAsk({
  text,
  days,
  isDisabled,
  onAnswer,
}: {
  text: string;
  days: number;
  isDisabled?: boolean;
  onAnswer: (decision: 'once' | 'run' | 'deny') => void;
}) {
  const [read, setRead] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setRead(true), 600);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="run-ask">
      <p>{text}</p>
      <div className="run-ask-answers">
        {ANSWERS.map(([decision, label]) => (
          <button key={decision} type="button" className="board-small-button" disabled={isDisabled || !read} onClick={() => onAnswer(decision)}>
            {label}
          </button>
        ))}
      </div>
      <small>It waits for you, and ends in {days} days if you do not answer.</small>
    </div>
  );
}
