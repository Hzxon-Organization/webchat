import crypto from 'node:crypto';
import { describeGithubEvent } from '../shared/github.js';
import {
  LIMITS,
  showsEveryPush,
  type BranchChoiceDTO,
  type GithubDTO,
  type OpenPullInput,
  type GithubEventDTO,
  type GithubEventKind,
  type PullCheckDTO,
  type PullChecks,
  MERGE_METHODS,
  type MergePullInput,
  type PullDetailsDTO,
  type PullFileDTO,
  type PullFilesDTO,
  type PullListsDTO,
  type PullPageDTO,
  type PullRequestDTO,
  type PullReview,
  type PushPayload,
  type ReviewPullInput,
} from '../shared/types.js';
import { safeEqual } from './auth.js';
import type { Config } from './config.js';
import { isAttentive, type Db, type DroppedGithub } from './db.js';
import type { Push } from './push.js';

/** Lets the token read pull requests in private repositories too. OAuth Apps have no read-only scope for that. */
const SCOPE = 'repo';
export const POLL_INTERVAL_MS = 60_000;
const MANUAL_POLL_INTERVAL_MS = 10_000;
const SCHEDULED_POLL_INTERVAL_MS = POLL_INTERVAL_MS - 5_000;
const PULLS_PER_LIST = 30;
const RECENT_COMMENTS = 10;
const TEAM_REPOS = 10;
const OPEN_PAGES = 10;
const BRANCH_REPOS = 6;
const BRANCHES_PER_REPO = 20;
const MAX_PUSHES_PER_POLL = 3;
const IMPORTANCE: GithubEventKind[] = [
  'closed',
  'checks_passed',
  'commented',
  'merged',
  'approved',
  'conflicts',
  'checks_failed',
  'changes_requested',
  'review_requested',
];
const POLL_CONCURRENCY = 4;
const SCHEDULED_POLL_STALE_MS = 10 * 60_000;
export const REST_API_VERSION = '2022-11-28';

// GitHub answers a request over its limit with 403 or 429 and one of these headers, or with 200 and RATE_LIMITED.
const overLimit = (res: Response) => res.status === 429 || (res.status === 403 && (res.headers.has('retry-after') || res.headers.get('x-ratelimit-remaining') === '0'));
const passes = (error?: GraphqlError) => !error || error.type === 'RATE_LIMITED' || error.message.startsWith('Something went wrong while executing your query');

export class GithubError extends Error {
  constructor(message: string, readonly revoked = false, readonly retry = false) {
    super(message);
  }
}

const PULL_FIELDS = `
fragment Pull on PullRequest {
  id
  number
  title
  url
  isDraft
  updatedAt
  mergedAt
  closed
  headRefName
  additions
  deletions
  reviewDecision
  mergeable
  repository { nameWithOwner }
  author { login }
  comments(last: ${RECENT_COMMENTS}) { totalCount nodes { author { login } } }
  reviews(last: ${RECENT_COMMENTS}, states: [COMMENTED]) { totalCount nodes { author { login } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  reviewRequests(first: ${LIMITS.pullPeople}) {
    nodes { requestedReviewer { ... on User { login } ... on Bot { login } ... on Mannequin { login } } }
  }
  assignees(first: ${LIMITS.pullPeople}) { nodes { login } }
  latestReviews(first: ${LIMITS.pullPeople}) { nodes { state author { login } } }
}`;

/**
 * One search per request: four searches of 30 pull requests in one request ran past GitHub's
 * time limit of about 10 seconds, and GitHub answered 502 (K-102).
 */
const PULLS_QUERY = `
query Pulls($query: String!, $first: Int!) {
  viewer { login }
  search(type: ISSUE, query: $query, first: $first) { nodes { ...Pull } }
}
${PULL_FIELDS}`;

/** GraphQL takes no list of repositories, so each comes in as an owner and a name of its own. */
const repoParams = (count: number) => Array.from({ length: count }, (_, i) => `$o${i}: String!, $n${i}: String!`).join(', ');
const repoVariables = (repos: string[]) =>
  Object.fromEntries(
    repos.flatMap((repo, i) => {
      const [owner, name] = repo.split('/');
      return [
        [`o${i}`, owner],
        [`n${i}`, name],
      ];
    }),
  );

/** A repository's own list has no end. A search stops at 1,000 results. */
const REPO_PULLS_QUERY = `
query RepoPulls($owner: String!, $name: String!, $states: [PullRequestState!], $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    nameWithOwner
    pullRequests(states: $states, first: $first, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes { ...Pull }
    }
  }
}
${PULL_FIELDS}`;

const branchesQuery = (count: number) => `
query Branches(${repoParams(count)}) {
${Array.from(
  { length: count },
  (_, i) => `  r${i}: repository(owner: $o${i}, name: $n${i}) {
    nameWithOwner
    defaultBranchRef { name }
    refs(refPrefix: "refs/heads/", first: ${BRANCHES_PER_REPO}, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
      nodes {
        name
        associatedPullRequests(first: 1) { totalCount }
        target { ... on Commit { messageHeadline committedDate } }
      }
    }
  }`,
).join('\n')}
}`;

