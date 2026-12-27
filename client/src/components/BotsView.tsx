import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { randomBytes } from '../../../shared/e2ee';
import { BOT_FACES, BOT_TONES, LIMITS, runsBots, withoutMarks, type BotCardDTO, type BotDTO } from '../../../shared/types';
import { awaySince, blockedBy, ownAgents, useAgentChats } from '../agents';
import { attention } from '../attention';
import { botBoards, botPick, DAY_MS, forBots, useBots, type Bot, type Bots, type Talk } from '../bots';
import { holdReloadWhile } from '../build';
import { discardMessage, loadChat, retryMessage, tellBots } from '../chat';
import { markSeen } from '../docs';
import type { ChatMessage } from '../e2ee/keyring';
import { actions, useAppState, type State } from '../store';
import { Banner } from '../ui/Banner';
import { Field } from '../ui/Field';
import { IconButton } from '../ui/IconButton';
import { JumpToNewest, useFollow } from '../ui/JumpToNewest';
import { SegmentedControl, SegmentedControlItem } from '../ui/SegmentedControl';
import { Select } from '../ui/Select';
import { Switch } from '../ui/Switch';
import { TextArea } from '../ui/TextArea';
import { AgentDialog } from './AgentDialog';
import { Box } from './AgentThread';
import styles from './BotsView.module.css';
import { confirmAction } from './ConfirmHost';
import { dayLabel, formatListTime, formatTime, presenceText, startOfDay } from './format';
import { effortWord, HarnessLogo, ModelButton, modelName, offered, useHarnessPick } from './HarnessPicker';
import { BackIcon, ClockIcon, PanelRightIcon, PlusIcon } from './icons';
import { Markdown } from './Markdown';

const COLORS = ['--accent-soft --accent-strong', '--read-soft --read', '--warn-soft --warn', '--ok-soft --ok', '--bubble-in --text', '--accent --on-accent'];
const EYES = [
  'M14 16v4M26 16v4',
  'M9 18a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0-9 0M22 18a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0-9 0M18 18h4',
  'M12.8 18a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0M24.8 18a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0M11 12.5l5-1.5M24 11l5 1.5',
  'M11 19a3 3 0 0 1 6 0M23 19a3 3 0 0 1 6 0',
  'M12 18h4M24 18h4M11 13h6M23 13h6',
  'M12 16h4v4h-4zM24 16h4v4h-4z',
];
const SHUT = 'M11 18a3 3 0 0 0 6 0M23 18a3 3 0 0 0 6 0';
const MOUTHS = ['M15 26a7 7 0 0 0 10 0', 'M16 28h8', 'M17.8 27.5a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0', 'M14 25.5a6.5 6.5 0 0 0 12 0z', 'M16 28q4-3 8 0', 'M17 27h6'];

const HELLO: Record<BotDTO['tone'], (name: string) => string> = {
  warm: (name) => `Hi, I’m ${name}! Tell me what you’re working on, and I’ll help.`,
  plain: (name) => `I’m ${name}. Write to me when you need something.`,
  strict: (name) => `${name} here. I’ll tell you what’s wrong first, and what’s fine only if you ask.`,
};

function Face({ bot, size = 36, asleep }: { bot: Pick<BotCardDTO, 'face'>; size?: number; asleep?: boolean }) {
  const [back, ink] = COLORS[bot.face]!.split(' ');
  return (
    <svg
      className={styles.face}
      viewBox="0 0 40 40"
      width={size}
      height={size}
      style={{ background: `var(${back})`, color: `var(${ink})` }}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={asleep ? SHUT : EYES[bot.face]} />
      <path d={MOUTHS[bot.face]} />
    </svg>
  );
}

const Pair = ({ pair }: { pair: Talk['pair'] }) => (
  <span className={styles.pair}>
    <Face bot={pair[0]} size={24} />
    <Face bot={pair[1]} size={24} />
  </span>
);

const isLive = (talk: Talk, users: State['users']) => talk.over === undefined && !!users[talk.agent]?.online;

const botsBlocked = (agent: State['users'][number] | undefined) => blockedBy(agent) || (runsBots(agent!.protocol) ? '' : 'Your agent cannot run bots. Update WebChat on that computer, and link Claude Code, Codex or Antigravity in the agent’s settings.');

