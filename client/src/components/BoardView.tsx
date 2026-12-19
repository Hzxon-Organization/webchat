import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  cardsOf,
  cardText,
  copyOf,
  groupOf,
  keepReviews,
  laneOf,
  parseCard,
  usernamesOf,
  WAITING,
  withReviews,
  withStatus,
  CHECKED,
  type Card,
  type DocSection,
  type Lane,
} from '../../../shared/board';
import { cardKey, lineChoice, waitsOn, withChoice, type Choice } from '../../../shared/overlap';
import { LIMITS, relatedWords, switchesSetup, takesControls, type CardDraftDTO, type CardNoteDTO, type ProjectDTO, type UserDTO } from '../../../shared/types';
import {
  afterWarnings,
  boardDocs,
  cardRuns,
  GOING,
  cardTemplate,
  dateOf,
  startable,
  offersRun,
  withChecked,
  withSession,
  sessionOf,
  COLUMN_TITLES,
  columnOf,
  COLUMNS,
  draftGroup,
  duplicates,
  fitsPrompt,
  KIND_NAMES,
  MOVE_FROM,
  moved,
  NEEDS,
  needsYou,
  newCardBlock,
  NEW_STATUS,
  openChange,
  runnerOf,
  takeable,
  threadOf,
  checkChip,
  waitingFace,
  workingStatus,
  type BoardColumn,
  type CardKind,
  type CardRun,
  type Move,
} from '../board';
import { blockedBy, inOrder, ownAgents, ready, seatFor, short, STARTING, useAgentThreads, waitingProposals, type Seat, type Thread } from '../agents';
import { askAgent, askFix, noteAdded, sendCardNote, startDirectChat, syncNow, tellAgent } from '../chat';
import {
  addCard,
  addDrafts,
  beginEditing,
  createBoard,
  loadCards,
  loadSections,
  markSeen,
  newSectionId,
  replaceSection,
  rewriteCard,
  takeCard,
  type Editing,
} from '../docs';
import type { ChatDoc, ChatMessage } from '../e2ee/keyring';
import { useLinkedRepos } from '../linkedRepos';
import { holdReloadWhile } from '../build';
import { actions, senderName, store, useAppState } from '../store';
import { Banner } from '../ui/Banner';
import { Field } from '../ui/Field';
import { IconButton } from '../ui/IconButton';
import { Menu, MenuItem } from '../ui/Menu';
import { SegmentedControl, SegmentedControlItem } from '../ui/SegmentedControl';
import { Select } from '../ui/Select';
import styles from './BoardView.module.css';
import { AgentDraft } from './AgentDraft';
import { AgentThread, Box } from './AgentThread';
import { MachinePick, ModelButton, useStartPick } from './HarnessPicker';
import { SetupButton, type Choice as SessionChoice } from './SessionControls';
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
  ProposalFace,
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
import { RunAgent } from './RunPanel';
import { SectionEditor, SectionHistory } from './DocView';
import { BackIcon, HistoryIcon, PlusIcon } from './icons';
import { CheckSummary } from './CheckSummary';
import { Markdown } from './Markdown';
import { REVIEWS, RUN_TAGS, Tag, type Tone } from './PullTags';
import { confirmAction } from './ConfirmHost';
import { formatAgo } from './format';

type Proposal = ReturnType<typeof waitingProposals>[number];

