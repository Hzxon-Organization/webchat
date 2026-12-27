

export type PullChecks = 'success' | 'failure' | 'pending' | null;

export type PullReview = 'approved' | 'changes_requested' | 'review_required' | null;

export interface PullRequestDTO {
  id: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string | null;
  draft: boolean;
  review: PullReview;
  checks: PullChecks;
  conflicts: boolean;
  comments: number;
  commenters?: Array<string | null>;
  commentReviews?: number;
  commentReviewers?: Array<string | null>;
  additions: number;
  deletions: number;
  updatedAt: number;
  reviewers?: string[];
  assignees?: string[];
  approvedBy?: string[];
  branch?: string;
  mergedAt?: number | null;
  closed?: boolean;
}

export interface PullCardDTO {
  repo: string;
  number: number;
  title: string;
  url: string;
  draft: boolean;
  review: PullReview;
  checks: PullChecks;
  conflicts: boolean;
  reviewers?: string[];
  assignees?: string[];
}

export type PullEvent = 'opened' | 'ready' | 'reopened' | 'merged' | 'closed';

export interface GithubCardDTO {
  event: PullEvent;
  pull: PullCardDTO;
  author: string | null;
  actor: string | null;
}

export interface ProjectRepoDTO {
  repoId: number;
  repo: string;
  addedBy: number | null;
  addedAt: number;
}

export interface RepoChoiceDTO {
  repoId: number;
  repo: string;
}

export interface ProjectReposDTO {
  configured: boolean;
  repos: ProjectRepoDTO[];
  choices: RepoChoiceDTO[];
}

export interface LinkRepoInput {
  repoId: number;
}

export interface PullPageDTO {
  repo: string;
  total: number;
  next: string | null;
  pulls: PullRequestDTO[];
}

export interface PullListsDTO {
  reviewRequested: PullRequestDTO[];
  authored: PullRequestDTO[];
  merged?: PullRequestDTO[];
  team?: PullRequestDTO[];
  finished?: Array<Omit<PullPageDTO, 'pulls'>>;
  hiddenOrganizations?: string[];
}

export type GithubEventKind =
  | 'review_requested'
  | 'approved'
  | 'changes_requested'
  | 'commented'
  | 'checks_failed'
  | 'checks_passed'
  | 'conflicts'
  | 'merged'
  | 'closed'
  | 'left_line';

export interface GithubEventDTO {
  id: number;
  kind: GithubEventKind;
  repo: string;
  number: number;
  title: string;
  url: string;
  actor: string | null;
  detail?: string;
  createdAt: number;
}

export interface GithubAccountDTO {
  login: string;
  name: string | null;
  notify: boolean;
}

export interface GithubDTO {
  configured: boolean;
  appConfigured: boolean;
  account: GithubAccountDTO | null;
  pulls: PullListsDTO | null;
  events: GithubEventDTO[];
  fetchedAt: number | null;
  error: string | null;
  reconnect: boolean;
  alertsWhileClosed: boolean;
}

export interface BranchChoiceDTO {
  repo: string;
  base: string;
  branch: string;
  title: string;
  updatedAt: number;
}

export type OpenPullInput = Pick<BranchChoiceDTO, 'repo' | 'base' | 'branch' | 'title'>;

export const isRepoName = (name: string) => name.length <= 200 && /^(?!\.\.?\/)[\w.-]+\/(?!\.\.?$)[\w.-]+$/.test(name);

export interface PullCheckDTO {
  name: string;
  state: 'success' | 'failure' | 'pending' | 'skipped';
  url: string | null;
}

export interface PullDetailsDTO {
  id: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  author: string | null;
  base: string;
  branch: string;
  body: string;
  createdAt: number;
  additions: number;
  deletions: number;
  conflicts: boolean;
  review: PullReview;
  checks: PullCheckDTO[];
  checksTotal: number;
  rollup: PullChecks;
  reviews: Array<{ login: string; state: 'approved' | 'changes_requested' | 'commented' | 'dismissed' }>;
  requested: string[];
  comments: { total: number; list: Array<{ author: string | null; body: string; at: number; url: string }> };
  files: { total: number; list: Array<{ path: string; additions: number; deletions: number }> };
  methods: MergeMethod[];
  autoMerge: boolean;
  autoMergeBy: string | null;
  mergeable: boolean;
  head: string;
  fork: boolean;
  behind: number | null;
  queue: boolean;
  line: number | null;
}

export interface PullFileDTO {
  path: string;
  from: string | null;
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged';
  additions: number;
  deletions: number;
  patch: string | null;
}

export interface PullFilesDTO {
  head: string;
  next: number | null;
  files: PullFileDTO[];
}

export const MERGE_METHODS = ['squash', 'merge', 'rebase'] as const;
export type MergeMethod = (typeof MERGE_METHODS)[number];

export type MergePullInput = { action: 'ready' } | { action: 'merge' | 'auto'; method: MergeMethod; head: string };

export const REVIEW_EVENTS = ['approve', 'comment', 'request_changes'] as const;
export type ReviewEvent = (typeof REVIEW_EVENTS)[number];

export interface ReviewPullInput {
  event: ReviewEvent;
  body: string;
  head: string;
}