const NO_BOARDS = 'Your agent is too old to read a board. Update WebChat on that computer.';

const useBlocked = (agentId: number) => useAppState((s) => botsBlocked(s.users[agentId]));

export function BotsView() {
  const view = useAppState((s) => s.botView);
  const owned = useAppState((s) => ownAgents(s.users, s.me?.id).length > 0);
  const [now, setNow] = useState(Date.now);
  const [connecting, setConnecting] = useState(false);
  const bots = useBots(now);
  const ids = useAgentChats().map((c) => c.id).join();

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    for (const id of ids.split(',').filter(Boolean)) void loadChat(Number(id));
  }, [ids]);

  const edited = bots.bots.find((b) => view === `edit-${b.id}`);
  const talk = bots.talks.find((t) => view === `talk-${t.id}`);
  const bot = bots.bots.find((b) => b.id === view);
  const canAdd = bots.agents.length > 0;
  const none = bots.bots.length === 0;

  return (
    <section className={`chat agents-window${view === null && !none ? '' : ' is-main'}`}>
      <Side bots={bots} view={view} canAdd={canAdd} />
      <div className="agents-main">
        {!canAdd && bots.bots.length === 0 ? (
          <>
            <Head title="Bots" />
            <Empty title="A bot runs on your computer" text={owned ? 'Your agent cannot run bots yet. It needs the newest webchat-agent, with Claude Code, Codex or Antigravity linked in its settings.' : 'Connect the agent on your computer first. It keeps your bots awake while you are away.'}>
              {!owned && <button type="button" className="btn btn-primary" onClick={() => setConnecting(true)}>Connect your agent</button>}
            </Empty>
          </>
        ) : edited || (view === 'new' && canAdd) ? (
          <BotForm key={edited?.id ?? 'new'} bots={bots} bot={edited} />
        ) : talk ? (
          <TalkView key={talk.id} talk={talk} />
        ) : bot ? (
          <BotChat key={bot.id} bot={bot} bots={bots} />
        ) : (
          <Day bots={bots} now={now} />
        )}
      </div>
      {connecting && <AgentDialog onClose={() => setConnecting(false)} />}
    </section>
  );
}

function Head({ title, note, mark, children }: { title: string; note?: string; mark?: ReactNode; children?: ReactNode }) {
  const inside = useAppState((s) => s.botView !== null);
  return (
    <header className={`agents-head ${styles.head}`}>
      {inside && (
        <span className="agents-back">
          <IconButton variant="ghost" label="Back to the list" icon={<BackIcon />} onClick={() => actions.openBots(null)} />
        </span>
      )}
      {mark}
      <div className={styles.who}>
        <strong>{title}</strong>
        {note && <span>{note}</span>}
      </div>
      {children}
    </header>
  );
}

const Empty = ({ face = 0, title, text, children }: { face?: number; title: string; text: string; children?: ReactNode }) => (
  <div className={styles.empty}>
    <Face bot={{ face }} size={72} />
    <h2>{title}</h2>
    <p>{text}</p>
    {children}
  </div>
);

