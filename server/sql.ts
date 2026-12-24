import fs from 'node:fs';
import pg from 'pg';

export interface Querier {
  query<T>(text: string, params?: unknown[]): Promise<T[]>;
}

export interface Sql extends Querier {
  query<T>(text: string, params?: unknown[], planName?: string): Promise<T[]>;
  transaction<T>(work: (tx: Querier) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// node-postgres returns BIGINT as a string by default. Every BIGINT here is a millisecond timestamp,
// a count or a GitHub id, all far below 2^53, so plain numbers are safe and match what PGlite returns.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

export interface PostgresOptions {
  connectionString: string;
  caCert?: string;
}

export function connectPostgres({ connectionString, caCert }: PostgresOptions): Sql & { pool: pg.Pool } {
  const url = new URL(connectionString);
  // The URL API keeps the brackets around an IPv6 address.
  const plain = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.searchParams.get('sslmode') === 'disable';
  // node-postgres reads sslmode from the URL and would override the ssl object below.
  url.searchParams.delete('sslmode');
  const pool = new pg.Pool({
    connectionString: url.toString(),
    ssl: plain ? undefined : caCert ? { ca: caCert } : { rejectUnauthorized: false },
    max: 3,
    idleTimeoutMillis: 10_000,
  });
  // A pooled connection that dies while idle (a database restart, a pooler recycling it, a network
  // reset) is reported here. Without a listener, Node treats it as uncaught and stops the process.
  pool.on('error', (error) => console.error('Idle database connection closed', error));

  return {
    pool,
    async query<T>(text: string, params?: unknown[], planName?: string) {
      return (await pool.query({ name: planName, text, values: params })).rows as T[];
    },
    async transaction<T>(work: (tx: Querier) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work({ query: async <R>(t: string, p?: unknown[]) => (await client.query(t, p)).rows as R[] });
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

export async function openPglite(dataDir: string): Promise<Sql> {
  // A computed specifier keeps a bundler from packing PGlite (26 MB) into a build that uses Postgres.
  const specifier = '@electric-sql/pglite';
  const { PGlite } = (await import(specifier)) as typeof import('@electric-sql/pglite');
  if (dataDir !== ':memory:') fs.mkdirSync(dataDir, { recursive: true });
  const db = new PGlite(dataDir === ':memory:' ? undefined : dataDir);
  await db.waitReady;

  return {
    async query<T>(text: string, params?: unknown[]) {
      return (await db.query<T>(text, params)).rows;
    },
    transaction<T>(work: (tx: Querier) => Promise<T>) {
      return db.transaction((tx) => work({ query: async <R>(t: string, p?: unknown[]) => (await tx.query<R>(t, p)).rows }));
    },
    close: () => db.close(),
  };
}
