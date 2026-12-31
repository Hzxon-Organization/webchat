import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { createApp, type WebChatApp } from '../server/app.ts';
import type { Config } from '../server/config.ts';
import { connectPostgres, openPglite, type Sql } from '../server/sql.ts';

const named = process.env.WEBCHAT_TEST_DATABASE_URL;

function alive(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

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

export async function skipWithoutPostgres() {
  if (named || process.env.GITHUB_ACTIONS) return false;
  const database = await freshDatabase();
  await database?.drop();
  return !database && 'set WEBCHAT_TEST_DATABASE_URL to a Postgres that may create databases';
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
  const instance = dropOnClose(await createApp({ ...config, databaseUrl: database?.url }), database);
  const storable = new Set<string>();
  const app = express().use('/api', ({ method, path }, res, next) => {
    res.on('finish', () => {
      if (!String(res.getHeader('cache-control')).includes('no-store') && path !== '/events') storable.add(`${method} /api${path}`);
    });
    next();
  });
  return {
    ...instance,
    app: app.use(instance.app),
    async close() {
      await instance.close();
      assert.deepEqual([...storable], [], 'every answer under /api says no-store (D-320)');
    },
  };
}

export async function openTestSql(): Promise<Sql> {
  const database = await testDatabase();
  return database ? dropOnClose(connectPostgres({ connectionString: database.url }), database) : openPglite(':memory:');
}
