import path from 'node:path';

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
}

export interface Config {
  port: number;
  host: string;
  databaseUrl: string | undefined;
  databaseCaCert: string | undefined;
  pgliteDir: string;
  inviteCode: string | undefined;
  vapidPublicKey: string | undefined;
  vapidPrivateKey: string | undefined;
  /** Contact for push services: a mailto: address or an https URL (not localhost; Safari rejects it). */
  vapidSubject: string;
  trustProxy: boolean | number | string;
  sessionDays: number;
  extraPushHosts: string[];
  barkApnsKey: string | undefined;
  barkApnsKeyId: string;
  barkApnsTeamId: string;
  barkTokenSecret: string | undefined;
  apnsOrigin: string;
  clientDir: string | null;
  githubClientId: string | undefined;
  githubClientSecret: string | undefined;
  githubCallbackUrl: string | undefined;
  githubAppSlug: string | undefined;
  githubAppClientId: string | undefined;
  githubAppClientSecret: string | undefined;
  githubWebhookSecret: string | undefined;
  githubAppCallbackUrl: string | undefined;
  githubOauthUrl: string;
  githubApiUrl: string;
  githubPollSeconds: number;
  cronSecret: string | undefined;
  build: string | undefined;
  filesDir: string | undefined;
  filesSecret: string | undefined;
  logger: Logger;
}

function parseTrustProxy(value: string | undefined): boolean | number | string {
  if (value === undefined || value === '' || value === 'false') return false;
  if (value === 'true') return true;
  const hops = Number(value);
  return Number.isInteger(hops) ? hops : value;
}

export const consoleLogger: Logger = {
  info: (message) => console.log(message),
  warn: (message) => console.warn(message),
  error: (message, error) => console.error(message, error ?? ''),
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '0.0.0.0',
    databaseUrl: env.DATABASE_URL || undefined,
    databaseCaCert: env.DATABASE_CA_CERT?.replace(/\\n/g, '\n') || undefined,
    pgliteDir: env.PGLITE_DIR ?? path.resolve('data', 'pglite'),
    inviteCode: env.INVITE_CODE || undefined,
    vapidPublicKey: env.VAPID_PUBLIC_KEY || undefined,
    vapidPrivateKey: env.VAPID_PRIVATE_KEY || undefined,
    vapidSubject: env.VAPID_SUBJECT || 'mailto:webchat@example.com',
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    sessionDays: Number(env.SESSION_DAYS ?? 30),
    extraPushHosts: (env.EXTRA_PUSH_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean),
    barkApnsKey: env.BARK_APNS_KEY?.replace(/\\n/g, '\n') || undefined,
    barkApnsKeyId: env.BARK_APNS_KEY_ID || 'LH4T9V5U4R',
    barkApnsTeamId: env.BARK_APNS_TEAM_ID || '5U8LBRXG3A',
    barkTokenSecret: env.BARK_TOKEN_SECRET || undefined,
    apnsOrigin: env.APNS_ORIGIN || 'https://api.push.apple.com',
    clientDir: env.SERVE_CLIENT === 'false' ? null : path.resolve(env.CLIENT_DIR ?? path.join('dist', 'client')),
    githubClientId: env.GITHUB_CLIENT_ID || undefined,
    githubClientSecret: env.GITHUB_CLIENT_SECRET || undefined,
    githubCallbackUrl: env.GITHUB_CALLBACK_URL || undefined,
    githubAppSlug: env.GITHUB_APP_SLUG || undefined,
    githubAppClientId: env.GITHUB_APP_CLIENT_ID || undefined,
    githubAppClientSecret: env.GITHUB_APP_CLIENT_SECRET || undefined,
    githubWebhookSecret: env.GITHUB_WEBHOOK_SECRET || undefined,
    githubAppCallbackUrl: env.GITHUB_APP_CALLBACK_URL || undefined,
    githubOauthUrl: env.GITHUB_OAUTH_URL || 'https://github.com',
    githubApiUrl: env.GITHUB_API_URL || 'https://api.github.com',
    githubPollSeconds: Number(env.GITHUB_POLL_SECONDS ?? 120),
    cronSecret: env.CRON_SECRET || undefined,
    build: env.WEBCHAT_BUILD || undefined,
    filesDir: path.resolve(env.FILES_DIR ?? path.join('data', 'files')),
    filesSecret: env.FILES_SECRET || undefined,
    logger: consoleLogger,
  };
}