function Side({ bots, view, canAdd }: { bots: Bots; view: string | null; canAdd: boolean }) {
  const users = useAppState((s) => s.users);
  const full = bots.bots.length >= LIMITS.bots;
  const row = (id: string, content: ReactNode, unread = false) => (
    <button key={id} type="button" className={`side-row ${styles.row} ${view === id ? 'is-active' : ''} ${unread ? 'is-unread' : ''}`} aria-current={view === id || undefined} onClick={() => actions.openBots(id)}>
      {content}
    </button>
  );
  return (
    <aside className="agents-side" aria-label="Bots">
      <header className="agents-side-head">
        <div className="agents-side-title">
          <strong>Bots</strong>
        </div>
        <IconButton variant="ghost" label={full ? `You have ${LIMITS.bots} bots, the most there can be` : 'New bot'} icon={<PlusIcon />} disabled={!canAdd || full} onClick={() => actions.openBots('new')} />
      </header>
      <div className="agents-side-list">
        <button type="button" className={`side-row ${view === null || view === 'day' ? styles.day : ''}`} onClick={() => actions.openBots('day')}>
          <ClockIcon width={18} height={18} />
          <span className="side-label">Last 24 hours</span>
        </button>
        {bots.bots.length > 0 && <Heading text="Your bots" />}
        {bots.bots.map((bot) => {
          const last = bot.messages.findLast((m) => m.bot?.kind !== 'line');
          return row(
            bot.id,
            <>
              <Face bot={bot} asleep={bot.asleep} />
              <Lines title={bot.name} aside={last && formatListTime(last.createdAt)} note={last ? withoutMarks(last.text) : bot.job || 'Ready to start'} unread={bot.unread} />
            </>,
            bot.unread > 0,
          );
        })}
        {bots.talks.length > 0 && <Heading text="Talking to each other" />}
        {bots.talks.slice(0, 8).map((talk) =>
          row(
            `talk-${talk.id}`,
            <>
              <Pair pair={talk.pair} />
              <Lines title={`${talk.pair[0].name} and ${talk.pair[1].name}`} aside={isLive(talk, users) ? <span className={styles.live}>Live</span> : formatListTime(talk.last)} note={talk.title} />
            </>,
          ),
        )}
      </div>
    </aside>
  );
}

const Heading = ({ text }: { text: string }) => (
  <div className="side-heading">
    <h3>{text}</h3>
  </div>
);

const Lines = ({ title, aside, note, unread = 0 }: { title: string; aside?: ReactNode; note: string; unread?: number }) => (
  <span className={styles.lines}>
    <span>
      <span className="side-label">{title}</span>
      <small>{aside}</small>
    </span>
    <span>
      <small className="side-label">{note}</small>
      {unread > 0 && <span className="side-count" aria-label={`${unread} unread`}>{unread}</span>}
    </span>
  </span>
);

function Unsent({ messages }: { messages: ChatMessage[] }) {
  if (!messages.length) return null;
  return (
    <Banner
      status="error"
      title={messages.length === 1 ? 'One message to your bots was not sent.' : `${messages.length} messages to your bots were not sent.`}
      endContent={
        <>
          <button type="button" className="btn btn-secondary sm" onClick={() => messages.forEach(retryMessage)}>Try again</button>
          <button type="button" className="btn btn-ghost" onClick={() => messages.forEach(discardMessage)}>Discard</button>
        </>
      }
    />
  );
}

function Day({ bots, now }: { bots: Bots; now: number }) {
  const awake = bots.bots.filter((b) => !b.asleep).length;
  const since = now - DAY_MS;
  const deeds = bots.deeds.filter((d) => d.message.createdAt > since).sort((a, b) => b.message.createdAt - a.message.createdAt).slice(0, 30);
  const byId = new Map<string, BotCardDTO>([...bots.talks.flatMap((t) => t.pair), ...bots.bots].map((b) => [b.id, b]));
  const blocked = useAppState((s) => bots.bots.map((b) => botsBlocked(s.users[b.agent])).find(Boolean));
  return (
    <>
      <Head title="Last 24 hours" note={bots.bots.length && !blocked ? `${awake} awake, ${bots.bots.length - awake} asleep` : undefined} />
      {bots.bots.length === 0 ? (
        bots.loading ? (
          <p className={styles.quiet} role="status">Loading your bots…</p>
        ) : (
          <Empty title="Make your first bot" text="A bot has a name, a job and a manner of its own. It stays awake on your computer, answers you, and writes to you at the time you set.">
            <button type="button" className="btn btn-primary" disabled={!bots.agents.length} onClick={() => actions.openBots('new')}>New bot</button>
          </Empty>
        )
      ) : (
        <div className={styles.scroll}>
          <div className={styles.home}>
            <Unsent messages={bots.unsent} />
            {blocked && <Banner status="warning" title="Your bots are not running" description={blocked} />}
            <Lanes bots={bots} byId={byId} now={now} />
            <section>
              <h2>What they did</h2>
              {deeds.length === 0 && <p className={styles.note}>Nothing yet today.</p>}
              {deeds.map((deed) => (
                <button key={deed.message.id} type="button" className={styles.deed} onClick={() => actions.openBots(deed.talk ? `talk-${deed.talk}` : deed.bot)}>
                  <time>{formatTime(deed.message.createdAt)}</time>
                  {byId.has(deed.bot) && <Face bot={byId.get(deed.bot)!} size={28} />}
                  <span>
                    <strong>{byId.get(deed.bot)?.name ?? 'A bot you removed'}</strong> {withoutMarks(deed.text)}
                  </span>
                </button>
              ))}
            </section>
          </div>
        </div>
      )}
    </>
  );
}

