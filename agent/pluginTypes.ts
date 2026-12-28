import { type LiveDTO, type MessageDTO, type PermissionMode, type RunRequest } from '../shared/types.ts';
import { type TakenRequest } from './client.ts';
import { type Bench } from './bench.ts';
import type { Harness, Turn } from './harness.ts';

export interface AgentStatus {
  text: string;
  paired: boolean;
  asleep: boolean;
  server?: string;
  signedIn?: boolean;
  github?: string;
  refusal?: string;
  linked?: string[];
  folders?: string[];
}

export interface PluginOptions {
  retryAfter?: number[];
  code: string;
  dataDir: string;
  cloneRoot: string;
  harnesses?: Harness[];
  bench?: Bench;
  runner?: { up(): Promise<AbortSignal> };
  find?: () => Promise<Harness[]>;
  pages?: { readonly paged: boolean; message(message: MessageDTO): void; live(live: LiveDTO): void; account(id: number): void; busy(on: boolean): void };
}

export interface Place {
  branch: string;
  worktree: string;
  base: string;
  tip: string;
  pull?: { repo: string; number: number };
}

export interface Watched extends Place {
  taken: TakenRequest;
  request: RunRequest;
  pull: { repo: string; number: number };
  head: string;
  fixes: number;
  seenHead: string;
  seenNote: string;
  seenUpdate?: string;
  told?: string;
  session?: string;
  harness?: string;
  waiting?: Array<{ report: number; line: string; details: string; own?: true }>;
  go?: { review?: number; note: string };
  unfinished?: { paused?: number; reminded?: boolean; stopped?: true; itself?: true; overlap?: Overlap; start?: string };
  stacked?: number;
  stackedTip?: string;
  decisions?: string[];
  cancelled?: true;
  handed?: true;
  moved?: true;
}

export interface Merged {
  taken: TakenRequest;
  pull: { repo: string; number: number };
  oid?: string;
  at: number;
}

export interface Overlap {
  number: number;
  waits: string;
  branch: string;
  since: number;
  files?: string[];
  start?: string;
}

export interface Claimed {
  id: string;
  repo: string;
  card: string;
  branch: string;
  at: number;
}

export interface Planned extends Place {
  taken: TakenRequest;
  request: RunRequest;
  session: string;
  harness: string;
  repo: string;
  body: string;
  at: number;
  cancelled?: true;
}

export interface Answer {
  outcome: 'done' | 'failed' | 'decision';
  note: string;
  title?: string;
  body?: string;
  drafts?: unknown;
  decisions?: unknown;
}

export type Pull = { number: number; title: string; body?: string; headRefName?: string; files?: { path: string }[] };

export interface PullView {
  state: string;
  isDraft: boolean;
  headRefOid: string;
  mergeable: string;
  statusCheckRollup: Array<{ name?: string; context?: string; conclusion?: string; state?: string; detailsUrl?: string }>;
  reviews: Array<{ author: { login: string }; body: string; submittedAt: string }>;
  reviewDecision?: string;
  comments: Array<{ author: { login: string }; body: string; createdAt: string }>;
  updatedAt: string;
  mergeCommit?: { oid: string } | null;
}

export type Filed = ({ kind: 'link'; harness: string } | { kind: 'connect'; repo?: string; dir: string; workspace?: true }) & { at?: number };

export interface Asked {
  kind: 'link' | 'connect';
  what: string;
  dir?: string;
  at: number;
}

export type Who = { taken: TakenRequest; reminders: { left: number }; asks?: true; events?: true; model?: string; effort?: string; mode?: PermissionMode } | { chat: number; to: string; asks?: true; own?: boolean; events?: true; compacted?: () => void; point?: Turn['point']; fork?: Turn['fork']; sent?: Promise<void>; branch?: string; model?: string; effort?: string; mode?: PermissionMode; context?: Turn['context'] };
