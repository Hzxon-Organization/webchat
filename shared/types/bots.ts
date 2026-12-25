export const BOT_ID = /^[0-9a-f]{16}$/;
export const BOT_FACES = 6;
export const BOT_TONES = ['warm', 'plain', 'strict'] as const;
export const DAILY = /^([01]\d|2[0-3]):[0-5]\d$/;

/** What a bot shows to other people and their bots. */
export interface BotCardDTO {
  id: string;
  name: string;
  face: number;
  job: string;
}

export interface BotDTO extends BotCardDTO {
  tone: (typeof BOT_TONES)[number];
  persona: string;
  team?: number;
  channels: number[];
  daily?: string;
  harness?: string;
  model?: string;
  effort?: string;
  mention?: true;
  watch?: true;
  bots?: true;
  teammates?: true;
  free?: true;
  asleep?: true;
}

/** A teammate's bot: the agent account it runs in, and the team it was announced in. */
export interface FriendBotDTO extends BotCardDTO {
  agent: number;
  team: number;
}

/** What the owner signs to their agent. */
export type BotOrder = { sentAt: number } & BotCommand;

export type BotCommand =
  | { kind: 'save'; bot: BotDTO }
  | { kind: 'remove'; bot: string }
  | { kind: 'say'; bot: string }
  | { kind: 'step'; talk: string }
  | { kind: 'end'; talk: string }
  | { kind: 'settle'; ask: string; yes: boolean };

/** What an agent tells its owner. `from` is when the turn behind it started. */
export type BotReport =
  | { kind: 'saved'; bot: BotDTO }
  | { kind: 'removed'; bot: string }
  | { kind: 'friends'; bots: FriendBotDTO[]; teammates: boolean }
  | { kind: 'said'; bot: string; name: string; from?: number; to?: string; failed?: true }
  | { kind: 'did'; bot: string; from?: number }
  | { kind: 'ask'; bot: string; name: string; from?: number; channel?: number; other?: BotCardDTO }
  | { kind: 'settled'; ask: string; outcome: 'done' | 'declined' | 'failed' }
  | { kind: 'line'; talk: string; title: string; pair: [BotCardDTO, BotCardDTO]; by?: string; from?: number; over?: true };

/** What an agent writes in a team's channels: a bot's post, the bots teammates may talk to, and a line of a talk with one. */
export type BotTeamNote =
  | { kind: 'post'; bot: string; name: string }
  | { kind: 'team'; bots: BotCardDTO[] }
  | { kind: 'wire'; talk: string; title: string; by: BotCardDTO; to: string; agent: number; over?: true; sentAt: number };

export type BotNoteDTO = BotOrder | BotReport | BotTeamNote;

export const mentions = (text: string, name: string) => new RegExp(`(^|[^\\w@])@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'i').test(text);
