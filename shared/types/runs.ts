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

export type PromptDTO =
  | { kind: 'prompt'; agent?: number; repo?: string; workspace?: string; sentAt: number; project?: number; harness?: string; asks?: true; own?: true; events?: true; card?: CardAskDTO; model?: string; effort?: string; mode?: PermissionMode; resume?: string; files?: FileDTO[]; skills?: string[]; code?: string }
  | { kind: 'events'; to: string; events: SessionEventDTO[]; about?: SessionAboutDTO }
  | { kind: 'reply'; to: string; sentAt: number; card?: CardAskDTO; model?: string; effort?: string; mode?: PermissionMode; files?: FileDTO[]; handover?: { harness: string; summary?: string; own?: boolean } }
  | { kind: 'summary'; to: string; harness: string; own?: boolean }
  | { kind: 'cancel'; to: string; sentAt: number }
  | { kind: 'answer'; to: string; card?: CardDraftDTO; options?: string[] }
  | { kind: 'failed'; to: string }
  | { kind: 'nocopy'; to: string }
  | { kind: 'clone'; to: string; repo: string; sentAt: number; pick?: ClonePick }
  | { kind: 'note'; to: string };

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

export const listed = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? ''));

const BEFORE_PROGRAM = /^(?:if|then|elif|else|while|until|do|time|exec|sudo|!|\{|\w+=\S*)$/;
const NO_PROGRAM = /^(?:for|done|fi|case|esac)$/;
const TAKES_SUBCOMMAND = /^(?:git|gh|npm|npx|pnpm|yarn|bun|cargo|go|docker)$/;

export function commandName(command: string) {
  const parts = command
    .replace(/<<-?\s*(['"]?)(\w+)\1(.*)\n[\s\S]*?(?:\n\s*\2(?=\n|$)|$)/g, '$3\n')
    .replace(/'[^']*(?:'|$)|"(?:\\.|[^"\\])*(?:"|$)/g, '""')
    .replace(/\$\(/g, ';')
    .replace(/\\\n|[()]/g, ' ')
    .replace(/(^|\s)#.*/g, '$1')
    .replace(/&>|>&/g, '>')
    .split(/&&|\|\||[;&\n]/);
  const names = parts.flatMap((part) => {
    const words = part.split('|')[0]!.trim().split(/\s+/);
    while (BEFORE_PROGRAM.test(words[0] ?? '')) words.shift();
    const program = words[0]?.split('/').at(-1) ?? '';
    if (!/^[\w.+-]+$/.test(program) || NO_PROGRAM.test(program)) return [];
    const after = TAKES_SUBCOMMAND.test(program) ? words.slice(1, 3) : [];
    const plain = after.findIndex((word) => !/^[a-z][a-z:-]*$/.test(word));
    return [[program, ...(plain < 0 ? after : after.slice(0, plain))].join(' ')];
  });
  const ran = new Set(names);
  const told = [...ran].filter((name) => name !== 'cd' && name !== 'echo');
  if (!told.length) return [...ran][0] ?? 'a command';
  return listed(told.length > 3 ? [...told.slice(0, 3), `${told.length - 3} more`] : told);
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

export type PermitDTO =
  | { kind: 'question'; request?: number; to?: string; what: 'run' | 'edit' | 'read' | 'fetch' | 'other'; detail: string; expires: number }
  | { kind: 'answer'; to: string; decision: 'once' | 'run' | 'deny'; seen: string; sentAt: number }
  | { kind: 'settled'; to: string; outcome: 'allowed' | 'allowedForRun' | 'denied' | 'expired' | 'stopped' | 'stale' };