function Lanes({ bots, byId, now }: { bots: Bots; byId: Map<string, BotCardDTO>; now: number }) {
  const since = now - DAY_MS;
  const talks = bots.talks.filter((t) => t.last > since);
  const lanes = [...new Set([...bots.bots.map((b) => b.id), ...talks.flatMap((t) => t.pair.map((b) => b.id))])].map((id) => byId.get(id)!);
  const place = (at: number) => Math.max(0, Math.min(100, 100 - ((now - at) / DAY_MS) * 100));
  const middle = (id: string) => lanes.findIndex((b) => b.id === id) * 46 + 23;
  const busy = bots.bots.flatMap((b) => (b.busySince ? [{ bot: b.id, from: b.busySince, to: now, hot: true }] : []));
  const quarter = new Date(now);
  quarter.setHours(quarter.getHours() - (quarter.getHours() % 6), 0, 0, 0);
  const ticks = [0, 1, 2, 3].map((n) => quarter.getTime() - (n * DAY_MS) / 4).filter((at) => now - at > DAY_MS / 6);
  return (
    <section>
      <h2>Around the clock</h2>
      <p className={styles.note}>Bars are work, and blue lines are talks between two bots. Select a line to read the talk.</p>
      <div className={styles.lanes}>
        {lanes.map((bot) => (
          <div key={bot.id} className={styles.lane}>
            <button type="button" aria-label={bot.name} onClick={() => actions.openBots(bot.id)}>
              <Face bot={bot} size={28} asleep={bots.bots.find((b) => b.id === bot.id)?.asleep} />
              <span className="side-label">{bot.name}</span>
            </button>
          </div>
        ))}
        <div className={styles.track}>
          {[...bots.work, ...busy].flatMap((work, i) =>
            work.to > since && middle(work.bot) > 0
              ? [<span key={i} className={`${styles.work} ${'hot' in work ? styles.hot : ''}`} style={{ right: `${100 - place(work.to)}%`, width: `${place(work.to) - place(work.from)}%`, top: middle(work.bot) - 7 }} />]
              : [],
          )}
          {talks.map((talk) => {
            const [top, bottom] = talk.pair.map((b) => middle(b.id)).sort((a, b) => a - b);
            const label = `${talk.pair[0].name} and ${talk.pair[1].name}: ${talk.title}`;
            return <button key={talk.id} type="button" className={styles.link} style={{ left: `${place(talk.start)}%`, top: top! - 5, height: bottom! - top! + 10 }} aria-label={label} title={label} onClick={() => actions.openBots(`talk-${talk.id}`)} />;
          })}
          {ticks.map((at) => (
            <span key={at} className={styles.tick} style={{ left: `${place(at)}%` }}>{formatTime(at)}</span>
          ))}
          <span className={`${styles.tick} ${styles.now}`}>Now</span>
        </div>
      </div>
    </section>
  );
}

function Thread({ id, messages, tail, row, children }: { id: string; messages: ChatMessage[]; tail: unknown; row: (message: ChatMessage) => ReactNode; children: ReactNode }) {
  const meId = useAppState((s) => s.me?.id);
  const scroller = useRef<HTMLDivElement>(null);
  const { stick, away, jump } = useFollow(scroller, id);
  const [shown, setShown] = useState<number>(LIMITS.pageSize);
  useLayoutEffect(() => {
    if (stick.current || messages.at(-1)?.senderId === meId) scroller.current!.scrollTop = scroller.current!.scrollHeight;
  }, [messages.length, tail]);
  const drawn = messages.slice(-shown);
  return (
    <div className="messages" ref={scroller}>
      {drawn.length < messages.length && (
        <button type="button" className={`btn btn-ghost ${styles.older}`} onClick={() => setShown(shown + LIMITS.pageSize)}>Show earlier messages</button>
      )}
      {drawn.map((message, i) => (
        <div key={message.clientId ?? message.id}>
          {(i === 0 || startOfDay(drawn[i - 1]!.createdAt) !== startOfDay(message.createdAt)) && <div className="day-pill">{dayLabel(message.createdAt)}</div>}
          {row(message)}
        </div>
      ))}
      {children}
      <JumpToNewest shown={away} onJump={jump} />
    </div>
  );
}

