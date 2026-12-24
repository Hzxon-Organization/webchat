import crypto from 'node:crypto';
import { createApp, type WebChatApp } from '../server/app.ts';
import type { Config } from '../server/config.ts';
import { connectPostgres, openPglite, type Sql } from '../server/sql.ts';

const named = process.env.WEBCHAT_TEST_DATABASE_URL;

function isRunning(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

async function freshDatabase() {
  if (process.env.GITHUB_ACTIONS) return undefined;
  const url = new URL(named ?? 'postgres://localhost/postgres');
  const admin = connectPostgres({ connectionString: url.href });
  const drop = (name: string) => admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  const name = `webchat_test_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } catch (error) {
    await admin.close();
    if (named) throw error;
    return undefined;
  }
  const all = await admin.query<{ datname: string }>("SELECT datname FROM pg_database WHERE datname ~ '^webchat_test_[0-9]+_[0-9a-f]{8}$'");
  for (const { datname } of all) if (!isRunning(Number(datname.split('_')[2]))) await drop(datname);
  url.pathname = name;
  return {
    url: url.href,
    async drop() {
      await drop(name);
      await admin.close();
    },
  };
}

export async function createTestApp(config: Config): Promise<WebChatApp> {
  const database = await freshDatabase();
  const app = await createApp({ ...config, databaseUrl: database?.url });
  return {
    ...app,
    async close() {
      await app.close();
      await database?.drop();
    },
  };
}

export async function openTestSql(): Promise<Sql> {
  const database = await freshDatabase();
  if (!database) return openPglite(':memory:');
  const sql = connectPostgres({ connectionString: database.url });
  return {
    ...sql,
    async close() {
      await sql.close();
      await database.drop();
    },
  };
}
