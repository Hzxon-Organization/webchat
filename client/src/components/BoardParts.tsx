import { useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode, type SVGProps } from 'react';
import { createPortal } from 'react-dom';
import { dragCard, holdPage } from '../cardDrag';
import { initials } from './Avatar';
import { CloseIcon, PlusIcon, PullRequestIcon } from './icons';
import type { Tone } from './PullTags';

export type Person = { name: string; seed: number };
export type LaneKind = 'idea' | 'ready' | 'running' | 'review' | 'done' | 'dropped';
export type Chip = { tone: Tone; label: string };
export type PullMark = { number: number; state: 'draft' | 'review' | 'merged'; href?: string; repo?: string };
export type MenuEntry = { heading: string } | { label: string; isChecked?: boolean; onSelect: () => void } | null;

const narrow = matchMedia('(max-width: 760px)');
const onNarrow = (changed: () => void) => {
  narrow.addEventListener('change', changed);
  return () => narrow.removeEventListener('change', changed);
};
export const useNarrow = () => useSyncExternalStore(onNarrow, () => narrow.matches);

const Svg = ({ children, ...p }: SVGProps<SVGSVGElement>) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}>
    {children}
  </svg>
);

const LANE_ICONS: Record<LaneKind, ReactNode> = {
  idea: <circle cx="12" cy="12" r="9" strokeDasharray="2.4 3" />,
  ready: <circle cx="12" cy="12" r="9" />,
  running: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7a5 5 0 0 1 0 10z" fill="currentColor" stroke="none" />
    </>
  ),
  review: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7a5 5 0 1 1-5 5h5z" fill="currentColor" stroke="none" />
    </>
  ),
  done: (
    <>
      <circle cx="12" cy="12" r="9" />
      <polyline points="8 12.5 11 15 16 9.5" />
    </>
  ),
  dropped: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9 9l6 6M15 9l-6 6" />
    </>
  ),
};

export const LaneIcon = ({ kind }: { kind: LaneKind }) => (
  <span className={`lane-icon is-${kind}`}>
    <Svg>{LANE_ICONS[kind]}</Svg>
  </span>
);

export const DotsIcon = () => (
  <Svg>
    <circle cx="5" cy="12" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
  </Svg>
);
export const ListIcon = () => (
  <Svg>
    <path d="M8 6h12M8 12h12M8 18h12M4 6h0M4 12h0M4 18h0" />
  </Svg>
);
export const LanesIcon = () => (
  <Svg>
    <rect x="3" y="4" width="5" height="16" rx="1" />
    <rect x="10" y="4" width="5" height="11" rx="1" />
    <rect x="17" y="4" width="4" height="7" rx="1" />
  </Svg>
);
const CheckIcon = () => (
  <Svg>
    <polyline points="5 12.5 10 17 19 7" />
  </Svg>
);

const PULL_TITLES = { draft: 'Draft', review: 'Ready for review', merged: 'Merged' };
export function PullNumber({ pull, title }: { pull: PullMark; title?: string }) {
  const icon = (
    <span className={`pull-mark is-${pull.state}`} title={PULL_TITLES[pull.state]}>
      {pull.state === 'merged' ? (
        <Svg>
          <circle cx="18" cy="18" r="3" />
          <circle cx="6" cy="6" r="3" />
          <path d="M6 21V9a9 9 0 0 0 9 9" />
        </Svg>
      ) : (
        <PullRequestIcon width={16} height={16} strokeDasharray={pull.state === 'draft' ? '3 2.5' : undefined} />
      )}
    </span>
  );
  return (
    <span className="board-pull">
      {icon}
      {pull.href ? (
        <a href={pull.href} target="_blank" rel="noopener noreferrer">
          #{pull.number}
          {title && ` ${title}`}
        </a>
      ) : (
        `#${pull.number}${title ? ` ${title}` : ''}`
      )}
    </span>
  );
}

export const StateChip = ({ chip }: { chip: Chip }) => <span className={`board-chip is-${chip.tone}`}>{chip.label}</span>;

const TINTS = ['accent', 'ok', 'warn', 'muted'];

