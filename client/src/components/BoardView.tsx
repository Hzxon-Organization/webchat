import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  cardsOf,
  cardText,
  copyOf,
  groupOf,
  keepReviews,
  laneOf,
  parseCard,
  savedBy,
  usernamesOf,
  WAITING,
  withAssignee,
  withoutAgentLines,
  withoutAsks,
  withReviews,
  type Card,
  type DocSection,
  type Lane,
} from '../../../shared/board';
import { LIMITS, type CardNoteDTO, type ProjectDTO, type UserDTO } from '../../../shared/types';
import {
  afterWarnings,
  asksReview,
  boardDocs,
  cardTemplate,
  COLUMN_TITLES,
  COLUMNS,
  duplicates,
  KIND_NAMES,
  LANE_ORDER,
  moved,
  NEW_STATUS,
  openChange,
  runnerOf,
  waitingFace,
  type BoardColumn,
  type CardKind,
  type Move,
} from '../board';
import { sendCardNote, startDirectChat, syncNow, tooLong } from '../chat';
import {
  addCard,
  createBoard,
  loadCards,
  loadSections,
  markSeen,
  newSectionId,
  replaceSection,
  rewriteCard,
  type Editing,
} from '../docs';
import type { ChatDoc } from '../e2ee/keyring';
import { holdReloadWhile } from '../build';
import { actions, senderName, store, useAppState } from '../store';
import { Banner } from '../ui/Banner';
import { Field } from '../ui/Field';
import { IconButton } from '../ui/IconButton';
import a11y from '../ui/Hidden.module.css';
import { Menu, MenuItem } from '../ui/Menu';
import { SegmentedControl, SegmentedControlItem } from '../ui/SegmentedControl';
import { Select } from '../ui/Select';
import styles from './BoardView.module.css';
import {
  BoardGroup,
  BoardLane,
  BoardLanes,
  BoardMenu,
  CardFace,
  CardRow,
  DotsIcon,
  Face,
  FoldChip,
  LaneIcon,
  LanesIcon,
  ListIcon,
  MenuButton,
  PullNumber,
  StateChip,
  useNarrow,
  type Chip,
  type LaneKind,
  type MenuEntry,
  type Person,
  type PullMark,
} from './BoardParts';
import { CardPeek } from './CardPeek';
import { openSection, SectionEditor, SectionHistory } from './DocView';
import { BackIcon, HistoryIcon, PlusIcon } from './icons';
import { Markdown } from './Markdown';
import { REVIEWS, Tag } from './PullTags';
import { confirmAction } from './ConfirmHost';

export function BoardView({ project }: { project: ProjectDTO }) {
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const boards = useMemo(() => boardDocs(docs, conversations, project.id), [docs, conversations, project.id]);
  const [shown, setShown] = useState<BoardColumn>('roadmap');
  const [editingIn, setEditingIn] = useState<BoardColumn | null>(null);
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const [layout, setLayout] = useState<Layout>('board');
  const me = useAppState((s) => s.me);
  const people = project.memberIds.flatMap((id) => {
    const user = id === meId ? me : users[id];
    return user ? [{ name: user.displayName, seed: id }] : [];
  });

  return (
    <section className="chat board-view">
      <div className={`board-columns shows-${shown}`}>
        {COLUMNS.map((column) => (
          <BoardColumnView
            key={column}
            column={column}
            switcher={
              <SegmentedControl label="Show" size="sm" value={shown} onChange={(v) => setShown(v as BoardColumn)}>
                {(['roadmap', 'decisions'] as const).map((c) => (
                  <SegmentedControlItem key={c} value={c} label={COLUMN_TITLES[c]} />
                ))}
              </SegmentedControl>
            }
            layout={layout}
            onLayout={setLayout}
            people={people}
            projectId={project.id}
            doc={boards[column]}
            elsewhere={editingIn && editingIn !== column ? COLUMN_TITLES[editingIn] : undefined}
            onEditing={(on) => setEditingIn(on ? column : null)}
            onPeek={() => setShown(column)}
          />
        ))}
      </div>
    </section>
  );
}