interface BranchesRepo {
  nameWithOwner: string;
  defaultBranchRef: { name: string } | null;
  refs: {
    nodes: Array<{
      name: string;
      associatedPullRequests: { totalCount: number };
      target: { messageHeadline?: string; committedDate?: string } | null;
    } | null> | null;
  } | null;
}

const STATES_QUERY = `
query States($ids: [ID!]!) {
  nodes(ids: $ids) { ... on PullRequest { id state mergedBy { login } } }
}`;

const DETAIL_ITEMS = 50;

const PULL_QUERY = `
query Pull($owner: String!, $name: String!, $number: Int!, $ref: String!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id number title url state isDraft body createdAt baseRefName headRefName headRefOid isCrossRepository additions deletions
      mergeable reviewDecision mergeStateStatus isMergeQueueEnabled
      baseRef { compare(headRef: $ref) { behindBy headTarget { oid } } }
      autoMergeRequest { enabledBy { login } }
      repository { nameWithOwner squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed autoMergeAllowed }
      author { login }
      commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: ${DETAIL_ITEMS}) { totalCount nodes {
        __typename
        ... on CheckRun { name status conclusion detailsUrl }
        ... on StatusContext { context state targetUrl }
      } } } } } }
      latestReviews(first: ${LIMITS.pullPeople}) { nodes { state author { login } } }
      reviewRequests(first: ${LIMITS.pullPeople}) {
        nodes { requestedReviewer { ... on User { login } ... on Bot { login } ... on Mannequin { login } } }
      }
      comments(last: ${DETAIL_ITEMS}) { totalCount nodes { author { login } body createdAt url } }
      files(first: ${DETAIL_ITEMS}) { totalCount nodes { path additions deletions } }
    }
  }
}`;

interface PullFile {
  filename: string;
  previous_filename?: string;
  status: PullFileDTO['status'];
  additions: number;
  deletions: number;
  /** GitHub leaves it out of a binary file, a file without changed lines and a diff that is too large. */
  patch?: string;
}

interface PullDetailsResult {
  repository: {
    pullRequest:
      | (Pick<PullNode, 'number' | 'title' | 'url' | 'isDraft' | 'additions' | 'deletions' | 'reviewDecision' | 'mergeable' | 'author' | 'reviewRequests'> & {
          id: string;
          state: 'OPEN' | 'CLOSED' | 'MERGED';
          mergeStateStatus: string;
          headRefOid: string;
          isCrossRepository: boolean;
          isMergeQueueEnabled: boolean;
          /** Null once the base branch is deleted. headTarget lags behind headRefOid for a moment after a push. */
          baseRef: { compare: { behindBy: number; headTarget: { oid: string } } | null } | null;
          autoMergeRequest: { enabledBy: { login: string } | null } | null;
          repository: { nameWithOwner: string; squashMergeAllowed: boolean; mergeCommitAllowed: boolean; rebaseMergeAllowed: boolean; autoMergeAllowed: boolean };
          body: string;
          createdAt: string;
          baseRefName: string;
          headRefName: string;
          commits: { nodes: Array<{ commit: { statusCheckRollup: { state: string; contexts: { totalCount: number; nodes: Array<CheckNode | null> | null } } | null } } | null> | null };
          latestReviews: { nodes: Array<{ state: string; author: { login: string } | null } | null> | null } | null;
          comments: { totalCount: number; nodes: Array<{ author: { login: string } | null; body: string; createdAt: string; url: string } | null> | null };
          files: { totalCount: number; nodes: Array<{ path: string; additions: number; deletions: number } | null> | null } | null;
        })
      | null;
  } | null;
}

type CheckNode =
  | { __typename: 'CheckRun'; name: string; status: string; conclusion: string | null; detailsUrl: string | null }
  | { __typename: 'StatusContext'; context: string; state: string; targetUrl: string | null };

function checkOf(node: CheckNode): PullCheckDTO {
  if (node.__typename === 'StatusContext') {
    const state = checksOf(node.state);
    return { name: node.context, state: state ?? 'pending', url: node.targetUrl };
  }
  const { conclusion } = node;
  const state = node.status !== 'COMPLETED' ? 'pending' : conclusion === 'SUCCESS' ? 'success' : conclusion === 'NEUTRAL' || conclusion === 'SKIPPED' ? 'skipped' : 'failure';
  return { name: node.name, state, url: node.detailsUrl };
}

const MERGE_MUTATIONS: Record<MergePullInput['action'], string> = {
  ready: 'mutation Ready($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }',
  merge:
    'mutation Merge($id: ID!, $method: PullRequestMergeMethod!, $head: GitObjectID!) { mergePullRequest(input: { pullRequestId: $id, mergeMethod: $method, expectedHeadOid: $head }) { clientMutationId } }',
  auto: 'mutation Auto($id: ID!, $method: PullRequestMergeMethod!, $head: GitObjectID!) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method, expectedHeadOid: $head }) { clientMutationId } }',
};

