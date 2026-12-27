import os from 'node:os';
import path from 'node:path';
import { commandName } from '../shared/command.ts';
import { LIMITS, type AgentQuestion, type PermissionMode, type PlanLimits, type SessionAboutDTO, type SessionEventDTO, type SetupChoice, type TerminalSessionDTO, type TurnSpend } from '../shared/types.ts';
import type { Lab } from './browser.ts';
import { line } from './drafts.ts';
import type { FolderCall } from './folder.ts';
import type { Quiet } from './runner.ts';
import type { Action } from './rulebook.ts';

export const SANDBOX = { on: false };
export const CANCELLED = 'the owner cancelled the run.';
export const REMINDERS = 2;

export function turnSetup(knobs: string[], asked?: { own: boolean; mode?: PermissionMode }) {
  if (!knobs.includes('own') || (SANDBOX.on && !asked?.own)) return { own: false };
  return { own: true, mode: asked?.mode ?? (SANDBOX.on ? undefined : ('auto' as const)) };
}

export interface Ask extends Action {
  detail: string;
  questions?: AgentQuestion[];
  unshown?: true;
  once?: true;
  plan?: string;
  auto?: boolean;
}

export type Reply = { allow: true; answers?: string[]; setMode?: 'auto' } | { allow: false; message: string };

export const strayed = (name: string, tool: string) => new Error(`I ended the turn, because ${name} used a tool this bot was not given: ${tool}.`);

export function shownPath(cwd: string, file: string) {
  const relative = path.relative(cwd, path.resolve(cwd, file));
  return relative.startsWith('..') ? file : relative;
}

export const planLine = (status: unknown, step: string) => `${status === 'completed' ? '[x]' : status === 'in_progress' || status === 'inProgress' ? '[~]' : '[ ]'} ${step}`;

export const questionText = (questions: AgentQuestion[]) =>
  questions.map((q) => [`${q.header && `${q.header}: `}${q.question}`, ...q.options.map((o) => `- ${o.label}${o.description && `: ${o.description}`}`)].join('\n')).join('\n\n');

export function partialReply(json: string) {
  const start = /"reply"\s*:\s*"/.exec(json);
  if (!start) return '';
  let out = '';
  for (let i = start.index + start[0].length; i < json.length; i++) {
    const c = json[i]!;
    if (c === '"') break;
    if (c !== '\\') {
      out += c;
      continue;
    }
    const next = json[++i];
    if (next === undefined || (next === 'u' && i + 4 >= json.length)) break;
    if (next === 'u') {
      out += String.fromCharCode(parseInt(json.slice(i + 1, i + 5), 16));
      i += 4;
    } else out += ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' } as Record<string, string>)[next] ?? next;
  }
  return out;
}

export const diffOf = (removed: string, added: string) => [...(removed ? removed.split('\n').map((l) => `- ${l}`) : []), ...added.split('\n').map((l) => `+ ${l}`)].join('\n');

