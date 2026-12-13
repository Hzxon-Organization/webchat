// The server's entry point.
import http from 'node:http';
import { stopServer } from './api/helpers.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { URGENT_RING_SECONDS } from './db.js';
import { LAND_TICK_MS } from './land.js';

const config = loadConfig();
const { app, inviteCode, pollGithub, githubConfigured, landPulls, ringUrgent, endStreams, close } = await createApp(config);
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(config.port, config.host, resolve));

const host = config.host === '0.0.0.0' ? 'localhost' : config.host;
config.logger.info(`WebChat is running at http://${host}:${config.port}`);
config.logger.info(`Database: ${config.databaseUrl ? 'Postgres from DATABASE_URL' : `embedded PGlite in ${config.pgliteDir}`}`);
config.logger.info(`Invite code for new accounts: ${inviteCode}`);

// A long-running server checks GitHub on its own, so pull request alerts arrive with every tab closed.
if (githubConfigured && config.githubPollSeconds > 0) {
  const poll = () => pollGithub().catch((error: unknown) => config.logger.error('GitHub poll failed', error));
  // At once as well, or a fresh server would tell the pane for its first interval that nothing polls.
  void poll();
  setInterval(poll, config.githubPollSeconds * 1000).unref();
}

// Pull requests sent to Land merge one at a time, each tested on the newest base (R-112).
if (githubConfigured) setInterval(() => landPulls().catch((error: unknown) => config.logger.error('The landing line failed', error)), LAND_TICK_MS).unref();

// The same for urgent messages: they ring again until read, with every tab closed (D-079).
const ring = () => ringUrgent().catch((error: unknown) => config.logger.error('Urgent ring failed', error));
setInterval(ring, URGENT_RING_SECONDS * 1000).unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    endStreams();
    void stopServer(server, close).finally(() => process.exit(0));
  });
}