const NO_MEMBERS: number[] = [];
type Layout = 'board' | 'list';
type Sort = 'newest' | 'oldest' | 'assignee' | 'id';
type Show = 'all' | 'mine' | 'none';
const SORTS: Array<[Sort, string]> = [
  ['newest', 'Newest'],
  ['oldest', 'Oldest'],
  ['assignee', 'Assignee'],
  ['id', 'Id'],
];
const SHOWS: Array<[Show, string]> = [
  ['all', 'All cards'],
  ['mine', 'Mine'],
  ['none', 'Unassigned'],
];
type LaneSpec = { group: number; name: string; tab?: string; kind: LaneKind; key?: Lane; starts?: true };
const LANES: Record<BoardColumn, { lanes: LaneSpec[]; finished: LaneSpec }> = {
  roadmap: {
    lanes: [
      { group: 3, name: 'Inbox', kind: 'idea', key: 'open', starts: true },
      { group: 0, name: 'Ready', kind: 'ready', key: 'ready' },
      { group: 1, name: 'Running', kind: 'running', key: 'running' },
      { group: 2, name: 'In review', tab: 'Review', kind: 'review', key: 'review' },
    ],
    finished: { group: 4, name: 'Done', kind: 'done', key: 'done' },
  },
  decisions: {
    lanes: [
      { group: 0, name: 'Proposed', kind: 'idea', starts: true },
      { group: 1, name: 'Accepted', kind: 'done' },
    ],
    finished: { group: 2, name: 'Superseded', kind: 'dropped' },
  },
};
const FINISHED_FEW = 3;
const ASKS_REVIEW = 'Asks for your review';
const ROADMAP_KINDS: Record<Lane, LaneKind> = { open: 'idea', ready: 'ready', running: 'running', review: 'review', done: 'done' };
const kindOf = (column: BoardColumn, status: string): LaneKind =>
  column === 'decisions'
    ? [...LANES.decisions.lanes, LANES.decisions.finished].find((l) => l.group === groupOf(column, status))!.kind
    : status.startsWith('Dropped')
      ? 'dropped'
      : ROADMAP_KINDS[laneOf(status)];