function Bubble({ message, bot }: { message: ChatMessage; bot?: BotCardDTO }) {
  const failed = useAppState((s) => s.pending[message.clientId ?? ''] === 'failed');
  return (
    <div className={`${styles.message} ${bot ? '' : styles.mine}`}>
      {bot && <Face bot={bot} size={28} />}
      <div className={styles.bubble}>
        {bot && <strong>{bot.name}</strong>}
        {bot ? <Markdown text={message.text} /> : <span className="bubble-text">{message.text}</span>}
        <span className="bubble-meta">{failed ? 'Not sent' : formatTime(message.createdAt)}</span>
      </div>
    </div>
  );
}

const Typing = ({ bot }: { bot: BotCardDTO }) => (
  <div className={styles.message}>
    <Face bot={bot} size={28} />
    <div className={`${styles.bubble} ${styles.typing}`} role="status" aria-label={`${bot.name} is writing`}>
      <i />
      <i />
      <i />
    </div>
  </div>
);

function stateOf(bot: Bot, bots: Bots, users: State['users']) {
  const talk = bots.talks.find((t) => isLive(t, users) && t.pair.some((b) => b.id === bot.id));
  if (bot.state) return bot.state === 'saving' ? 'Waiting for your agent' : 'Not saved';
  if (botsBlocked(users[bot.agent])) return 'Not running';
  if (bot.asleep) return 'Asleep';
  if (bot.busySince) return 'Writing…';
  if (talk) return `Talking with ${talk.pair.find((b) => b.id !== bot.id)!.name}`;
  return 'Awake';
}

const wideQuery = matchMedia('(min-width: 1100px)');

function BotChat({ bot, bots }: { bot: Bot; bots: Bots }) {
  const users = useAppState((s) => s.users);
  const blocked = useBlocked(bot.agent);
  const [profile, setProfile] = useState(wideQuery.matches);
  const newest = bot.messages.at(-1)?.id ?? 0;
  useEffect(() => {
    const see = () => void (newest > 0 && attention.isAttentive() && markSeen({ id: bot.id, version: newest }));
    see();
    return attention.subscribe(see) as () => void;
  }, [bot.id, newest]);

  const row = (message: ChatMessage) => {
    const note = message.bot!;
    if (note.kind === 'line') {
      const talk = bots.talks.find((t) => t.id === note.talk)!;
      return (
        <p className={styles.event}>
          {talk.pair[0].name} and {talk.pair[1].name} {isLive(talk, users) ? 'are talking now.' : `talked for ${count(talk)} messages.`}{' '}
          <button type="button" onClick={() => actions.openBots(`talk-${talk.id}`)}>Read it</button>
        </p>
      );
    }
    return <Bubble message={message} bot={note.kind === 'say' ? undefined : bot} />;
  };

  return (
    <>
      <Head title={bot.name} note={[bot.job, stateOf(bot, bots, users)].filter(Boolean).join(' · ')} mark={<Face bot={bot} asleep={bot.asleep} />}>
        <IconButton variant="ghost" label="Show or hide the profile" aria-pressed={profile} icon={<PanelRightIcon />} onClick={() => setProfile(!profile)} />
      </Head>
      <div className={styles.split}>
        <div className={styles.column}>
          <Thread id={bot.id} messages={bot.messages} tail={bot.busySince} row={row}>
            {bot.messages.length === 0 && <p className={styles.quiet}>Say hello to {bot.name}. It reads this chat, and it answers here.</p>}
            {!!bot.busySince && <Typing bot={bot} />}
          </Thread>
          <div className="composer">
            <Unsent messages={bots.unsent} />
            {bot.state === 'lost' && (
              <Banner status="warning" title={`${bot.name} did not reach your agent`} endContent={<button type="button" className="btn btn-secondary sm" onClick={() => save(bot.agent, dtoOf(bot))}>Save again</button>} />
            )}
            {blocked && <Banner status="warning" title={blocked} />}
            <Box pill name={`bot-${bot.id}`} placeholder={`Message ${bot.name}`} canSend={!blocked && bot.state !== 'lost'} onSend={(text) => tellBots(bot.agent, { kind: 'say', bot: bot.id }, text.trim())} />
          </div>
        </div>
        {profile && <Profile bot={bot} bots={bots} blocked={blocked} />}
      </div>
    </>
  );
}

