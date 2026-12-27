import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PermissionMode, UserDTO } from '../../../shared/types';
import type { Thread } from '../agents';
import { tellAgent, tooLong } from '../chat';
import type { ChatMessage } from '../e2ee/keyring';
import { TextArea } from '../ui/TextArea';
import styles from './Agents.module.css';
import { effortsOf, MODE_WORDS, ModelButton, useHarnessPick } from './HarnessPicker';

export type Choice = { model?: string; effort?: string; mode?: PermissionMode };

export function settingsOf({ messages, task }: Thread, choice: Choice): Choice {
  const sent = messages.flatMap(({ prompt }) => (prompt?.kind === 'prompt' || prompt?.kind === 'reply' ? [prompt] : []));
  const last = <K extends keyof Choice>(key: K) => choice[key] ?? (sent.findLast((p) => p[key])?.[key] as Choice[K]) ?? task?.[key];
  return { model: last('model'), effort: last('effort'), mode: last('mode') };
}

export function Controls({
  thread,
  agent,
  choice,
  onChoice,
  modes,
  isDisabled,
}: {
  thread: Thread;
  agent: UserDTO;
  choice: Choice;
  onChoice: (choice: Choice) => void;
  modes: boolean;
  isDisabled: boolean;
}) {
  const { list } = useHarnessPick(agent, true);
  if (!list?.length || !thread.harness) return null;
  const { effort, mode = 'default' } = settingsOf(thread, choice);
  const first = thread.messages[0]?.prompt;
  const own = thread.about?.own ?? (!!thread.task || (first?.kind === 'prompt' && !!first.own));
  return (
    <ModelButton
      up
      list={list}
      value={{ harness: thread.harness, model: choice.model ?? thread.about?.model }}
      effort={effort}
      locked={isDisabled}
      onEffort={(effort) => onChoice({ ...choice, effort })}
      onPick={({ harness, model }) => {
        if (harness === thread.harness) return onChoice({ ...choice, model, ...(!effortsOf(list, { harness, model }).includes(choice.effort ?? '') && { effort: undefined }) });
        void tellAgent(thread.conversationId, thread.root, 'reply', `Hand over to ${harness}`, { handover: { harness } });
      }}
      {...(modes && own && { modes: { mode, word: (!choice.mode && thread.about?.mode) || MODE_WORDS[mode][0], onMode: (m: PermissionMode) => onChoice({ ...choice, mode: m }) } })}
    />
  );
}

const OWN_TITLE = 'Runs in your folder with your own settings, hooks, plugins, MCP servers and permission rules, and no sandbox of WebChat’s.';
const RESTRICTED_TITLE = 'Runs in WebChat’s sandbox and never reads your settings or secrets.';

export function SetupButton({ own, mode, onMode }: { own: boolean; mode: PermissionMode; onMode: (mode: PermissionMode) => void }) {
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
        title={own ? OWN_TITLE : RESTRICTED_TITLE}
        onClick={() => setOpen(!open)}
      >
        <ShieldIcon own={own} />
        {own ? MODE_WORDS[mode][0] : 'Restricted by WebChat'}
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
                  title={MODE_WORDS[m][1]}
                  onClick={() => pick(() => onMode(m))}
                >
                  {MODE_WORDS[m][0]}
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

export function Summary({ thread, message }: { thread: Thread; message: ChatMessage }) {
  const harness = message.prompt?.kind === 'summary' ? message.prompt.harness : '';
  const own = message.prompt?.kind === 'summary' ? message.prompt.own : undefined;
  const to = own === undefined ? harness : `${harness} ${own ? 'in your own setup' : 'restricted by WebChat'}`;
  const sent = thread.messages.find((m) => m.id > message.id && m.prompt?.kind === 'reply' && m.prompt.handover?.summary !== undefined)?.prompt;
  const [text, setText] = useState((sent?.kind === 'reply' && sent.handover?.summary) || message.text);
  const long = tooLong(text);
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
