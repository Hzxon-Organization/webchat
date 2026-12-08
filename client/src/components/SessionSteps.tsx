// A harness session's steps, as the agent sent them (R-072): a run of thinking, reads, searches,
// commands, edits and tool calls folds to one line, each step in it to a line that opens, so the
// agent's words and its plan stay open and read first (R-106). The agent's words and reasoning show as Markdown, like its answer, so no
// raw ** or backticks reach the page; commands, edits and tool calls stay plain text, since a
// command can hide in Markdown.
import type { SessionEventDTO } from '../../../shared/types';
import { CodeBlock } from '../ui/CodeBlock';
import { Collapsible } from '../ui/Collapsible';
import { Markdown } from './Markdown';
import styles from './Agents.module.css';

const FOLDS: ReadonlySet<SessionEventDTO['kind']> = new Set(['thinking', 'read', 'search', 'command', 'edit', 'tool']);

/** A step in words, never the raw command: "Read client/x.ts", or a command's own description. */
export const stepLine = (event: SessionEventDTO) =>
  event.kind === 'thinking'
    ? 'Thought'
    : event.kind === 'text'
      ? 'Wrote'
      : event.kind === 'read'
        ? `Read ${event.title}`
        : event.kind === 'search'
          ? `Searched for ${event.title}`
          : event.kind === 'command'
            ? (event.label ?? 'Ran a command')
            : event.kind === 'edit'
              ? `Edited ${event.title}`
              : event.kind === 'tool'
                ? `Used ${event.title}`
                : event.title;

/** A folded run in words, such as "Ran 2 commands, read 3 files and searched twice". */
export function foldLine(events: SessionEventDTO[]) {
  const count = (kind: SessionEventDTO['kind']) => events.filter((e) => e.kind === kind).length;
  const times = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('#', String(n)));
  const parts = [
    count('thinking') && 'Thought',
    count('command') && times(count('command'), 'ran a command', 'ran # commands'),
    count('read') && times(count('read'), 'read a file', 'read # files'),
    count('search') && times(count('search'), 'searched once', 'searched # times'),
    count('edit') && times(count('edit'), 'edited a file', 'edited # files'),
    count('tool') && times(count('tool'), 'used a tool', 'used # tools'),
  ].filter((p): p is string => !!p);
  const line = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]!;
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** A folded step's line: a command in its harness's words, else as typed. */
function FoldedStep({ event }: { event: SessionEventDTO }) {
  if (event.kind === 'read' || event.kind === 'search') return <Step event={event} />;
  return (
    <Collapsible trigger={<span className={styles.foldedLine}>{stepLine(event)}</span>}>
      <Step event={event} />
    </Collapsible>
  );
}

function Step({ event }: { event: SessionEventDTO }) {
  if (event.kind === 'thinking' || event.kind === 'text')
    return (
      <div className={styles.muted}>
        <Markdown text={event.detail ?? event.title} />
      </div>
    );
  if (event.kind === 'read' || event.kind === 'search') return <p className={styles.muted}>{stepLine(event)}</p>;
  // A plan reads as a checklist, with the step it works on now marked (R-106).
  if (event.kind === 'plan')
    return <Markdown text={(event.detail ?? '').split('\n').filter(Boolean).map((l) => `- ${l.replace(/^\[~\] (.*)/, '[ ] $1 (now)')}`).join('\n')} />;
  // A command with its output, an edit with its change, or another tool with its arguments.
  return (
    <CodeBlock
      code={
        event.kind === 'command'
          ? `$ ${event.title}${event.detail ? `\n${event.detail}` : ''}`
          : (event.detail ?? event.title)
      }
      title={event.kind === 'edit' ? event.title : undefined}
      isDiff={event.kind === 'edit' && event.detail?.startsWith('- ')}
      isWrapped
      maxHeight={240}
      size="sm"
    />
  );
}

export function SessionSteps({ events }: { events: SessionEventDTO[] }) {
  // Consecutive folded kinds go together; anything else stands alone.
  const groups: SessionEventDTO[][] = [];
  for (const event of events) {
    const last = groups.at(-1);
    if (last && FOLDS.has(event.kind) && FOLDS.has(last[0]!.kind)) last.push(event);
    else groups.push([event]);
  }
  return (
    <div className={`${styles.stack2} ${styles.steps}`}>
      {groups.map((group, i) =>
        // A lone step folds once, by its own line, not inside a line that counts it.
        FOLDS.has(group[0]!.kind) && group.length === 1 ? (
          <FoldedStep key={i} event={group[0]!} />
        ) : FOLDS.has(group[0]!.kind) ? (
          <Collapsible key={i} trigger={foldLine(group)}>
            <div className={styles.folded}>
              {group.map((event, j) => (
                <FoldedStep key={j} event={event} />
              ))}
            </div>
          </Collapsible>
        ) : (
          <Step key={i} event={group[0]!} />
        ),
      )}
    </div>
  );
}
