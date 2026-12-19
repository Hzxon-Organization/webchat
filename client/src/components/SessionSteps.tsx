import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { SessionEventDTO } from '../../../shared/types';
import { Collapsible } from '../ui/Collapsible';
import { Markdown } from './Markdown';
import styles from './Agents.module.css';

const LOOKS: ReadonlySet<SessionEventDTO['kind']> = new Set(['read', 'search']);
const SHOWN = 3;

function foldLine(events: SessionEventDTO[]) {
  const count = (kind: SessionEventDTO['kind']) => events.filter((e) => e.kind === kind).length;
  const times = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('#', String(n)));
  const parts = [
    count('search') && times(count('search'), 'searched once', 'searched # times'),
    count('read') && times(count('read'), 'read a file', 'read # files'),
    count('edit') && times(count('edit'), 'edited a file', 'edited # files'),
    count('command') && times(count('command'), 'ran a command', 'ran # commands'),
    count('tool') && times(count('tool'), 'used a tool', 'used # tools'),
  ].filter((p): p is string => !!p);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '');
}

const upper = (line: string) => line.charAt(0).toUpperCase() + line.slice(1);

function Line({ said, head, children }: { said?: boolean; head: ReactNode; children?: ReactNode }) {
  return (
    <div className={styles.line}>
      <span className={`${styles.dot}${said ? ` ${styles.said}` : ''}`} aria-hidden="true" />
      <div className={said ? undefined : styles.head}>
        {head}
      </div>
      {children && (
        <div className={styles.result}>
          <span aria-hidden="true">⎿</span>
          <div>{children}</div>
        </div>
      )}
    </div>
  );
}

function Output({ text, diff }: { text: string; diff?: boolean }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const lines = text.replace(/\n+$/, '').split('\n');
  const shown = open ? lines : lines.slice(0, SHOWN);
  const more = lines.length - SHOWN;
  useLayoutEffect(() => {
    if (!open) setCut([...box.current!.children].some((line) => line.scrollWidth > line.clientWidth));
  }, [open, text]);
  const mark = (line: string) => (!diff ? undefined : line.startsWith('+ ') ? styles.added : line.startsWith('- ') ? styles.removed : undefined);
  return (
    <>
      <pre ref={box} className={`${styles.output}${open ? ` ${styles.open}` : ''}`}>
        {shown.map((line, i) => (
          <span key={i} className={mark(line)}>
            {line}
            {'\n'}
          </span>
        ))}
      </pre>
      {(more > 0 || cut || open) && (
        <button type="button" className={styles.more} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : more > 0 ? `… +${more} lines` : 'Show all'}
        </button>
      )}
    </>
  );
}

const PLAN: Record<string, string | undefined> = { '[x]': styles.planDone, '[~]': styles.planNow };

function Step({ event }: { event: SessionEventDTO }) {
  switch (event.kind) {
    case 'text':
      return <Line said head={<Markdown text={event.detail ?? event.title} />} />;
    case 'thinking':
      return <Line head={<Collapsible trigger="Thought"><div className={styles.muted}><Markdown text={event.detail ?? event.title} /></div></Collapsible>} />;
    case 'plan':
      return (
        <Line head="Plan">
          {(event.detail ?? '').split('\n').filter(Boolean).map((line, i) => (
            <p key={i} className={PLAN[line.slice(0, 3)] ?? styles.muted}>
              {line.startsWith('[x]') ? '☒' : '☐'} {line.slice(4)}
            </p>
          ))}
        </Line>
      );
    case 'command':
      return (
        <Line head={event.label ?? 'Ran a command'}>
          <Output text={`$ ${event.title}${event.detail ? `\n${event.detail}` : ''}`} />
        </Line>
      );
    case 'edit': {
      const lines = event.detail?.split('\n') ?? [];
      const diff = lines.length > 0 && lines.every((l) => l.startsWith('+ ') || l.startsWith('- '));
      const count = (sign: string) => lines.filter((l) => l.startsWith(sign)).length;
      return (
        <Line
          head={
            <>
              Edited {event.title}
              {diff && <span className={styles.added}> +{count('+ ')}</span>}
              {diff && count('- ') > 0 && <span className={styles.removed}> −{count('- ')}</span>}
            </>
          }
        >
          {event.detail && <Output text={event.detail} diff={diff} />}
        </Line>
      );
    }
    case 'task':
      return (
        <Line head={event.label ?? (event.detail ? 'Ran a command' : event.title)}>
          {event.detail?.split('\n').map((line, i) => (
            <p key={i} className={styles.muted}>
              {line}
            </p>
          ))}
        </Line>
      );
    case 'tool':
      return (
        <Line head={`Used ${event.title}`}>
          {event.detail && <Output text={event.detail} />}
        </Line>
      );
    default:
      return <Line head={event.title} />;
  }
}

function Looks({ events }: { events: SessionEventDTO[] }) {
  const names = events.map((e) => e.title);
  return (
    <Line head={upper(foldLine(events))}>
      <p className={styles.muted}>
        {names.slice(0, SHOWN).join(', ')}
        {names.length > SHOWN && ` +${names.length - SHOWN} more`}
      </p>
    </Line>
  );
}

export function SessionSteps({ events, running }: { events: SessionEventDTO[]; running?: boolean }) {
  const groups: SessionEventDTO[][] = [];
  for (const event of events) {
    const last = groups.at(-1);
    if (last && LOOKS.has(event.kind) && LOOKS.has(last[0]!.kind)) last.push(event);
    else groups.push([event]);
  }
  return (
    <div className={`${styles.stack2} ${styles.steps}${running ? ` ${styles.running}` : ''}`}>
      {groups.map((group, i) => (LOOKS.has(group[0]!.kind) ? <Looks key={i} events={group} /> : <Step key={i} event={group[0]!} />))}
    </div>
  );
}

const spent = (ms: number) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
};

export const WorkedFor = memo(function WorkedFor({ events, until }: { events: SessionEventDTO[]; until: number }) {
  const [opened, setOpened] = useState(false);
  const did = foldLine(events);
  return (
    <Collapsible
      onOpen={() => setOpened(true)}
      trigger={
        <span className={styles.worked}>
          <span aria-hidden="true">✻</span> Worked for {spent(until - events[0]!.at)}
          {did && ` · ${did}`}
        </span>
      }
    >
      {opened && <SessionSteps events={events} />}
    </Collapsible>
  );
});
