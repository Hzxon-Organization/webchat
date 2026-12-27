export const LIMIT_WINDOWS = ['session', 'week', 'fable'] as const;
export type LimitWindow = (typeof LIMIT_WINDOWS)[number];

/** `limits` holds how much of each window is used, from 0 to 100, and `ends` when it resets, in Unix seconds. */
export interface PlanLimits {
  limits: { [window in LimitWindow]?: number };
  ends?: { [window in LimitWindow]?: number };
}

/** `input` leaves out what came from the cache or went into it. */
export interface TokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** A harness that reports no tokens, or no cost, leaves that field out. */
export interface ModelSpend {
  model: string;
  tokens?: TokenCounts;
  usd?: number;
}

export interface TurnSpend {
  ms: number;
  models: ModelSpend[];
}

export interface HarnessSpend extends TurnSpend {
  harness: string;
  turns: number;
}

export const USAGE_SPANS = { today: 1, week: 7, month: 30 } as const;
export type UsageSpan = keyof typeof USAGE_SPANS;

/** `at` is when the harness said it. A span counts whole days of the agent's machine, with today as the last. */
export interface UsageDTO {
  plans: Array<PlanLimits & { harness: string; at: number }>;
  spent: { [span in UsageSpan]: HarnessSpend[] };
}
