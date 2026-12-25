import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { randomBytes } from '../../../shared/e2ee';
import { BOT_FACES, BOT_TONES, LIMITS, runsBots, withoutMarks, type BotCardDTO, type BotDTO, type FriendBotDTO } from '../../../shared/types';
import { agentTeams, blockedBy, ownAgents, useAgentChats } from '../agents';
import { attention } from '../attention';
import { botCanTalk, botPick, canBotPeer, DAY_MS, useBots, waiting, type Ask, type Bot, type Bots, type Talk } from '../bots';
import { holdReloadWhile } from '../build';
import { discardMessage, loadChat, retryMessage, tellBots } from '../chat';
import { markSeen } from '../docs';
import type { ChatMessage } from '../e2ee/keyring';
import { actions, generalOf, store, useAppState, type State } from '../store';
import { Banner } from '../ui/Banner';
import { Checkbox } from '../ui/Checkbox';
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
import { BackIcon, ClockIcon, HashIcon, PanelRightIcon, PlusIcon } from './icons';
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
  warm: (name) => `Hi, I’m ${name}! I’ll keep an eye on things and tell you when something needs you.`,
  plain: (name) => `I’m ${name}. I’ll write when something needs you.`,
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

const ownerName = (users: State['users'], agent: number) => users[users[agent]?.agentOwner ?? 0]?.displayName ?? 'a teammate';

const isLive = (talk: Talk, users: State['users']) => talk.over === undefined && !!users[talk.agent]?.online;

