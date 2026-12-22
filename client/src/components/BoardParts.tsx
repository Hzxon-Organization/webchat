import { useState, useSyncExternalStore, type ReactNode, type SVGProps } from 'react';
import { initials } from './Avatar';
import { PullRequestIcon } from './icons';
import type { Tone } from './PullTags';

type Person = { name: string; seed: number };
export type LaneKind = 'you' | 'idea' | 'ready' | 'running' | 'review' | 'done' | 'dropped';
export type Chip = { tone: Tone; label: string };
export type PullMark = { number: number; state: 'draft' | 'review' | 'merged'; href?: string; repo?: string };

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
  you: <circle cx="12" cy="12" r="6" fill="currentColor" />,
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

const Owner = ({ owner }: { owner: Person | null }) =>
  owner ? (
    <Face person={owner} />
  ) : (
    <span className="board-no-owner" role="img" title="No owner" aria-label="No owner" />
  );

export function BoardGroup({ name, kind, count, isFolded, children }: { name: string; kind: LaneKind; count: number; isFolded?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(!isFolded);
  return (
    <details className={`board-group is-${kind}`} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="board-group-head">
        <h2>
          <LaneIcon kind={kind} />
          {name}
          <span className="board-count">{count}</span>
        </h2>
      </summary>
      {open && children}
    </details>
  );
}

export function CardRow({
  title,
  id,
  owner,
  chip,
  pull,
  action,
  onOpen,
  children,
}: {
  title: string;
  id?: string;
  owner?: Person | null;
  chip?: Chip;
  pull?: PullMark;
  action?: ReactNode;
  onOpen: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="board-row">
      <button type="button" className="board-row-open" onClick={onOpen} aria-haspopup="dialog">
        <small>{id}</small>
        <strong>{title}</strong>
      </button>
      {(chip || action || pull) && (
        <span className="board-row-foot">
          {chip && <StateChip chip={chip} />}
          {action}
          {pull && <PullNumber pull={pull} />}
        </span>
      )}
      {owner !== undefined && <Owner owner={owner} />}
      {children}
    </div>
  );
}