export const Face = ({ person, size = 22 }: { person: Person; size?: number }) => (
  <span
    className={`board-face is-${TINTS[person.seed % TINTS.length]}`}
    role="img"
    title={person.name}
    aria-label={person.name}
    style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
  >
    {initials(person.name)}
  </span>
);

const Assignee = ({ assignee }: { assignee: Person | null }) =>
  assignee ? (
    <Face person={assignee} />
  ) : (
    <span className="board-nobody" role="img" title="Unassigned" aria-label="Unassigned" />
  );

export function BoardMenu({ label, entries, anchor, onClose }: { label: string; entries: MenuEntry[]; anchor?: HTMLElement | null; onClose: () => void }) {
  const first = entries.findIndex((e) => e && !('heading' in e));
  const menu = useRef<HTMLDivElement>(null);
  const phone = useNarrow();
  // Safari does not focus a clicked button, so the anchor, when there is one, is the opener.
  const [opener] = useState(() => anchor ?? (document.activeElement as HTMLElement | null));
  const close = () => {
    opener?.focus();
    onClose();
  };

  useLayoutEffect(() => {
    if (!anchor || phone) return;
    const box = menu.current!;
    const at = anchor.getBoundingClientRect();
    box.style.top = `${at.bottom + 4}px`;
    box.style.left = `${Math.max(8, Math.min(at.right, innerWidth - 8) - box.offsetWidth)}px`;
    return () => box.removeAttribute('style');
  }, [anchor, phone]);

  const content = (
    <>
      <button type="button" className="board-menu-back" aria-label="Close" onClick={close} />
      <div
        ref={menu}
        className="board-menu"
        role="menu"
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          close();
        }}
      >
        <span className="board-menu-grab" aria-hidden="true" />
        {entries.map((entry, i) =>
          entry === null ? (
            <hr key={i} />
          ) : 'heading' in entry ? (
            <span key={i} className="board-menu-heading">
              {entry.heading}
            </span>
          ) : (
            <button
              key={i}
              type="button"
              role={entry.isChecked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={entry.isChecked}
              autoFocus={i === first}
              onClick={() => {
                close();
                entry.onSelect();
              }}
            >
              <span className="board-menu-check">{entry.isChecked && <CheckIcon />}</span>
              {entry.label}
            </button>
          ),
        )}
      </div>
    </>
  );
  return anchor ? createPortal(content, document.body) : content;
}

