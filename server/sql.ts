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

// node-postgres returns BIGINT as a string by default.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

export interface PostgresOptions {
  connectionString: string;
  caCert?: string;
}

// The values of `ssl` that check no certificate in node-postgres, as the sslmode each one stands for.
const UNCHECKED: Record<string, string> = { 0: 'disable', 'no-verify': 'require' };

// The values of Postgres, and `no-verify` of node-postgres.
const SSLMODES = ['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full', 'no-verify'];

// node-postgres builds its own TLS settings from any of these and drops the `ssl` it is given.
const REPLACES_TLS = ['sslrootcert', 'sslcert', 'sslkey', 'sslnegotiation'];

export class RefusedParameter extends Error {}

export function connectPostgres({ connectionString, caCert }: PostgresOptions): Sql & { pool: pg.Pool } {
  const url = new URL(connectionString);
  if (REPLACES_TLS.some((name) => url.searchParams.has(name))) {
    throw new RefusedParameter(`WebChat takes none of ${REPLACES_TLS.join(', ')} in DATABASE_URL. Remove them. To check the server's certificate, set sslmode=verify-full there, and put the text of its CA certificate in DATABASE_CA_CERT when no public CA signed it.`);
  }
  const sslmodes = url.searchParams.getAll('sslmode');
  if (new Set(sslmodes).size > 1 || sslmodes.some((value) => !SSLMODES.includes(value))) {
    throw new RefusedParameter(`WebChat cannot use the sslmode in DATABASE_URL. Give it once, in small letters, as one of ${SSLMODES.join(', ')}. verify-full checks the server's certificate.`);
  }
  const ssl = url.searchParams.get('ssl');
  const sslmode = url.searchParams.get('sslmode') || (ssl ? UNCHECKED[ssl] ?? 'verify-full' : '');
  // node-postgres reads both from the URL and would override the ssl object below.
  url.searchParams.delete('sslmode');
  url.searchParams.delete('ssl');
  // node-postgres reads PGSSLNEGOTIATION when `sslnegotiation` is undefined.
  const target = { connectionString: url.toString(), sslnegotiation: 'postgres' } as const;
  // node-postgres connects to a `host` in the query instead of the one before it.
  const { host } = new pg.Client(target);
  const local = host.startsWith('/') || ['localhost', '127.0.0.1', '::1'].includes(host);
  const plain = local ? !['require', 'verify-ca', 'verify-full'].includes(sslmode) : sslmode === 'disable';
  const verified = !plain && (sslmode.startsWith('verify-') || Boolean(caCert));
  if (!local && !verified) {
    console.warn('The connection to Postgres is not verified, so someone in between could read and change the data. Set sslmode=verify-full in DATABASE_URL to check its certificate, and DATABASE_CA_CERT when no public CA signed it.');
  }
  const pool = new pg.Pool({
    ...target,
    // node-postgres reads PGSSLMODE when `ssl` is undefined.
    // Node checks the certificate against the public CAs when `ca` is undefined.
    ssl: plain ? false : verified ? { ca: caCert } : { rejectUnauthorized: false },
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
