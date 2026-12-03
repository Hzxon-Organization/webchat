// A harness session's steps, as the agent sent them (R-072): a run of thinking, reads, searches and
// commands folds to one line, each step in it to a line that opens, and an edit, a tool call and the
// agent's words stay open. Every field is the harness's own text, shown as plain text, never
// Markdown: a command can hide in it.
import type { SessionEventDTO } from '../../../shared/types';
import { CodeBlock } from '../ui/CodeBlock';
import { Collapsible } from '../ui/Collapsible';
import styles from './Agents.module.css';

const FOLDS: ReadonlySet<SessionEventDTO['kind']> = new Set(['thinking', 'read', 'search', 'command']);

/** Lines of plain text, each its own paragraph, so a line break shows without Markdown. */
const Lines = ({ text }: { text: string }) => (
  <div className={styles.stack1}>
    {text.split('\n').map((line, i) => (
      <p key={i} className={styles.muted}>
        {line || ' '}
      </p>
    ))}
  </div>
);

/** A folded run in words, such as "Ran 2 commands, read 3 files and searched twice". */
export function foldLine(events: SessionEventDTO[]) {
  const count = (kind: SessionEventDTO['kind']) => events.filter((e) => e.kind === kind).length;
  const times = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('#', String(n)));
  const parts = [
    count('thinking') && 'Thought',
    count('command') && times(count('command'), 'ran a command', 'ran # commands'),
    count('read') && times(count('read'), 'read a file', 'read # files'),
    count('search') && times(count('search'), 'searched once', 'searched # times'),
  ].filter((p): p is string => !!p);
  const line = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]!;
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** A folded step's line: a command in its harness's words, else as typed. */
function FoldedStep({ event }: { event: SessionEventDTO }) {
  if (event.kind === 'read' || event.kind === 'search') return <Step event={event} />;
  const line = event.kind === 'thinking' ? 'Thought' : (event.label ?? `$ ${event.title}`);
  return (
    <Collapsible trigger={<span className={styles.foldedLine}>{line}</span>}>
      <Step event={event} />
    </Collapsible>
  );
}

function Step({ event }: { event: SessionEventDTO }) {
  if (event.kind === 'thinking' || event.kind === 'text') return <Lines text={event.detail ?? event.title} />;
  if (event.kind === 'read' || event.kind === 'search')
    return (
      <p className={styles.muted}>
        {event.kind === 'read' ? 'Read' : 'Searched for'} {event.title}
      </p>
    );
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
        FOLDS.has(group[0]!.kind) ? (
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
