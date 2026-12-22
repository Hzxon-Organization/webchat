import { memo, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { describeGithubEvent } from '../../../shared/github';
import type { Card } from '../../../shared/board';
import type {
  BranchChoiceDTO,
  GithubAccountDTO,
  GithubDTO,
  GithubEventDTO,
  GithubEventKind,
  PullRequestDTO,
} from '../../../shared/types';
import { api } from '../api';
import { boardDocs, runnerOf } from '../board';
import { boardCards } from '../docs';
import { connectGithub, disconnectGithub, refreshGithub, setGithubNotify } from '../github';
import { actions, useAppState, type PullRef } from '../store';
import { Dialog } from './Dialog';
import { formatAgo } from './format';
import { PullDetails } from './PullDetails';
import { linkedPulls, useLinkedRepos } from '../linkedRepos';
import {
  BackIcon,
  BellIcon,
  CommentIcon,
  GithubIcon,
  LockIcon,
  PlusIcon,
  PullRequestIcon,
  RefreshIcon,
  ShareIcon,
} from './icons';
import { CHECKS, REVIEWS, type Tone } from './PullTags';
import { SharePullDialog } from './SharePullDialog';
import { confirmAction } from './ConfirmHost';
import { Banner } from '../ui/Banner';
import { IconButton } from '../ui/IconButton';
import { List, ListItem } from '../ui/List';
import { SegmentedControl, SegmentedControlItem } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';
import styles from './Dialogs.module.css';
import css from './GithubView.module.css';

export function GithubView({ projectId }: { projectId: number }) {
  const github = useAppState((s) => s.github);
  const account = github?.account ?? null;
  const connected = !!(github?.configured && account);
  const linked = useLinkedRepos([projectId])[projectId];
  const owner = useAppState((s) => s.projects[projectId]?.ownerId === s.me?.id);

  return (
    <section className="chat github-pane">
      {!connected && (
        <header className="chat-header">
          <BackButton />
          <span className="github-mark">
            <PullRequestIcon />
          </span>
          <div className="chat-header-text">
            <strong>Pull requests</strong>
            <span>GitHub</span>
          </div>
        </header>
      )}
      {account && github?.error && (
        <Banner
          status="warning"
          title={github.error}
          endContent={
            github.reconnect && (
              <button type="button" className="btn btn-secondary sm" onClick={connectGithub}>
                Connect again
              </button>
            )
          }
        />
      )}
      {account && !github?.reconnect && github?.pulls?.hiddenOrganizations?.length ? (
        <HiddenOrganizations names={github.pulls.hiddenOrganizations} />
      ) : null}
      {account?.notify && !github?.reconnect && !github?.alertsWhileClosed && (
        <Banner
          status="info"
          icon={<BellIcon width={18} height={18} />}
          title="Pull request alerts arrive only while a WebChat tab is open. The person who runs this WebChat can turn on alerts with every tab closed: docs/hosting.md in the WebChat repository explains how."
        />
      )}
      {connected && linked?.configured && linked.repos.length === 0 && (
        <Banner
          status="info"
          title="This team links no GitHub repository, so it shows no pull requests."
          endContent={
            owner && (
              <button type="button" className="btn btn-secondary sm" onClick={() => actions.setReposFor(projectId)}>
                Link a repository
              </button>
            )
          }
        />
      )}
      {connected ? (
        <Pulls github={github!} account={account!} linked={linked} projectId={projectId} />
      ) : (
        <div className="github-body">
          {!github ? (
            <p className={styles.note}>Loading…</p>
          ) : !github.configured ? (
            <NotConfigured />
          ) : (
            <ConnectCard alertsWhileClosed={github.alertsWhileClosed} />
          )}
        </div>
      )}
    </section>
  );
}

const BackButton = () => (
  <IconButton
    className="back-button"
    variant="ghost"
    label="Back to chats"
    icon={<BackIcon />}
    onClick={() => actions.setGithubOpen(null)}
  />
);

/** The stops on a pull request's line, in the order it rides them. */
const STOPS = ['Draft', 'Checks', 'Review', 'Ready', 'Merged'];
type Signal = 'moving' | 'waiting' | 'blocked' | 'clear' | 'merged' | 'closed';
type Group = 'you' | 'stopped' | 'moving' | 'done';
/** Done shows the newest few until Show more. */
const DONE_ROWS = 4;

const GROUPS: Array<{ key: Group; title: string; hint: string }> = [
  { key: 'you', title: 'Your move', hint: 'Waiting for your review, or yours to fix or merge' },
  { key: 'stopped', title: 'Stopped', hint: 'Failed checks, changes requested or conflicts' },
  { key: 'moving', title: 'On the way', hint: 'Drafts, running checks and reviews under way' },
  { key: 'done', title: 'Done', hint: 'Merged or closed' },
];

/**
 * Where a pull request stands on its line: the first stop it has not cleared, and whether it is
 * held there. Conflicts hold it wherever it is, since nothing merges past them.
 */
function journey(pull: PullRequestDTO): { at: number; signal: Signal; says: string } {
  if (pull.mergedAt) return { at: 4, signal: 'merged', says: '' };
  const trip = stage(pull);
  if (pull.closed) return { ...trip, signal: 'closed', says: 'Closed' };
  return pull.conflicts ? { ...trip, signal: 'blocked', says: [trip.says, 'Conflicts'].filter(Boolean).join(' · ') } : trip;
}

function stage({ draft, checks, review }: PullRequestDTO): { at: number; signal: Signal; says: string } {
  if (draft) return { at: 0, signal: 'waiting', says: '' };
  if (checks === 'failure' || checks === 'pending') return { at: 1, signal: checks === 'failure' ? 'blocked' : 'moving', says: CHECKS[checks][1] };
  if (review === 'changes_requested' || review === 'review_required')
    return { at: 2, signal: review === 'changes_requested' ? 'blocked' : 'waiting', says: REVIEWS[review][1] };
  return { at: 3, signal: 'clear', says: 'Ready to merge' };
}

/** Whose move it is: the user's when a review waits on them, or their own pull request is held or clear to merge. */
function whoseMove(signal: Signal, mine: boolean, yours: boolean): Group {
  if (signal === 'merged' || signal === 'closed') return 'done';
  if (yours || (mine && (signal === 'blocked' || signal === 'clear'))) return 'you';
  return signal === 'blocked' ? 'stopped' : 'moving';
}

const unique = (pulls: PullRequestDTO[]) => [...new Map(pulls.map((p) => [p.id, p] as const)).values()];

function shortAgo(ts: number) {
  const minutes = Math.floor((Date.now() - ts) / 60_000);
  if (minutes < 60) return `${Math.max(minutes, 1)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days} d` : `${Math.floor(days / 7)} w`;
}

function Face({ login, label = login ?? 'Unknown' }: { login: string | null; label?: string }) {
  const me = useAppState((s) => s.github?.account?.login.toLowerCase());
  const tint = login?.toLowerCase() === me ? 0 : 1 + ([...(login ?? '')].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 3);
  return (
    <span className={`${css.face} ${css[`tint${tint}`]}`} role="img" aria-label={label} title={label}>
      {(login ?? '?').slice(0, 2).toUpperCase()}
    </span>
  );
}

const pullKey = (pull: PullRef) => `${pull.repo}#${pull.number}`.toLowerCase();

function usePeeks(pulls: PullRequestDTO[], projectId: number, repos: string[]) {
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const board = useMemo(() => boardDocs(docs, conversations, projectId).roadmap, [docs, conversations, projectId]);
  const [cards, setCards] = useState<Card[]>([]);
  useEffect(() => {
    let live = true;
    void (board ? boardCards(board).catch(() => []) : Promise.resolve([])).then((found) => live && setCards(found));
    return () => {
      live = false;
    };
  }, [board]);
  const linked = repos.map((r) => r.toLowerCase()).join();
  return useMemo(() => {
    const peeks = new Map<string, () => void>();
    for (const pull of pulls) {
      if (!linked.split(',').includes(pull.repo.toLowerCase())) continue;
      const [, kind, number] = /^([KRQD])-(\d+)\b/.exec(pull.title) ?? [];
      const card = cards.find((c) => runnerOf(c.status) === `${pull.repo}#${pull.number}` || (c.kind === kind && c.number === Number(number)));
      if (card) peeks.set(pullKey(pull), () => actions.setBoardOpen(projectId, card.id));
    }
    return peeks;
  }, [pulls, cards, linked, projectId]);
}

type Ride = ReturnType<typeof journey> & { pull: PullRequestDTO; yours: boolean; group: Group };

function Pulls({
  github,
  account,
  linked,
  projectId,
}: {
  github: GithubDTO;
  account: GithubAccountDTO;
  linked: Parameters<typeof linkedPulls>[1];
  projectId: number;
}) {
  const [scope, setScope] = useState<'mine' | 'all'>('all');
  const [only, setOnly] = useState<Group | null>(null);
  const [allDone, setAllDone] = useState(false);
  const [older, setOlder] = useState<{ pulls: PullRequestDTO[]; next: Record<string, string | null> }>({ pulls: [], next: {} });
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [opening, setOpening] = useState(false);
  const [settings, setSettings] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState('');

  const lists = github.pulls;
  const me = account.login.toLowerCase();
  useEffect(() => {
    setOlder((was) => ({ ...was, pulls: unique([...was.pulls, ...(lists?.team ?? []).filter((p) => p.closed)]) }));
  }, [lists]);
  const pulls = useMemo(() => {
    if (!lists) return [];
    const mine = (p: PullRequestDTO) => [p.author, ...(p.approvedBy ?? [])].some((login) => login?.toLowerCase() === me);
    const team = [...older.pulls, ...(lists.team ?? [])];
    return linkedPulls(unique([...lists.authored, ...lists.reviewRequested, ...(lists.merged ?? []), ...(scope === 'all' ? team : team.filter(mine))]), linked);
  }, [lists, older, scope, me, linked]);
  const finished = linkedPulls(lists?.finished ?? [], linked).map((f) => ({ ...f, next: f.repo in older.next ? older.next[f.repo]! : f.next }));
  const unread = finished.filter((f) => f.next);
  const rides = useMemo(() => {
    const waiting = new Set(lists?.reviewRequested.map((p) => p.id));
    return pulls
      .map((pull): Ride => {
        const trip = journey(pull);
        const yours = waiting.has(pull.id);
        return { ...trip, pull, yours, group: whoseMove(trip.signal, pull.author?.toLowerCase() === me, yours) };
      })
      .sort((a, b) => (b.pull.mergedAt ?? b.pull.updatedAt) - (a.pull.mergedAt ?? a.pull.updatedAt));
  }, [pulls, lists, me]);
  const byGroup = useMemo(() => {
    const by: Record<Group, Ride[]> = { you: [], stopped: [], moving: [], done: [] };
    for (const ride of rides) by[ride.group].push(ride);
    return by;
  }, [rides]);
  const peeks = usePeeks(pulls, projectId, linked?.repos ?? []);
  const oneRepo = new Set(pulls.map((p) => p.repo.toLowerCase())).size === 1;
  const githubPull = useAppState((s) => s.githubPull);

  function countOf(group: Group) {
    const loaded = byGroup[group].length;
    if (group !== 'done' || unread.length === 0) return loaded;
    return scope === 'all' ? Math.max(loaded, finished.reduce((sum, f) => sum + f.total, 0)) : `${loaded}+`;
  }

  async function loadOlder() {
    setLoadingOlder(true);
    try {
      const pages = await Promise.all(unread.map((f) => api.finishedPulls(f.repo, f.next!)));
      setOlder((was) => ({
        pulls: [...was.pulls, ...pages.flatMap((page) => page.pulls)],
        next: { ...was.next, ...Object.fromEntries(unread.map((f, i) => [f.repo, pages[i]!.next])) },
      }));
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      setLoadingOlder(false);
    }
  }

  async function refresh() {
    setRefreshing(true);
    try {
      await refreshGithub(true);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <>
      <header className={css.head}>
        <BackButton />
        <h1>Pull requests</h1>
        <SegmentedControl label="Show" size="sm" value={scope} onChange={(v) => setScope(v as 'mine' | 'all')}>
          <SegmentedControlItem value="mine" label="For you" />
          <SegmentedControlItem value="all" label="All" />
        </SegmentedControl>
        <button type="button" className="btn btn-secondary sm" title="Open a pull request" onClick={() => setOpening(true)}>
          <PlusIcon width={16} height={16} />
          <span className={css.newLabel}>New</span>
        </button>
      </header>
      {!lists ? (
        <p className={`${styles.note} ${css.loading}`}>{github.error ? '' : 'Loading your pull requests from GitHub…'}</p>
      ) : (
        <>
          <nav className={css.signals} aria-label="Show only">
            {GROUPS.map((g) => (
              <button
                key={g.key}
                type="button"
                className={css.signal}
                data-group={g.key}
                aria-pressed={only === g.key}
                title={g.hint}
                onClick={() => setOnly(only === g.key ? null : g.key)}
              >
                <strong>{countOf(g.key)}</strong>
                {g.title}
              </button>
            ))}
          </nav>
          <div className={css.map}>
            {rides.length === 0 ? (
              <div className={css.empty}>
                <span className={css.track} role="img" aria-label="An empty line" style={{ '--at': 0 } as CSSProperties}>
                  {STOPS.map((name) => (
                    <span key={name} className={css.stop} />
                  ))}
                </span>
                <p>No pull requests on this line yet.</p>
                <button type="button" className="btn btn-primary" onClick={() => setOpening(true)}>
                  Open one from a branch
                </button>
              </div>
            ) : (
              <>
                <div className={css.stations} aria-hidden="true">
                  <span>
                    {STOPS.map((name) => (
                      <span key={name}>{name}</span>
                    ))}
                  </span>
                </div>
                {GROUPS.filter((g) => (only ? only === g.key : byGroup[g.key].length)).map((g) => {
                  const group = byGroup[g.key];
                  const shown = g.key === 'done' && !allDone ? group.slice(0, DONE_ROWS) : group;
                  return (
                    <section key={g.key} className={css.group} data-group={g.key} aria-label={g.title}>
                      <h3>
                        {g.title}
                        <span>{countOf(g.key)}</span>
                      </h3>
                      {shown.map((ride, i) => (
                        <RideRow key={ride.pull.id} ride={ride} index={i} oneRepo={oneRepo} />
                      ))}
                      {(shown.length < group.length || (g.key === 'done' && unread.length > 0)) && (
                        <button
                          type="button"
                          className={css.more}
                          disabled={loadingOlder}
                          onClick={() => {
                            setAllDone(true);
                            if (shown.length === group.length) void loadOlder();
                          }}
                        >
                          {loadingOlder ? 'Loading…' : 'Show more'}
                        </button>
                      )}
                      {group.length === 0 && <p className={css.clear}>Nothing here. The line is clear.</p>}
                    </section>
                  );
                })}
              </>
            )}
          </div>
        </>
      )}
      <footer className={css.foot}>
        <GithubIcon width={16} height={16} />
        <span className={css.who}>
          @{account.login}
          {github.fetchedAt ? ` · updated ${formatAgo(github.fetchedAt)}` : ''}
        </span>
        {note && <span className={css.note}>{note}</span>}
        <span className={css.gap} />
        {!github.reconnect && (
          <IconButton
            size="sm"
            variant="ghost"
            label="Check GitHub now"
            icon={<RefreshIcon className={refreshing ? 'spin' : undefined} width={16} height={16} />}
            disabled={refreshing}
            onClick={() => void refresh()}
          />
        )}
        <button type="button" className="btn btn-ghost" onClick={() => setSettings(true)}>
          Alerts
        </button>
      </footer>
      {opening && (
        <OpenPullDialog
          onClose={(done) => {
            setOpening(false);
            if (done) setNote(done);
          }}
        />
      )}
      {githubPull && <PullDetails pull={githubPull} onClose={() => actions.setGithubPull(null)} peek={peeks.get(pullKey(githubPull))} />}
      {settings && <PullAlertsDialog onClose={() => setSettings(false)} />}
    </>
  );
}

/**
 * A pull request as a train on its line: the author's face rides to the stop it has reached, and
 * departs from Draft each time the pane opens.
 */
const RideRow = memo(function RideRow({ ride: { pull, at, signal, says, yours }, index, oneRepo }: { ride: Ride; index: number; oneRepo: boolean }) {
  const [sharing, setSharing] = useState(false);
  return (
    <article className={css.ride} data-signal={signal}>
      <a
        className={css.open}
        href={pull.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-haspopup="dialog"
        onClick={(e) => {
          e.preventDefault();
          actions.setGithubPull({ repo: pull.repo, number: pull.number });
        }}
      >
        <small>
          #{pull.number}
          {!oneRepo && ` · ${pull.repo.split('/')[1]}`}
          <span className={css.add}>+{pull.additions}</span>
          <span className={css.del}>−{pull.deletions}</span>
        </small>
        <strong>{pull.title}</strong>
        {(yours || says) && (
          <span className={css.says}>
            {yours && <b>Your review{says && ' · '}</b>}
            {says}
          </span>
        )}
      </a>
      <span
        className={css.track}
        role="img"
        aria-label={`Stop ${at + 1} of ${STOPS.length}, ${STOPS[at]}${says && `: ${says}`}`}
        style={{ '--at': at, '--i': index } as CSSProperties}
      >
        {STOPS.map((name, i) => (
          <span key={name} className={css.stop} data-stop={i < at ? 'past' : i === at ? 'here' : undefined} />
        ))}
        <span className={css.train}>
          <Face login={pull.author} />
        </span>
      </span>
      <span className={css.meta}>
        {pull.review === 'approved' && pull.approvedBy?.length && !pull.mergedAt ? (
          pull.approvedBy.map((login) => <Face key={login} login={login} label={`Approved by ${login}`} />)
        ) : pull.comments > 0 ? (
          <>
            <CommentIcon width={13} height={13} aria-label="Comments" />
            {pull.comments} ·{' '}
          </>
        ) : null}
        {shortAgo(pull.mergedAt ?? pull.updatedAt)}
        <span className={css.share}>
          <IconButton
            size="sm"
            variant="ghost"
            label="Share to a chat"
            icon={<ShareIcon width={14} height={14} />}
            onClick={() => setSharing(true)}
          />
        </span>
      </span>
      {sharing && <SharePullDialog pull={pull} onClose={() => setSharing(false)} />}
    </article>
  );
});

function OpenPullDialog({ onClose }: { onClose: (done?: string) => void }) {
  const [branches, setBranches] = useState<BranchChoiceDTO[] | null>(null);
  const [picked, setPicked] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api.githubBranches().then(setBranches, (err: Error) => {
      setBranches([]);
      setError(err.message);
    });
  }, []);

  const repos = new Set(branches?.map((b) => b.repo)).size;

  async function submit() {
    const choice = branches?.[picked];
    if (!choice) return;
    setBusy(true);
    setError('');
    try {
      await api.openPull({ repo: choice.repo, base: choice.base, branch: choice.branch, title: choice.title });
      await refreshGithub();
      onClose(`Opened a draft pull request from ${choice.branch}.`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog title="Open a pull request" onClose={() => onClose()}>
      <p className={styles.note}>Pull requests come from GitHub. Pick a branch whose card has none yet.</p>
      {!branches ? (
        <p className={styles.note}>Loading branches…</p>
      ) : branches.length === 0 && !error ? (
        <p className={styles.note}>Every recent branch already has a pull request.</p>
      ) : (
        <span className="pulls-branches" role="radiogroup" aria-label="Branch">
          {branches.map((b, i) => (
            <label key={`${b.repo}:${b.branch}`} className="pulls-branch">
              <input type="radio" name="branch" checked={picked === i} onChange={() => setPicked(i)} />
              <span>
                {b.branch}
                <small>
                  {b.title}
                  {repos > 1 && ` · ${b.repo}`}
                </small>
              </span>
            </label>
          ))}
        </span>
      )}
      {error && <p className={styles.strong}>{error}</p>}
      <span className="pulls-dialog-foot">
        <button type="button" className="btn btn-secondary" onClick={() => onClose()}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={busy || !branches?.length} onClick={() => void submit()}>
          Open as draft
        </button>
      </span>
    </Dialog>
  );
}

const REQUEST_APPROVAL_URL =
  'https://docs.github.com/en/account-and-profile/setting-up-and-managing-your-personal-account-on-github/managing-your-membership-in-organizations/requesting-organization-approval-for-oauth-apps';

function HiddenOrganizations({ names }: { names: string[] }) {
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const phrase =
    names.length === 1
      ? `The ${list} organization hides its pull requests until one of its owners approves WebChat.`
      : `The organizations ${list} hide their pull requests until their owners approve WebChat.`;
  return (
    <Banner
      status="info"
      icon={<LockIcon width={18} height={18} />}
      title={
        <>
          {phrase}{' '}
          <a className={styles.link} href={REQUEST_APPROVAL_URL} target="_blank" rel="noopener noreferrer">
            You can ask for that approval on GitHub.
          </a>
        </>
      }
    />
  );
}

function NotConfigured() {
  return (
    <div className="github-card">
      <span className="github-card-icon">
        <GithubIcon width={30} height={30} />
      </span>
      <h2>GitHub is not set up here</h2>
      <p>
        The person who runs this WebChat needs to create a GitHub OAuth App and set GITHUB_CLIENT_ID and
        GITHUB_CLIENT_SECRET. docs/hosting.md in the WebChat repository explains how.
      </p>
    </div>
  );
}

function ConnectCard({ alertsWhileClosed }: { alertsWhileClosed: boolean }) {
  return (
    <div className="github-card">
      <span className="github-card-icon">
        <GithubIcon width={30} height={30} />
      </span>
      <h2>Follow your pull requests</h2>
      <p>
        Connect your GitHub account to see the pull requests waiting for your review, and how your own are doing:
        checks, reviews, comments, and conflicts.{' '}
        {alertsWhileClosed
          ? 'WebChat alerts you when they change, even with this tab closed.'
          : 'WebChat alerts you when they change while any of its tabs is open.'}
      </p>
      <button type="button" className="btn btn-primary github-connect" onClick={connectGithub}>
        <GithubIcon width={18} height={18} />
        Connect GitHub
      </button>
      <p className="github-fineprint">
        GitHub will ask for access to your repositories, private ones included: it has no read-only access for them.
        WebChat only reads pull requests. The access token stays on the server, encrypted, and never reaches this
        browser. Disconnecting deletes it and revokes the access on GitHub. An organization that restricts OAuth Apps,
        as a course organization often does, hides its pull requests until one of its owners approves WebChat; the pane
        names it when that happens.
      </p>
    </div>
  );
}

const EVENT_TONES: Record<GithubEventKind, Tone> = {
  review_requested: 'info',
  approved: 'ok',
  changes_requested: 'danger',
  commented: 'info',
  checks_failed: 'danger',
  checks_passed: 'ok',
  conflicts: 'warn',
  merged: 'ok',
  closed: 'muted',
  left_line: 'danger',
};

function Activity({ events }: { events: GithubEventDTO[] }) {
  return (
    <section className="github-section">
      <h3>Recent activity</h3>
      {events.length === 0 ? (
        <p className={styles.note}>Reviews, checks, comments, and merges on these pull requests will show up here.</p>
      ) : (
        <List hasDividers isFlush>
          {events.slice(0, 20).map((event) => {
            const { title, body } = describeGithubEvent(event);
            return (
              <ListItem
                key={event.id}
                href={event.url}
                target="_blank"
                rel="noopener noreferrer"
                startContent={<span className={`activity-dot tone-${EVENT_TONES[event.kind]}`} />}
                label={title}
                description={body}
                endContent={formatAgo(event.createdAt)}
              />
            );
          })}
        </List>
      )}
    </section>
  );
}

export function PullAlertsDialog({ onClose }: { onClose: () => void }) {
  const github = useAppState((s) => s.github);
  return (
    <Dialog title="Pull request alerts" onClose={onClose}>
      {github?.account && <Settings account={github.account} />}
      {github && <Activity events={github.events} />}
    </Dialog>
  );
}

function Settings({ account }: { account: GithubAccountDTO }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setNote('');
    try {
      await work();
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`github-section github-settings ${styles.settings}`}>
      <Switch
        label={
          <span className={styles.withIcon}>
            <BellIcon width={16} height={16} />
            Alerts for pull request changes
          </span>
        }
        description="Review requests, reviews, checks, comments, conflicts, and merges. They arrive like messages."
        value={account.notify}
        disabled={busy}
        onChange={(checked) => void act(() => setGithubNotify(checked))}
      />
      <div className="github-account">
        <GithubIcon width={18} height={18} />
        <span>
          Connected as <strong>@{account.login}</strong>
          {account.name ? ` (${account.name})` : ''}
        </span>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={async () => {
            const yes = await confirmAction({
              title: 'Disconnect GitHub?',
              body: 'WebChat deletes its access token and stops watching your pull requests.',
              confirmLabel: 'Disconnect',
            });
            if (yes) void act(disconnectGithub);
          }}
        >
          Disconnect
        </button>
      </div>
      {note && <p className={styles.strong}>{note}</p>}
    </section>
  );
}
