import { createContext, useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { HARNESS_WARNING, type AgentQuestion, type AskDTO } from '../../../shared/types';
import { useAgentChats } from '../agents';
import { holdReloadWhile } from '../build';
import { answerAsk, tooLong } from '../chat';
import { useAppState } from '../store';
import { Banner } from '../ui/Banner';
import styles from './Agents.module.css';

const FRESH_MS = 10 * 60_000;

export const PaneFocus = createContext(true);

type Shown =
  | { key: string; chat: number; note: string }
  | { key: string; chat: number; to: string; request: Extract<AskDTO, { step: 'request' }>; agent: string };

export function AgentAsks({ folder }: { folder?: { agentId: number; after: number } }) {
  const chats = useAgentChats();
  const meId = useAppState((s) => s.me?.id);
  const users = useAppState((s) => s.users);
  const messages = useAppState((s) => s.messages);
  const pending = useAppState((s) => s.pending);
  const [busy, setBusy] = useState('');
  const now = Date.now();
  const asks = chats.flatMap((chat): Shown[] => {
    const list = messages[chat.id] ?? [];
    const answered = new Set(list.flatMap((m) => (m.senderId === meId && m.ask && 'to' in m.ask && pending[m.clientId ?? ''] !== 'failed' ? [m.ask.to] : [])));
    const agent = users[chat.members.find((member) => member.userId !== meId)?.userId ?? 0];
    if (folder && agent?.id !== folder.agentId) return [];
    return list.flatMap((m): Shown[] => {
      if (m.senderId === meId || !m.ask || now - m.createdAt > FRESH_MS) return [];
      if (folder && (m.ask.kind !== 'connect' || m.id <= folder.after)) return [];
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

export const DECISIONS = [
  ['once', 'Allow it', 'Just this once. It asks again next time.'],
  ['run', 'Allow it for this run', 'It does not ask about this again until the run ends.'],
  ['deny', 'Deny it', 'It goes on without it, or stops if it cannot.'],
] as const;

function useNumberKeys<T>(card: RefObject<Element | null>, options: ReadonlyArray<T> | false | undefined, onPick: (option: T) => void) {
  const focused = useContext(PaneFocus);
  useEffect(() => {
    if (!options || !focused) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('textarea, input') || e.metaKey || e.ctrlKey || e.altKey) return;
      const at = target.closest('dialog');
      const home = card.current?.closest('dialog');
      if (at ? at !== home : !home && document.querySelector('dialog[open]')) return;
      const option = options[Number(e.key) - 1];
      if (option) onPick(option);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
}

function Answered({ text = 'Your answer is sent' }: { text?: string }) {
  return (
    <div className="qcard is-done">
      <div className="qhead">
        <b>Answered</b>
        <span>{text}</span>
        <span className="qgap" />
        <span>Your agent is back at work</span>
      </div>
    </div>
  );
}

function QuestionHead({ title = 'Question', hint, keys }: { title?: string; hint?: string; keys: number }) {
  return (
    <div className="qhead">
      <b>{title}</b>
      {hint ? <span>{hint}</span> : <span className="qwait">Your agent waits for your answer</span>}
      <span className="qgap" />
      <span className="qkeys">Press {Array.from({ length: keys - 1 }, (_, i) => i + 1).join(', ')} or {keys} to choose</span>
    </div>
  );
}

function QuestionOption({ n, label, help, role = 'radio', isPicked, isDisabled, onClick }: { n: number; label: string; help?: string; role?: 'radio' | 'checkbox'; isPicked: boolean; isDisabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="qopt" role={role} aria-checked={isPicked} disabled={isDisabled} onClick={onClick}>
      <span className="qnum">{n}</span>
      <span>
        <strong>{label}</strong>
        {help && <small>{help}</small>}
      </span>
    </button>
  );
}

const endsIn = (days: number) => `Ends in ${days} ${days === 1 ? 'day' : 'days'}`;

export function QuestionCard<T extends string>({
  text,
  options,
  days,
  answered,
  isDisabled,
  onAnswer,
  onSkip,
}: {
  text?: string;
  options: ReadonlyArray<readonly [value: T, label: string, help?: string]>;
  days?: number;
  answered?: boolean;
  isDisabled?: boolean;
  onAnswer: (value: T) => void;
  onSkip?: () => void;
}) {
  const [picked, setPicked] = useState<T>();
  const [skipped, setSkipped] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  useNumberKeys(card, !answered && !skipped && !isDisabled && options, (o) => setPicked(o[0]));
  if (skipped) return null;
  if (answered) return <Answered text={options.find((o) => o[0] === picked)?.[1]} />;
  return (
    <div ref={card} className="qcard" role="group" aria-label="Your agent asks">
      <QuestionHead keys={options.length} />
      {text && <p className="qtext">{text}</p>}
      <div className="qopts" role="radiogroup" aria-label="Your answer">
        {options.map(([value, label, help], i) => (
          <QuestionOption key={i} n={i + 1} label={label} help={help} isPicked={picked === value} isDisabled={isDisabled} onClick={() => setPicked(value)} />
        ))}
      </div>
      <div className="qfoot">
        <span className="qhint">{days === undefined ? 'Or write your own below' : endsIn(days)}</span>
        <span className="qgap" />
        <button type="button" className="btn btn-ghost" onClick={() => (onSkip ? onSkip() : setSkipped(true))}>
          Skip
        </button>
        <button type="button" className="btn btn-primary" disabled={picked === undefined || isDisabled} onClick={() => onAnswer(picked!)}>
          Submit
        </button>
      </div>
    </div>
  );
}

/** A click meant for one question must not answer the next, which takes its place. */
export function useShown() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 600);
    return () => clearTimeout(timer);
  }, []);
  return shown;
}

export function QuestionForm({ questions, days, answered, isDisabled, onAnswer }: { questions: AgentQuestion[]; days: number; answered: boolean; isDisabled: boolean; onAnswer: (answers?: string[]) => void }) {
  const [given, setGiven] = useState(() => questions.map(() => ({ picked: [] as string[], own: '' })));
  const [turned, setTurned] = useState<number>();
  const shown = useShown();
  const at = turned ?? 0;
  const list = useRef<HTMLDivElement>(null);
  const answers = questions.map((q, i) => [...q.options.map((o) => o.label).filter((label) => given[i]!.picked.includes(label)), given[i]!.own.trim()].filter(Boolean).join(', '));
  const long = tooLong(answers.join('\n'));
  const typed = given.some((g) => g.own);
  useEffect(() => (typed && !answered ? holdReloadWhile(() => true) : undefined), [typed, answered]);
  const { header, question, options, multi } = questions[at]!;
  const { picked, own } = given[at]!;
  const set = (next: { picked?: string[]; own?: string }) => setGiven((all) => all.map((g, i) => (i === at ? { ...g, ...next } : g)));
  const pick = (label: string) => set(multi ? { picked: picked.includes(label) ? picked.filter((l) => l !== label) : [...picked, label] } : { picked: [label], own: '' });
  useNumberKeys(list, !answered && !isDisabled && options, (o) => {
    pick(o.label);
    list.current?.querySelectorAll('button')[options.indexOf(o)]?.focus();
  });
  if (answered) return <Answered />;
  const isLast = at === questions.length - 1;
  const isReady = !isDisabled && !long && !!answers[at];
  const go = () => {
    if (!isReady) return;
    if (isLast) onAnswer(answers);
    else setTurned(at + 1);
  };
  const title = [header, questions.length > 1 && `${at + 1} of ${questions.length}`].filter(Boolean).join(' · ') || 'Question';
  return (
    <form
      className="qcard"
      aria-label="Your agent asks"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <QuestionHead title={title} hint={multi && 'Choose any that fit'} keys={options.length} />
      <div key={at} ref={list} className="qlist">
        <div
          className="qopts"
          role={multi ? 'group' : 'radiogroup'}
          aria-label={`${title}. ${question}`}
          tabIndex={-1}
          autoFocus={turned !== undefined}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (!e.repeat) go();
          }}
        >
          <p className="qtext">{question}</p>
          {options.map(({ label, description }, i) => (
            <QuestionOption key={i} n={i + 1} label={label} help={description} role={multi ? 'checkbox' : 'radio'} isPicked={picked.includes(label)} isDisabled={isDisabled} onClick={() => pick(label)} />
          ))}
        </div>
        <span className="qhint qmore" aria-hidden="true">
          More below
        </span>
      </div>
      <input
        className="field-input"
        aria-label={`Your own answer to: ${question}`}
        placeholder={multi ? 'Add your own' : 'Or write your own'}
        value={own}
        disabled={isDisabled}
        onChange={(e) => set({ own: e.target.value, ...(!multi && { picked: [] }) })}
      />
      <div className="qfoot">
        <span className="qhint">{long ?? endsIn(days)}</span>
        <span className="qgap" />
        {at > 0 && (
          <button type="button" className="btn btn-ghost" onClick={() => setTurned(at - 1)}>
            Back
          </button>
        )}
        <button type="button" className="btn btn-ghost" disabled={isDisabled || !shown} onClick={() => onAnswer()}>
          Skip
        </button>
        <button type="submit" className="btn btn-primary" disabled={!isReady}>
          {isLast ? 'Submit' : 'Next'}
        </button>
      </div>
    </form>
  );
}
