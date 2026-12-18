// What the agent needs of a coding agent's command line to work for its owner (D-097). Each
// harness has an adapter, such as claude.ts, that owns its turn, its warning and the setup
// it offers; plugin.ts calls only this and never names a harness.
import os from 'node:os';
import path from 'node:path';
import { LIMITS, type PermissionMode, type SessionAboutDTO, type SessionEventDTO, type SetupChoice, type TerminalSessionDTO } from '../shared/types.ts';
import type { Lab } from './browser.ts';
import type { Quiet } from './runner.ts';
import type { Action } from './rulebook.ts';

/**
 * The one switch for WebChat's sandbox (D-165). Off, every turn of every harness runs in its
 * owner's own setup (`Turn.own`), a card run in Auto. On, turns run as before D-165: restricted
 * arguments, the rulebook, the browser lab, and own setup only where the owner turned it on.
 * An object, so a test of the restricted path can set `on`.
 */
export const SANDBOX = { on: false };
export const CANCELLED = 'the owner cancelled the run.';

/**
 * Whether a turn runs in its owner's own setup, and in which permission mode. A card's turn never
 * asks for own setup, which it gets only while the sandbox is off; a conversation's says whether its
 * signed prompt and setup asked for it (D-157). Both pass the mode their owner picked (R-094). Only an adapter whose knobs hold `own` runs one.
 */
export function turnSetup(knobs: string[], asked?: { own: boolean; mode?: PermissionMode }) {
  if (!knobs.includes('own') || (SANDBOX.on && !asked?.own)) return { own: false };
  return { own: true, mode: asked?.mode ?? (SANDBOX.on ? undefined : ('auto' as const)) };
}

/** What a harness asks before an action: the rulebook's `Action`, and what the owner reads of it. */
export interface Ask extends Action {
  /** The command, the paths or the URL, exactly as the harness gave it, never the model's own description. */
  detail: string;
}

/** The answer to an `Ask`. A refusal's message is a fixed sentence, which the model reads. */
export type Reply = { allow: true } | { allow: false; message: string };

// What every adapter's steps share, so the session's details read the same for each harness (R-072).

/** A file as the folder knows it: one outside the folder shows as given, not as a climb out of it. */
export function shownPath(cwd: string, file: string) {
  const relative = path.relative(cwd, path.resolve(cwd, file));
  return relative.startsWith('..') ? file : relative;
}

/** A plan step as a `[x] Step` line, from the status words each harness uses. */
export const planLine = (status: unknown, step: string) => `${status === 'completed' ? '[x]' : status === 'in_progress' || status === 'inProgress' ? '[~]' : '[ ]'} ${step}`;

/**
 * The `reply` of a structured answer the harness is still writing, as far as its JSON goes, so a
 * conversation's answer shows as it is written (R-080). '' before the reply starts.
 */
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
    // An escape cut off at the end waits for the rest.
    const next = json[++i];
    if (next === undefined || (next === 'u' && i + 4 >= json.length)) break;
    if (next === 'u') {
      out += String.fromCharCode(parseInt(json.slice(i + 1, i + 5), 16));
      i += 4;
    } else out += ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' } as Record<string, string>)[next] ?? next;
  }
  return out;
}

/** An edit's change with every removed line marked - and every added one +, as the page colors a diff (R-106). */
export const diffOf = (removed: string, added: string) => [...(removed ? removed.split('\n').map((l) => `- ${l}`) : []), ...added.split('\n').map((l) => `+ ${l}`)].join('\n');

/** A step cut to `LIMITS`, its detail kept at its end, where a command's output ends. */
export const cutStep = (s: SessionEventDTO): SessionEventDTO => ({ ...s, title: s.title.slice(0, LIMITS.eventTitleLength), ...(s.label && { label: s.label.slice(0, LIMITS.eventTitleLength) }), ...(s.detail && { detail: s.detail.slice(-LIMITS.eventDetailLength) }) });

