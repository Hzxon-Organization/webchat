// An agent's request, which `webchat-agent link <name>` or `connect` sends in the owner's direct
// chat, sealed (D-152, D-153). The owner
// approves or declines it here; the answer is a signed message the agent checks, so only the
// owner's page can link a harness or connect a folder.
import { useEffect, useState } from 'react';
import { HARNESS_WARNING, type AskDTO } from '../../../shared/types';
import { useAgentChats } from '../agents';
import { answerAsk } from '../chat';
import { useAppState } from '../store';
import { Banner } from '../ui/Banner';
import styles from './Agents.module.css';

/** How long a request waits for its answer: the agent drops it after the same 10 minutes. */
const FRESH_MS = 10 * 60_000;

type Shown =
  | { key: string; chat: number; note: string }
  | { key: string; chat: number; to: string; request: Extract<AskDTO, { step: 'request' }>; agent: string };

export function AgentAsks() {
  const chats = useAgentChats();
  const meId = useAppState((s) => s.me?.id);
  const users = useAppState((s) => s.users);
  const messages = useAppState((s) => s.messages);
  const pending = useAppState((s) => s.pending);
  const [busy, setBusy] = useState('');
  const now = Date.now();
  const asks = chats.flatMap((chat): Shown[] => {
    const list = messages[chat.id] ?? [];
    // An answer that did not send is none, so the request shows again for another try.
    const answered = new Set(list.flatMap((m) => (m.senderId === meId && m.ask && 'to' in m.ask && pending[m.clientId ?? ''] !== 'failed' ? [m.ask.to] : [])));
    const agent = users[chat.members.find((member) => member.userId !== meId)?.userId ?? 0];
    return list.flatMap((m): Shown[] => {
      if (m.senderId === meId || !m.ask || now - m.createdAt > FRESH_MS) return [];
      if (m.ask.step === 'failed') return [{ key: `${m.id}`, chat: chat.id, note: m.text }];
      return m.ask.step === 'request' && m.clientId && !answered.has(m.clientId)
        ? [
            {
              key: m.clientId,
              chat: chat.id,
              to: m.clientId,
              request: m.ask,
              agent: agent?.displayName ?? 'Your agent',
            },
          ]
        : [];
    });
  });
  if (!asks.length) return null;

  async function answer(
    chat: number,
    to: string,
    request: Extract<AskDTO, { step: 'request' }>,
    step: 'approve' | 'decline',
  ) {
    setBusy(to);
    await answerAsk(chat, to, request, step).finally(() => setBusy(''));
  }

  return (
    <div className={styles.stack2}>
      {asks.map((a) =>
        'note' in a ? (
          <p key={a.key} className={styles.strong}>
            {a.note}
          </p>
        ) : (
          <Banner
            key={a.key}
            status={a.request.kind === 'link' && HARNESS_WARNING[a.request.harness] ? 'warning' : 'info'}
            title={
              a.request.kind === 'link' ? (
                <>
                  <strong>{a.agent}</strong> asks to link <strong>{a.request.harness}</strong> on its machine.
                </>
              ) : (
                <>
                  <strong>{a.agent}</strong> asks to connect {a.request.repo && <><strong>{a.request.repo}</strong> in </>}
                  <code>{a.request.folder}</code> on its machine.
                </>
              )
            }
            description={
              a.request.kind === 'link' ? (
                <>
                  It will run the questions and cards you give it.
                  {HARNESS_WARNING[a.request.harness] && <strong> {HARNESS_WARNING[a.request.harness]}</strong>}
                </>
              ) : (
                'It will work in that folder, and a program there can change it.'
              )
            }
            endContent={
              <span className={styles.row}>
                <button
                  type="button"
                  className="btn btn-primary sm"
                  aria-label={
                    a.request.kind === 'link'
                      ? `Approve linking ${a.request.harness}`
                      : `Approve connecting ${a.request.repo ?? a.request.folder}`
                  }
                  disabled={busy === a.to}
                  onClick={() => void answer(a.chat, a.to, a.request, 'approve')}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="btn btn-secondary sm"
                  disabled={busy === a.to}
                  onClick={() => void answer(a.chat, a.to, a.request, 'decline')}
                >
                  Decline
                </button>
              </span>
            }
          />
        ),
      )}
    </div>
  );
}

/** A permit's three answers (D-120). */
export const DECISIONS = [
  ['once', 'Allow it', 'Just this once. It asks again next time.'],
  ['run', 'Allow it for this run', 'It does not ask about this again until the run ends.'],
  ['deny', 'Deny it', 'It goes on without it, or stops if it cannot.'],
] as const;

/**
 * The agent's question, docked above the box: before an action, what it asks to do, as plain text
 * since a command can hide in Markdown, and the three answers a permit takes (D-120); or the answers
 * it offers to the question its reply ends with, which the thread shows already (R-106). They are
 * numbered, and 1 to 4 picks too. Skip folds it for now. Once the answer is sent it folds to one line.
 */
export function QuestionCard<T extends string>({
  text,
  options,
  days,
  answered,
  isDisabled,
  onAnswer,
}: {
  text?: string;
  options: ReadonlyArray<readonly [value: T, label: string, help?: string]>;
  days?: number;
  answered?: boolean;
  isDisabled?: boolean;
  onAnswer: (value: T) => void;
}) {
  const [picked, setPicked] = useState<T>();
  const [skipped, setSkipped] = useState(false);
  useEffect(() => {
    if (answered || skipped || isDisabled) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('textarea, input') || e.metaKey || e.ctrlKey || e.altKey) return;
      const option = options[Number(e.key) - 1];
      if (option) setPicked(option[0]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [answered, skipped, isDisabled, options]);
  if (skipped) return null;
  if (answered)
    return (
      <div className="qcard is-done">
        <div className="qhead">
          <b>Answered</b>
          <span>{options.find((o) => o[0] === picked)?.[1] ?? 'Your answer is sent'}</span>
          <span className="qgap" />
          <span>Your agent is back at work</span>
        </div>
      </div>
    );
  const keys = options.map((_, i) => i + 1);
  return (
    <div className="qcard" role="group" aria-label="Your agent asks">
      <div className="qhead">
        <b>Question</b>
        <span>Your agent waits for your answer</span>
        <span className="qgap" />
        <span>{days === undefined ? 'Or write your own below' : `Ends in ${days} ${days === 1 ? 'day' : 'days'}`}</span>
      </div>
      {text && <p className="qtext">{text}</p>}
      <div className="qopts" role="radiogroup" aria-label="Your answer">
        {options.map(([value, label, help], i) => (
          <button
            key={i}
            type="button"
            className="qopt"
            role="radio"
            aria-checked={picked === value}
            disabled={isDisabled}
            onClick={() => setPicked(value)}
          >
            <span className="qnum">{i + 1}</span>
            <span>
              <strong>{label}</strong>
              {help && <small>{help}</small>}
            </span>
          </button>
        ))}
      </div>
      <div className="qfoot">
        <span className="qhint">Press {keys.slice(0, -1).join(', ')} or {keys.at(-1)} to choose</span>
        <span className="qgap" />
        <button type="button" className="btn btn-ghost" onClick={() => setSkipped(true)}>
          Skip
        </button>
        <button type="button" className="btn btn-primary" disabled={picked === undefined || isDisabled} onClick={() => onAnswer(picked!)}>
          Submit
        </button>
      </div>
    </div>
  );
}