export function BoardView({ project }: { project: ProjectDTO }) {
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const boards = useMemo(() => boardDocs(docs, conversations, project.id), [docs, conversations, project.id]);
  const [shown, setShown] = useState<BoardColumn>('roadmap');
  const [editingIn, setEditingIn] = useState<BoardColumn | null>(null);
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const agent = ownAgents(users, meId).find((a) => project.memberIds.includes(a.id));
  const linked = useLinkedRepos(agent ? [project.id] : [])[project.id];
  const repos = (linked?.configured ? linked.repos : agent?.agentRepos.map((s) => s.repo)) ?? [];
  const repo = repos[0];
  const unlinked = linked?.configured && repos.length === 0 ? { owner: project.ownerId === meId } : undefined;
  const seat = agent && seatFor(agent, repo ?? '');
  const check =
    linked && seat && ready(seat)
      ? async (id: string) =>
          actions.setAgentsOpen(
            true,
            await askAgent(
              seat.agent.id,
              project.id,
              repo,
              `Check ${id} as it is on the board now, against the other cards, the decisions, the code and the open pull requests. Then draft a change to ${id} with replaces: its text as it is, or what your check calls for.`,
            ),
          )
      : undefined;
  const askers = linked
    ? ownAgents(users, meId)
        .filter((a) => project.memberIds.includes(a.id))
        .flatMap((a) => {
          const s = seatFor(a, repo ?? '');
          return s && ready(s) ? [{ seat: s, repo }] : [];
        })
    : [];
  const noChecker =
    askers.length || (agent && !linked)
      ? undefined
      : !ownAgents(users, meId).length
        ? NO_AGENT
        : !agent
          ? 'Your agent is not in this team. Add it under the team’s people.'
          : agent.lastSeen === null
            ? STARTING
            : blockedBy(seat);
  const { threads } = useAgentThreads();
  const proposals = project.ownerId === meId ? waitingProposals(threads, project.id) : [];
  const [layout, setLayout] = useState<Layout>('board');
  const me = useAppState((s) => s.me);
  const people = project.memberIds.flatMap((id) => {
    const user = id === meId ? me : users[id];
    return user && user.agentOwner === null ? [{ name: user.displayName, seed: id }] : [];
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
            proposals={proposals.filter((p) => columnOf(p.draft.kind) === column)}
            check={check}
            unlinked={unlinked}
            askers={askers}
            noChecker={noChecker}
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
const RUN_STATES: Record<CardRun['state'], [Tone, string]> = {
  ...RUN_TAGS,
  sending: ['muted', 'Sending…'],
  waiting: ['muted', 'Waiting for the agent'],
  unanswered: ['warn', 'No answer'],
  cancelled: ['muted', 'Cancelled'],
};
type Layout = 'board' | 'list';
type Sort = 'newest' | 'oldest' | 'owner' | 'id';
type Show = 'all' | 'mine' | 'none';
const SORTS: Array<[Sort, string]> = [
  ['newest', 'Newest'],
  ['oldest', 'Oldest'],
  ['owner', 'Owner'],
  ['id', 'Id'],
];
const SHOWS: Array<[Show, string]> = [
  ['all', 'All cards'],
  ['mine', 'Mine'],
  ['none', 'No owner'],
];
type LaneSpec = { group: number; name: string; tab?: string; kind: LaneKind; starts?: true };
const LANES: Record<BoardColumn, { lanes: LaneSpec[]; finished: LaneSpec }> = {
  roadmap: {
    lanes: [
      { group: 3, name: 'Inbox', kind: 'idea', starts: true },
      { group: 0, name: 'Ready', kind: 'ready' },
      { group: 1, name: 'Running', kind: 'running' },
      { group: 2, name: 'In review', tab: 'Review', kind: 'review' },
    ],
    finished: { group: 4, name: 'Done', kind: 'done' },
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
const ROADMAP_KINDS: Record<string, LaneKind> = { open: 'idea', ready: 'ready', running: 'running', review: 'review', done: 'done' };
const kindOf = (column: BoardColumn, status: string): LaneKind =>
  column === 'decisions'
    ? [...LANES.decisions.lanes, LANES.decisions.finished].find((l) => l.group === groupOf(column, status))!.kind
    : status.startsWith('Dropped')
      ? 'dropped'
      : ROADMAP_KINDS[laneOf(status)]!;
const excerpt = (body: string) =>
  body
    .split('\n')
    .filter((line) => line.trim() && !/^\s*(After|Checked|Session|Review):/.test(line))
    .map((line) => line.replace(/^\s*([-+*]|\d+\.)\s+/, '').replace(/[*_`#>]/g, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
function pullOf(column: BoardColumn, card: Card, cardRun?: CardRun): PullMark | undefined {
  if (column !== 'roadmap') return undefined;
  const named = /^(?:Running:|In review:|Done in|Fixed in|Open: reverted by)\s*([\w.-]+\/[\w.-]+)?#(\d+)/.exec(card.status);
  const repo = named ? named[1] : cardRun?.pull?.repo;
  const number = named ? Number(named[2]) : cardRun?.pull?.number;
  if (!number) return undefined;
  const lane = laneOf(card.status);
  return {
    number,
    repo,
    state: lane === 'done' || card.status.startsWith('Open: reverted') ? 'merged' : lane === 'review' ? 'review' : 'draft',
    href: repo ? `https://github.com/${repo}/pull/${number}` : undefined,
  };
}
const clearCheck = (card: Card) => !!card.kind && !card.failed && !!card.check?.holds && card.check.verdict === 'clear';
const checkedAgo = (day: string) => (day === dateOf(new Date()) ? 'today' : formatAgo(new Date(`${day}T00:00`).getTime()));
const MOVES: Array<[keyof typeof MOVE_FROM, string]> = [
  ['ask', 'Ask owner to mark ready'],
  ['ready', 'Mark ready'],
  ['review', 'Send to review'],
  ['again', 'Run again'],
  ['close', 'Close'],
];
const NEXT: Partial<Record<Lane, Array<keyof typeof MOVE_FROM>>> = { open: ['ready', 'ask'], running: ['review'], review: ['close', 'again'] };
const HINTS: Partial<Record<keyof typeof MOVE_FROM | 'run', string>> = {
  ready: 'Ready cards can be run by an agent.',
  ask: 'Sends its owner a message asking them to mark it ready.',
  review: 'Moves it to In review.',
  again: 'Runs it again with the accepted changes.',
  close: 'Marks it done.',
  run: 'Shows you the brief, then your agent works on the card and opens a pull request.',
};
const CHOICES: Array<[Choice, (waits: string) => string, (waits: string) => string]> = [
  ['wait', (w) => `Wait for ${w}`, (w) => `The run goes on once ${w}'s draft no longer holds the files`],
  ['stack', (w) => `Stack on ${w}`, (w) => `The run goes on now, on ${w}'s branch`],
  ['fold', (w) => `Fold into ${w}`, (w) => `The run ends and its draft closes; its work goes into ${w}`],
];

function BoardColumnView({
  column,
  switcher,
  layout,
  onLayout,
  people,
  projectId,
  doc,
  proposals,
  check,
  unlinked,
  askers,
  noChecker,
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
  proposals: Proposal[];
  check?: (id: string) => Promise<void>;
  unlinked?: { owner: boolean };
  askers: Asker[];
  noChecker?: string;
  elsewhere?: string;
  onEditing: (on: boolean) => void;
  onPeek: () => void;
}) {
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const me = useAppState((s) => s.me);
  const meName = me?.displayName ?? '';
  const memberIds = useAppState((s) => s.projects[projectId]?.memberIds ?? NO_MEMBERS);
  const choices = useMemo(
    () =>
      memberIds
        .map((id) => users[id])
        .filter((u): u is UserDTO => !!u && u.agentOwner === meId)
        .flatMap((agent): Array<{ agent: UserDTO; repo?: string; online: boolean; lastSeen: number | null }> =>
          agent.agentRepos.length
            ? agent.agentRepos.map((seat) => ({ agent, ...seat }))
            : [{ agent, online: agent.online, lastSeen: agent.lastSeen }],
        ),
    [memberIds, users, meId],
  );
  const [sections, setSections] = useState<DocSection[]>([]);
  const usernames = useMemo(() => usernamesOf(memberIds, users, me), [memberIds, users, me]);
  const cards = useMemo(() => cardsOf(sections, memberIds, usernames), [sections, memberIds, usernames]);
  const oneOwner = new Set(cards.map((c) => c.owner)).size < 2;
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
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
  const [session, setSession] = useState<string | null>(null);
  const editorOpen = editing !== null || adding !== null;
  const empty = !doc && !proposals.length && !editorOpen;
  const held = empty && !!noChecker;
  const [history, setHistory] = useState(false);
  const [asking, setAsking] = useState('');
  const [changes, setChanges] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [addingAll, setAddingAll] = useState(false);
  const pending = useAppState((s) => s.pending);
  const messages = useAppState((s) => s.messages);
  const { chats, threads } = useAgentThreads();
  const newCard = useAppState((s) => s.newCard);
  useEffect(() => {
    if (!newCard || newCard.projectId !== projectId || columnOf(newCard.kind) !== column || editing || adding) return;
    actions.openNewCard(null);
    setAdding({ kind: newCard.kind });
    setSession(newCard.session);
    onEditing(true);
  }, [newCard]);
  const sessionThread = session ? threads.find((t) => t.root === session) : undefined;
  const agentMessages = useMemo(() => inOrder(chats.flatMap((c) => messages[c.id] ?? [])), [chats, messages]);
  const runs = doc && meId && column === 'roadmap' ? cardRuns(agentMessages, meId, doc.id, pending, Date.now()) : null;
  const needs = runs ? needsYou(cards, meId!, runs, threads) : [];
  const canRun = column === 'roadmap' && !!doc && choices.length > 0;

  useEffect(() => {
    if (!doc) return;
    let live = true;
    (column === 'roadmap' ? loadCards : loadSections)(doc).then(
      (loaded) => live && setSections(loaded),
      (err: Error) => live && setError(err.message),
    );
    markSeen(doc);
    return () => {
      live = false;
    };
  }, [doc?.id, doc?.version]);

  const nameOf = (id: number) => (id === meId ? 'You' : senderName(users, id));
  const lockOf = (section: string) => doc?.locks.find((l) => l.section === section && l.userId !== meId);
  const same = useMemo(() => duplicates(cards), [cards]);
  const laneView = (spec: LaneSpec) => {
    const { sort, show } = views[spec.group] ?? { sort: 'newest', show: 'all' };
    const ownerName = (c: Card) => (c.owner === undefined ? '\uffff' : senderName(users, c.owner));
    const order: Record<Sort, (a: Card, b: Card) => number> = {
      newest: (a, b) => (b.number ?? -1) - (a.number ?? -1),
      oldest: (a, b) => (a.number ?? -1) - (b.number ?? -1),
      owner: (a, b) => ownerName(a).localeCompare(ownerName(b)) || (b.number ?? -1) - (a.number ?? -1),
      id: (a, b) => a.cardId.localeCompare(b.cardId, undefined, { numeric: true }),
    };
    return {
      ...spec,
      sort,
      show,
      cards: cards
        .filter((c) => groupOf(column, c.status) === spec.group)
        .filter((c) => show === 'all' || (show === 'mine' ? c.owner === meId : c.owner === undefined))
        .sort(order[sort]),
      drafts: proposals.filter((p) => draftGroup(p.draft, cards) === spec.group),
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
  const peekRun = peek && runs?.get(peek.id);
  const runThread = threadOf(peekRun, threads);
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
  const addedAs = Object.values(threads.find((t) => t.root === proposal?.thread.root)?.added ?? {})[0];
  useEffect(() => {
    const card = addedAs && cards.find((c) => c.cardId === addedAs);
    if (card) openCard(card.id);
  }, [addedAs, cards]);
  const canDelete = (card: Card) => card.owner === undefined || card.owner === meId;
  const whom = (id: number) => (id === meId ? 'you' : senderName(users, id));
  const personOf = (id: number) => ({ name: id === meId ? meName : senderName(users, id), seed: id });
  const avatarOf = (id: number, size: number) => <Face person={personOf(id)} size={size} />;
  const titleOf = (card: Card) => (card.failed ? 'This card could not be decrypted.' : card.title || 'Untitled');

  function openCard(id: string | null) {
    if (editing) {
      setEditing(null);
      onEditing(false);
    }
    actions.setBoardCard(id);
    setError('');
    setProposal(null);
    setChanges(null);
    setAsking('');
    setHistory(false);
  }

  function run(work: Promise<unknown>) {
    setError('');
    work.catch((err: Error) => setError(err.message));
  }

  async function edit(target: ChatDoc, id: string, saved: string, pos: number) {
    onEditing(true);
    try {
      const begun = await beginEditing(target, id, saved, pos, false, () => store.get().boardOpen === projectId && store.get().boardCard === id);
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
    setSession(null);
    onEditing(false);
  }

  async function add(kind: CardKind, title: string, body: string, from?: Drafted) {
    const target = doc ?? (await createBoard(projectId, column));
    const id = newSectionId();
    const read = from && from.draft.title.trim() === title && from.draft.body.trim() === body;
    const text = from ? withSession(read ? withChecked(title, body, from.draft) : body, from.thread.root) : body;
    const { id: cardId } = await addCard(target, id, kind, (cardId) => cardText(cardId, title, NEW_STATUS[kind], text));
    if (from) await noteAdded(from.thread.conversationId, from.thread.root, from.message.clientId!, cardId);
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

  async function choose(card: Card, waits: string, choice: Choice) {
    if (
      choice === 'fold' &&
      !(await confirmAction({
        title: `Fold ${card.cardId} into ${waits}?`,
        body: `The run of ${card.cardId} ends and its draft closes. Its branch stays, and its work goes into ${waits}.`,
        confirmLabel: 'Fold',
      }))
    )
      return;
    await rewriteCard(doc!, card.id, (now) => withChoice(now.text, waits, choice));
    void syncNow();
  }

  async function move(card: Card, kind: Move) {
    await rewriteCard(doc!, card.id, (now) => moved(now, kind, me!));
  }

  async function ask(card: Card, to: number, kind: Move, note: CardNoteDTO['kind'], text: string) {
    const chat = to === meId ? null : await startDirectChat(to);
    if ((await rewriteCard(doc!, card.id, (now) => moved(now, kind, me!))) && chat !== null)
      await sendCardNote(chat, { kind: note, card: card.cardId, docId: doc!.id, section: card.id }, text);
  }

  async function again(card: Card, draft?: ChatMessage) {
    let notes = '';
    const wrote = await rewriteCard(doc!, card.id, (now) => {
      notes = now.reviews.flatMap((r) => (r.answer === 'accepted' ? [r.note] : [])).join('\n');
      const text = moved(now, 'again', me!);
      return text && draft ? withStatus(text, workingStatus(meName)) : text;
    });
    if (wrote && draft) await askFix(draft.conversationId, draft.id, notes);
  }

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

  function openProposal(p: Proposal) {
    openCard(null);
    setProposal(p);
  }

  async function addAll() {
    setAddingAll(true);
    try {
      const target = doc ?? (await createBoard(projectId, column));
      await addDrafts(target, [...proposals].reverse(), (p, id) => noteAdded(p.thread.conversationId, p.thread.root, p.message.clientId!, id));
      void syncNow();
    } finally {
      setAddingAll(false);
    }
  }

  const proposalTag = (p: Proposal) => (p.draft.replaces ? `Proposed change to ${p.draft.replaces.card}` : `Proposed ${KIND_NAMES[p.draft.kind]}`);
  const draftView = (p: Proposal) => (
    <ProposalFace key={p.thread.root} title={p.draft.title} tag={proposalTag(p)} repo={short(p.thread.repo)} onOpen={() => openProposal(p)} />
  );
  const draftRow = (p: Proposal) => (
    <CardRow
      key={p.thread.root}
      title={p.draft.title}
      id={short(p.thread.repo)}
      chips={[{ tone: 'muted', label: proposalTag(p) }]}
      onOpen={() => openProposal(p)}
    />
  );

  const kinds: CardKind[] = column === 'decisions' ? ['D'] : ['R', 'K'];
  const edited = editing && cards.find((c) => c.id === editing.section.id);

  const factsOf = (card: Card): Array<[string, ReactNode]> => {
    const lock = lockOf(card.id);
    const cardRun = runs?.get(card.id);
    const need = needs.find((n) => n.card === card)?.need;
    const pull = pullOf(column, card, cardRun);
    const person = (id: number) => (
      <>
        {avatarOf(id, 20)} {nameOf(id)}
      </>
    );
    const inReview = column === 'roadmap' && laneOf(card.status) === 'review';
    const askable =
      inReview && me && !lock
        ? Object.keys(usernames)
            .map(Number)
            .filter((id) => !card.reviews.some((r) => r.who === id))
        : [];
    return [
      [
        'Status',
        <>
          <LaneIcon kind={kindOf(column, card.status)} />
          {/* The lane's name; who runs it and its pull request have rows of their own. */}
          {card.status.startsWith('Dropped') ? card.status : [...LANES[column].lanes, LANES[column].finished].find((l) => l.group === groupOf(column, card.status))!.name}
          {card.waits ? (
            <StateChip chip={{ tone: 'muted', label: waitingFace(card.waits) }} />
          ) : (
            card.status.startsWith(WAITING) && <StateChip chip={{ tone: 'muted', label: WAITING }} />
          )}
          {/* A run says where it stands on its own line. */}
          {need && !cardRun && <StateChip chip={{ tone: 'warn', label: NEEDS[need] }} />}
        </>,
      ],
      ['Owner', card.owner !== undefined && person(card.owner)],
      ['Set by', card.setBy !== undefined && card.setBy !== card.owner && laneOf(card.status) !== 'open' && person(card.setBy)],
      ['Run', cardRun && <StateChip chip={need === 'asking' ? { tone: 'warn', label: NEEDS.asking } : { tone: RUN_STATES[cardRun.state][0], label: RUN_STATES[cardRun.state][1] }} />],
      ['Runs it', cardRun ? [...new Set([nameOf(cardRun.runtime), cardRun.harness])].filter(Boolean).join(' · ') : !pull && runnerOf(card.status)],
      ['Repository', cardRun?.repo],
      [
        'Pull request',
        pull && (
          <>
            <PullNumber pull={pull} title={titleOf(card)} />
            {pull.repo && (
              <button type="button" className="board-small-button" onClick={() => actions.setGithubOpen(projectId, { repo: pull.repo!, number: pull.number })}>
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
                  run(ask(card, id, { request: { id, username: usernames[id]! } }, 'review', `Asks you to review ${card.cardId}: ${card.title}`));
                }}
              >
                Ask
              </button>
            )}
          </>
        ),
      ],
      [
        'Check',
        clearCheck(card) && (
          <>
            <span className={styles.ok}>No overlap found</span>
            <span className={styles.muted}>· {checkedAgo(card.check!.day)}</span>
            {check && (
              <button type="button" className="board-small-button" onClick={() => run(check(card.cardId))}>
                Check again
              </button>
            )}
            {card.check!.detail && <CheckSummary read={card.check!.detail} />}
          </>
        ),
      ],
      ['Editing', lock && nameOf(lock.userId)],
    ];
  };

  const cardView = (card: Card, part: 'face' | 'row' | 'body') => {
    const lock = lockOf(card.id);
    const cardRun = runs?.get(card.id);
    const need = needs.find((n) => n.card === card)?.need;
    const face = column === 'roadmap';
    const canMove = face && me && !lock;
    const inReview = face && laneOf(card.status) === 'review';
    const pick = canMove && (card.owner === undefined || card.owner === me.id) && moved(card, 'pick', me);
    const take = canMove && takeable(card, meName);
    const moves = canMove
      ? MOVES.filter(
          ([kind]) =>
            MOVE_FROM[kind].includes(laneOf(card.status)) &&
            (kind !== 'ask' || (card.owner !== undefined && card.owner !== me.id)) &&
            (kind !== 'ready' || !inReview || card.owner === me.id) &&
            (kind !== 'again' || card.reviews.some((r) => r.answer === 'accepted')),
        )
      : [];
    const offWhy = (kind: (typeof MOVES)[number][0]) =>
      moved(card, kind, me!) !== null
        ? undefined
        : kind === 'ask'
          ? 'You asked already'
          : kind === 'review'
            ? 'An agent or a pull request runs it'
            : card.owner === undefined
              ? 'It has no owner'
              : card.owner !== meId
                ? `Only ${whom(card.owner)} can`
                : kind === 'again'
                  ? 'Answer every requested change first'
                  : openChange(card.reviews)
                    ? 'A requested change is open'
                    : 'It needs an approval';
    const off = new Map<string, string[]>();
    for (const [kind, label] of moves) {
      const why = offWhy(kind);
      if (why) off.set(why, [...(off.get(why) ?? []), label]);
    }
    const waits = face ? waitsOn(card.status) : undefined;
    const chooses =
      !!waits &&
      canMove &&
      (card.owner === me.id || cards.find((c) => cardKey(c.cardId) === waits)?.owner === me.id || (card.owner === undefined && !!cardRun));
    const chosen = waits ? lineChoice(card.text, waits) : undefined;
    const reviewer = canMove && inReview && !!card.kind && card.reviews.some((r) => r.who === me.id);
    if (part !== 'body') {
      const verdict = inReview && (['changes_requested', 'approved', 'review_required'] as const).find((v) => card.reviews.some((r) => r.verdict === v));
      const chips: Chip[] = [
        ...(need ? [{ tone: 'warn' as const, label: NEEDS[need] }] : cardRun ? [{ tone: RUN_STATES[cardRun.state][0], label: RUN_STATES[cardRun.state][1] }] : []),
        ...(card.waits ? [{ tone: 'muted' as const, label: waitingFace(card.waits) }] : card.status.startsWith(WAITING) ? [{ tone: 'muted' as const, label: WAITING }] : []),
        ...(verdict ? [{ tone: 'muted' as const, label: REVIEWS[verdict][1] }] : []),
        ...(lock ? [{ tone: 'warn' as const, label: `${nameOf(lock.userId)} is editing` }] : []),
      ];
      const props = {
        title: titleOf(card),
        id: card.kind ? card.cardId : undefined,
        owner: !face || oneOwner ? undefined : card.owner !== undefined ? personOf(card.owner) : null,
        chips,
        pull: pullOf(column, card, cardRun),
        action: pick && (
          <button type="button" className="board-small-button" onClick={() => run(move(card, 'pick'))}>
            Pick
          </button>
        ),
        isWaiting: face && !!need,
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
        <CardFace key={card.id} {...props} text={card.failed ? undefined : excerpt(face ? withReviews(card.body, []) : card.body)}>
          {warnings.map((w) => (
            <Banner key={w} status="warning" title={w} />
          ))}
        </CardFace>
      );
    }
    const request = cardRun && agentMessages.find((m) => m.id === cardRun.request);
    const lane = laneOf(card.status);
    const runnable = face && !!card.kind && !card.failed && lane !== 'review' && lane !== 'done' && !(cardRun && GOING.has(cardRun.state));
    const next =
      lane === 'ready' && runnable
        ? 'run'
        : (NEXT[lane]?.find((kind) => moves.some(([m]) => m === kind) && !offWhy(kind)) ?? (runnable && startable(card, meName) ? 'run' : undefined));
    const runButton = runnable && (
      <button
        type="button"
        className={`btn ${next === 'run' ? 'btn-primary' : 'btn-secondary'} sm`}
        onClick={canRun ? () => actions.openBrief({ projectId, docId: doc!.id, section: card.id }) : () => actions.setAgentsOpen(true)}
      >
        {canRun ? 'Run with your agent' : 'Connect agent'}
      </button>
    );
    const act = (kind: (typeof MOVES)[number][0]) =>
      kind === 'ask'
        ? ask(card, card.owner!, 'ask', 'ready', `Asks you to mark ${card.cardId} ready: ${card.title}`)
        : kind === 'again'
          ? again(
              card,
              cardRun?.state === 'done' && cardRun.pull && runnerOf(card.status) === `${cardRun.pull.repo}#${cardRun.pull.number}` ? request : undefined,
            )
          : move(card, kind);
    const verdict = !card.check
      ? 'Not checked yet'
      : !card.check.holds
        ? 'Changed since its check'
        : checkChip(card)?.label;
    const ago = card.check && checkedAgo(card.check.day);
    const others = moves.filter(([kind]) => kind !== next && !offWhy(kind));
    const shown = (face ? withReviews(card.body, []) : card.body).replace(card.check ? CHECKED : '', '').trim();
    return (
      <div className="board-card-body">
        {card.refused && (
          <Banner
            status="warning"
            title={`${nameOf(card.refused.by)} ${card.refused.status === null ? 'deleted this card' : `set “${card.refused.status}”`}. Only ${whom(card.owner!)}, who opened it, can do that.`}
          />
        )}
        {(moves.length > 0 || take || runnable) && (
          <div className={styles.next}>
            {next && (
              <>
                {next === 'run' ? (
                  runButton
                ) : (
                  <button type="button" className="btn btn-primary sm" onClick={() => run(act(next))}>
                    {MOVES.find(([kind]) => kind === next)![1]}
                  </button>
                )}
                <span className={styles.hint}>{next === 'run' && !canRun ? 'Connect a coding agent to run cards.' : HINTS[next]}</span>
              </>
            )}
            {take && (
              <button
                type="button"
                className="btn btn-secondary sm"
                title="Become its owner, who marks it ready and closes it"
                onClick={() => run(takeCard(doc!, card.id))}
              >
                Take
              </button>
            )}
            {next !== 'run' && offersRun(card) && runButton}
            {!next && off.size > 0 && (
              <span className="board-why">
                {[...off].map(([why, labels]) => `${labels.join(', ')}: ${why}.`).join(' ')}
              </span>
            )}
            {others.length > 0 && (
              <Menu placement="below" renderTrigger={(trigger) => <IconButton {...trigger} variant="ghost" size="sm" label="More moves" icon={<DotsIcon />} />}>
                {others.map(([kind, label]) => (
                  <MenuItem key={kind} label={label} onClick={() => run(act(kind))} />
                ))}
              </Menu>
            )}
          </div>
        )}
        {chooses && waits && (
          <p className="board-card-run">
            {CHOICES.map(([choice, label, tip]) => (
              <button
                key={choice}
                type="button"
                className="btn btn-secondary sm"
                disabled={chosen === choice}
                title={chosen === choice ? 'Chosen' : tip(waits)}
                onClick={() => run(choose(card, waits, choice))}
              >
                {label(waits)}
              </button>
            ))}
          </p>
        )}
        {card.reviews.map((r) => (
          <p key={r.who} className="board-card-run">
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
          <p className="board-card-run">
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
                {/* It appears inside the open peek, so React's autoFocus works here. */}
                <input
                  className={`field-input ${styles.changes}`}
                  aria-label="What to change"
                  value={changes}
                  maxLength={200}
                  onChange={(e) => setChanges(e.target.value)}
                  placeholder="What to change, in one line"
                  autoFocus
                />
                <button
                  type="button"
                  className="btn btn-secondary sm"
                  disabled={!changes.trim()}
                  onClick={() => run(move(card, { changes }).then(() => setChanges(null)))}
                >
                  Send
                </button>
                <button type="button" className="btn btn-secondary sm" onClick={() => setChanges(null)}>
                  Cancel
                </button>
              </>
            )}
          </p>
        )}
        {/* A card drafted in a session names it; only its owner has the session, in their pane (R-071). */}
        {threads.some((t) => t.root === sessionOf(card.body)) && (
          <p className="board-card-run">
            <span>Drafted in a session with your agent.</span>
            <button type="button" className="btn btn-ghost" onClick={() => actions.setAgentsOpen(true, sessionOf(card.body)!)}>
              Open the session
            </button>
          </p>
        )}
        {!!card.kind && !card.failed && (check || card.check) && !clearCheck(card) && (
          <section className={styles.check} aria-label="The agent’s check">
            <p className={styles.verdict}>
              <strong className={card.check?.holds ? styles.warn : undefined}>{verdict}</strong>
              {ago && <span className={styles.muted}>Checked {ago}</span>}
              {check && (
                <button type="button" className="btn btn-secondary sm" onClick={() => run(check(card.cardId))}>
                  {card.check ? 'Check again' : 'Check'}
                </button>
              )}
            </p>
            {!card.check && <p className={styles.muted}>Your agent checks it against the board, the code and the open pull requests.</p>}
            {check && unlinked && (
              <p className={styles.muted}>
                This team links no repository, so a check reads the board alone.{' '}
                {unlinked.owner ? (
                  <button type="button" className="btn btn-ghost sm" onClick={() => actions.setReposFor(projectId)}>
                    Link a repository
                  </button>
                ) : (
                  'Ask the project’s owner to link one.'
                )}
              </p>
            )}
            {card.check?.detail && <CheckSummary read={card.check.detail} />}
          </section>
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
    if (!lane.starts || editorOpen || elsewhere || held) return undefined;
    return kinds.map((kind) => ({ label: `New ${KIND_NAMES[kind]}`, onSelect: () => startAdding(kind) }));
  };
  const menuOf = (lane: LaneView): MenuEntry[] => [
    { heading: 'Sort by' },
    ...SORTS.filter(([sort]) => column === 'roadmap' || sort !== 'owner').map(([sort, label]) => ({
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
  const count = (lane: LaneView) => lane.cards.length + lane.drafts.length;
  const laneCards = (lane: LaneView, part: 'face' | 'row') => {
    const few = lane === done && !allFinished ? lane.cards.slice(0, FINISHED_FEW) : lane.cards;
    return (
      <>
        {lane.drafts.map((p) => (part === 'face' ? draftView(p) : draftRow(p)))}
        {few.map((card) => cardView(card, part))}
        {count(lane) === 0 && <p className="board-empty">No cards</p>}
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
        {proposals.map(draftRow)}
        {[...cards]
          .sort((a, b) => (b.number ?? -1) - (a.number ?? -1))
          .map((card) => (
            <button key={card.id} type="button" className="board-decision" aria-haspopup="dialog" onClick={() => openCard(card.id)}>
              <span className="board-decision-id">{card.cardId || 'D'}</span>
              <span className="board-decision-text">
                <strong>{titleOf(card)}</strong>
                {!card.failed && <small>{excerpt(card.body)}</small>}
              </span>
              <span className="board-decision-status">{decisionName(card)}</span>
            </button>
          ))}
      </div>
    </div>
  );
  const newDecision = column === 'decisions' && !editorOpen && !elsewhere && !held && (
    <button type="button" className="board-quiet-button" onClick={() => startAdding('D')}>
      <PlusIcon width={16} height={16} />
      New decision
    </button>
  );
  const roadmapOnly = column === 'roadmap';

  return (
    <div className={`board-column board-${column}`}>
      {phone ? (
        <>
          <header className="board-head">
            {back}
            <h1 className="board-title">Board</h1>
            {roadmapOnly && layout === 'board' && (
              <>
                {/* The lanes are tabs here, with no heads, so the shown lane's + sits in the header. */}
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
                count={count(lane)}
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
      {/* An open card shows its own error, over the board's. */}
      {error && !(peek || editsPeek) && <Banner status="error" title={error} onDismiss={() => setError('')} />}
      {proposals.length > 1 && (
        <Banner
          status="info"
          title={`${proposals.length} proposals wait for you`}
          description="Open one to read it, or add them all to the board."
          endContent={
            <button type="button" className="btn btn-secondary sm" disabled={addingAll || editorOpen} aria-busy={addingAll} onClick={() => run(addAll())}>
              Add all {proposals.length}
            </button>
          }
        />
      )}
      {/* An empty board shows one way in, the new card buttons of the lane a card starts in, instead of a row of empty lanes. */}
      {empty ? (
        <div className={styles.empty}>
          <h2 className={styles.emptyTitle}>{column === 'decisions' ? 'No decisions yet' : 'No tasks or bugs yet'}</h2>
          <p className={styles.note}>
            {noChecker
              ? needsCheck(column === 'decisions' ? 'A decision' : 'A card', noChecker)
              : column === 'decisions'
                ? 'Write down what the team decided and why, so nobody has to ask again.'
                : 'Add the first card. Everyone in the team sees it here and can pick it up.'}
          </p>
          <div className={styles.emptyActions}>
            {noChecker === NO_AGENT && <ConnectAgent onClick={() => actions.setAgentsOpen(true)} />}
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
          {/* A folded lane keeps its head here, without its rows. */}
          {[...lanes, ...(finished ? [done] : [])].map((lane) => (
            <BoardGroup key={lane.group} name={lane.name} kind={lane.kind} count={count(lane)} add={addOf(lane)}>
              {!folded.includes(lane.group) && laneCards(lane, 'row')}
            </BoardGroup>
          ))}
        </div>
      ) : phone ? (
        <>
          <nav className="board-tabs" aria-label="Lanes">
            {shownLanes.map((lane) => (
              <button key={lane.group} type="button" aria-pressed={lane === tabbed} onClick={() => setTab(lane.group)}>
                {lane.tab ?? lane.name}
                <small>{count(lane)}</small>
              </button>
            ))}
          </nav>
          <div className="board-lane-cards is-alone">{laneCards(tabbed, 'face')}</div>
          {sheet && <BoardMenu label={`More for ${tabbed.name}`} entries={menuOf(tabbed)} onClose={() => setSheet(false)} />}
        </>
      ) : (
        <BoardLanes>
          {shownLanes.map((lane) => (
            <BoardLane
              key={lane.group}
              name={lane.name}
              kind={lane.kind}
              count={count(lane)}
              add={lane === done ? undefined : addOf(lane)}
              menu={lane === done ? undefined : menuOf(lane)}
              onHide={lane === done ? () => setFinished(false) : undefined}
            >
              {laneCards(lane, 'face')}
            </BoardLane>
          ))}
        </BoardLanes>
      )}
      {adding && (
        <NewCardForm
          kind={adding.kind}
          projectId={projectId}
          askers={askers}
          noChecker={noChecker}
          thread={sessionThread}
          onSession={setSession}
          onDone={(title, body, from) => add(adding.kind, title, body, from)}
          onCancel={closeForm}
        />
      )}
      {proposal && (
        <CardPeek
          title={proposal.draft.title}
          onClose={() => setProposal(null)}
          isEditing={false}
          editOff="Add it to the board to edit it"
        >
          <AgentDraft
            message={proposal.message}
            draft={proposal.draft}
            thread={threads.find((t) => t.root === proposal.thread.root) ?? proposal.thread}
            agentId={proposal.message.senderId!}
          />
        </CardPeek>
      )}
      {(peek || editsPeek) && (
        <CardPeek
          title={peek ? titleOf(peek) : 'New card'}
          id={page?.cardId || undefined}
          tools={page && [{ label: 'History', icon: <HistoryIcon width={18} height={18} />, onClick: () => setHistory(true) }]}
          onDelete={page && canDelete(page) && !editorOpen && !lockOf(page.id) ? () => run(remove(page)) : undefined}
          facts={page && factsOf(page)}
          onClose={() => openCard(null)}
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
          run={
            runThread && (
              <RunAgent.Provider value={nameOf(peekRun!.runtime)}>
                <AgentThread
                  key={runThread.root}
                  thread={runThread}
                  seat={users[peekRun!.runtime] && seatFor(users[peekRun!.runtime]!, runThread.repo)}
                  agentId={peekRun!.runtime}
                  panel
                />
              </RunAgent.Provider>
            )
          }
        >
          {error && (
            <div className="peek-error">
              <Banner status="error" title={error} onDismiss={() => setError('')} />
            </div>
          )}
          {/* The card being edited shows here, whatever its group, so its editor keeps its text and its lock. */}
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

const NO_AGENT = 'Connect yours in Agents.';
const needsCheck = (what: string, why: string) => `${what} goes on the board once your coding agent has checked it. ${why}`;
const ConnectAgent = ({ onClick }: { onClick: () => void }) => (
  <button type="button" className="btn btn-primary" onClick={onClick}>
    Connect agent
  </button>
);

type Asker = { seat: Seat; repo?: string };
type Drafted = { message: ChatMessage; draft: CardDraftDTO; thread: Thread };

function NewCardForm({
  kind,
  projectId,
  askers,
  noChecker,
  thread,
  onSession,
  onDone,
  onCancel,
}: {
  kind: CardKind;
  projectId: number;
  askers: Asker[];
  noChecker?: string;
  thread?: Thread;
  onSession: (root: string) => void;
  onDone: (title: string, body: string, from?: Drafted) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const message = thread?.messages.findLast(
    (m) => m.prompt?.kind === 'answer' && (!m.prompt.card || (m.prompt.card.kind === kind && !m.prompt.card.replaces)),
  );
  const draft = message?.prompt?.kind === 'answer' ? message.prompt.card : undefined;
  const [filled, setFilled] = useState<string>();
  const fields = (t: string, b: string) => `${t.trim()}\n${b.trim()}`;
  const [asked, setAsked] = useState<string>();
  useEffect(() => {
    if (!draft || !message?.clientId || message.clientId === filled) return;
    setTitle(draft.title);
    setBody(draft.body);
    setFilled(message.clientId);
    setAsked(fields(draft.title, draft.body));
  }, [message?.clientId]);
  const [pickedAgent, setPickedAgent] = useState<number>();
  const asker = askers.find((a) => a.seat.agent.id === pickedAgent) ?? askers[0];
  const start = useStartPick(asker?.seat.agent, true);
  const controls = !!asker && takesControls(asker.seat.protocol);
  const modes = !!asker && switchesSetup(asker.seat.protocol);
  async function ask(text: string, choice: SessionChoice = {}) {
    const card = { kind: kind as 'R' | 'K' | 'D', title, body };
    if (!fitsPrompt(text, card)) {
      const tooLong = 'Too long to send to your agent. Shorten the details or what you tell it.';
      setError(tooLong);
      throw new Error(tooLong);
    }
    setError('');
    if (thread) await tellAgent(thread.conversationId, thread.root, 'reply', text, { ...choice, card });
    else
      onSession(
        await askAgent(asker!.seat.agent.id, projectId, asker!.repo, text, {
          own: true,
          card,
          harness: start.harness,
          ...(controls && start.model && { model: start.model }),
          ...(controls && start.effort && { effort: start.effort }),
          ...(modes && { mode: start.mode }),
        }),
      );
    setAsked(fields(title, body));
  }
  const working = thread?.state === 'working' || thread?.state === 'asking';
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
      return false;
    onCancel();
    return true;
  }

  const block = newCardBlock(kind, title, body, draft, !!message);
  const checking = () =>
    ask(
      `Check this card as written, against the other cards, the decisions, the code and the open pull requests. Keep its text unless the check calls for a change.`,
    ).catch(() => undefined);

  async function done() {
    if (!title.trim()) return setNeedTitle(true);
    setBusy(true);
    try {
      await onDone(title.trim(), body.trim() || prompts, draft && thread && message ? { message, draft, thread } : undefined);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <CardPeek
      title={`New ${KIND_NAMES[kind]}`}
      onClose={() => void cancel()}
      isEditing={!preview}
      onEditing={(on) => setPreview(!on)}
      run={
        thread ? (
          <AgentThread key={thread.root} thread={thread} seat={asker?.seat} agentId={asker?.seat.agent.id ?? 0} inForm={ask} filling={draft && message?.clientId} />
        ) : (
          <div className="agents-session">
            <div className="messages">
              <div className={styles.fill}>
                <p className={styles.note}>
                  {asker ? 'Your agent drafts this card from what you tell it.' : noChecker && needsCheck(`This ${KIND_NAMES[kind]}`, noChecker)}
                </p>
                {noChecker === NO_AGENT && <ConnectAgent onClick={() => void cancel().then((gone) => gone && actions.setAgentsOpen(true))} />}
              </div>
              {asker && (
                <footer className="composer">
                  <Box
                    name={`newcard:${projectId}:${kind}`}
                    placeholder="Describe it to your agent, which drafts it here"
                    canSend={!working}
                    onSend={(text) => ask(text)}
                    pill
                    model={controls && start.button && <ModelButton up {...start.button} />}
                  />
                  {/* As the session shows it once it starts: the machine, then the mode. */}
                  <div className="agents-where">
                    <MachinePick agents={askers.map((a) => a.seat.agent)} agent={asker.seat.agent} onPick={setPickedAgent} />
                    {modes && <SetupButton own mode={start.mode} onMode={start.setMode} />}
                  </div>
                </footer>
              )}
            </div>
          </div>
        )
      }
    >
      {/* The dialog's own Escape reaches cancel through onClose. */}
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
            {/* The dialog focuses it on open; autoFocus does when Edit brings it back from the preview. */}
            <Field
              label="Title"
              value={title}
              onChange={(v) => {
                setTitle(v);
                setNeedTitle(false);
              }}
              description={needTitle ? 'A card needs a title.' : undefined}
              aria-invalid={needTitle}
              autoFocus
              data-autofocus
            />
            <textarea
              className="field-input doc-textarea"
              aria-label="Details"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={Math.max(6, body.split('\n').length + 1)}
              maxLength={LIMITS.docSectionLength}
              placeholder={prompts}
            />
          </>
        )}
        {draft && fields(draft.title, draft.body) === fields(title, body) && <CheckSummary verdict={draft.verdict} read={draft.checked} />}
        {block && (
          <Banner
            status="info"
            title={`A check comes first. ${block.startsWith('No agent’s check') ? 'Done is available once your agent has checked this card as written and found it clear.' : block}`}
          />
        )}
        {/* Nothing is blocked: the user weighs what the check found, a conflict as a warning (R-041). */}
        {draft?.related?.map((r) => (
          <Banner
            key={r.id}
            status={r.kind === 'conflict' ? 'warning' : 'info'}
            title={`${relatedWords(r.kind, r.id)} ${r.id}${r.why ? `: ${r.why}` : ''}`}
          />
        ))}
        <div className="doc-editor-actions">
          <span className={`doc-editor-status ${styles.muted}`}>{error}</span>
          <button type="button" className="btn btn-secondary" onClick={() => void cancel()}>
            Cancel
          </button>
          {block && asker && (
            <button type="button" className="btn btn-primary" disabled={!title.trim() || working || asked === fields(title, body)} onClick={() => void checking()}>
              Check card
            </button>
          )}
          <button type="button" className={`btn ${block ? 'btn-secondary' : 'btn-primary'}`} disabled={busy || !!block} onClick={() => void done()}>
            Done
          </button>
        </div>
      </div>
    </CardPeek>
  );
}