/** One turn: `message` goes on stdin, never in arguments, which `ps` shows. */
export interface Turn {
  cwd: string;
  /** A project's other folders, which the turn may read and change too (R-088). */
  also?: string[];
  /**
   * The team's context library for an own-setup turn (R-091): a folder of its files to read, and a
   * plugin folder of the skills its owner ticked, as the team's owner approved them. Both are the
   * agent's own copies, written afresh each turn.
   */
  context?: { files?: string; team?: string };
  /** The first turn starts this session; a later one with `resume` continues it. */
  session: string;
  resume: boolean;
  message: string;
  /** The JSON schema the answer must fit. */
  schema: object;
  /** Every schema the turns of this session may use, for a harness that fixes one for its process. */
  schemas?: object[];
  /** What of the owner's setup to load, as they chose (R-039): their instructions file, and a folder of copies of their chosen skills. */
  setup: { instructions?: string; skills?: string };
  /**
   * Runs in the owner's own setup, as their terminal would, with none of WebChat's sandbox or
   * rules: every turn while `SANDBOX` is off (D-165), else only a session its owner started in
   * their words while their setup turns it on (D-157). Only an adapter whose `offers` has the
   * `own` knob gets it.
   */
  own?: boolean;
  /**
   * A teammate's talk-only turn (R-079, D-169): no tool, none of the owner's setup, no MCP server,
   * and no session kept to resume. Only an adapter whose `offers` has the `talk` knob gets it.
   */
  talk?: boolean;
  /** The model the session's controls picked, by a name `offers().models` lists (R-072). */
  model?: string;
  /** The effort level the session's controls picked, by a name `offers().efforts` lists for its model. */
  effort?: string;
  /** The permission mode the session's controls picked, set only with `own`: a restricted run keeps its own (D-115). */
  mode?: PermissionMode;
  signal: AbortSignal;
  /** Takes what the model does now, in a sentence, each time the adapter can tell (D-136). */
  progress?: (sentence: string) => void;
  /** Takes each step of the session as the harness reports it, for the owner's timeline (R-072). */
  events?: (event: SessionEventDTO) => void;
  /** Takes what the session runs with, a part at a time, as the harness says it (R-072). */
  about?: (about: SessionAboutDTO) => void;
  /** Called when the harness compacted the session's context, so its earlier briefs may be summarized away (K-122). */
  compacted?: () => void;
  /**
   * Takes the whole text the harness is writing now, each time it grows, for an adapter that can
   * read its partial output; '' when it became a step. `thinking` marks the agent's reasoning, not
   * its answer. Display only, for the desktop app's page (R-080).
   */
  text?: (text: string, thinking?: boolean) => void;
  /**
   * Asks the owner before an action the harness would ask about, and rejects when the run cannot go
   * on. Set only when the owner's page can show the question; without it an adapter refuses such an
   * action, as it always did (D-120).
   */
  ask?: (ask: Ask) => Promise<Reply>;
  /** Holds the turn's silence timer while `ask` waits for the owner. */
  quiet?: Quiet;
  /** The run's dev server and the proxy its browser goes through, for a harness that browses (R-046). */
  lab?: Lab;
  /** Sends a PNG in the working folder to the owner, as a photo in the run's thread, and says what became of it (R-046). */
  shot?: (file: string, caption: string) => Promise<string>;
}

