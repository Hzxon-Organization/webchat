import { type FileDTO } from './files.js';

export const RUN_PICKUP_MS = 30 * 60_000;

export const SESSION_CODE = /^([A-Z0-9]{1,8})-([1-9]\d{0,5})$/;

export type RunDTO = RunRequest | RunReport | RunCancel | RunFix | RunClone;

export interface RunRequest {
  kind: 'request';
  card: string;
  title: string;
  docId: string;
  section: string;
  runtime: number;
  sentAt?: number;
  repo?: string;
  hash?: string;
  was?: string;
  harness?: string;
  asks?: true;
  events?: true;
  model?: string;
  effort?: string;
  mode?: PermissionMode;
  code?: string;
}

export interface RunReport {
  kind: 'claimed' | 'done' | 'failed' | 'fixing' | 'review' | 'ended' | 'nocopy' | 'stale' | 'decision' | 'merged' | 'closed' | 'draft' | 'progress' | 'paused' | 'planned' | 'note' | 'overlap' | 'reverted';
  request: number;
  note?: string;
  more?: true;
  branch?: string;
  pull?: { repo: string; number: number };
  card?: CardDraftDTO;
  decisions?: string[];
  by?: number;
  waits?: string;
  options?: string[];
}

export interface RunCancel {
  kind: 'cancel';
  request: number;
}

export interface RunFix {
  kind: 'fix';
  request: number;
  review?: number;
  note?: string;
  sentAt: number;
}

export type ClonePick = 'parent' | 'checkout';

export interface RunClone {
  kind: 'clone';
  request: number;
  repo: string;
  sentAt: number;
  pick?: ClonePick;
}

export const cardStatus = (text: string) => /^Status:\s*(.*?)\.?\s*$/.exec(text.split('\n').filter((l) => l.trim())[1] ?? '')?.[1] ?? '';

export const briefText = (card: string, decisions: string[]) => [card.trim(), ...heldDecisions(decisions)].join('\n\n');

export const isHeld = (decision: string) => !cardStatus(decision).toLowerCase().startsWith('superseded');

export const heldDecisions = (decisions: string[]) => decisions.filter(isHeld).map((d) => d.trim());

/** A reply of words alone. One with a file, a card, a start time or its own mode, model or effort needs a turn of its own. */
export const isPlainReply = (p: PromptDTO | null | undefined) => p?.kind === 'reply' && !(p.card || p.files || p.handover || p.mode || p.model || p.effort || p.startAt);

export interface ForkDTO {
  from: string;
  at: string;
}

export type PromptDTO =
  | { kind: 'prompt'; agent?: number; repo?: string; workspace?: string; sentAt: number; project?: number; harness?: string; asks?: true; own?: true; events?: true; card?: CardAskDTO; model?: string; effort?: string; mode?: PermissionMode; resume?: string; files?: FileDTO[]; skills?: string[]; approver?: number; code?: string; worktree?: true; fork?: ForkDTO }
  | { kind: 'events'; to: string; events: SessionEventDTO[]; about?: SessionAboutDTO; took?: string }
  | { kind: 'reply'; to: string; sentAt: number; card?: CardAskDTO; model?: string; effort?: string; mode?: PermissionMode; files?: FileDTO[]; handover?: { harness: string; summary?: string; own?: boolean }; startAt?: number }
  | { kind: 'summary'; to: string; harness: string; own?: boolean }
  | { kind: 'cancel'; to: string; sentAt: number }
  | { kind: 'answer'; to: string; card?: CardDraftDTO; options?: string[]; queue?: string[]; pull?: { repo: string; number: number } }
  | { kind: 'failed'; to: string; queue?: string[] }
  | { kind: 'nocopy'; to: string }
  | { kind: 'clone'; to: string; repo: string; sentAt: number; pick?: ClonePick }
  | { kind: 'note'; to: string }
  | { kind: 'steer'; to: string; message: string; sentAt: number }
  | { kind: 'publish'; to: string; sentAt: number; title: string }
  | { kind: 'due'; schedule: string; at: number };

export type ScheduleDTO =
  | { id: string; sentAt: number; at: string; days: number[]; text: string; repo: string; project?: number; harness?: string; model?: string; effort?: string; mode?: PermissionMode; asks?: true; events?: true; paused?: true }
  | { id: string; sentAt: number; remove: true };

export interface ScheduledTaskDTO {
  id: string;
  sentAt?: number;
  next?: number;
  skipped?: number;
}