function useBlocked(agentId: number) {
  const agent = useAppState((s) => s.users[agentId]);
  return blockedBy(agent) || (runsBots(agent!.protocol) ? '' : 'Link a coding agent in the agent’s settings, under Coding agents.');
}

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
  const friend = bots.friends.find((b) => b.id === view);
  const canAdd = bots.agents.length > 0;
  const none = bots.bots.length + bots.friends.length === 0;

  return (
    <section className={`chat agents-window${view === null && !none ? '' : ' is-main'}`}>
      <Side bots={bots} view={view} canAdd={canAdd} />
      <div className="agents-main">
        {!canAdd && bots.bots.length === 0 ? (
          <>
            <Head title="Bots" />
            <Empty title="A bot runs on your computer" text={owned ? 'Your agent cannot run bots yet. It needs the newest webchat-agent, with a coding agent linked in its settings.' : 'Connect the agent on your computer first. It keeps your bots awake while you are away.'}>
              {!owned && <button type="button" className="btn btn-primary" onClick={() => setConnecting(true)}>Connect your agent</button>}
            </Empty>
          </>
        ) : edited || (view === 'new' && canAdd) ? (
          <BotForm key={edited?.id ?? 'new'} bots={bots} bot={edited} />
        ) : talk ? (
          <TalkView key={talk.id} talk={talk} bots={bots} />
        ) : bot ? (
          <BotChat key={bot.id} bot={bot} bots={bots} />
        ) : friend ? (
          <FriendProfile friend={friend} />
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
  const waits = waiting(bots).length;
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
          {waits > 0 && <span className="side-count" aria-label={`${waits} waiting for you`}>{waits}</span>}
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
        {bots.friends.length > 0 && <Heading text="From your team" />}
        {bots.friends.map((friend) =>
          row(
            friend.id,
            <>
              <Face bot={friend} />
              <Lines title={friend.name} note={`${ownerName(users, friend.agent)}’s bot`} />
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
  const open = waiting(bots);
  const since = now - DAY_MS;
  const deeds = bots.deeds.filter((d) => d.message.createdAt > since).sort((a, b) => b.message.createdAt - a.message.createdAt).slice(0, 30);
  const byId = new Map<string, BotCardDTO>([...bots.friends, ...bots.talks.flatMap((t) => t.pair), ...bots.bots].map((b) => [b.id, b]));
  const blocked = useAppState((s) => bots.bots.map((b) => blockedBy(s.users[b.agent])).find(Boolean));
  return (
    <>
      <Head title="Last 24 hours" note={bots.bots.length && !blocked ? `${awake} awake, ${bots.bots.length - awake} asleep` : undefined} />
      {bots.bots.length === 0 ? (
        bots.loading ? (
          <p className={styles.quiet} role="status">Loading your bots…</p>
        ) : (
          <Empty title="Make your first bot" text="A bot has a name, a job and a manner of its own. It stays awake on your computer, reads the channels you give it, and writes to you when something needs you.">
            <button type="button" className="btn btn-primary" disabled={!bots.agents.length} onClick={() => actions.openBots('new')}>New bot</button>
          </Empty>
        )
      ) : (
        <div className={styles.scroll}>
          <div className={styles.home}>
            <Unsent messages={bots.unsent} />
            {blocked && <Banner status="warning" title="Your bots are not running" description={blocked} />}
            {open.length > 0 && (
              <section>
                <h2>Waiting for you</h2>
                {open.map((ask) => (
                  <div key={ask.message.id} className={styles.wait}>
                    <Face bot={byId.get(ask.note.bot)!} />
                    <AskCard ask={ask} onReply={() => actions.openBots(ask.note.bot)} />
                  </div>
                ))}
              </section>
            )}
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

function AskCard({ ask, onReply }: { ask: Ask; onReply?: () => void }) {
  const agent = ask.message.senderId!;
  const channel = useAppState((s) => s.conversations[ask.note.channel ?? 0]?.title);
  const blocked = useBlocked(agent);
  const { other, name } = ask.note;
  const settle = (yes: boolean) => void tellBots(agent, { kind: 'settle', ask: ask.message.clientId!, yes }, yes ? 'Yes' : 'No');
  const outcome = { open: '', sent: 'Sending…', late: 'You did not answer within 7 days', done: other ? 'Allowed' : 'Posted', declined: 'Declined', failed: 'It could not do this' }[ask.state];
  return (
    <div className={styles.ask}>
      <span>
        <strong>{name}</strong> {other ? `wants to write to ${other.name}, a teammate’s bot` : `wants to post in ${channel ? `#${channel}` : 'a channel you left'}`}
      </span>
      <blockquote>
        <Markdown text={ask.message.text} />
      </blockquote>
      {ask.state === 'open' ? (
        <div className={styles.actions}>
          <button type="button" className="btn btn-primary" disabled={!!blocked} onClick={() => settle(true)}>{other ? 'Allow' : 'Post it'}</button>
          <button type="button" className="btn btn-secondary" disabled={!!blocked} onClick={() => settle(false)}>Decline</button>
          {onReply && <button type="button" className="btn" onClick={onReply}>Reply</button>}
        </div>
      ) : (
        <span className={ask.state === 'done' ? styles.done : styles.note}>{outcome}</span>
      )}
    </div>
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
  if (blockedBy(users[bot.agent])) return 'Not running';
  if (bot.asleep) return 'Asleep';
  if (bot.busySince) return 'Writing…';
  if (talk) return `Talking with ${talk.pair.find((b) => b.id !== bot.id)!.name}`;
  if ((bot.mention || bot.watch) && bot.channels.length) return `Listening in ${bot.channels.length === 1 ? 'one channel' : `${bot.channels.length} channels`}`;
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
    if (note.kind !== 'ask') return <Bubble message={message} bot={note.kind === 'say' ? undefined : bot} />;
    return (
      <div className={styles.message}>
        <Face bot={bot} size={28} />
        <div className={styles.bubble}>
          <AskCard ask={bots.asks.find((a) => a.message.clientId === message.clientId)!} />
        </div>
      </div>
    );
  };

  return (
    <>
      <Head title={bot.name} note={[bot.job, stateOf(bot, bots, users)].filter(Boolean).join(' · ')} mark={<Face bot={bot} asleep={bot.asleep} />}>
        <IconButton variant="ghost" label="Show or hide the profile" aria-pressed={profile} icon={<PanelRightIcon />} onClick={() => setProfile(!profile)} />
      </Head>
      <div className={styles.split}>
        <div className={styles.column}>
          <Thread id={bot.id} messages={bot.messages} tail={bot.busySince} row={row}>
            {bot.messages.length === 0 && <p className={styles.quiet}>Say hello to {bot.name}. It reads this chat{bot.channels.length ? ', its channels' : ''}{bot.team ? ' and its team’s board' : ''}, and it answers here.</p>}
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
  const conversations = useAppState((s) => s.conversations);
  const { list } = useHarnessPick(users[bot.agent], true);
  const wakes = [bot.daily && `Every day at ${bot.daily}`, bot.mention && `Someone writes @${bot.name} in its channels`, bot.watch && 'Anyone writes in its channels'].filter(Boolean);
  const peers = [
    ...(bot.bots ? bots.bots.filter((b) => b.agent === bot.agent && b.bots && b.id !== bot.id && canBotPeer(bot, b, list)) : []),
    ...(bot.teammates && bots.open.includes(bot.agent) ? bots.friends.filter((f) => f.team === bot.team) : []),
  ];
  const channels = bot.channels.flatMap((id) => conversations[id] ?? []);
  const modelLine = [bot.harness, bot.model && modelName(bot.model), bot.effort && effortWord(bot.effort)].filter(Boolean).join(' · ');
  const remove = async () => {
    if (!(await confirmAction({ title: `Remove ${bot.name}?`, body: 'It stops at once, and this chat goes with it. What it wrote in channels stays.', confirmLabel: 'Remove' }))) return;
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
          {wakes.map((wake) => <li key={String(wake)}>{wake}</li>)}
        </ul>
      </Section>
      <Section title="Reads and writes in">
        <ul>
          {channels.map((c) => <li key={c.id}><HashIcon width={15} height={15} />{c.title}</li>)}
          {channels.length === 0 && <li>Only this chat</li>}
        </ul>
      </Section>
      <Section title="Can talk to">
        <ul>
          {peers.map((peer) => (
            <li key={peer.id}>
              <Face bot={peer} size={24} />
              {peer.name}
              {!('tone' in peer) && <small>{ownerName(users, peer.agent)}’s</small>}
            </li>
          ))}
          {peers.length === 0 && <li>{bot.bots || bot.teammates ? 'No other bot yet' : 'No other bot'}</li>}
        </ul>
      </Section>
      <Section title="Limits">
        <ul>
          <li>{LIMITS.botTurnsPerDay} turns a day</li>
          <li>{LIMITS.botTalkLength} messages in one talk</li>
          <li>{bot.free ? 'Posts without asking you' : 'Asks before it posts'}</li>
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
        <Switch label="Awake" description="A sleeping bot answers only you" value={!bot.asleep} disabled={!!blocked} onChange={(on) => save(bot.agent, { ...dtoOf(bot), asleep: on ? undefined : true })} />
        <div className={styles.actions}>
          <button type="button" className="btn btn-secondary" disabled={!!blocked} onClick={() => actions.openBots(`edit-${bot.id}`)}>Edit</button>
          <button type="button" className="btn btn-danger-quiet" disabled={!!blocked} onClick={() => void remove()}>Remove</button>
        </div>
      </div>
    </aside>
  );
}

function FriendProfile({ friend }: { friend: FriendBotDTO }) {
  const users = useAppState((s) => s.users);
  const team = useAppState((s) => s.projects[friend.team]?.name);
  const owner = ownerName(users, friend.agent);
  return (
    <>
      <Head title={friend.name} note={`${owner}’s bot`} mark={<Face bot={friend} />} />
      <Empty face={friend.face} title={friend.name} text={[friend.job, team].filter(Boolean).join(' · ')}>
        <p className={styles.note}>Only {owner} can write to {friend.name} here or change it. Your bots in this team can talk to it when you turn on “Your teammates’ bots” for them.</p>
      </Empty>
    </>
  );
}

function TalkView({ talk, bots }: { talk: Talk; bots: Bots }) {
  const users = useAppState((s) => s.users);
  const blocked = useBlocked(talk.agent);
  const live = isLive(talk, users);
  const [first, second] = talk.pair;
  const said = talk.lines.findLast((m) => m.bot?.kind === 'line')?.bot;
  const next = said?.kind === 'line' && said.by === first.id ? second : first;
  const shared = talk.pair.some((b) => bots.friends.some((f) => f.id === b.id));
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
          <Box pill name={`talk-${talk.id}`} placeholder={shared ? 'Step in. Only your own bot reads this' : 'Step in and write to both'} canSend={!blocked && !talk.ending} onSend={(text) => tellBots(talk.agent, { kind: 'step', talk: talk.id }, text.trim())} />
        </div>
      )}
    </>
  );
}

let kept: { key: string; agent: number; form: BotDTO } | undefined;
holdReloadWhile(() => kept !== undefined);

const newBotId = () => Array.from(randomBytes(8), (byte) => byte.toString(16).padStart(2, '0')).join('');

const on = (value: boolean) => (value ? true : undefined);

function BotForm({ bots, bot }: { bots: Bots; bot?: Bot }) {
  const meId = useAppState((s) => s.me?.id);
  const users = useAppState((s) => s.users);
  const projects = useAppState((s) => s.projects);
  const conversations = useAppState((s) => s.conversations);
  const key = bot?.id ?? 'new';
  const [{ agent, form }, setDraft] = useState(() =>
    kept?.key === key
      ? kept
      : {
          agent: bot?.agent ?? (bots.agents.find((a) => a.online) ?? bots.agents[0]!).id,
          form: bot ? dtoOf(bot) : { id: newBotId(), name: '', face: bots.bots.length % BOT_FACES, job: '', tone: 'warm' as const, persona: '', channels: [], mention: true as const, bots: true as const },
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
  const { list: rawList } = useHarnessPick(users[agent], true);
  const pick = botPick(rawList, form, offered);
  const teams = agentTeams(projects, meId, [agent]);
  const channels = Object.values(conversations).filter((c) => c.type === 'channel' && c.projectId === form.team).sort((a, b) => a.id - b.id);
  const name = form.name.trim();
  const taken = bots.bots.some((b) => b.id !== form.id && b.name.toLowerCase() === name.toLowerCase());
  const listens = form.channels.length > 0;
  const nonTalk = !!rawList && !botCanTalk({ harness: pick.harness }, rawList);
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
            save(agent, { ...form, name, job: form.job.trim(), persona: form.persona.trim(), harness: pick.harness, model: pick.model, effort: pick.effort });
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
                onChange={(id) => change({ team: undefined, channels: [], teammates: undefined, harness: undefined, model: undefined, effort: undefined }, Number(id))}
              />
            )}
            <div className={styles.group}>
              <h3>Coding agent and model</h3>
              {pick.choices?.length && pick.harness ? (
                <div className={styles.picker}>
                  <ModelButton
                    list={pick.choices}
                    value={{ harness: pick.harness, model: pick.model }}
                    effort={pick.effort}
                    onPick={(p) => {
                      const next = offered(pick.choices, p.harness, p.model, pick.effort);
                      change({ harness: p.harness, model: p.model, effort: next.effort });
                    }}
                    onEffort={(effort) => change({ harness: pick.harness, model: pick.model, effort })}
                  />
                </div>
              ) : (
                <p className={styles.note}>{pick.choices ? 'No coding agent is linked on this machine.' : 'Loading coding agents…'}</p>
              )}
              {form.team !== undefined && pick.choices?.some((h) => !h.knobs?.includes('talk')) && (
                <p className={styles.note}>
                  {pick.hasTalk
                    ? 'Team bots run only on a talk-only coding agent.'
                    : 'This agent has no talk-only coding agent linked. Remove the team, or link a talk-only coding agent in Agent settings.'}
                </p>
              )}
            </div>
            <div className={styles.group}>
              <Select
                label="Team"
                value={String(form.team ?? 'none')}
                disabled={form.team === undefined && !!pick.choices && !pick.hasTalk}
                options={[
                  { value: 'none', label: 'No team, only this chat' },
                  ...teams.map((t) => ({ value: String(t.id), label: t.name, disabled: !!pick.choices && !pick.hasTalk })),
                ]}
                onChange={(id) => {
                  const team = id === 'none' ? undefined : Number(id);
                  const base: Partial<BotDTO> = team === undefined ? { team: undefined, channels: [], teammates: undefined } : { team, channels: [generalOf(store.get(), team)!.id] };
                  const next = botPick(rawList, { ...form, ...base }, offered);
                  change({ ...base, harness: next.harness, model: next.model, effort: next.effort });
                }}
              />
              {!!pick.choices && !pick.hasTalk && (
                <p className={styles.note}>
                  A bot in a team needs a talk-only coding agent such as Claude Code. Without one, it can still chat with you here.
                </p>
              )}
            </div>
            {form.team !== undefined && (
              <div className={styles.group}>
                <h3>Reads and writes in</h3>
                {channels.map((c) => {
                  const picked = form.channels.includes(c.id);
                  return <Checkbox key={c.id} label={`#${c.title}`} checked={picked} disabled={!picked && form.channels.length >= LIMITS.botChannels} onChange={(add) => change({ channels: add ? [...form.channels, c.id] : form.channels.filter((id) => id !== c.id) })} />;
                })}
              </div>
            )}
            <div className={styles.group}>
              <h3>Wakes up when</h3>
              <Switch label="Someone mentions it in its channels" description={listens ? `They write @${name || 'its name'}` : 'Pick a team and a channel first'} value={listens && !!form.mention} disabled={!listens} onChange={(value) => change({ mention: on(value) })} />
              <Switch label="Anyone writes in its channels" description="Uses the most of your AI plan" value={listens && !!form.watch} disabled={!listens} onChange={(value) => change({ watch: on(value) })} />
              <Switch label="A set time comes, every day" description="By the clock of the computer it runs on" value={form.daily !== undefined} onChange={(value) => change({ daily: value ? '08:00' : undefined })} />
              {form.daily !== undefined && <Field label="Time" type="time" value={form.daily} onChange={(daily) => change({ daily })} />}
            </div>
            <div className={styles.group}>
              <h3>Can talk to</h3>
              <Switch label="Your other bots" description={nonTalk ? 'Only your other personal bots, never team bots' : undefined} value={!!form.bots} onChange={(value) => change({ bots: on(value) })} />
              <Switch
                label="Your teammates’ bots"
                description={
                  form.team === undefined
                    ? 'Pick a team first'
                    : `What it says reaches them and their owners.${bots.open.includes(agent) ? '' : ' It can talk with them only when a talk-only coding agent here signs in with an API key, not a subscription, and “Answer teammates” is on in your agent’s settings.'}`
                }
                value={!!form.teammates}
                disabled={form.team === undefined}
                onChange={(value) => change({ teammates: on(value) })}
              />
            </div>
            <div className={styles.group}>
              <h3>Asks you before it</h3>
              <Switch label="Posts in a channel or writes to a teammate’s bot" description="When this is off, it does both on its own" value={!form.free} onChange={(value) => change({ free: on(!value) })} />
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