const bodyOf = (card: Card) => {
  const body = withoutAsks(withoutAgentLines(withReviews(card.body, [])));
  return card.assignee === undefined ? body : withAssignee(body, null);
};
const excerpt = (body: string) =>
  body
    .split('\n')
    .filter((line) => line.trim() && !/^\s*(After|Review):/.test(line))
    .map((line) => line.replace(/^\s*([-+*]|\d+\.)\s+/, '').replace(/[*_`#>]/g, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
function pullOf(column: BoardColumn, card: Card): PullMark | undefined {
  if (column !== 'roadmap') return undefined;
  const named = /^(?:Running:|In review:|Done in|Fixed in|Open: reverted by)\s*([\w.-]+\/[\w.-]+)?#(\d+)/.exec(card.status);
  if (!named) return undefined;
  const repo = named[1];
  const number = Number(named[2]);
  const lane = laneOf(card.status);
  return {
    number,
    repo,
    state: lane === 'done' || card.status.startsWith('Open: reverted') ? 'merged' : lane === 'review' ? 'review' : 'draft',
    href: repo ? `https://github.com/${repo}/pull/${number}` : undefined,
  };
}
const laneName = (lane: Lane) => [...LANES.roadmap.lanes, LANES.roadmap.finished].find((l) => l.key === lane)!.name;
const laneSaid = (card: Card, lane: Lane) => `${card.cardId} is in ${laneName(lane)} now.`;
type Step = { move: Move; to: Lane; label: string; hint: string };

function nextStep(card: Card, me: UserDTO): Step | undefined {
  const lane = laneOf(card.status);
  if (lane === 'open') return { move: { to: 'ready' }, to: 'ready', label: 'Mark ready', hint: 'Tells the team that anyone can pick it.' };
  if (lane === 'ready' && moved(card, 'pick', me) !== null) return { move: 'pick', to: 'running', label: 'Pick', hint: card.assignee === me.id ? 'Moves it to Running.' : 'Puts your name on it and moves it to Running.' };
  if (lane === 'running') return { move: { to: 'review' }, to: 'review', label: 'Send to review', hint: 'Moves it to In review.' };
  if (lane !== 'review') return undefined;
  if (openChange(card.reviews)) return { move: { to: 'running' }, to: 'running', label: 'Back to Running', hint: 'To make the requested changes.' };
  if (card.reviews.some((r) => r.verdict === 'approved')) return { move: { to: 'done' }, to: 'done', label: 'Close', hint: 'Marks it done.' };
}

function BoardColumnView({
  column,
  switcher,
  layout,
  onLayout,
  people,
  projectId,
  doc,
  elsewhere,
  onEditing,
  onPeek,
}: {
  column: BoardColumn;
  switcher: ReactNode;
  layout: Layout;
  onLayout: (layout: Layout) => void;
  people: Person[];
  projectId: number;
  doc: ChatDoc | undefined;
  elsewhere?: string;
  onEditing: (on: boolean) => void;
  onPeek: () => void;
}) {
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const me = useAppState((s) => s.me);
  const meName = me?.displayName ?? '';
  const memberIds = useAppState((s) => s.projects[projectId]?.memberIds ?? NO_MEMBERS);
  const [sections, setSections] = useState<DocSection[]>([]);
  const usernames = useMemo(() => usernamesOf(memberIds, users, me), [memberIds, users, me]);
  const cards = useMemo(() => cardsOf(sections, memberIds, usernames), [sections, memberIds, usernames]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [said, setSaid] = useState('');
  const refocus = useRef<string | null>(null);
  const boardCard = useAppState((s) => s.boardCard);
  const phone = useNarrow();
  const [views, setViews] = useState<Record<number, { sort: Sort; show: Show }>>({});
  const [folded, setFolded] = useState<number[]>([]);
  const [finished, setFinished] = useState(false);
  const [allFinished, setAllFinished] = useState(false);
  const [tab, setTab] = useState<number | null>(null);
  const [sheet, setSheet] = useState(false);
  const [editing, setEditing] = useState<{
    doc: ChatDoc;
    section: Editing;
    lines: string[];
  } | null>(null);
  const [adding, setAdding] = useState<{ kind: CardKind } | null>(null);
  const editorOpen = editing !== null || adding !== null;
  const empty = !doc && !editorOpen;
  const [history, setHistory] = useState(false);
  const [asking, setAsking] = useState('');
  const [changes, setChanges] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const load = (from: ChatDoc) => (column === 'roadmap' ? loadCards : loadSections)(from);
  useEffect(() => {
    if (!doc) return;
    let live = true;
    load(doc).then(
      (loaded) => live && setSections(loaded),
      (err: Error) => live && setError(err.message),
    );
    markSeen(doc);
    return () => {
      live = false;
    };
  }, [doc?.id, doc?.version]);

  useLayoutEffect(() => {
    if (refocus.current) document.querySelector<HTMLElement>(`[data-card="${refocus.current}"] button`)?.focus();
    refocus.current = null;
  }, [sections]);

  const nameOf = (id: number) => (id === meId ? 'You' : senderName(users, id));
  const lockOf = (section: string) => doc?.locks.find((l) => l.section === section && l.userId !== meId);
  const same = useMemo(() => duplicates(cards), [cards]);
  const laneView = (spec: LaneSpec) => {
    const { sort, show } = views[spec.group] ?? { sort: 'newest', show: 'all' };
    const doerName = (c: Card) => (c.assignee === undefined ? '\uffff' : c.assignee === meId ? meName : senderName(users, c.assignee));
    const order: Record<Sort, (a: Card, b: Card) => number> = {
      newest: (a, b) => (b.number ?? -1) - (a.number ?? -1),
      oldest: (a, b) => (a.number ?? -1) - (b.number ?? -1),
      assignee: (a, b) => doerName(a).localeCompare(doerName(b)) || (b.number ?? -1) - (a.number ?? -1),
      id: (a, b) => a.cardId.localeCompare(b.cardId, undefined, { numeric: true }),
    };
    return {
      ...spec,
      sort,
      show,
      cards: cards
        .filter((c) => groupOf(column, c.status) === spec.group)
        .filter((c) => show === 'all' || (show === 'mine' ? c.assignee === meId : c.assignee === undefined))
        .sort(order[sort]),
    };
  };
  type LaneView = ReturnType<typeof laneView>;
  const lanes = LANES[column].lanes.map(laneView);
  const done = laneView(LANES[column].finished);
  const shownLanes = [...lanes.filter((l) => phone || !folded.includes(l.group)), ...(finished ? [done] : [])];
  const tabbed = shownLanes.find((l) => l.group === tab) ?? shownLanes.find((l) => l.cards.length > 0) ?? shownLanes[0]!;
  const peek = cards.find((c) => c.id === boardCard);
  const editsPeek = editing?.section.id === boardCard;
  const page = peek && !editsPeek && !history ? peek : undefined;
  const peekLock = peek && lockOf(peek.id);
  const editOff = editsPeek
    ? undefined
    : elsewhere
      ? `Close the editor in ${elsewhere} first`
      : editorOpen
        ? 'Close the other editor first'
        : peekLock
          ? `${nameOf(peekLock.userId)} is editing it`
          : peek?.failed
            ? 'This card could not be decrypted.'
            : undefined;
  useEffect(() => {
    if (peek || editsPeek) onPeek();
  }, [!!peek || editsPeek]);
  const canDelete = (card: Card) => card.owner === undefined || card.owner === meId;
  const whom = (id: number) => (id === meId ? 'you' : senderName(users, id));
  const personOf = (id: number) => ({ name: id === meId ? meName : senderName(users, id), seed: id });
  const avatarOf = (id: number, size: number) => <Face person={personOf(id)} size={size} />;
  const titleOf = (card: Card) => (card.failed ? 'This card could not be decrypted.' : card.title || 'Untitled');

  async function leaveCard(go: () => void) {
    if (changes?.trim() && !(await confirmAction({ title: 'Discard your note?', body: 'What you typed is lost.', confirmLabel: 'Discard' }))) return;
    go();
  }
  function openCard(id: string | null) {
    if (editing) {
      setEditing(null);
      onEditing(false);
    }
    actions.setBoardCard(id);
    setError('');
    setChanges(null);
    setAsking('');
    setHistory(false);
  }

  async function askForChanges(card: Card, note: string) {
    setSending(true);
    try {
      await move(card, { changes: note });
      setChanges(null);
    } finally {
      setSending(false);
    }
  }

  function run(work: Promise<unknown>) {
    setError('');
    work.catch((err: Error) => setError(err.message));
  }

  async function edit(target: ChatDoc, id: string, saved: string, pos: number) {
    onEditing(true);
    try {
      const begun = await openSection(target, id, saved, pos, false, () => store.get().boardOpen === projectId && store.get().boardCard === id);
      if (!begun) return onEditing(false);
      const { card, ...section } = begun;
      const lines = card?.reviews.map((r) => r.line) ?? [];
      setEditing({
        doc: target,
        lines,
        section: column === 'roadmap' && section.text !== section.saved ? { ...section, text: keepReviews(section.text, lines) } : section,
      });
    } catch (err) {
      onEditing(false);
      throw err;
    }
  }

  function closeForm() {
    setAdding(null);
    onEditing(false);
  }

  async function add(kind: CardKind, title: string, body: string) {
    const target = doc ?? (await createBoard(projectId, column));
    const id = newSectionId();
    await addCard(target, id, kind, (cardId) => cardText(cardId, title, NEW_STATUS[kind], body));
    closeForm();
    openCard(id);
    void syncNow();
  }

  async function remove(card: Card) {
    if (
      !(await confirmAction({
        title: `Delete ${card.cardId || 'this card'}?`,
        body: 'The card leaves the board for everyone. Its history stays.',
        confirmLabel: 'Delete card',
      }))
    )
      return;
    await replaceSection(doc!, card.id, { text: card.text, pos: card.pos, removed: true });
    openCard(null);
    void syncNow();
  }

  async function move(card: Card, kind: Move) {
    const text = moved(card, kind, me!);
    if (text !== null) setSections((all) => all.map((s) => (s.id === card.id ? savedBy(s, text, me!.id) : s)));
    try {
      if (!(await rewriteCard(doc!, card.id, (now) => moved(now, kind, me!)))) throw new Error('This card changed. Look at it again.');
    } catch (err) {
      setSections(await load(doc!).catch(() => sections));
      throw err;
    }
  }

  function moveTo(card: Card, to: Lane, kind: Move = { to }) {
    if (laneOf(card.status) === to) return;
    run(move(card, kind).then(() => setSaid(laneSaid(card, to))));
  }

  async function tell(card: Card, to: number, kind: Move, note: CardNoteDTO['kind'], text: string) {
    const chat = to === meId ? null : await startDirectChat(to);
    await move(card, kind);
    if (chat !== null) await sendCardNote(chat, { kind: note, card: card.cardId, docId: doc!.id, section: card.id }, `${text}: ${card.title}`);
  }

  const assign = (card: Card, id: number | null) =>
    id === null
      ? move(card, { assign: null })
      : tell(card, id, { assign: { id, username: usernames[id]! } }, 'assign', `Assigned ${card.cardId} to you`);

  async function copy() {
    await navigator.clipboard.writeText(
      copyOf(
        column,
        cards.map((c) => c.text),
      ),
    );
    setNote('Copied');
    setTimeout(() => setNote(''), 2000);
  }

  const kinds: CardKind[] = column === 'decisions' ? ['D'] : ['R', 'K'];
  const edited = editing && cards.find((c) => c.id === editing.section.id);

  const factsOf = (card: Card): Array<[string, ReactNode]> => {
    const lock = lockOf(card.id);
    const roadmap = column === 'roadmap';
    const pull = pullOf(column, card);
    const person = (id: number) => (
      <>
        {avatarOf(id, 20)} {nameOf(id)}
      </>
    );
    const inReview = roadmap && laneOf(card.status) === 'review';
    const members = Object.keys(usernames).map(Number);
    const askable =
      inReview && me && !lock ? members.filter((id) => !card.reviews.some((r) => r.who === id)) : [];
    return [
      [
        'Status',
        <>
          <LaneIcon kind={kindOf(column, card.status)} />
          {card.status.startsWith('Dropped') ? card.status : [...LANES[column].lanes, LANES[column].finished].find((l) => l.group === groupOf(column, card.status))!.name}
          {card.waits ? (
            <StateChip chip={{ tone: 'muted', label: waitingFace(card.waits) }} />
          ) : (
            card.status.startsWith(WAITING) && <StateChip chip={{ tone: 'muted', label: WAITING }} />
          )}
          {roadmap && asksReview(card, meId) && <StateChip chip={{ tone: 'warn', label: ASKS_REVIEW }} />}
        </>,
      ],
      [
        'Assignee',
        roadmap && !!card.kind && (
          <>
            {card.assignee !== undefined && avatarOf(card.assignee, 20)}
            {me && !lock ? (
              <Select
                label="Assignee"
                isLabelHidden
                size="sm"
                options={[{ value: '', label: 'Nobody' }, ...members.map((id) => ({ value: String(id), label: nameOf(id) }))]}
                value={card.assignee === undefined ? '' : String(card.assignee)}
                onChange={(id) => run(assign(card, id ? Number(id) : null))}
              />
            ) : card.assignee === undefined ? (
              'Nobody'
            ) : (
              nameOf(card.assignee)
            )}
          </>
        ),
      ],
      ['Working on it', !pull && card.assignee === undefined && runnerOf(card.status)],
      ['Opened by', card.owner !== undefined && person(card.owner)],
      ['Last change by', roadmap && card.authorId !== undefined && card.authorId !== card.owner && person(card.authorId)],
      [
        'Pull request',
        pull && (
          <>
            <PullNumber pull={pull} title={titleOf(card)} />
            {pull.repo && (
              <button type="button" className="board-small-button" disabled={sending} onClick={() => void leaveCard(() => actions.setGithubOpen(projectId, { repo: pull.repo!, number: pull.number }))}>
                Open pull request
              </button>
            )}
          </>
        ),
      ],
      [
        'Reviews',
        inReview && (askable.length > 0 || !card.reviews.length) && (
          <>
            {!card.reviews.length && 'None yet'}
            {askable.length > 0 && (
              <Select
                label="Reviewer"
                isLabelHidden
                size="sm"
                placeholder="Ask for a review…"
                options={askable.map((id) => ({ value: String(id), label: nameOf(id) }))}
                value={asking}
                onChange={setAsking}
              />
            )}
            {asking && (
              <button
                type="button"
                className="btn btn-secondary sm"
                onClick={() => {
                  const id = Number(asking);
                  setAsking('');
                  run(tell(card, id, { request: { id, username: usernames[id]! } }, 'review', `Asks you to review ${card.cardId}`));
                }}
              >
                Ask
              </button>
            )}
          </>
        ),
      ],
      ['Editing', lock && nameOf(lock.userId)],
    ];
  };

  const cardView = (card: Card, part: 'face' | 'row' | 'body') => {
    const lock = lockOf(card.id);
    const face = column === 'roadmap';
    const asked = face && asksReview(card, meId);
    const canMove = face && me && !lock && !!card.kind;
    const inReview = face && laneOf(card.status) === 'review';
    const reviewer = canMove && inReview && card.reviews.some((r) => r.who === me.id);
    if (part !== 'body') {
      const verdict = inReview && (['changes_requested', 'approved', 'review_required'] as const).find((v) => card.reviews.some((r) => r.verdict === v));
      const chips: Chip[] = [
        ...(asked ? [{ tone: 'warn' as const, label: ASKS_REVIEW }] : []),
        ...(card.waits ? [{ tone: 'muted' as const, label: waitingFace(card.waits) }] : card.status.startsWith(WAITING) ? [{ tone: 'muted' as const, label: WAITING }] : []),
        ...(verdict ? [{ tone: 'muted' as const, label: REVIEWS[verdict][1] }] : []),
        ...(lock ? [{ tone: 'warn' as const, label: `${nameOf(lock.userId)} is editing` }] : []),
      ];
      const props = {
        title: titleOf(card),
        id: card.kind ? card.cardId : undefined,
        assignee: card.assignee !== undefined ? personOf(card.assignee) : null,
        chips,
        pull: pullOf(column, card),
        action: canMove && moved(card, 'pick', me) !== null && (
          <button type="button" className="board-small-button" onClick={() => moveTo(card, 'running', 'pick')}>
            Pick
          </button>
        ),
        moves: canMove
          ? {
              section: card.id,
              toLane: (lane: string) => moveTo(card, lane as Lane),
              step: (by: -1 | 1) => {
                const to = LANE_ORDER[LANE_ORDER.indexOf(laneOf(card.status)) + by];
                if (!to) return;
                refocus.current = card.id;
                moveTo(card, to);
              },
            }
          : undefined,
        isWaiting: asked,
        isLocked: !!lock,
        onOpen: () => openCard(card.id),
      };
      const warnings = [...(same.has(card.id) ? ['Another card has this number. Renumber one of them.'] : []), ...(face && card.waits ? afterWarnings(card.waits) : [])];
      if (part === 'row')
        return (
          <CardRow key={card.id} {...props}>
            {warnings.map((w) => (
              <small key={w} className="board-row-warning">
                {w}
              </small>
            ))}
          </CardRow>
        );
      return (
        <CardFace key={card.id} {...props} text={card.failed ? undefined : excerpt(face ? bodyOf(card) : card.body)}>
          {warnings.map((w) => (
            <Banner key={w} status="warning" title={w} />
          ))}
        </CardFace>
      );
    }
    const next = canMove ? nextStep(card, me) : undefined;
    const lanes = LANE_ORDER.filter((lane) => lane !== laneOf(card.status));
    const shown = face ? bodyOf(card) : withoutAgentLines(card.body);
    return (
      <div className="board-card-body">
        {card.removedBy !== undefined && (
          <Banner status="warning" title={`${nameOf(card.removedBy)} deleted this card. Only ${whom(card.owner!)}, who opened it, can do that.`} />
        )}
        {canMove && (
          <div className={styles.next}>
            {next && (
              <button type="button" className="btn btn-primary sm" onClick={() => moveTo(card, next.to, next.move)}>
                {next.label}
              </button>
            )}
            <Menu
              placement="below"
              renderTrigger={(trigger) => (
                <button {...trigger} type="button" className="btn btn-secondary sm">
                  Move to…
                </button>
              )}
            >
              {lanes.map((lane) => (
                <MenuItem key={lane} label={laneName(lane)} icon={<LaneIcon kind={ROADMAP_KINDS[lane]} />} onClick={() => moveTo(card, lane)} />
              ))}
            </Menu>
            {next && <span className={styles.hint}>{next.hint}</span>}
          </div>
        )}
        {card.reviews.map((r) => (
          <p key={r.who} className="board-review">
            {avatarOf(r.who, 20)}
            <span>{nameOf(r.who)}</span>
            <Tag tone={REVIEWS[r.verdict][0]}>{REVIEWS[r.verdict][1]}</Tag>
            {r.note && <span className="board-review-note">{r.note}</span>}
            {r.answer && <span>{r.answer === 'accepted' ? 'Accepted' : 'Declined'}</span>}
            {canMove && moved(card, { accept: r.who }, me) !== null && (
              <>
                <button type="button" className="btn btn-secondary sm" onClick={() => run(move(card, { accept: r.who }))}>
                  Accept
                </button>
                <button type="button" className="btn btn-secondary sm" onClick={() => run(move(card, { decline: r.who }))}>
                  Decline
                </button>
              </>
            )}
          </p>
        ))}
        {reviewer && (
          <p className="board-review">
            {reviewer && changes === null && (
              <>
                <button type="button" className="btn btn-secondary sm" onClick={() => run(move(card, 'approve'))}>
                  Approve
                </button>
                <button type="button" className="btn btn-secondary sm" onClick={() => setChanges('')}>
                  Ask for changes
                </button>
              </>
            )}
            {reviewer && changes !== null && (
              <>
                <input
                  className={`field-input ${styles.changes}`}
                  aria-label="What to change"
                  value={changes}
                  maxLength={200}
                  readOnly={sending}
                  onChange={(e) => setChanges(e.target.value)}
                  placeholder="What to change, in one line"
                  autoFocus
                />
                <button
                  type="button"
                  className="btn btn-secondary sm"
                  disabled={sending || !changes.trim()}
                  onClick={() => run(askForChanges(card, changes))}
                >
                  Send
                </button>
                <button type="button" className="btn btn-secondary sm" disabled={sending} onClick={() => setChanges(null)}>
                  Cancel
                </button>
              </>
            )}
          </p>
        )}
        <hr className="peek-line" />
        {shown ? <Markdown text={shown} /> : <p className="doc-note">Nothing more.</p>}
      </div>
    );
  };

  const startAdding = (kind: CardKind) => {
    setAdding({ kind });
    onEditing(true);
  };
  const addOf = (lane: LaneView): MenuEntry[] | undefined => {
    if (!lane.starts || editorOpen || elsewhere) return undefined;
    return kinds.map((kind) => ({ label: `New ${KIND_NAMES[kind]}`, onSelect: () => startAdding(kind) }));
  };
  const menuOf = (lane: LaneView): MenuEntry[] => [
    { heading: 'Sort by' },
    ...SORTS.filter(([sort]) => column === 'roadmap' || sort !== 'assignee').map(([sort, label]) => ({
      label,
      isChecked: lane.sort === sort,
      onSelect: () => setViews((v) => ({ ...v, [lane.group]: { sort, show: lane.show } })),
    })),
    ...(column === 'roadmap'
      ? [
          null,
          { heading: 'Show' },
          ...SHOWS.map(([show, label]) => ({
            label,
            isChecked: lane.show === show,
            onSelect: () => setViews((v) => ({ ...v, [lane.group]: { sort: lane.sort, show } })),
          })),
        ]
      : []),
    null,
    ...(phone || lane === done ? [] : [{ label: 'Fold lane', onSelect: () => setFolded((f) => [...f, lane.group]) }]),
    ...(cards.length ? [{ label: 'Copy the board as Markdown', onSelect: () => run(copy()) }] : []),
  ];
  const laneCards = (lane: LaneView, part: 'face' | 'row') => {
    const few = lane === done && !allFinished ? lane.cards.slice(0, FINISHED_FEW) : lane.cards;
    return (
      <>
        {few.map((card) => cardView(card, part))}
        {lane.cards.length === 0 && <p className="board-empty">No cards</p>}
        {few.length < lane.cards.length && (
          <button type="button" className="board-quiet-button board-show-all" onClick={() => setAllFinished(true)}>
            Show all {lane.cards.length}
          </button>
        )}
      </>
    );
  };
  const finishedButton = (
    <button
      type="button"
      className="board-quiet-button"
      aria-pressed={finished}
      data-lane="done"
      onClick={() => {
        setFinished(!finished);
        if (!finished) setTab(done.group);
      }}
    >
      <LaneIcon kind={done.kind} />
      {done.name}
      <span className="board-count">{done.cards.length}</span>
    </button>
  );
  const layoutSwitch = (
    <SegmentedControl label="Layout" size="sm" value={layout} onChange={(v) => onLayout(v as Layout)}>
      <SegmentedControlItem value="list" label="List" icon={<ListIcon />} isLabelHidden />
      <SegmentedControlItem value="board" label="Board" icon={<LanesIcon />} isLabelHidden />
    </SegmentedControl>
  );
  const back = (
    <IconButton className="back-button" variant="ghost" label="Back to teams" icon={<BackIcon />} onClick={() => actions.setBoardOpen(null)} />
  );

  const decisionName = (card: Card) => [...LANES.decisions.lanes, LANES.decisions.finished].find((l) => l.group === groupOf(column, card.status))!.name;
  const decisionsList = () => (
    <div className="board-list">
      <div className="board-decisions">
        {[...cards]
          .sort((a, b) => (b.number ?? -1) - (a.number ?? -1))
          .map((card) => (
            <button key={card.id} type="button" className="board-decision" aria-haspopup="dialog" onClick={() => openCard(card.id)}>
              <span className="board-decision-id">{card.cardId || 'D'}</span>
              <span className="board-decision-text">
                <strong>{titleOf(card)}</strong>
                {!card.failed && <small>{excerpt(withoutAgentLines(card.body))}</small>}
              </span>
              <span className="board-decision-status">{decisionName(card)}</span>
            </button>
          ))}
      </div>
    </div>
  );
  const newDecision = column === 'decisions' && !editorOpen && !elsewhere && (
    <button type="button" className="board-quiet-button" onClick={() => startAdding('D')}>
      <PlusIcon width={16} height={16} />
      New decision
    </button>
  );
  const roadmapOnly = column === 'roadmap';

  return (
    <div className={`board-column board-${column}`}>
      <p role="status" className={a11y.hidden}>
        {said}
      </p>
      {phone ? (
        <>
          <header className="board-head">
            {back}
            <h1 className="board-title">Board</h1>
            {roadmapOnly && layout === 'board' && (
              <>
                {addOf(tabbed) && <MenuButton label={`New card in ${tabbed.name}`} icon={<PlusIcon width={18} height={18} />} entries={addOf(tabbed)!} />}
                <IconButton variant="ghost" label={`More for ${tabbed.name}`} icon={<DotsIcon />} onClick={() => setSheet(true)} />
              </>
            )}
          </header>
          <div className="board-controls">
            {switcher}
            <span className="board-gap" />
            {roadmapOnly ? (
              <>
                {finishedButton}
                {layoutSwitch}
              </>
            ) : (
              newDecision
            )}
          </div>
        </>
      ) : (
        <header className="board-head">
          {back}
          <strong className="board-title">Board</strong>
          {switcher}
          <span className="board-gap">
            {note && <span className="doc-note">{note}</span>}
          </span>
          {newDecision}
          {lanes
            .filter((lane) => roadmapOnly && folded.includes(lane.group))
            .map((lane) => (
              <FoldChip
                key={lane.group}
                name={lane.name}
                kind={lane.kind}
                count={lane.cards.length}
                lane={lane.key}
                onUnfold={() => setFolded((f) => f.filter((g) => g !== lane.group))}
              />
            ))}
          {roadmapOnly && finishedButton}
          <span className="board-people" aria-label="Members">
            {people.slice(0, 3).map((p) => (
              <Face key={p.seed} person={p} size={26} />
            ))}
          </span>
          {roadmapOnly && layoutSwitch}
        </header>
      )}
      {error && !(peek || editsPeek) && <Banner status="error" title={error} onDismiss={() => setError('')} />}
      {empty ? (
        <div className={styles.empty}>
          <h2 className={styles.emptyTitle}>{column === 'decisions' ? 'No decisions yet' : 'No tasks or bugs yet'}</h2>
          <p className={styles.note}>
            {column === 'decisions'
              ? 'Write down what the team decided and why, so nobody has to ask again.'
              : 'Add the first card. Everyone in the team sees it here and can pick it up.'}
          </p>
          <div className={styles.emptyActions}>
            {addOf(lanes[0]!)?.map(
              (entry, i) =>
                entry &&
                'label' in entry && (
                  <button key={entry.label} type="button" className={`btn ${i === 0 ? 'btn-primary' : 'btn-secondary'}`} onClick={entry.onSelect}>
                    {entry.label}
                  </button>
                ),
            )}
          </div>
        </div>
      ) : !roadmapOnly ? (
        decisionsList()
      ) : layout === 'list' ? (
        <div className="board-list">
          {[...lanes, ...(finished ? [done] : [])].map((lane) => (
            <BoardGroup key={lane.group} name={lane.name} kind={lane.kind} count={lane.cards.length} lane={lane.key} add={addOf(lane)}>
              {!folded.includes(lane.group) && laneCards(lane, 'row')}
            </BoardGroup>
          ))}
        </div>
      ) : phone ? (
        <>
          <nav className="board-tabs" aria-label="Lanes">
            {shownLanes.map((lane) => (
              <button key={lane.group} type="button" aria-pressed={lane === tabbed} data-lane={lane.key} onClick={() => setTab(lane.group)}>
                {lane.tab ?? lane.name}
                <small>{lane.cards.length}</small>
              </button>
            ))}
          </nav>
          <div className="board-lane-cards is-alone" data-lane={tabbed.key}>
            {laneCards(tabbed, 'face')}
          </div>
          {sheet && <BoardMenu label={`More for ${tabbed.name}`} entries={menuOf(tabbed)} onClose={() => setSheet(false)} />}
        </>
      ) : (
        <BoardLanes>
          {shownLanes.map((lane) => (
            <BoardLane
              key={lane.group}
              name={lane.name}
              kind={lane.kind}
              count={lane.cards.length}
              lane={lane.key}
              add={lane === done ? undefined : addOf(lane)}
              menu={lane === done ? undefined : menuOf(lane)}
              onHide={lane === done ? () => setFinished(false) : undefined}
            >
              {laneCards(lane, 'face')}
            </BoardLane>
          ))}
        </BoardLanes>
      )}
      {adding && <NewCardForm kind={adding.kind} onDone={(title, body) => add(adding.kind, title, body)} onCancel={closeForm} />}
      {(peek || editsPeek) && (
        <CardPeek
          title={peek ? titleOf(peek) : 'New card'}
          id={page?.cardId || undefined}
          tools={page && [{ label: 'History', icon: <HistoryIcon width={18} height={18} />, onClick: () => setHistory(true) }]}
          onDelete={page && canDelete(page) && !editorOpen && !lockOf(page.id) ? () => run(remove(page)) : undefined}
          facts={page && factsOf(page)}
          onClose={() => void leaveCard(() => openCard(null))}
          guardsTypedText={!!changes?.trim()}
          busy={sending}
          isEditing={editsPeek}
          editOff={editOff}
          onEditing={(on) => {
            if (!on) {
              setEditing(null);
              onEditing(false);
              return;
            }
            setHistory(false);
            run(edit(doc!, peek!.id, peek!.text, peek!.pos));
          }}
        >
          {error && (
            <div className="peek-error">
              <Banner status="error" title={error} onDismiss={() => setError('')} />
            </div>
          )}
          {editsPeek ? (
            <SectionEditor
              key={editing!.section.id}
              doc={editing!.doc}
              editing={editing!.section}
              canDelete={!edited || canDelete(edited)}
              toSave={column === 'roadmap' ? (text) => keepReviews(text, editing!.lines) : undefined}
              onClose={(message) => {
                setEditing(null);
                onEditing(false);
                setError(message ?? '');
              }}
            />
          ) : history ? (
            <>
              <hr className="peek-line" />
              <button type="button" className="btn btn-secondary" onClick={() => setHistory(false)}>
                Back to the card
              </button>
              <SectionHistory doc={doc!} section={peek!} nameOf={nameOf} onClose={() => setHistory(false)} />
            </>
          ) : (
            cardView(peek!, 'body')
          )}
        </CardPeek>
      )}
    </div>
  );
}

function NewCardForm({ kind, onDone, onCancel }: { kind: CardKind; onDone: (title: string, body: string) => Promise<void>; onCancel: () => void }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const long = tooLong(body.trim(), LIMITS.docSectionLength, 'save on one card');
  const [preview, setPreview] = useState(false);
  const [needTitle, setNeedTitle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const prompts = parseCard({ id: '', text: cardTemplate(kind, `${kind}-1`), pos: 0, failed: false }).body;
  useEffect(() => holdReloadWhile(() => true), []);

  async function cancel() {
    if (
      (title.trim() || body.trim()) &&
      !(await confirmAction({ title: 'Discard this card?', body: 'What you typed is lost.', confirmLabel: 'Discard' }))
    )
      return;
    onCancel();
  }

  async function done() {
    if (!title.trim()) return setNeedTitle(true);
    setBusy(true);
    try {
      await onDone(title.trim(), body.trim() || prompts);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <CardPeek
      title={`New ${KIND_NAMES[kind]}`}
      onClose={() => void cancel()}
      guardsTypedText={!!(title.trim() || body.trim())}
      busy={busy}
      isEditing={!preview}
      onEditing={(on) => setPreview(!on)}
    >
      <div className="doc-section doc-editor">
        {preview ? (
          <>
            <h2 className={styles.heading}>{title.trim() || 'Untitled'}</h2>
            <div className="board-card-body">
              <Markdown text={body.trim() || prompts} />
            </div>
          </>
        ) : (
          <>
            <Field
              label="Title"
              value={title}
              onChange={(v) => {
                setTitle(v);
                setNeedTitle(false);
              }}
              description={needTitle ? 'A card needs a title.' : undefined}
              aria-invalid={needTitle}
              readOnly={busy}
              autoFocus
              data-autofocus
            />
            <textarea
              className="field-input doc-textarea"
              aria-label="Details"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              readOnly={busy}
              rows={Math.max(6, body.split('\n').length + 1)}
              placeholder={prompts}
            />
          </>
        )}
        <div className="doc-editor-actions">
          <span className={`doc-editor-status ${styles.muted}`}>{long ?? error}</span>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void cancel()}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !!long} onClick={() => void done()}>
            Done
          </button>
        </div>
      </div>
    </CardPeek>
  );
}