export function MenuButton({ label, icon, entries }: { label: string; icon: ReactNode; entries: MenuEntry[] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const only = entries.length === 1 && entries[0] && 'onSelect' in entries[0] ? entries[0] : undefined;
  return (
    <span className="board-menu-anchor">
      <button
        ref={button}
        type="button"
        className="board-icon-button"
        aria-label={only?.label ?? label}
        title={only?.label ?? label}
        aria-haspopup={only ? undefined : 'menu'}
        aria-expanded={only ? undefined : open}
        onClick={() => (only ? only.onSelect() : setOpen(true))}
      >
        {icon}
      </button>
      {open && <BoardMenu label={label} entries={entries} anchor={button.current} onClose={() => setOpen(false)} />}
    </span>
  );
}

export const BoardLanes = ({ children }: { children: ReactNode }) => <div className="board-lanes">{children}</div>;

export function BoardLane({
  name,
  kind,
  count,
  lane,
  add,
  menu,
  onHide,
  children,
}: {
  name: string;
  kind: LaneKind;
  count: number;
  lane?: string;
  add?: MenuEntry[];
  menu?: MenuEntry[];
  onHide?: () => void;
  children?: ReactNode;
}) {
  return (
    <section className={`board-lane${onHide ? ' is-finished' : ''}`} aria-label={name} data-lane={lane}>
      <div className="board-lane-head">
        <h3>
          <LaneIcon kind={kind} />
          {name}
          <span className="board-count">{count}</span>
        </h3>
        {add && <MenuButton label={`New card in ${name}`} icon={<PlusIcon width={16} height={16} />} entries={add} />}
        {menu && <MenuButton label={`More for ${name}`} icon={<DotsIcon />} entries={menu} />}
        {onHide && (
          <button type="button" className="board-icon-button" aria-label={`Hide ${name}`} title={`Hide ${name}`} onClick={onHide}>
            <CloseIcon width={16} height={16} />
          </button>
        )}
      </div>
      <div className="board-lane-cards">{children}</div>
    </section>
  );
}

export const FoldChip = ({ name, kind, count, lane, onUnfold }: { name: string; kind: LaneKind; count: number; lane?: string; onUnfold: () => void }) => (
  <button type="button" className="board-fold-chip" data-lane={lane} aria-label={`Unfold ${name}`} title={`Unfold ${name}`} onClick={onUnfold}>
    <LaneIcon kind={kind} />
    {name}
    <span className="board-count">{count}</span>
  </button>
);

export const BoardGroup = ({ name, kind, count, lane, add, children }: { name: string; kind: LaneKind; count: number; lane?: string; add?: MenuEntry[]; children?: ReactNode }) => (
  <section className="board-group" aria-label={name} data-lane={lane}>
    <div className="board-group-head">
      <h3>
        <LaneIcon kind={kind} />
        {name}
        <span className="board-count">{count}</span>
      </h3>
      {add && <MenuButton label={`New card in ${name}`} icon={<PlusIcon width={16} height={16} />} entries={add} />}
    </div>
    {children}
  </section>
);

export type CardMoves = { section: string; toLane: (lane: string) => void; step: (by: -1 | 1) => void };

function movable(moves: CardMoves | undefined) {
  if (!moves) return { card: {}, button: {} };
  return {
    card: {
      'data-card': moves.section,
      onPointerDown: (e: PointerEvent<HTMLElement>) => dragCard(e, e.currentTarget, moves.toLane),
      onTouchMove: holdPage,
    },
    button: {
      'aria-keyshortcuts': 'Shift+ArrowLeft Shift+ArrowRight',
      onKeyDown: (e: KeyboardEvent) => {
        if (!e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault();
        moves.step(e.key === 'ArrowLeft' ? -1 : 1);
      },
    },
  };
}

type FaceProps = {
  title: string;
  id?: string;
  assignee?: Person | null;
  chips?: Chip[];
  pull?: PullMark;
  action?: ReactNode;
  isWaiting?: boolean;
  isLocked?: boolean;
  moves?: CardMoves;
  onOpen: () => void;
  children?: ReactNode;
};

const Foot = ({ assignee, chips, pull, action }: Pick<FaceProps, 'assignee' | 'chips' | 'pull' | 'action'>) =>
  assignee !== undefined || chips?.length || pull || action ? (
    <span className="board-card-foot">
      {assignee !== undefined && <Assignee assignee={assignee} />}
      {chips?.map((chip) => <StateChip key={chip.label} chip={chip} />)}
      {pull && <PullNumber pull={pull} />}
      {action && <span className="board-card-action">{action}</span>}
    </span>
  ) : null;

export function CardFace({ title, id, text, isWaiting, isLocked, moves, onOpen, children, ...foot }: FaceProps & { text?: string }) {
  const { card, button } = movable(moves);
  return (
    <article className={`board-card${isWaiting ? ' is-waiting' : ''}${isLocked ? ' is-locked' : ''}`} {...card}>
      <button type="button" className="board-card-open" onClick={onOpen} aria-haspopup="dialog" {...button}>
        {id && <small>{id}</small>}
        <strong>{title}</strong>
        {text && <span className="board-card-text">{text}</span>}
      </button>
      <Foot {...foot} />
      {children}
    </article>
  );
}

export function CardRow({ title, id, isWaiting, isLocked, moves, onOpen, children, ...foot }: FaceProps) {
  const { card, button } = movable(moves);
  return (
    <div className={`board-row${isWaiting ? ' is-waiting' : ''}${isLocked ? ' is-locked' : ''}`} {...card}>
      <button type="button" className="board-row-open" onClick={onOpen} aria-haspopup="dialog" {...button}>
        {id && <small>{id}</small>}
        <strong>{title}</strong>
      </button>
      <Foot {...foot} />
      {children}
    </div>
  );
}
