import http from 'node:http';
import { stopServer } from './api/helpers.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { URGENT_RING_SECONDS } from './db.js';
import { LAND_TICK_MS } from './land.js';

const config = loadConfig();
const { app, inviteCode, pollGithub, githubConfigured, landPulls, ringUrgent, sweepFiles, endStreams, close } = await createApp(config);
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(config.port, config.host, resolve));

const SWEEP_MS = 10 * 60_000;
const host = config.host === '0.0.0.0' ? 'localhost' : config.host;
config.logger.info(`WebChat is running at http://${host}:${config.port}`);
config.logger.info(`Database: ${config.databaseUrl ? 'Postgres from DATABASE_URL' : `embedded PGlite in ${config.pgliteDir}`}`);
config.logger.info(`Invite code for new accounts: ${inviteCode}`);

if (githubConfigured && config.githubPollSeconds > 0) {
  const poll = () => pollGithub().catch((error: unknown) => config.logger.error('GitHub poll failed', error));
  void poll();
  setInterval(poll, config.githubPollSeconds * 1000).unref();
}

if (githubConfigured) setInterval(() => landPulls().catch((error: unknown) => config.logger.error('The landing line failed', error)), LAND_TICK_MS).unref();

const ring = () => ringUrgent().catch((error: unknown) => config.logger.error('Urgent ring failed', error));
setInterval(ring, URGENT_RING_SECONDS * 1000).unref();

const sweep = () => sweepFiles().catch((error: unknown) => config.logger.error('The sweep of old files failed', error));
setInterval(sweep, SWEEP_MS).unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    endStreams();
    void stopServer(server, close).finally(() => process.exit(0));
  });
}