export interface Harness {
  /** Its name for the owner, such as "Claude Code", which `SetupChoice.off` names. */
  readonly name: string;
  /** Whether it calls `Turn.ask`, which the level an agent names says (AGENT_LEVEL.asks). */
  readonly asks: boolean;
  /** False for one whose sandbox keeps `.git` read-only, so it cannot commit; its leftovers are committed for it. Left out means it commits. */
  readonly commits?: boolean;
  /** Why this laptop cannot run its turns, or undefined. The locked room keeps the secrets from every harness, so this is not an isolation check (D-151). */
  refusal(): Promise<string | undefined>;
  /** What the owner should know about its sandbox while it runs: a managed setting that lets its shell read the owner's secrets. It stops nothing. */
  warning?(): Promise<string | undefined>;
  /**
   * The folders its sandbox keeps from its shell, for a harness that can drive the browser of
   * R-046: the dev server it starts is kept from them too. Left out means it has no browser.
   */
  readonly secrets?: string[];
  /** Whether its shell cannot leave its sandbox now, so a command it asks about needs no owner (D-121). Left out means it can. */
  sandboxed?(): Promise<boolean>;
  /**
   * What of the owner's setup it can load: the instructions file and the skills folder it reads,
   * and the knobs it honors, named as in `SetupChoice`, such as `noAttribution`. It declares a knob
   * only when it honors it without running code outside the sandbox and without changing
   * permission or sandbox mode (D-115), except `own`, which says it can run `Turn.own` (D-157), and
   * `talk`, which says its arguments run `Turn.talk` with no tool (R-079). `team` says it loads
   * `Turn.context`'s folders, and its skills by name, so the prompt may name them (R-091).
   */
  offers(): { instructions?: string; skills?: string; knobs: string[]; models?: string[]; efforts?: Record<string, string[]>; team?: true };
  /**
   * What the laptop has of it: where it is, its version, whether it is signed in, and whether that
   * login is a personal subscription, which only its owner may use (D-182), each left out when it
   * cannot tell.
   */
  found(): Promise<{ path?: string; version?: string; signedIn?: boolean; subscription?: boolean }>;
  /** Takes the owner's choice for its knobs: before any proof or turn, and again whenever it changes. */
  apply(choice: SetupChoice): Promise<void>;
  /** Runs one turn, and resolves to its answer for the schema. */
  turn(turn: Turn): Promise<unknown>;
  /** The newest sessions the owner's terminal started in `cwd`, for a harness that can resume one there (R-072). */
  sessions?(cwd: string): Promise<TerminalSessionDTO[]>;
  /** Ends what an adapter keeps running for a session, once the session is over, or for every session when the agent shuts down. An adapter that starts a process for each turn has nothing to end. */
  end?(session?: string): Promise<void>;
}

/** Whether a variable holds a credential: by its name, by a known token's prefix, or by a password in a URL. */
export const isCredential = ([name, value = '']: [string, string | undefined]) =>
  /TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIAL|AUTH/i.test(name) ||
  /^(gh[opsur]_|github_pat_|npm_|sk-|xox[abprs]-|glpat-|AKIA)|:\/\/[^/\s:@]+:[^/\s@]+@/.test(value);

/**
 * The folders the model must never read: the plugin's, with the agent's keys, and gh's, with the
 * owner's token. On macOS gh keeps that token in the login keychain, whose files a shell reads (K-54).
 */
export function secretDirs(dataDir: string) {
  const ghDir = process.env.GH_CONFIG_DIR ?? path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), 'gh');
  const keychains = process.platform === 'darwin' ? [path.join(os.homedir(), 'Library', 'Keychains')] : [];
  return [dataDir, ghDir, ...keychains].filter(Boolean);
}

/** Whether `found` is at least `min`, comparing dotted numbers up to the first other character. A version that is no number counts as new enough. */
export function versionAtLeast(found: string | undefined, min: string) {
  const parts = (version: string) => (/^\d+(\.\d+)*/.exec(version)?.[0] ?? '').split('.').map(Number);
  if (!found || !/^\d/.test(found)) return true;
  const [have, need] = [parts(found), parts(min)];
  for (let i = 0; i < Math.max(have.length, need.length); i++) if ((have[i] ?? 0) !== (need[i] ?? 0)) return (have[i] ?? 0) > (need[i] ?? 0);
  return true;
}

/** Why an adapter refuses a harness older than the release it needs, or undefined. */
export const olderThan = (name: string, found: string | undefined, min: string) =>
  versionAtLeast(found, min) ? undefined : `${name} ${found} is older than ${min}, which I need. Update it.`;
