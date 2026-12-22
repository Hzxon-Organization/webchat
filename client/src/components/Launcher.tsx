import { useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { ProjectDTO } from '../../../shared/types';
import { codeTitle, sessionCodes, short, THREAD_STATE, threadProject, useAgentThreads } from '../agents';
import type { Route } from '../route';
import { activeAtOf, generalOf, store, unreadOf, useAppState, type Start } from '../store';
import { offered } from '../tabs';
import { useModal } from '../ui/Dialog';
import { BackIcon, BoardIcon, BotIcon, HashIcon, PlusIcon, PullRequestIcon } from './icons';
import { ProjectTile } from './Avatar';
import styles from './Launcher.module.css';
import tabStyles from './Tabs.module.css';

export type Open = 'tab' | 'view' | 'here';

/** A pick with `start` opens the Ask your agent form, which sends `send` once it can. */
export interface Picked {
  route: Route;
  start?: Start;
  send?: string;
}

interface Row extends Picked {
  key: string;
  title: string;
  team?: string;
  at: number;
  project?: ProjectDTO;
  where?: string;
  working: boolean;
  status: string;
  tone: string | undefined;
  rest: string[];
}

interface Way extends Picked {
  label: string;
  icon?: ReactNode;
  open: Open;
}

const NEW: Route = { kind: 'agents', thread: null };
const mac = window.webchatDesktop?.titleBar === true;
const COMMAND = mac ? '⌘' : 'Ctrl+';
const OPTION = mac ? '⌥' : 'Alt+';

export function Launcher({ tabKeys, onOpen, onClose }: { tabKeys: Array<string | null>; onOpen: (pick: Picked, open: Open) => void; onClose: () => void }) {
  const projects = useAppState((s) => s.projects);
  const conversations = useAppState((s) => s.conversations);
  const docs = useAppState((s) => s.docs);
  const { threads } = useAgentThreads();
  const codes = useAppState(sessionCodes)?.codes;
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const [moreOf, setMoreOf] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useModal(dialog);

  const inTab = (key: string) => {
    const tab = tabKeys.indexOf(key) + 1;
    return tab ? `In tab ${tab}` : undefined;
  };
  const teams = Object.values(projects).flatMap((project): Row[] => {
    const general = generalOf(store.get(), project.id);
    if (!general) return [];
    const key = `team:${project.id}`;
    const unread = unreadOf(conversations, project.id);
    const where = `#${general.title}`;
    return [
      {
        key,
        title: project.name,
        at: activeAtOf(conversations, project.id),
        route: { kind: 'chat', id: general.id },
        project,
        where,
        working: false,
        status: unread ? `${unread} new` : '',
        tone: tabStyles.accent,
        rest: [inTab(key) ?? where],
      },
    ];
  });
  const sessions = threads
    .filter((t) => t.kind !== 'proposal')
    .map((t): Row => {
      const key = `session:${t.root}`;
      const { label, tone } = THREAD_STATE[t.state];
      const team = projects[threadProject(t, docs, conversations) ?? -1]?.name;
      return {
        key,
        title: codeTitle(codes?.get(t.root), t),
        team,
        at: t.last,
        route: { kind: 'agents', thread: t.root },
        working: tone === 'info',
        status: label,
        tone: tabStyles[tone === 'info' ? 'accent' : tone],
        rest: [team, inTab(key)].filter((part) => part !== undefined),
      };
    });
  const typed = query.trim();
  const last = threads[0];
  const lastPlace = last && (projects[threadProject(last, docs, conversations) ?? -1]?.name ?? (last.repo ? short(last.repo) : undefined));
  const fresh: Row = {
    key: 'new',
    title: 'New session',
    at: 0,
    route: NEW,
    start: {},
    send: typed || undefined,
    working: false,
    status: '',
    tone: undefined,
    rest: [typed ? `Sends “${typed}”` : 'Ask your agent', lastPlace].filter((part) => part !== undefined),
  };
  const found = offered([...teams, ...sessions], query);
  const rows = typed ? [...found, fresh] : [fresh, ...found];
  const more = moreOf ? teams.find((r) => r.key === moreOf) : undefined;
  const ways: Way[] = more
    ? [
        { label: `New session in ${more.title}`, icon: <PlusIcon />, route: NEW, start: { project: more.project!.id }, open: 'tab' },
        { label: `Open ${more.where}`, icon: <HashIcon />, route: more.route, open: 'view' },
        { label: 'Open the board', icon: <BoardIcon />, route: { kind: 'board', id: more.project!.id }, open: 'view' },
        { label: 'Open pull requests', icon: <PullRequestIcon />, route: { kind: 'github', id: more.project!.id }, open: 'view' },
        { label: 'Open in this tab', route: more.route, open: 'here' },
      ]
    : [];
  const count = more ? ways.length : rows.length;
  const selected = Math.min(at, count - 1);

  const choose = (index: number, here: boolean) => {
    const pick = more ? ways[index]! : { ...rows[index]!, open: 'tab' as const };
    onOpen(pick, here ? 'here' : pick.open);
    onClose();
  };
  const showMore = (key: string | null) => {
    setMoreOf(key);
    setAt(0);
  };

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    const { key } = event;
    const command = event.metaKey || event.ctrlKey;
    const caretAtEnd = event.currentTarget.selectionStart === query.length;
    if (command && key.toLowerCase() === 't') onClose();
    else if (command && /^[1-9]$/.test(key)) {
      if (Number(key) <= count) choose(Number(key) - 1, event.altKey);
    } else if ((key === 'ArrowDown' || key === 'ArrowUp') && count) setAt((selected + (key === 'ArrowDown' ? 1 : count - 1)) % count);
    else if (key === 'Enter' && count) choose(selected, event.altKey);
    else if (key === 'ArrowRight' && !more && caretAtEnd && rows[selected]?.project) showMore(rows[selected]!.key);
    else if ((key === 'ArrowLeft' || key === 'Escape') && more) showMore(null);
    // Chrome closes a modal dialog on a second Escape even when its cancel event is prevented.
    else if (key === 'Escape') onClose();
    else return;
    event.preventDefault();
  };

  const option = (index: number, chosen: boolean) => ({
    id: `${id}-${index}`,
    role: 'option',
    'aria-selected': chosen,
    className: styles.row,
    onMouseMove: () => !chosen && setAt(index),
    onMouseDown: (event: MouseEvent) => event.preventDefault(),
    onClick: (event: MouseEvent) => choose(index, event.altKey),
  });
  const hint = (index: number) => (index === selected ? '↵' : `${COMMAND}${index + 1}`);

  return (
    <dialog
      ref={dialog}
      className={styles.launcher}
      aria-label="Open in a new tab"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className={styles.bar}>
        <input
          className={styles.query}
          role="combobox"
          aria-label="Open a team or session"
          aria-expanded={count > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={count ? `${id}-${selected}` : undefined}
          aria-autocomplete="list"
          placeholder="Open a team or session"
          autoComplete="off"
          spellCheck="false"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            showMore(null);
          }}
          onKeyDown={onKey}
        />
        {more && (
          <div className={styles.head}>
            <button type="button" className={styles.back} aria-label="Back" onMouseDown={(event) => event.preventDefault()} onClick={() => showMore(null)}>
              <BackIcon width={18} height={18} />
            </button>
            <ProjectTile project={more.project!} size={38} />
            <Text row={more} />
          </div>
        )}
        {count > 0 && (
          <ul id={`${id}-list`} role="listbox" aria-label={more ? `Open ${more.title}` : 'Teams and sessions'} className={styles.list}>
            {more
              ? ways.map((w, i) => (
                  <li key={w.label} {...option(i, i === selected)}>
                    <span className={w.start ? `${styles.icon} ${styles.fresh}` : styles.icon}>{w.icon}</span>
                    <span className={styles.title}>{w.label}</span>
                    <kbd className={styles.key}>{w.open === 'here' ? `${OPTION}↵` : hint(i)}</kbd>
                  </li>
                ))
              : rows.map((r, i) => (
                  <li key={r.key} {...option(i, i === selected)}>
                    {r.project ? (
                      <span className={styles.icon}>
                        <ProjectTile project={r.project} size={38} />
                      </span>
                    ) : r.start ? (
                      <span className={`${styles.icon} ${styles.session} ${styles.fresh}`}>
                        <PlusIcon width={20} height={20} />
                      </span>
                    ) : (
                      <span className={`${styles.icon} ${styles.session}`}>{r.working ? <span className={tabStyles.spinner} /> : <BotIcon width={20} height={20} />}</span>
                    )}
                    <Text row={r} />
                    {i === selected && r.project && <span className={styles.more}>→ more</span>}
                    <kbd className={styles.key}>{hint(i)}</kbd>
                  </li>
                ))}
          </ul>
        )}
      </div>
    </dialog>
  );
}

function Text({ row }: { row: Row }) {
  return (
    <span className={styles.text}>
      <span className={styles.title}>{row.title}</span>
      <span className={styles.sub}>
        {row.status && (
          <>
            {row.tone && <span className={`${styles.dot} ${row.tone}`} aria-hidden />}
            <b>{row.status}</b>
            {row.rest.length > 0 && ' · '}
          </>
        )}
        {row.rest.join(' · ')}
      </span>
    </span>
  );
}