const PULL_HEAD_QUERY = `
query PullHead($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { id headRefOid }
  }
}`;

const REVIEW_MUTATION =
  'mutation Review($id: ID!, $commit: GitObjectID!, $event: PullRequestReviewEvent!, $body: String) { addPullRequestReview(input: { pullRequestId: $id, commitOID: $commit, event: $event, body: $body }) { clientMutationId } }';
// GitHub says UNSTABLE also when every required check passed, so it never means that none is required.
const MERGEABLE_STATES = ['CLEAN', 'UNSTABLE', 'HAS_HOOKS'];

const VERDICTS: Record<string, PullDetailsDTO['reviews'][number]['state']> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes_requested',
  COMMENTED: 'commented',
  DISMISSED: 'dismissed',
};

interface PullNode {
  id?: string;
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  updatedAt: string;
  mergedAt: string | null;
  closed: boolean;
  headRefName: string;
  additions: number;
  deletions: number;
  reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  repository: { nameWithOwner: string };
  author: { login: string } | null;
  comments: { totalCount: number; nodes: Array<{ author: { login: string } | null } | null> | null };
  /** GitHub counts a reply in a review thread as a review too, the author's own replies included. */
  reviews: PullNode['comments'] | null;
  commits: { nodes: Array<{ commit: { statusCheckRollup: { state: string } | null } } | null> | null };
  /**
   * A reviewer is null when the token cannot see it. A team comes back empty: any field of a team
   * needs the read:org scope, and asking for one makes GitHub refuse the whole query.
   */
  reviewRequests: {
    nodes: Array<{ requestedReviewer: { login?: string } | null } | null> | null;
  } | null;
  assignees: { nodes: Array<{ login: string } | null> | null } | null;
  latestReviews: { nodes: Array<{ state: string; author: { login: string } | null } | null> | null } | null;
}

interface PullsResult {
  viewer: { login: string };
  search: { nodes: Array<PullNode | null> | null } | null;
}

interface RepoPullsResult {
  repository: {
    nameWithOwner: string;
    pullRequests: { totalCount: number; pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Array<PullNode | null> | null };
  } | null;
}

interface StatesResult {
  nodes: Array<{ id?: string; state?: 'OPEN' | 'CLOSED' | 'MERGED'; mergedBy?: { login: string } | null } | null>;
}

interface GraphqlError {
  type?: string;
  message: string;
}

/**
 * GitHub names an organization that restricts OAuth Apps in the error it adds for each of its
 * pull requests it left out. Nothing else in the answer says they exist.
 */