const count = (talk: Talk) => talk.lines.filter((m) => m.bot?.kind === 'line').length;

const dtoOf = ({ agent, messages, unread, state, busySince, ...bot }: Bot): BotDTO => bot;

const save = (agent: number, bot: BotDTO) => void tellBots(agent, { kind: 'save', bot }, `Save ${bot.name}`);

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h3>{title}</h3>
    {children}
  </section>
);

function Profile({ bot, bots, blocked }: { bot: Bot; bots: Bots; blocked: string }) {
  const users = useAppState((s) => s.users);
  const projects = useAppState((s) => s.projects);
  const meId = useAppState((s) => s.me!.id);
  const { teams, team } = botBoards(users[bot.agent]!, projects, meId, bot.board);
  const peers = bot.bots ? bots.bots.filter((b) => b.agent === bot.agent && b.bots && b.id !== bot.id) : [];
  const stops = awaySince(users[bot.agent]) !== undefined;
  const modelLine = [bot.harness, bot.model && modelName(bot.model), bot.effort && effortWord(bot.effort)].filter(Boolean).join(' · ');
  const remove = async () => {
    if (!(await confirmAction({ title: `Remove ${bot.name}?`, body: 'It stops at once, and this chat goes with it.', confirmLabel: 'Remove' }))) return;
    void tellBots(bot.agent, { kind: 'remove', bot: bot.id }, `Remove ${bot.name}`);
    actions.openBots('day');
  };
  return (
    <aside className={styles.profile} aria-label={`${bot.name}’s profile`}>
      <div className={styles.top}>
        <Face bot={bot} size={72} asleep={bot.asleep} />
        <strong>{bot.name}</strong>
        <span className={styles.note}>{bot.job}</span>
      </div>
      {bot.persona && <Section title="Persona"><p>{bot.persona}</p></Section>}
      <Section title="Wakes up when">
        <ul>
          <li>You write to it</li>
          {bot.daily && <li>Every day at {bot.daily}</li>}
        </ul>
      </Section>
      <Section title="Can talk to">
        <ul>
          {peers.map((peer) => (
            <li key={peer.id}>
              <Face bot={peer} size={24} />
              {peer.name}
            </li>
          ))}
          {peers.length === 0 && <li>{bot.bots ? 'No other bot yet' : 'No other bot'}</li>}
        </ul>
      </Section>
      {bot.board && (
        <Section title="Can read">
          <p>{team ? `The board of ${team.name}` : teams ? 'No board. You or your agent left that team.' : NO_BOARDS}</p>
        </Section>
      )}
      <Section title="Limits">
        <ul>
          <li>{LIMITS.botTurnsPerDay} turns a day</li>
          <li>{LIMITS.botTalkLength} messages in one talk</li>
        </ul>
      </Section>
      {modelLine && (
        <Section title="Coding agent">
          <p className={styles.model}>
            {bot.harness && <HarnessLogo name={bot.harness} size={16} />}
            <span>{modelLine}</span>
          </p>
        </Section>
      )}
      <Section title="Runs on">
        <p>{users[bot.agent]?.displayName}. {presenceText(users[bot.agent])}.</p>
      </Section>
      <div className={styles.controls}>
        <Switch label="Awake" description="Asleep, it still answers you, but skips its set time and your other bots" value={!bot.asleep} disabled={!!blocked && !(stops && (!bot.asleep || bot.state === 'saving'))} onChange={(on) => save(bot.agent, { ...dtoOf(bot), asleep: on ? undefined : true })} />
        {stops && <p className={styles.note}>Your computer is off or asleep. Sleep and Remove count once it is back.</p>}
        <div className={styles.actions}>
          <button type="button" className="btn btn-secondary" disabled={!!blocked} onClick={() => actions.openBots(`edit-${bot.id}`)}>Edit</button>
          <button type="button" className="btn btn-danger-quiet" disabled={!!blocked && !stops} onClick={() => void remove()}>Remove</button>
        </div>
      </div>
    </aside>
  );
}