export const inputLines = (input: object) => Object.entries(input).map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`.replaceAll('\n', '\n  ')).join('\n');

export const cutStep = (s: SessionEventDTO): SessionEventDTO => ({ ...s, title: s.title.slice(0, LIMITS.eventTitleLength), ...(s.label && { label: s.label.slice(0, LIMITS.eventTitleLength) }), ...(s.detail && { detail: s.kind === 'edit' ? s.detail.slice(0, LIMITS.eventDetailLength) : s.detail.slice(-LIMITS.eventDetailLength) }) });

export function doingOf(open: Map<string, SessionEventDTO>) {
  const step = [...open.values()].findLast((s) => s.kind !== 'text');
  return step ? line(step.label ?? (step.kind === 'edit' ? `Editing ${step.title}` : `Running ${commandName(step.title)}`), LIMITS.eventTitleLength) : '';
}

export type Later = { kind: 'began' } | { kind: 'event'; event: SessionEventDTO } | { kind: 'about'; about: SessionAboutDTO } | { kind: 'answer'; answer: unknown; at?: string } | { kind: 'failed'; why: string; reply?: string; at?: string };

/** What a harness says of the owner's plan, or of a turn that ended, whoever asked for it. */
export type UsageNote = { kind: 'plan'; plan: PlanLimits } | { kind: 'turn'; turn: TurnSpend };

export class ForkRefused extends Error {}

export interface Turn {
  cwd: string;
  also?: string[];
  context?: { files?: string; team?: string };
  session: string;
  resume: boolean | 'maybe' | 'terminal';
  /** Where the session starts when it is not there yet: a copy of another one, up to a point its harness gave. */
  fork?: { session: string; at: string };
  message: string;
  schema: object;
  schemas?: object[];
  setup: { instructions?: string; skills?: string };
  own?: boolean;
  talk?: boolean;
  /** A bot's turn: only these tools, none of the harness's own or the owner's setup, behind the wall. */
  bot?: { folder?: FolderCall; web?: boolean };
  model?: string;
  effort?: string;
  mode?: PermissionMode;
  signal: AbortSignal;
  progress?: (sentence: string) => void;
  events?: (event: SessionEventDTO) => void;
  about?: (about: SessionAboutDTO) => void;
  compacted?: () => void;
  point?: (at: string) => void;
  text?: (text: string, thinking?: boolean) => void;
  later?: (note: Later) => void;
  ask?: (ask: Ask) => Promise<Reply>;
  reminders?: number;
  reminded?: () => void;
  quiet?: Quiet;
  lab?: Lab;
  shot?: (file: string, caption: string) => Promise<string>;
}

export interface Harness {
  readonly name: string;
  readonly asks: boolean;
  readonly commits?: boolean;
  refusal(): Promise<string | undefined>;
  warning?(): Promise<string | undefined>;
  readonly secrets?: string[];
  sandboxed?(): Promise<boolean>;
  offers(): { instructions?: string; skills?: string; knobs: string[]; models?: string[]; efforts?: Record<string, string[]>; team?: true };
  found(ask?: { skipModels?: boolean }): Promise<{ path?: string; version?: string; signedIn?: boolean; subscription?: boolean }>;
  apply(choice: SetupChoice): Promise<void>;
  turn(turn: Turn): Promise<unknown>;
  /** Resolves once the session's running turn has the message, and rejects when no turn took it. */
  steer?(session: string, text: string): Promise<void>;
  sessions?(cwd: string): Promise<TerminalSessionDTO[]>;
  end?(session?: string): Promise<void>;
  /** Sets who hears the harness's usage notes. */
  meter?(hear: (note: UsageNote) => void): void;
}

export const isCredential = ([name, value = '']: [string, string | undefined]) =>
  /TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIAL|AUTH/i.test(name) ||
  /^(gh[opsur]_|github_pat_|npm_|sk-|xox[abprs]-|glpat-|AKIA)|:\/\/[^/\s:@]+:[^/\s@]+@/.test(value);

export function secretDirs(dataDir: string) {
  const ghDir = process.env.GH_CONFIG_DIR ?? path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), 'gh');
  const keychains = process.platform === 'darwin' ? [path.join(os.homedir(), 'Library', 'Keychains')] : [];
  return [dataDir, ghDir, ...keychains].filter(Boolean);
}

export function versionAtLeast(found: string | undefined, min: string) {
  const parts = (version: string) => (/^\d+(\.\d+)*/.exec(version)?.[0] ?? '').split('.').map(Number);
  if (!found || !/^\d/.test(found)) return true;
  const [have, need] = [parts(found), parts(min)];
  for (let i = 0; i < Math.max(have.length, need.length); i++) if ((have[i] ?? 0) !== (need[i] ?? 0)) return (have[i] ?? 0) > (need[i] ?? 0);
  return true;
}

export const olderThan = (name: string, found: string | undefined, min: string) =>
  versionAtLeast(found, min) ? undefined : `${name} ${found} is older than ${min}, which I need. Update it.`;

export const lost = (name: string) => `${name} no longer finds that session on this machine, so I cannot go on with it.`;

export const isSlashCommand = (text: string) => /^\/[\w:.-]+(?:\s|$)/.test(text);
