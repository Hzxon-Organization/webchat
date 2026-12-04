import type { Response } from 'express';
import type { Sql } from './sql.js';

/** A comment on each stream this often, so a proxy that closes quiet connections keeps it open (D-201). */
const KEEP_ALIVE_MS = 25_000;
/** At most this many streams per account; a new one past it ends the oldest. */
const MAX_STREAMS = 10;
/** The least time between two rounds of fingerprint checks, however many writes land. */
const PAUSE_MS = 250;
/** What a statement that may change the sync fingerprint says. A read that names one only costs a check. */
const WRITE = /\b(insert|update|delete)\b/i;

/** Wraps the database so `onWrite` runs after each write has committed. */
export function watchWrites(sql: Sql, onWrite: () => void): Sql {
  return {
    ...sql,
    async query<T>(text: string, params?: unknown[]) {
      const rows = await sql.query<T>(text, params);
      if (WRITE.test(text)) onWrite();
      return rows;
    },
    async transaction(work) {
      const result = await sql.transaction(work);
      onWrite();
      return result;
    },
  };
}

/**
 * The streams of `GET /api/events`, held in memory by account (D-201). A stream carries no content:
 * `ring` only tells the page or agent to check in with `POST /api/sync`, which stays the one road
 * for content. A ring goes out when a write changes the account's fingerprint.
 */
export function createRings(stamp: (userId: number) => Promise<string>, logger: { error: (message: string, error?: unknown) => void }) {
  const streams = new Map<number, Set<Response>>();
  const stamps = new Map<number, string>();
  let rounding = false;
  let again = false;
  let closing = false;

  /** Checks every account that holds a stream, and rings those whose fingerprint changed. */
  async function round() {
    if (rounding) {
      again = true;
      return;
    }
    rounding = true;
    try {
      do {
        again = false;
        await Promise.all(
          [...streams.keys()].map(async (userId) => {
            const now = await stamp(userId);
            const before = stamps.get(userId);
            if (before === undefined || before === now) return;
            stamps.set(userId, now);
            for (const res of streams.get(userId) ?? []) res.write('event: ring\ndata: {}\n\n');
          }),
        );
        if (!closing) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
      } while (again && !closing);
    } catch (error) {
      if (!closing) logger.error('Ring round failed', error);
    } finally {
      rounding = false;
    }
  }

  const keepAlive = setInterval(() => streams.forEach((set) => set.forEach((res) => res.write(': \n\n'))), KEEP_ALIVE_MS);
  keepAlive.unref();

  return {
    /** Called after any write: the fingerprints may have changed. */
    notify() {
      if (!closing) void round();
    },

    /** Starts the stream. False once the server is stopping. */
    async open(userId: number, res: Response) {
      if (closing) return false;
      // The baseline comes first: the page checks in after it opens, so whatever changes after the
      // baseline either shows in that check-in or rings.
      if (!streams.has(userId)) stamps.set(userId, await stamp(userId));
      const set = streams.get(userId) ?? new Set<Response>();
      streams.set(userId, set);
      if (set.size >= MAX_STREAMS) {
        const oldest = set.values().next().value!;
        set.delete(oldest);
        oldest.end();
      }
      set.add(res);
      res.on('close', () => {
        set.delete(res);
        if (set.size === 0 && streams.get(userId) === set) {
          streams.delete(userId);
          stamps.delete(userId);
        }
      });
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        // A reverse proxy such as nginx would otherwise hold the rings back in a buffer.
        'X-Accel-Buffering': 'no',
      });
      // The delay a browser waits before it reconnects a dropped stream.
      res.write('retry: 3000\n\n');
      return true;
    },

    /** Ends every stream, so a stopping server is not held open by them, and takes no more. */
    close() {
      closing = true;
      clearInterval(keepAlive);
      streams.forEach((set) => set.forEach((res) => res.end()));
      streams.clear();
      stamps.clear();
    },
  };
}

export type Rings = ReturnType<typeof createRings>;
