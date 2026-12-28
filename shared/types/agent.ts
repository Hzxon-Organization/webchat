import { type PublicKeysDTO, type UserDTO } from './account.js';
import { type UsageDTO } from './usage.js';

export const AGENT_LEVEL = { answers: 1, cards: 2, setup: 4, asks: 8, own: 16, events: 32, controls: 64, sessions: 128, anywhere: 256, switches: 512, lists: 1024, attaches: 2048, runControls: 4096, bots: 16384, botBoards: 32768, botTools: 65536, queues: 131072, steers: 262144, forks: 524288, schedules: 1048576, resumes: 2097152, worktrees: 4194304, changes: 8388608, publishes: 16777216, terminals: 33554432, stops: 67108864 } as const;

export const MAX_AGENT_LEVEL = 2 ** 27;

export const runsCards = (level: number) => (level & AGENT_LEVEL.cards) !== 0;
export const takesSetup = (level: number) => (level & AGENT_LEVEL.setup) !== 0;
export const takesAsks = (level: number) => (level & AGENT_LEVEL.asks) !== 0;
export const takesControls = (level: number) => (level & AGENT_LEVEL.controls) !== 0;
export const listsSessions = (level: number) => (level & AGENT_LEVEL.terminals) !== 0;
export const listsFiles = (level: number) => (level & AGENT_LEVEL.lists) !== 0;
export const takesFiles = (level: number) => (level & AGENT_LEVEL.attaches) !== 0;
export const runsBots = (level: number) => (level & AGENT_LEVEL.bots) !== 0;
export const readsBoards = (level: number) => (level & AGENT_LEVEL.botBoards) !== 0;
export const takesRunControls = (level: number) => (level & AGENT_LEVEL.runControls) !== 0;
export const switchesSetup = (level: number) => (level & AGENT_LEVEL.switches) !== 0;
export const asksAnywhere = (level: number) => (level & AGENT_LEVEL.anywhere) !== 0;
export const takesSchedules = (level: number) => (level & AGENT_LEVEL.schedules) !== 0;
export const queuesReplies = (level: number) => (level & AGENT_LEVEL.queues) !== 0;
export const forksChats = (level: number) => (level & AGENT_LEVEL.forks) !== 0;
export const resumesLater = (level: number) => (level & AGENT_LEVEL.resumes) !== 0;
export const steersTurns = (level: number) => (level & AGENT_LEVEL.steers) !== 0;
export const worksApart = (level: number) => (level & AGENT_LEVEL.worktrees) !== 0;
export const showsChanges = (level: number) => (level & AGENT_LEVEL.changes) !== 0;
export const publishesBranches = (level: number) => (level & AGENT_LEVEL.publishes) !== 0;
export const stopsLate = (level: number) => (level & AGENT_LEVEL.stops) !== 0;

export interface TerminalSessionDTO {
  id: string;
  title: string;
  at: number;
}

export const mentions = (text: string, name: string) => new RegExp(`(^|[^\\w@])@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'i').test(text);

export const WATCH_HANDED = 'Someone else pushed to it · I only wait for its merge or close';

export const ASK_WAIT_MS = 7 * 24 * 60 * 60_000;

export const RESUME_WITHIN_MS = 8 * 24 * 60 * 60_000;

export const setupWords = (c: SetupChoice) => [c.claudeMd && 'your CLAUDE.md', ...c.skills, c.noAttribution && 'no AI attribution', c.own?.length && `your own setup in your ${c.own.join(' and ')} sessions`].filter(Boolean).join(', ') || 'nothing of your Claude setup';

export interface SetupChoice {
  claudeMd: boolean;
  skills: string[];
  noAttribution: boolean;
  linked?: string[];
  off?: string[];
  noPlan?: boolean;
  own?: string[];
  noTalk?: boolean;
  groupOwn?: boolean;
  hiddenModels?: Record<string, string[]>;
}

export const GROUPS = { on: false };

export interface HarnessState {
  name: string;
  version?: string;
  signedIn?: boolean;
  path?: string;
  linked?: boolean;
  attention?: string;
  answers?: string;
  refusal?: string;
  instructions?: string;
  skills?: string;
  knobs: string[];
  models?: string[];
  efforts?: Record<string, string[]>;
}

export const attendedOnly = (name: string) => `${name} runs only when you start it`;

export type HarnessRow = 'linked' | 'attention' | 'found' | 'missing';

export const HARNESS_WARNING: Record<string, string> = {
  Hermes:
    'Hermes runs with no sandbox and loads your own Hermes setup: your config, memory, plugins, hooks and MCP servers. A teammate’s question or card can make it read or change your files and use your tools, such as your email. It can read the agent’s keys too, as any program you run can. Give Hermes a model provider with an API key: a Claude subscription’s login or an Antigravity plugin that uses agy as Hermes’s model breaks Anthropic’s or Google’s terms, and either can lose you that account.',
  Antigravity:
    'Antigravity runs its shell in its own sandbox, apart from your Antigravity setup, but its file, web and MCP tools are outside that sandbox. A repository’s .agents/mcp_config.json would run a command as you, so WebChat refuses a turn in a folder that has one. A file the model writes during a turn can still load before the turn ends.',
};

export const HARNESS_ROW_WORDS: Record<HarnessRow, string> = { linked: 'Linked', attention: 'Linked, needs attention', found: 'Found, not linked', missing: 'Not found' };

export const harnessRow = (h: HarnessState): HarnessRow => (h.linked ? (h.attention ? 'attention' : 'linked') : h.path ? 'found' : 'missing');

export interface PairingPick {
  name: string;
  version?: string;
  signedIn?: boolean;
}

export interface SetupState {
  to: string;
  claudeMd: boolean;
  skills: Array<{ name: string; description: string }>;
  choice: SetupChoice;
  applied?: SetupChoice & { at: number };
  harnesses?: HarnessState[];
  usage?: UsageDTO;
}

export const SKILL_NAME = /^[\w-][\w.-]{0,63}$/;

export const AGENT_RELEASES = 'https://github.com/Hzxon-Organization/webchat/releases/download';

export interface PairingInput {
  id: string;
  keys: PublicKeysDTO;
  proof: string;
  authKey: string;
  picks?: string;
  replaces?: string;
}

export interface PairingDTO {
  keys: PublicKeysDTO;
  proof: string;
  approved: { user: UserDTO; owner: { id: number; keys: PublicKeysDTO }; proof: string } | null;
  picks?: string;
  replaces?: string;
}

export const PAIRING_TTL_MS = 10 * 60_000;

export interface ApprovePairingInput {
  displayName: string;
  proof: string;
}