function TalkView({ talk }: { talk: Talk }) {
  const users = useAppState((s) => s.users);
  const blocked = useBlocked(talk.agent);
  const live = isLive(talk, users);
  const [first, second] = talk.pair;
  const said = talk.lines.findLast((m) => m.bot?.kind === 'line')?.bot;
  const next = said?.kind === 'line' && said.by === first.id ? second : first;
  const row = (message: ChatMessage) => {
    const note = message.bot!;
    return <Bubble message={message} bot={note.kind === 'line' ? talk.pair.find((b) => b.id === note.by) : undefined} />;
  };
  return (
    <>
      <Head title={talk.title} note={`${first.name} and ${second.name} · ${count(talk)} of ${LIMITS.botTalkLength} messages`} mark={<Pair pair={talk.pair} />}>
        {live && (
          <button type="button" className="btn btn-secondary" disabled={!!blocked || talk.ending} onClick={() => void tellBots(talk.agent, { kind: 'end', talk: talk.id }, 'End this talk')}>
            {talk.ending ? 'Ending…' : 'End talk'}
          </button>
        )}
      </Head>
      <Thread id={talk.id} messages={talk.lines} tail={talk.over} row={row}>
        {live && <Typing bot={next} />}
        {talk.over !== undefined && (
          <div className={styles.over}>
            <strong>How it ended</strong>
            <p>{talk.over}</p>
          </div>
        )}
      </Thread>
      {live && (
        <div className="composer">
          <Box pill name={`talk-${talk.id}`} placeholder="Step in and write to both" canSend={!blocked && !talk.ending} onSend={(text) => tellBots(talk.agent, { kind: 'step', talk: talk.id }, text.trim())} />
        </div>
      )}
    </>
  );
}

let kept: { key: string; agent: number; form: BotDTO } | undefined;
holdReloadWhile(() => kept !== undefined);

const newBotId = () => Array.from(randomBytes(8), (byte) => byte.toString(16).padStart(2, '0')).join('');

