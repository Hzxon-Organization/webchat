// A session's controls (R-072): one picker for the harness, its model and its effort, the shield
// that says where it runs and picks its permission mode in the user's own setup, and the summary
// that hands the session to another harness (D-156, D-162, D-165). The model, effort and mode go
// with the next reply; picking another harness asks the session for a summary, which the user
// reads and may edit before the new session starts from it.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PermissionMode, UserDTO } from '../../../shared/types';
import type { Thread } from '../agents';
import { tellAgent, tooLong } from '../chat';
import type { ChatMessage } from '../e2ee/keyring';
import { TextArea } from '../ui/TextArea';
import styles from './Agents.module.css';
import { effortsOf, ModelButton, useHarnessPick } from './HarnessPicker';

export type Choice = { model?: string; effort?: string; mode?: PermissionMode };

/**
 * The ask box's model button for a session: its harness, model and effort. Picking another harness
 * asks the one that ran it for a summary first (D-156).
 */
export function Controls({
  thread,
  agent,
  choice,
  onChoice,
  isDisabled,
}: {
  thread: Thread;
  agent: UserDTO;
  choice: Choice;
  onChoice: (choice: Choice) => void;
  isDisabled: boolean;
}) {
  const { list } = useHarnessPick(agent, true);
  if (!list?.length || !thread.harness) return null;
  // The effort the session runs with: the newest one sent, which the agent keeps for the turns after.
  const sent = thread.messages.findLast((m) => (m.prompt?.kind === 'prompt' || m.prompt?.kind === 'reply') && m.prompt.effort)?.prompt;
  return (
    <ModelButton
      up
      list={list}
      value={{ harness: thread.harness, model: choice.model ?? thread.about?.model }}
      effort={choice.effort ?? (sent && 'effort' in sent ? sent.effort : undefined)}
      locked={isDisabled}
      onEffort={(effort) => onChoice({ ...choice, effort })}
      onPick={({ harness, model }) => {
        // Another model may not take the effort picked.
        if (harness === thread.harness) return onChoice({ ...choice, model, ...(!effortsOf(list, { harness, model }).includes(choice.effort ?? '') && { effort: undefined }) });
        void tellAgent(thread.conversationId, thread.root, 'reply', `Hand over to ${harness}`, { handover: { harness } });
      }}
    />
  );
}

/** A session's shield: where it runs, and its permission mode (D-162). */
export function ThreadSetup({ thread, choice, onChoice, isDisabled }: { thread: Thread; choice: Choice; onChoice: (choice: Choice) => void; isDisabled: boolean }) {
  // What the session says it runs with, else what its prompt asked for. Only a chat from before
  // D-165 ran restricted, and the agent asks for a new chat on its next reply.
  const first = thread.messages[0]?.prompt;
  const own = thread.about?.own ?? (first?.kind === 'prompt' && !!first.own);
  // The mode the session runs with: the newest one sent, which the agent keeps for the turns after.
  const sent = thread.messages.findLast((m) => (m.prompt?.kind === 'prompt' || m.prompt?.kind === 'reply') && m.prompt.mode)?.prompt;
  const mode = choice.mode ?? (sent && 'mode' in sent ? sent.mode : undefined) ?? 'default';
  return (
    // The mode its harness says it runs with, until the owner picks another for the next turn.
    <SetupButton own={own} mode={mode} label={choice.mode ? undefined : thread.about?.mode} isDisabled={isDisabled} onMode={(m) => onChoice({ ...choice, mode: m })} />
  );
}

export const MODE_WORDS: Record<PermissionMode, [string, string]> = {
  auto: ['Auto', 'It acts without asking, and its own check stops a risky action.'],
  default: ['Asks before it acts', 'It asks you before an edit or a command.'],
  acceptEdits: ['Accepts edits', 'It edits files without asking, and asks before a command.'],
  plan: ['Plan first', 'It reads and plans, and changes nothing until you say go.'],
};

const OWN_TITLE = 'Runs in your folder with your own settings, hooks, plugins, MCP servers and permission rules, and no sandbox of WebChat’s.';
const RESTRICTED_TITLE = 'Runs in WebChat’s sandbox and never reads your settings or secrets.';

