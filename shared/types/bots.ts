export const BOT_ID = /^[0-9a-f]{16}$/;
export const BOT_FACES = 6;
export const BOT_TONES = ['warm', 'plain', 'strict'] as const;
export const DAILY = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface BotCardDTO {
  id: string;
  name: string;
  face: number;
  job: string;
}

export interface BotDTO extends BotCardDTO {
  tone: (typeof BOT_TONES)[number];
  persona: string;
  daily?: string;
  harness?: string;
  model?: string;
  effort?: string;
  bots?: true;
  asleep?: true;
}

export type BotOrder = { sentAt: number } & BotCommand;

export type BotCommand =
  | { kind: 'save'; bot: BotDTO }
  | { kind: 'remove'; bot: string }
  | { kind: 'say'; bot: string }
  | { kind: 'step'; talk: string }
  | { kind: 'end'; talk: string };

export type BotReport =
  | { kind: 'saved'; bot: BotDTO }
  | { kind: 'removed'; bot: string }
  | { kind: 'said'; bot: string; name: string; from?: number; to?: string; failed?: true }
  | { kind: 'did'; bot: string; from?: number }
  | { kind: 'line'; talk: string; title: string; pair: [BotCardDTO, BotCardDTO]; by?: string; from?: number; over?: true };

export type BotNoteDTO = BotOrder | BotReport | { kind: 'post'; bot: string; name: string };

export const mentions = (text: string, name: string) => new RegExp(`(^|[^\\w@])@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'i').test(text);