export type PermissionMode = 'auto' | 'default' | 'acceptEdits' | 'plan';
export const PERMISSION_MODES: readonly PermissionMode[] = ['auto', 'default', 'acceptEdits', 'plan'];

export interface CardAskDTO {
  kind: 'R' | 'K' | 'D';
  title: string;
  body: string;
}

export interface SessionAboutDTO {
  model?: string;
  mode?: string;
  branch?: string;
  own?: boolean;
  plugins?: number;
  skills?: number;
  hooks?: number;
  mcp?: string[];
  context?: number;
  limits?: { session?: number; week?: number; fable?: number };
  ends?: { session?: number; week?: number; fable?: number };
  window?: number;
  commands?: string[];
  tasks?: string[];
  watch?: string;
  doing?: string;
}

export interface SessionEventDTO {
  kind: 'thinking' | 'read' | 'search' | 'command' | 'edit' | 'tool' | 'text' | 'plan' | 'task';
  title: string;
  label?: string;
  detail?: string;
  at: number;
}

export interface LiveDTO {
  chat: number;
  to: string;
  events?: SessionEventDTO[];
  text?: string;
  thinking?: true;
  doing?: string;
}

export const VERDICTS = ['clear', 'duplicate', 'conflict'] as const;
export type CheckVerdict = (typeof VERDICTS)[number];

export const verdictOf = (raw: unknown, related: number) => VERDICTS.find((v) => v === raw && (v === 'clear') === (related === 0));

export const isCodePath = (id: string) =>
  id.length <= 120 && /^[\w@.-]+(?:\/[\w@.-]+)*$/.test(id) && !/^[DRKQ]-\d+$/.test(id) && !id.split('/').some((s) => s === '.' || s === '..');

export const relatedWords = (kind: 'duplicate' | 'conflict', id: string) =>
  isCodePath(id) ? (kind === 'conflict' ? 'A rule in the repository goes against it:' : 'Already in the code:') : kind === 'conflict' ? 'Goes against' : 'Repeats';

export interface CardDraftDTO {
  kind: 'D' | 'R' | 'K' | 'Q';
  title: string;
  body: string;
  replaces?: { card: string; doc: string; section: string; seen: string };
  checked?: string;
  verdict?: CheckVerdict;
  related?: Array<{ id: string; kind: 'duplicate' | 'conflict'; why: string }>;
  status?: string;
  after?: string;
}

export type BoardSyncDTO =
  | { kind: 'link'; project: number; repo: string; sentAt: number }
  | { kind: 'entries'; to: string; part: number; parts: number; entries: string[] }
  | { kind: 'failed'; to: string }
  | { kind: 'proposal'; project: number; repo: string; card: CardDraftDTO }
  | { kind: 'claims'; project: number; repo: string; claims: Array<{ card: string; pull: number }> };

export const WORKSPACE_ID = /^[0-9a-f]{16}$/;

export const projectRefused = (name: string) => `I could not make the project ${name}: one of its folders is not connected on this machine, or is in another project already.`;

export const folderConnected = (folder: string) => `${folder} is connected already.`;

export const noFolderWindow = (why: string) => `I could not open a folder window: ${why}`;

export interface WorkspaceDTO {
  id: string;
  folder: string;
  repo?: string;
  name?: string;
  also?: string[];
}

export interface CardNoteDTO {
  kind: 'ready' | 'review' | 'waiting';
  card: string;
  docId: string;
  section: string;
}

export type AskDTO =
  | { kind: 'link'; step: 'request'; harness: string }
  | { kind: 'connect'; step: 'request'; repo?: string; folder: string }
  | { kind: 'link'; step: 'approve'; to: string; sentAt: number }
  | { kind: 'connect'; step: 'approve'; to: string; sentAt: number; repo?: string; folder: string }
  | { kind: 'link' | 'connect'; step: 'decline'; to: string; sentAt: number }
  | { kind: 'link' | 'connect'; step: 'done' | 'failed'; to: string; note?: string };

export interface AgentQuestion {
  header: string;
  question: string;
  options: Array<{ label: string; description: string }>;
  multi?: true;
}

export type PermitDTO =
  | { kind: 'question'; request?: number; to?: string; what: 'run' | 'edit' | 'read' | 'fetch' | 'other'; detail: string; questions?: AgentQuestion[]; expires: number }
  | { kind: 'answer'; to: string; decision: 'once' | 'run' | 'deny'; answers?: string[]; seen: string; sentAt: number }
  | { kind: 'settled'; to: string; outcome: 'allowed' | 'allowedForRun' | 'denied' | 'expired' | 'stopped' | 'stale' };