/**
 * The shield under the ask box: it shows a session's permission mode, by `label` when its harness
 * named it, and opens the picker. Every session runs in the user's own setup (D-165); one from
 * before keeps the mode WebChat set (D-115).
 */
export function SetupButton({ own, mode, label, isDisabled, onMode }: { own: boolean; mode: PermissionMode; label?: string; isDisabled?: boolean; onMode: (mode: PermissionMode) => void }) {
  const [open, setOpen] = useState(false);
  const pick = (act: () => void) => {
    setOpen(false);
    act();
  };
  return (
    <>
      <button
        type="button"
        className={`agents-mode${own ? ' is-own' : ''}`}
        aria-expanded={open}
        disabled={isDisabled}
        title={own ? `${MODE_WORDS[mode][1]} ${OWN_TITLE}` : RESTRICTED_TITLE}
        onClick={() => setOpen(!open)}
      >
        <ShieldIcon own={own} />
        {own ? (label ?? MODE_WORDS[mode][0]) : 'Restricted by WebChat'}
      </button>
      {open && (
        <Popover className="setup-menu" label="Permissions" onClose={() => setOpen(false)}>
          <div role="radiogroup" aria-label="Permissions">
            <span className="model-picker-head">Permissions</span>
            {own ? (
              (Object.keys(MODE_WORDS) as PermissionMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={m === mode}
                  onClick={() => pick(() => onMode(m))}
                >
                  <span>
                    {MODE_WORDS[m][0]}
                    <small>{MODE_WORDS[m][1]}</small>
                  </span>
                </button>
              ))
            ) : (
              <p>WebChat sets them in a restricted session.</p>
            )}
          </div>
        </Popover>
      )}
    </>
  );
}

/** A small panel that closes on a click outside it or on Escape. */
export function Popover({
  className,
  role = 'dialog',
  label,
  onClose,
  children,
}: {
  className: string;
  role?: 'dialog' | 'menu';
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const target = e.target as Element;
      // The button that opened it toggles it itself.
      if (!box.current?.contains(target) && !target.closest('[aria-expanded]')) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, []);
  return (
    <div ref={box} className={`agents-popover ${className}`} role={role} aria-label={label}>
      {children}
    </div>
  );
}


export const ShieldIcon = ({ own }: { own: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
    {own ? (
      <>
        <line x1="12" y1="8" x2="12" y2="12.5" />
        <circle cx="12" cy="15.5" r=".6" fill="currentColor" />
      </>
    ) : (
      <polyline points="9 12 11 14 15 10" />
    )}
  </svg>
);

/** The summary for a hand over, as plain text the user may edit, and the button that hands it over (D-156). */
export function Summary({ thread, message }: { thread: Thread; message: ChatMessage }) {
  const harness = message.prompt?.kind === 'summary' ? message.prompt.harness : '';
  // The setup it switches to, if it does (D-162).
  const own = message.prompt?.kind === 'summary' ? message.prompt.own : undefined;
  const to = own === undefined ? harness : `${harness} ${own ? 'in your own setup' : 'restricted by WebChat'}`;
  // Once handed over, the summary as the user sent it, edits and all.
  const sent = thread.messages.find((m) => m.id > message.id && m.prompt?.kind === 'reply' && m.prompt.handover?.summary !== undefined)?.prompt;
  const [text, setText] = useState((sent?.kind === 'reply' && sent.handover?.summary) || message.text);
  const long = tooLong(text);
  // Only the newest summary hands over, and only once.
  const open = thread.messages.at(-1) === message && thread.state !== 'working';
  return (
    <div className={styles.stack2}>
      <p className={styles.strong}>A summary for {to}, which starts from it and the files alone</p>
      <TextArea
        label="Summary"
        isLabelHidden
        rows={6}
        value={text}
        disabled={!open}
        description={long}
        onChange={setText}
      />
      {open && (
        <button
          type="button"
          className="btn btn-primary"
          disabled={!text.trim() || !!long}
          onClick={() =>
            void tellAgent(thread.conversationId, thread.root, 'reply', `Hand over to ${to}`, {
              handover: { harness, summary: text, ...(own !== undefined && { own }) },
            })
          }
        >
          Hand over to {to}
        </button>
      )}
    </div>
  );
}
