import { LIMITS } from '../../shared/types.js';
import type { Querier, Sql } from '../sql.js';
import { type FileRow, one } from './rows.js';
import type { Helpers } from './helpers.js';

/** Counts an upload under a key of `meta`, or answers false once that count reached the limit. */
const countUpload = async (tx: Querier, key: string, limit: number) =>
  (
    await tx.query(
      `INSERT INTO webchat.meta (key, value) VALUES ($1, '1')
       ON CONFLICT (key) DO UPDATE SET value = (webchat.meta.value::int + 1)::text WHERE webchat.meta.value::int < $2
       RETURNING value`,
      [key, limit],
    )
  ).length > 0;

export function filesQueries(sql: Sql, _helpers: Helpers) {
  return {

    // Photos and files (R-005, D-123). A row stands for ciphertext in the store.
    /**
     * Adds an upload's row, or names the first limit it would pass. The limits are checked under a
     * lock, so parallel uploads cannot all pass one before any of their rows exists. The person's
     * come first, so someone over theirs takes nothing from everyone's count.
     */
    insertFile(id: string, conversationId: number, uploaderId: number, size: number, kept = false): Promise<'context_full' | 'own_storage_full' | 'storage_full' | 'own_upload_limit' | 'upload_limit' | null> {
      return sql.transaction(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(7349203)');
        const stored = (await one(
          tx.query<{ own: string; everyone: string }>(
            'SELECT COALESCE(SUM(size) FILTER (WHERE uploader_id = $1), 0) AS own, COALESCE(SUM(size), 0) AS everyone FROM webchat.files',
            [uploaderId],
          ),
        ))!;
        if (kept) {
          // A team's library holds at most this much, across its channels (R-091).
          const library = (await one(
            tx.query<{ total: string }>(
              `SELECT COALESCE(SUM(f.size), 0) AS total FROM webchat.files f JOIN webchat.conversations c ON c.id = f.conversation_id
               WHERE f.kept AND c.project_id = (SELECT project_id FROM webchat.conversations WHERE id = $1)`,
              [conversationId],
            ),
          ))!;
          if (Number(library.total) + size > LIMITS.contextBytes) return 'context_full';
        }
        if (Number(stored.own) + size > LIMITS.storedBytesPerPerson) return 'own_storage_full';
        if (Number(stored.everyone) + size > LIMITS.storedBytes) return 'storage_full';
        const month = `uploads:${new Date().toISOString().slice(0, 7)}`;
        if (!(await countUpload(tx, `${month}:${uploaderId}`, LIMITS.uploadsPerPerson))) return 'own_upload_limit';
        if (!(await countUpload(tx, month, LIMITS.uploadsPerMonth))) return 'upload_limit';
        await tx.query('INSERT INTO webchat.files (id, conversation_id, uploader_id, size, created_at, kept) VALUES ($1, $2, $3, $4, $5, $6)', [
          id,
          conversationId,
          uploaderId,
          size,
          Date.now(),
          kept,
        ]);
        return null;
      });
    },
    getFile: (id: string) => one(sql.query<FileRow>('SELECT * FROM webchat.files WHERE id = $1', [id])),
    /** Ties an upload to the message that names it. False when it is not this sender's in this chat, or is gone. */
    markFileSent: async (id: string, conversationId: number, uploaderId: number) =>
      (
        await sql.query('UPDATE webchat.files SET sent = true WHERE id = $1 AND conversation_id = $2 AND uploader_id = $3 RETURNING id', [
          id,
          conversationId,
          uploaderId,
        ])
      ).length > 0,
    /** Files whose ciphertext goes: past their days, an upload no message followed for an hour, or of a deleted chat or account. A kept file goes only with its chat. */
    sweepableFiles: async (now: number) =>
      (
        await sql.query<{ id: string }>(
          `SELECT f.id FROM webchat.files f JOIN webchat.users u ON u.id = f.uploader_id
           WHERE f.conversation_id IS NULL OR (NOT f.kept AND (f.created_at < $1 OR (NOT f.sent AND f.created_at < $2) OR u.deleted_at IS NOT NULL))`,
          [now - LIMITS.fileDays * 86_400_000, now - 3_600_000],
        )
      ).map((r) => r.id),
    deleteFiles: async (ids: string[]) => {
      await sql.query('DELETE FROM webchat.files WHERE id = ANY($1::text[])', [ids]);
    },
  };
}