const RESTRICTED_ORGANIZATION = /the `([^`]+)` organization has enabled OAuth App access restrictions/g;

export function hiddenOrganizations(errors: GraphqlError[]): string[] {
  const names = new Set<string>();
  for (const error of errors) {
    for (const match of error.message.matchAll(RESTRICTED_ORGANIZATION)) names.add(match[1]!);
  }
  return [...names];
}

const REVIEW: Record<NonNullable<PullNode['reviewDecision']>, PullReview> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes_requested',
  REVIEW_REQUIRED: 'review_required',
};

function checksOf(state: string | undefined): PullChecks {
  if (state === 'SUCCESS') return 'success';
  if (state === 'FAILURE' || state === 'ERROR') return 'failure';
  if (state === 'PENDING' || state === 'EXPECTED') return 'pending';
  return null;
}

const authorsOf = (list: PullNode['comments'] | null) => (list?.nodes ?? []).map((node) => node?.author?.login ?? null);

const reviewersOf = (node: Pick<PullNode, 'reviewRequests'>) =>
  (node.reviewRequests?.nodes ?? []).flatMap((request) => (request?.requestedReviewer?.login ? [request.requestedReviewer.login] : []));

function toPulls(list: { nodes: Array<PullNode | null> | null } | null, before: PullRequestDTO[] = []): PullRequestDTO[] {
  const conflicted = new Set(before.filter((p) => p.conflicts).map((p) => p.id));
  return (list?.nodes ?? []).flatMap((node) => {
    if (!node?.id) return [];
    return [
      {
        id: node.id,
        repo: node.repository.nameWithOwner,
        number: node.number,
        title: node.title,
        url: node.url,
        author: node.author?.login ?? null,
        draft: node.isDraft,
        review: node.reviewDecision ? REVIEW[node.reviewDecision] : null,
        checks: checksOf(node.commits.nodes?.[0]?.commit.statusCheckRollup?.state),
        // GitHub answers UNKNOWN while it works out again whether the pull request merges.
        conflicts: node.mergeable === 'UNKNOWN' ? conflicted.has(node.id) : node.mergeable === 'CONFLICTING',
        comments: node.comments.totalCount,
        commenters: authorsOf(node.comments),
        commentReviews: node.reviews?.totalCount,
        commentReviewers: authorsOf(node.reviews),
        additions: node.additions,
        deletions: node.deletions,
        updatedAt: Date.parse(node.updatedAt),
        reviewers: reviewersOf(node),
        assignees: (node.assignees?.nodes ?? []).flatMap((user) => (user ? [user.login] : [])),
        approvedBy: (node.latestReviews?.nodes ?? []).flatMap((review) =>
          review?.state === 'APPROVED' && review.author ? [review.author.login] : [],
        ),
        branch: node.headRefName,
        mergedAt: node.mergedAt ? Date.parse(node.mergedAt) : null,
        closed: node.closed,
      },
    ];
  });
}

export type NewGithubEvent = Omit<GithubEventDTO, 'id' | 'createdAt'>;

const eventFor = (pull: PullRequestDTO, kind: NewGithubEvent['kind'], actor: string | null = null): NewGithubEvent => ({
  kind,
  repo: pull.repo,
  number: pull.number,
  title: pull.title,
  url: pull.url,
  actor,
});

const newCommenter = (login: string, authors: Array<string | null> = [], count = 0, before = count) =>
  count > before ? authors.slice(before - count).findLast((author) => author && author.toLowerCase() !== login.toLowerCase()) : undefined;

export function comparePulls(before: PullListsDTO, after: PullListsDTO, login: string) {
  const events: NewGithubEvent[] = [];
  const waitingBefore = new Set(before.reviewRequested.map((p) => p.id));
  for (const pull of after.reviewRequested) {
    if (!waitingBefore.has(pull.id)) events.push(eventFor(pull, 'review_requested', pull.author));
  }

  const mineBefore = new Map(before.authored.map((p) => [p.id, p]));
  for (const pull of after.authored) {
    const old = mineBefore.get(pull.id);
    if (!old) continue;
    if (pull.review !== old.review && (pull.review === 'approved' || pull.review === 'changes_requested')) {
      events.push(eventFor(pull, pull.review));
    }
    if (pull.checks === 'failure' && old.checks !== 'failure') events.push(eventFor(pull, 'checks_failed'));
    if (pull.checks === 'success' && (old.checks === 'pending' || old.checks === 'failure')) {
      events.push(eventFor(pull, 'checks_passed'));
    }
    if (pull.conflicts && !old.conflicts) events.push(eventFor(pull, 'conflicts'));
    const commenter =
      newCommenter(login, pull.commenters, pull.comments, old.comments) ??
      newCommenter(login, pull.commentReviewers, pull.commentReviews, old.commentReviews);
    if (commenter) events.push(eventFor(pull, 'commented', commenter));
  }

  const stillOpen = new Set(after.authored.map((p) => p.id));
  const left = before.authored.filter((p) => !stillOpen.has(p.id));
  return { events, left };
}

function tokenCipher(clientSecret: string) {
  const key = Buffer.from(crypto.hkdfSync('sha256', clientSecret, 'webchat', 'github token v1', 32));
  return {
    seal(token: string, userId: number): string {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(String(userId)));
      const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final(), cipher.getAuthTag()]);
      return ['v1', iv.toString('base64url'), data.toString('base64url')].join('.');
    },
    open(sealed: string, userId: number): string | null {
      const [version, iv, data] = sealed.split('.');
      if (version !== 'v1' || !iv || !data) return null;
      try {
        const bytes = Buffer.from(data, 'base64url');
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
        decipher.setAAD(Buffer.from(String(userId)));
        decipher.setAuthTag(bytes.subarray(bytes.length - 16));
        return Buffer.concat([decipher.update(bytes.subarray(0, bytes.length - 16)), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}

export type Github = ReturnType<typeof createGithub>;

export function createGithub(db: Db, push: Push, config: Config) {
  const { githubClientId: clientId, githubClientSecret: clientSecret } = config;
  const configured = Boolean(clientId && clientSecret);
  const tokens = clientSecret ? tokenCipher(clientSecret) : null;

  async function tokenOf(userId: number) {
    const account = tokens ? await db.githubAccount(userId) : undefined;
    const token = account && tokens!.open(account.token, userId);
    if (!token) throw new GithubError('Connect GitHub first.');
    return { account: account!, token };
  }

  async function rest<T>(token: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${config.githubApiUrl}${path}`, {
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'user-agent': 'WebChat',
        'x-github-api-version': REST_API_VERSION,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401) throw new GithubError('GitHub no longer accepts this connection. Connect GitHub again.', true);
    if (res.status >= 400 && res.status < 500) {
      const detail = (await res.json().catch(() => ({}))) as { errors?: Array<{ message?: string }>; message?: string };
      throw new GithubError(`GitHub refused it: ${detail.errors?.[0]?.message ?? detail.message ?? res.status}.`, false, overLimit(res));
    }
    if (!res.ok) throw new GithubError(`GitHub answered ${res.status}. Try again in a few minutes.`, false, true);
    return (await res.json()) as T;
  }

  async function graphql<T>(token: string, query: string, variables: Record<string, unknown>) {
    const res = await fetch(`${config.githubApiUrl}/graphql`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'WebChat' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401) throw new GithubError('GitHub no longer accepts this connection. Connect GitHub again.', true);
    if (!res.ok) throw new GithubError(`GitHub answered ${res.status}. Trying again in a few minutes.`, false, true);
    const body = (await res.json()) as { data?: T | null; errors?: GraphqlError[] };
    const [error] = body.errors ?? [];
    if (!body.data) throw new GithubError(error?.message ?? 'GitHub sent an empty answer.', false, passes(error));
    return { data: body.data, errors: body.errors ?? [] };
  }

  async function pullHead(token: string, repo: string, number: number) {
    const [owner, name] = repo.split('/');
    const { data } = await graphql<{ repository: { pullRequest: { id: string; headRefOid: string } | null } | null }>(token, PULL_HEAD_QUERY, { owner, name, number });
    const pull = data.repository?.pullRequest;
    if (!pull) throw new GithubError('GitHub has no such pull request, or this account cannot see it.');
    return pull;
  }

  /** GitHub answers with no repository when the token cannot see it. */
  async function pullPage(token: string, repo: string, open: boolean, after: string | null, before?: PullRequestDTO[]) {
    const [owner, name] = repo.split('/');
    const states = open ? ['OPEN'] : ['MERGED', 'CLOSED'];
    const { data, errors } = await graphql<RepoPullsResult>(token, REPO_PULLS_QUERY, { owner, name, states, first: PULLS_PER_LIST, after });
    const list = data.repository?.pullRequests;
    const page: PullPageDTO | null = list
      ? { repo: data.repository!.nameWithOwner, total: list.totalCount, next: list.pageInfo.hasNextPage ? list.pageInfo.endCursor : null, pulls: toPulls(list, before) }
      : null;
    return { page, errors };
  }

  async function repoPulls(token: string, repo: string, before: PullRequestDTO[] | undefined) {
    const open: PullRequestDTO[] = [];
    let after: string | null = null;
    for (let i = 0; i < OPEN_PAGES; i++) {
      const { page, errors } = await pullPage(token, repo, true, after, before);
      if (!page) return { pulls: [], finished: [], errors };
      open.push(...page.pulls);
      after = page.next;
      if (!after) break;
    }
    const { page, errors } = await pullPage(token, repo, false, null);
    if (!page) return { pulls: open, finished: [], errors };
    const { pulls, ...finished } = page;
    return { pulls: [...open, ...pulls], finished: [finished], errors };
  }

  async function fetchPulls(token: string, login: string, teamRepos: string[], before: PullListsDTO | null) {
    const scope = 'is:pr is:open archived:false sort:updated-desc';
    const search = (query: string) => graphql<PullsResult>(token, PULLS_QUERY, { query, first: PULLS_PER_LIST });
    const [team, reviewRequested, authored, merged] = await Promise.all([
      Promise.all(
        teamRepos.slice(0, TEAM_REPOS).map((repo) =>
          // A busy repository can run past GitHub's time limit and answer 502.
          repoPulls(token, repo, before?.team).catch(() => {
            const ofRepo = (p: { repo: string }) => p.repo.toLowerCase() === repo.toLowerCase();
            return { pulls: (before?.team ?? []).filter(ofRepo), finished: (before?.finished ?? []).filter(ofRepo), errors: [] };
          }),
        ),
      ),
      search(`${scope} review-requested:${login}`),
      search(`${scope} author:${login}`),
      search(`is:pr is:merged sort:updated-desc author:${login}`),
    ]);
    const pulls: PullListsDTO = {
      reviewRequested: toPulls(reviewRequested.data.search, before?.reviewRequested),
      authored: toPulls(authored.data.search, before?.authored),
      merged: toPulls(merged.data.search),
      team: team.flatMap((repo) => repo.pulls),
      finished: team.flatMap((repo) => repo.finished),
      hiddenOrganizations: hiddenOrganizations([...team, reviewRequested, authored, merged].flatMap((answer) => answer.errors)),
    };
    return { login: reviewRequested.data.viewer.login, pulls };
  }

  async function endings(token: string, left: PullRequestDTO[]): Promise<NewGithubEvent[]> {
    if (left.length === 0) return [];
    const { data } = await graphql<StatesResult>(token, STATES_QUERY, { ids: left.map((p) => p.id) });
    const byId = new Map(left.map((p) => [p.id, p]));
    return data.nodes.flatMap((node) => {
      const pull = node?.id ? byId.get(node.id) : undefined;
      if (!pull) return [];
      if (node!.state === 'MERGED') return [eventFor(pull, 'merged', node!.mergedBy?.login ?? null)];
      if (node!.state === 'CLOSED') return [eventFor(pull, 'closed')];
      return [];
    });
  }

  async function alert(userId: number, events: GithubEventDTO[]) {
    const user = await db.getUser(userId);
    if (!user) return;
    const looking = isAttentive(user);
    // Safari counts a push that shows nothing as silent and revokes the subscription (D-047).
    if (looking && (!user.attentive_endpoint || showsEveryPush(user.attentive_endpoint))) return;
    for (const event of events.slice(-MAX_PUSHES_PER_POLL)) {
      const { title, body } = describeGithubEvent(event);
      const payload: PushPayload = {
        kind: 'github',
        title,
        body,
        bodyPrefix: '',
        urgent: false,
        tag: `github-${event.repo}#${event.number}`,
        conversationId: null,
        messageId: null,
        senderId: null,
        clientId: null,
        envelope: null,
        unreadTotal: null,
        sentAt: event.createdAt,
        url: event.url,
      };
      await push.sendToUser(userId, payload, looking ? user.attentive_endpoint! : undefined);
    }
  }

  async function poll(userId: number, minIntervalMs = POLL_INTERVAL_MS): Promise<void> {
    if (!tokens) return;
    const account = await db.claimGithubPoll(userId, minIntervalMs);
    if (!account) return;
    const token = tokens.open(account.token, userId);
    if (!token) {
      await db.setGithubError(account, 'The server’s GitHub settings changed. Connect GitHub again.', true);
      return;
    }
    try {
      const before = account.pulls ? (JSON.parse(account.pulls) as PullListsDTO) : null;
      const teamRepos = config.githubAppSlug
        ? await db.githubTeamRepos(userId)
        : [...new Set([...(before?.authored ?? []), ...(before?.reviewRequested ?? [])].map((p) => p.repo))];
      const { login, pulls } = await fetchPulls(token, account.login, teamRepos, before);
      const events: NewGithubEvent[] = [];
      if (before) {
        const changes = comparePulls(before, pulls, login);
        events.push(...changes.events, ...(await endings(token, changes.left)));
      }
      const saved = await db.saveGithubPulls(account, login, JSON.stringify(pulls));
      if (!saved || events.length === 0) return;
      events.sort((a, b) => IMPORTANCE.indexOf(a.kind) - IMPORTANCE.indexOf(b.kind));
      const added = await db.addGithubEvents(userId, events);
      if (account.notify) await alert(userId, added);
    } catch (error) {
      if (!(error instanceof GithubError)) config.logger.error(`GitHub poll for user ${userId} failed`, error);
      const message = error instanceof GithubError ? error.message : 'Could not reach GitHub. Trying again in a few minutes.';
      await db.setGithubError(account, message, error instanceof GithubError && error.revoked);
    }
  }

  async function revokeOne({ user_id: userId, github_id: githubId, token: sealedToken }: DroppedGithub) {
    const token = tokens?.open(sealedToken, userId);
    if (!token) return;
    const kept = await db.workingGithubAccounts(userId, githubId);
    // GitHub's documentation does not say that a new sign-in always gets a new token.
    if (kept.some((row) => tokens!.open(row.token, row.user_id) === token)) return;
    // Deleting a grant also ends every other token of that person on GitHub.
    const what = githubId === null || kept.some((row) => row.github_id === githubId) ? 'token' : 'grant';
    const res = await fetch(`${config.githubApiUrl}/applications/${encodeURIComponent(clientId!)}/${what}`, {
      method: 'DELETE',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'content-type': 'application/json',
        'user-agent': 'WebChat',
        'x-github-api-version': REST_API_VERSION,
      },
      body: JSON.stringify({ access_token: token }),
      signal: AbortSignal.timeout(10_000),
    });
    // 404 or 422: the user already revoked it on GitHub.
    if (!res.ok && res.status !== 404 && res.status !== 422) throw new Error(`GitHub answered ${res.status}`);
  }

  const revoke = (dropped: DroppedGithub[]) =>
    Promise.all(
      dropped.map((one) =>
        revokeOne(one).catch((error: unknown) => config.logger.warn(`Could not revoke the GitHub access of user ${one.user_id}: ${String(error)}`)),
      ),
    );

  return {
    configured,

    refresh: (userId: number, manual: boolean) => poll(userId, manual ? MANUAL_POLL_INTERVAL_MS : POLL_INTERVAL_MS),

    async pollAll(): Promise<number> {
      if (!configured) return 0;
      await db.markGithubScheduledPoll();
      const due = await db.githubAccountsDue(SCHEDULED_POLL_INTERVAL_MS);
      const queue = [...due];
      const worker = async () => {
        for (let id = queue.shift(); id !== undefined; id = queue.shift()) await poll(id, SCHEDULED_POLL_INTERVAL_MS);
      };
      await Promise.all(Array.from({ length: POLL_CONCURRENCY }, worker));
      return due.length;
    },

    async view(userId: number): Promise<Omit<GithubDTO, 'appConfigured'>> {
      const account = configured ? await db.githubAccount(userId) : undefined;
      const alertsWhileClosed = configured && (await db.githubScheduledPollAt()) > Date.now() - SCHEDULED_POLL_STALE_MS;
      if (!account) {
        return {
          configured,
          account: null,
          pulls: null,
          events: [],
          fetchedAt: null,
          error: null,
          reconnect: false,
          alertsWhileClosed,
        };
      }
      return {
        configured,
        account: { login: account.login, name: account.name, notify: account.notify },
        pulls: account.pulls ? (JSON.parse(account.pulls) as PullListsDTO) : null,
        events: await db.githubEvents(userId),
        fetchedAt: account.fetched_at,
        error: account.error,
        reconnect: account.revoked,
        alertsWhileClosed,
      };
    },

    beginConnect(userId: number, redirectUri: string): { url: string; cookie: string } {
      const state = crypto.randomBytes(24).toString('base64url');
      const verifier = crypto.randomBytes(32).toString('base64url');
      const url = new URL('/login/oauth/authorize', config.githubOauthUrl);
      url.search = new URLSearchParams({
        client_id: clientId!,
        redirect_uri: redirectUri,
        scope: SCOPE,
        state,
        allow_signup: 'false',
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      }).toString();
      return { url: url.toString(), cookie: [userId, state, verifier].join('.') };
    },

    async completeConnect(userId: number, cookie: string | undefined, state: string, code: string, redirectUri: string) {
      const [cookieUser, cookieState, verifier] = (cookie ?? '').split('.');
      if (Number(cookieUser) !== userId || !cookieState || !verifier || !state || !safeEqual(cookieState, state)) {
        throw new GithubError('The GitHub sign-in expired or was started in another browser. Try again.');
      }
      const res = await fetch(new URL('/login/oauth/access_token', config.githubOauthUrl), {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'WebChat' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
          code_verifier: verifier,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      // GitHub reports a bad code in the body, not always with an error status.
      const data = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
      if (!res.ok || !data.access_token) throw new GithubError(`GitHub refused the sign-in (${data.error ?? res.status}).`);
      const token = tokens!.seal(data.access_token, userId);
      const mine: DroppedGithub = { user_id: userId, github_id: null, token };
      let dropped = [mine];
      try {
        const user = await rest<{ id: number; login: string; name: string | null }>(data.access_token, '/user');
        mine.github_id = user.id;
        const replaced = await db.saveGithubAccount(userId, { githubId: user.id, login: user.login, name: user.name, token });
        if (!replaced) throw new GithubError('The WebChat account was deleted during the sign-in.');
        dropped = replaced;
      } finally {
        await revoke(dropped);
      }
    },

    setNotify: (userId: number, notify: boolean) => db.setGithubNotify(userId, notify),

    async branches(userId: number): Promise<BranchChoiceDTO[]> {
      const [{ account, token }, teamRepos] = await Promise.all([tokenOf(userId), db.githubTeamRepos(userId)]);
      const lists = account.pulls ? (JSON.parse(account.pulls) as PullListsDTO) : null;
      const repos = [...new Set([...teamRepos, ...(lists?.authored ?? []).map((p) => p.repo)])].slice(0, BRANCH_REPOS);
      if (repos.length === 0) return [];
      const { data } = await graphql<Record<string, BranchesRepo | null>>(token, branchesQuery(repos.length), repoVariables(repos));
      return Object.values(data)
        .flatMap((repo) =>
          (repo?.refs?.nodes ?? []).flatMap((ref) =>
            ref && repo!.defaultBranchRef && ref.name !== repo!.defaultBranchRef.name && ref.associatedPullRequests.totalCount === 0
              ? [
                  {
                    repo: repo!.nameWithOwner,
                    base: repo!.defaultBranchRef!.name,
                    branch: ref.name,
                    title: ref.target?.messageHeadline || ref.name,
                    updatedAt: Date.parse(ref.target?.committedDate ?? '') || 0,
                  },
                ]
              : [],
          ),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async openPull(userId: number, input: OpenPullInput): Promise<{ url: string }> {
      const { token } = await tokenOf(userId);
      const pull = await rest<{ html_url: string }>(token, `/repos/${input.repo}/pulls`, {
        title: input.title,
        head: input.branch,
        base: input.base,
        draft: true,
      });
      await poll(userId, MANUAL_POLL_INTERVAL_MS);
      return { url: pull.html_url };
    },

    async finishedPulls(userId: number, repo: string, after: string | null): Promise<PullPageDTO> {
      const { token } = await tokenOf(userId);
      const { page } = await pullPage(token, repo, false, after);
      if (!page) throw new GithubError('GitHub has no such repository, or this account cannot see it.');
      return page;
    },

    async pull(userId: number, repo: string, number: number): Promise<PullDetailsDTO> {
      const { token } = await tokenOf(userId);
      const [owner, name] = repo.split('/');
      const { data } = await graphql<PullDetailsResult>(token, PULL_QUERY, { owner, name, number, ref: `refs/pull/${number}/head` });
      const pull = data.repository?.pullRequest;
      if (!pull) throw new GithubError('GitHub has no such pull request, or this account cannot see it.');
      const rollup = pull.commits.nodes?.[0]?.commit.statusCheckRollup;
      const allowed = { squash: pull.repository.squashMergeAllowed, merge: pull.repository.mergeCommitAllowed, rebase: pull.repository.rebaseMergeAllowed };
      const compare = pull.baseRef?.compare;
      return {
        id: pull.id,
        repo: pull.repository.nameWithOwner,
        number: pull.number,
        title: pull.title,
        url: pull.url,
        state: pull.state === 'MERGED' ? 'merged' : pull.state === 'CLOSED' ? 'closed' : 'open',
        draft: pull.isDraft,
        author: pull.author?.login ?? null,
        base: pull.baseRefName,
        branch: pull.headRefName,
        body: pull.body,
        createdAt: Date.parse(pull.createdAt),
        additions: pull.additions,
        deletions: pull.deletions,
        conflicts: pull.mergeable === 'CONFLICTING',
        review: pull.reviewDecision ? REVIEW[pull.reviewDecision] : null,
        checks: (rollup?.contexts.nodes ?? []).flatMap((node) => (node ? [checkOf(node)] : [])),
        checksTotal: rollup?.contexts.totalCount ?? 0,
        rollup: checksOf(rollup?.state),
        reviews: (pull.latestReviews?.nodes ?? []).flatMap((review) =>
          review?.author && VERDICTS[review.state] ? [{ login: review.author.login, state: VERDICTS[review.state]! }] : [],
        ),
        requested: reviewersOf(pull),
        comments: {
          total: pull.comments.totalCount,
          list: (pull.comments.nodes ?? []).flatMap((c) => (c ? [{ author: c.author?.login ?? null, body: c.body, at: Date.parse(c.createdAt), url: c.url }] : [])),
        },
        files: { total: pull.files?.totalCount ?? 0, list: (pull.files?.nodes ?? []).flatMap((f) => (f ? [f] : [])) },
        methods: MERGE_METHODS.filter((method) => allowed[method]),
        autoMerge: pull.repository.autoMergeAllowed,
        autoMergeBy: pull.autoMergeRequest ? (pull.autoMergeRequest.enabledBy?.login ?? '') : null,
        mergeable: MERGEABLE_STATES.includes(pull.mergeStateStatus),
        head: pull.headRefOid,
        fork: pull.isCrossRepository,
        behind: compare?.headTarget.oid === pull.headRefOid ? compare.behindBy : null,
        queue: pull.isMergeQueueEnabled,
        line: (await db.landAhead(pull.id)) ?? null,
      };
    },

    async pullFiles(userId: number, repo: string, number: number, page: number): Promise<PullFilesDTO> {
      const { token } = await tokenOf(userId);
      const files = await rest<PullFile[]>(token, `/repos/${repo}/pulls/${number}/files?per_page=${DETAIL_ITEMS}&page=${page}`);
      const { headRefOid: head } = await pullHead(token, repo, number);
      return {
        head,
        next: files.length === DETAIL_ITEMS ? page + 1 : null,
        files: files.map((f) => ({ path: f.filename, from: f.previous_filename ?? null, status: f.status, additions: f.additions, deletions: f.deletions, patch: f.patch ?? null })),
      };
    },

    async mergePull(userId: number, id: string, input: MergePullInput) {
      const { token } = await tokenOf(userId);
      const { errors } = await graphql(token, MERGE_MUTATIONS[input.action], { id, ...(input.action !== 'ready' && { method: input.method.toUpperCase(), head: input.head }) });
      if (errors.length) throw new GithubError(`GitHub refused it: ${errors[0]!.message}`, false, passes(errors[0]));
      await poll(userId, MANUAL_POLL_INTERVAL_MS);
    },

    async reviewPull(userId: number, repo: string, number: number, input: ReviewPullInput): Promise<string | null> {
      const { token } = await tokenOf(userId);
      const pull = await pullHead(token, repo, number);
      if (pull.headRefOid !== input.head) return 'Someone pushed to it since you opened it. Load it again to see the new commits.';
      const { errors } = await graphql(token, REVIEW_MUTATION, {
        id: pull.id,
        commit: input.head,
        event: input.event.toUpperCase(),
        body: input.body || null,
      });
      if (errors.length) throw new GithubError(`GitHub refused it: ${errors[0]!.message}`, false, passes(errors[0]));
      await poll(userId, MANUAL_POLL_INTERVAL_MS);
      return null;
    },

    /** GitHub's updatePullRequestBranch runs in the background and never says which commit it made. */
    async mergeBase(userId: number, { repo, base, branch }: PullDetailsDTO) {
      const { token } = await tokenOf(userId);
      return rest<{ sha: string; parents: Array<{ sha: string }> }>(token, `/repos/${repo}/merges`, { base: branch, head: base });
    },

    async tell(userId: number, event: NewGithubEvent) {
      const added = await db.addGithubEvents(userId, [event]);
      if ((await db.githubAccount(userId))?.notify) await alert(userId, added);
    },

    async disconnect(userId: number) {
      await revoke(await db.deleteGithubAccount(userId));
    },

    revoke,
  };
}
