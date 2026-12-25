import crypto from 'node:crypto';
import { alive } from '../agent/pluginFiles.ts';
import { createApp, type WebChatApp } from '../server/app.ts';
import type { Config } from '../server/config.ts';
import { connectPostgres, openPglite, type Sql } from '../server/sql.ts';

const named = process.env.WEBCHAT_TEST_DATABASE_URL;

export async function freshDatabase() {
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
  for (const { datname } of all) if (!alive(Number(datname.split('_')[2]))) await drop(datname);
  url.pathname = name;
  return {
    url: url.href,
    async drop() {
      await drop(name);
      await admin.close();
    },
  };
}

const testDatabase = async () => (process.env.GITHUB_ACTIONS ? undefined : freshDatabase());

function dropOnClose<T extends { close(): Promise<void> }>(resource: T, database?: { drop(): Promise<void> }): T {
  return {
    ...resource,
    async close() {
      await resource.close();
      await database?.drop();
    },
  };
}

export async function createTestApp(config: Config, openDatabase = testDatabase): Promise<WebChatApp> {
  const database = await openDatabase();
  return dropOnClose(await createApp({ ...config, databaseUrl: database?.url }), database);
}

export async function openTestSql(): Promise<Sql> {
  const database = await testDatabase();
  return database ? dropOnClose(connectPostgres({ connectionString: database.url }), database) : openPglite(':memory:');
}
