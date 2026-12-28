import type { Response } from 'express';
import type { Sql } from './sql.js';

const KEEP_ALIVE_MS = 25_000;
const MAX_STREAMS = 10;
const PAUSE_MS = 250;
const WRITE = /\b(insert|update|delete)\b/i;

export function watchWrites(sql: Sql, onWrite: (committed: boolean) => void): Sql {
  return {
    ...sql,
    async query<T>(text: string, params?: unknown[], planName?: string) {
      const rows = await sql.query<T>(text, params, planName);
      if (WRITE.test(text)) onWrite(false);
      return rows;
    },
    async transaction(work) {
      const result = await sql.transaction(work);
      onWrite(true);
      return result;
    },
  };
}

export function createRings(stamp: (userId: number) => Promise<string>, logger: { error: (message: string, error?: unknown) => void }) {
  const streams = new Map<number, Set<Response>>();
  const stamps = new Map<number, string>();
  let rounding = false;
  let again = false;
  let endPause = () => {};
  let closing = false;

  async function round() {
    if (rounding) {
      again = true;
      return;
    }
    rounding = true;
    try {
      do {
        again = false;
        const hurried = new Promise<void>((resolve) => (endPause = resolve));
        await Promise.all(
          [...streams.keys()].map(async (userId) => {
            const now = await stamp(userId);
            const before = stamps.get(userId);
            if (before === undefined || before === now) return;
            stamps.set(userId, now);
            for (const res of streams.get(userId) ?? []) res.write('event: ring\ndata: {}\n\n');
          }),
        );
        if (!closing) await Promise.race([hurried, new Promise((resolve) => setTimeout(resolve, PAUSE_MS))]);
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
    notify(committed: boolean) {
      if (closing) return;
      void round();
      if (committed) endPause();
    },

    async open(userId: number, res: Response) {
      const now = closing || streams.has(userId) ? undefined : await stamp(userId);
      if (closing) return false;
      if (res.destroyed) return true;
      if (now !== undefined && !streams.has(userId)) stamps.set(userId, now);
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
      res.write('retry: 3000\n\n');
      return true;
    },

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
