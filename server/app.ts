import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createApiRouter } from './api.js';
import { randomBytes, toBase64Url } from '../shared/e2ee.js';
import { BUILD_HEADER } from '../shared/types.js';
import { randomInviteCode } from './auth.js';
import { createBark } from './bark.js';
import { diskStore } from './files.js';
import type { Config } from './config.js';
import { openDb } from './db.js';
import { createGithub } from './github.js';
import { createGithubApp } from './githubApp.js';
import { createLand } from './land.js';
import { ringUrgent } from './notify.js';
import { createPush } from './push.js';
import { createRings, watchWrites, type Rings } from './rings.js';
import { connectPostgres, openPglite, RefusedParameter, type Sql } from './sql.js';

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

const COMPRESS_FROM = 1400;
const FASTEST = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 } };

export interface WebChatApp {
  app: express.Express;
  inviteCode: string;
  sql: Sql;
  pollGithub(): Promise<number>;
  githubConfigured: boolean;
  landPulls(now?: number): Promise<void>;
  ringUrgent(): Promise<number>;
  sweepFiles(): Promise<void>;
  endStreams(): void;
  close(): Promise<void>;
}

async function connect(config: Config): Promise<Sql> {
  if (!config.databaseUrl) return openPglite(config.pgliteDir);
  let sql: Sql | undefined;
  try {
    sql = connectPostgres({ connectionString: config.databaseUrl, caCert: config.databaseCaCert });
    await sql.query('SELECT 1');
    return sql;
  } catch (error) {
    if (error instanceof RefusedParameter) throw error;
    const { code, name, message } = error as NodeJS.ErrnoException;
    // Once the URL is read, only the errors of node-postgres that carry a code can repeat a part of it.
    const reason = code ?? (sql ? message : name);
    throw new Error(
      `WebChat could not connect to the database in DATABASE_URL (${reason}). The usual cause is a password with a character that must be escaped: write % / ? # @ as %25 %2F %3F %23 %40. Otherwise check the host, port, user and database, and that Postgres runs there. 28P01 means that it refused the password.`,
    );
  }
}

export function buildId(config: Pick<Config, 'build' | 'clientDir'>): string | null {
  if (config.build) return config.build;
  const indexPath = config.clientDir && path.join(config.clientDir, 'index.html');
  if (!indexPath || !fs.existsSync(indexPath)) return null;
  const hash = crypto.createHash('sha256').update(fs.readFileSync(indexPath));
  const workerPath = path.join(path.dirname(indexPath), 'sw.js');
  if (fs.existsSync(workerPath)) hash.update(fs.readFileSync(workerPath));
  return hash.digest('base64url').slice(0, 16);
}

export async function createApp(config: Config): Promise<WebChatApp> {
  let rings: Rings | undefined;
  const sql = watchWrites(await connect(config), (committed) => rings?.notify(committed));
  const db = await openDb(sql);
  rings = createRings(db.stamp, config.logger);
  const build = buildId(config);

  const inviteCode = await db.claimMeta('invite_code', randomInviteCode(), config.inviteCode);
  const kdfSalt = await db.claimMeta('kdf_salt', toBase64Url(randomBytes(16)));

  const bark = await createBark(db, config);
  const push = await createPush(db, config, bark);
  const github = createGithub(db, push, config);
  const githubApp = createGithubApp(db, config);
  const land = createLand(db, github, config);
  const files = config.filesDir
    ? diskStore(config.filesDir, await db.claimMeta('files_secret', toBase64Url(randomBytes(32)), config.filesSecret), db.knownFiles)
    : null;
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    next();
  });
  if (build) {
    app.use('/api', (_req, res, next) => {
      res.setHeader(BUILD_HEADER, build);
      next();
    });
  }
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json = (body) => {
      const text = JSON.stringify(body);
      res.type('json').vary('Accept-Encoding');
      if (text.length < COMPRESS_FROM || !req.acceptsEncodings('br')) return res.send(text);
      return res.setHeader('Content-Encoding', 'br').send(zlib.brotliCompressSync(text, FASTEST));
    };
    next();
  });
  // GitHub signs the webhook's exact bytes, so that route gets them unparsed. A pull request's
  // description alone can be 65,536 characters. The JSON parser below leaves a parsed body alone.
  app.use('/api/github/webhook', express.raw({ type: () => true, limit: '1mb' }));
  if (files?.router) app.use('/api', files.router);
  const { router, sweepFiles } = createApiRouter({ db, rings, push, bark, github, githubApp, land, files, config, inviteCode, kdfSalt });
  app.use('/api', express.json({ limit: '256kb' }), router);
  app.use('/api', (error: { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    const status = error.status ?? 500;
    if (status >= 500) config.logger.error('API error', error);
    const message =
      error.type === 'entity.too.large'
        ? 'This change is too large to send at once.'
        : status < 500
          ? 'The request could not be read.'
          : 'Something went wrong.';
    res.status(status).json({ error: message });
  });

  const clientDir = config.clientDir;
  if (clientDir && fs.existsSync(path.join(clientDir, 'index.html'))) {
    const immutable = 'public, max-age=31536000, immutable';
    const assetsDir = path.join(clientDir, 'assets');
    const compressed = new Set(fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : []);
    const copiesByPreference = [
      { encoding: 'br', suffix: '.br' },
      { encoding: 'gzip', suffix: '.gz' },
    ];
    app.get('/assets/:name', (req, res, next) => {
      res.vary('Accept-Encoding');
      const { name } = req.params;
      const copy = copiesByPreference.find((c) => compressed.has(name + c.suffix) && req.acceptsEncodings(c.encoding));
      if (!copy) return next();
      res.type(path.extname(name));
      // With `root`, a dot folder above the app, such as `.claude`, does not make it a hidden file.
      res.sendFile(name + copy.suffix, {
        root: assetsDir,
        headers: { 'Content-Encoding': copy.encoding, 'Cache-Control': immutable },
      });
    });
    app.use(
      express.static(clientDir, {
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', immutable);
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
  } else if (clientDir) {
    config.logger.warn(`No built client in ${clientDir}. Run "npm run build", or use "npm run dev".`);
  }

  return {
    app,
    inviteCode,
    sql,
    pollGithub: github.pollAll,
    githubConfigured: github.configured,
    landPulls: land.step,
    ringUrgent: () => ringUrgent(db, push),
    sweepFiles,
    endStreams: rings.close,
    close: () => (rings.close(), db.close()),
  };
}