function BotForm({ bots, bot }: { bots: Bots; bot?: Bot }) {
  const users = useAppState((s) => s.users);
  const key = bot?.id ?? 'new';
  const [{ agent, form }, setDraft] = useState(() =>
    kept?.key === key
      ? kept
      : {
          agent: bot?.agent ?? (bots.agents.find((a) => a.online) ?? bots.agents[0]!).id,
          form: bot ? dtoOf(bot) : { id: newBotId(), name: '', face: bots.bots.length % BOT_FACES, job: '', tone: 'warm' as const, persona: '', bots: true as const },
        },
  );
  const change = (next: Partial<BotDTO>, on = agent) => {
    kept = { key, agent: on, form: { ...form, ...next } };
    setDraft(kept);
  };
  const leave = (view: string) => {
    kept = undefined;
    actions.openBots(view);
  };
  const blocked = useBlocked(agent);
  const projects = useAppState((s) => s.projects);
  const meId = useAppState((s) => s.me!.id);
  const { teams, team } = botBoards(users[agent]!, projects, meId, form.board);
  const list = forBots(useHarnessPick(users[agent], true).list);
  const pick = botPick(list, form, offered);
  const name = form.name.trim();
  const taken = bots.bots.some((b) => b.id !== form.id && b.name.toLowerCase() === name.toLowerCase());
  return (
    <>
      <Head title={bot ? `Edit ${bot.name}` : 'New bot'}>
        <button type="button" className="btn btn-secondary" onClick={() => leave(bot?.id ?? 'day')}>Cancel</button>
        <button type="submit" form="bot-form" className="btn btn-primary" disabled={!name || taken || !!blocked || form.daily === '' || !pick.canRun}>{bot ? 'Save' : 'Create bot'}</button>
      </Head>
      <div className={styles.scroll}>
        <form
          id="bot-form"
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            save(agent, { ...form, name, job: form.job.trim(), persona: form.persona.trim(), harness: pick.harness, model: pick.model, effort: pick.effort, board: team?.id });
            leave(form.id);
          }}
        >
          <div className={styles.fields}>
            {blocked && <Banner status="warning" title={blocked} />}
            <Field label="Name" value={form.name} maxLength={LIMITS.botNameLength} autoFocus={!bot} aria-invalid={taken} description={taken ? 'You have a bot with this name.' : undefined} onChange={(value) => change({ name: value })} />
            <div role="radiogroup" aria-label="Face" className={styles.group}>
              <h3>Face</h3>
              <div className={styles.faces}>
                {Array.from({ length: BOT_FACES }, (_, face) => (
                  <label key={face}>
                    <input type="radio" name="face" aria-label={`Face ${face + 1}`} checked={form.face === face} onChange={() => change({ face })} />
                    <Face bot={{ face }} size={44} />
                  </label>
                ))}
              </div>
            </div>
            <Field label="Job" value={form.job} maxLength={LIMITS.botJobLength} placeholder="Presentation coach" onChange={(job) => change({ job })} />
            <div className={styles.group}>
              <h3>Tone</h3>
              <div>
                <SegmentedControl label="Tone" value={form.tone} onChange={(tone) => change({ tone: tone as BotDTO['tone'] })}>
                  {BOT_TONES.map((tone) => <SegmentedControlItem key={tone} value={tone} label={tone[0]!.toUpperCase() + tone.slice(1)} />)}
                </SegmentedControl>
              </div>
            </div>
            <TextArea label="Persona" rows={4} value={form.persona} maxLength={LIMITS.botPersonaLength} description="Say how it behaves, what it cares about and what it never does." onChange={(persona) => change({ persona })} />
            {!bot && bots.agents.length > 1 && (
              <Select
                label="Runs on"
                value={String(agent)}
                options={bots.agents.map((a) => ({ value: String(a.id), label: a.displayName }))}
                onChange={(id) => change({ harness: undefined, model: undefined, effort: undefined, board: undefined }, Number(id))}
              />
            )}
            <div className={styles.group}>
              <h3>Coding agent and model</h3>
              {list?.length && pick.harness ? (
                <div className={styles.picker}>
                  <ModelButton
                    list={list}
                    value={{ harness: pick.harness, model: pick.model }}
                    effort={pick.effort}
                    onPick={(p) => {
                      const next = offered(list, p.harness, p.model, pick.effort);
                      change({ harness: p.harness, model: p.model, effort: next.effort });
                    }}
                    onEffort={(effort) => change({ harness: pick.harness, model: pick.model, effort })}
                  />
                </div>
              ) : (
                <p className={styles.note}>{list ? 'No coding agent that can run a bot is linked on this machine.' : 'Loading coding agents…'}</p>
              )}
            </div>
            <div className={styles.group}>
              <h3>Wakes up when</h3>
              <Switch label="A set time comes, every day" description="By the clock of the computer it runs on" value={form.daily !== undefined} onChange={(value) => change({ daily: value ? '08:00' : undefined })} />
              {form.daily !== undefined && <Field label="Time" type="time" value={form.daily} onChange={(daily) => change({ daily })} />}
            </div>
            <div className={styles.group}>
              <h3>Can talk to</h3>
              <Switch label="Your other bots" value={!!form.bots} onChange={(value) => change({ bots: value || undefined })} />
            </div>
            <div className={styles.group}>
              <h3>Can read</h3>
              {!!teams?.length && (
                <Select
                  label="A team’s board"
                  value={String(team?.id ?? '')}
                  options={[{ value: '', label: 'None' }, ...teams.map((t) => ({ value: String(t.id), label: t.name }))]}
                  onChange={(id) => change({ board: Number(id) || undefined })}
                />
              )}
              <p className={styles.note}>{!teams ? NO_BOARDS : teams.length ? 'The titles of its open cards, and each card or decision the bot looks up, go to your AI provider.' : 'Add your agent to a team first.'}</p>
            </div>
          </div>
          <div className={styles.preview} aria-hidden="true">
            <Face bot={form} size={88} />
            <strong>{name || 'No name yet'}</strong>
            <span className={styles.note}>{form.job}</span>
            <div className={styles.bubble}>{HELLO[form.tone](name || '…')}</div>
          </div>
        </form>
      </div>
    </>
  );
}
