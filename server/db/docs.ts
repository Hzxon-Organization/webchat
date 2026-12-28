import { LIMITS, type DocRevisionDTO, type EnvelopeDTO } from '../../shared/types.js';
import type { Sql } from '../sql.js';
import { DOC_LOCK_MS, type DocRevisionRow, type DocRow, one, toDocRevisionDTO } from './rows.js';
import type { Helpers, KeyRefusal } from './helpers.js';

export function docsQueries(sql: Sql, { docs, keyRefusal, lockLiveUsers }: Helpers) {
  return {

    docsFor: (userId: number) => docs(userId, null),
    docFor: async (userId: number, docId: string) => (await docs(userId, docId))[0],
    getDoc: (docId: string) => one(sql.query<DocRow>('SELECT * FROM webchat.docs WHERE id = $1', [docId])),

    createDoc(docId: string, conversationId: number, userId: number, revisions: Array<{ section: string; envelope: EnvelopeDTO }>) {
      return sql.transaction(async (tx): Promise<KeyRefusal | 'id_taken' | null> => {
        const refused = await keyRefusal(tx, conversationId, userId, revisions.map((r) => r.envelope.kid));
        if (refused) return refused;
        const now = Date.now();
        const created = await tx.query(
          `INSERT INTO webchat.docs (id, conversation_id, created_by, created_at, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, $3, $4) ON CONFLICT (id) DO NOTHING RETURNING id`,
          [docId, conversationId, userId, now],
        );
        if (created.length === 0) return 'id_taken';
        for (const r of revisions) {
          await tx.query(
            `INSERT INTO webchat.doc_revisions (doc_id, section, author_id, envelope, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $5)`,
            [docId, r.section, userId, JSON.stringify(r.envelope), now],
          );
        }
        return null;
      });
    },

    docSections: async (docId: string) =>
      (
        await sql.query<DocRevisionRow>(
          'SELECT DISTINCT ON (section) * FROM webchat.doc_revisions WHERE doc_id = $1 ORDER BY section, id DESC',
          [docId],
        )
      ).map(toDocRevisionDTO),

    docWords: async (docId: string) =>
      (
        await sql.query<DocRevisionRow>(
          `SELECT * FROM webchat.doc_revisions WHERE doc_id = $1 AND id IN (
             SELECT MAX(id) FROM webchat.doc_revisions WHERE doc_id = $1 GROUP BY section, author_id
             UNION SELECT MIN(id) FROM webchat.doc_revisions WHERE doc_id = $1 GROUP BY section) ORDER BY id`,
          [docId],
        )
      ).map(toDocRevisionDTO),

    sectionHistory: async (docId: string, section: string) =>
      (
        await sql.query<DocRevisionRow>(
          `SELECT * FROM webchat.doc_revisions WHERE doc_id = $1 AND section = $2 ORDER BY id DESC LIMIT ${LIMITS.docHistory}`,
          [docId, section],
        )
      ).map(toDocRevisionDTO),

    lockSection: (docId: string, section: string, userId: number, tab: string | null, take = false) =>
      sql.transaction(async (tx) => {
        if (!(await lockLiveUsers(tx, [userId]))) return undefined;
        const now = Date.now();
        const row = await one(
          tx.query<{ user_id: number; held: boolean }>(
            `WITH claimed AS (
               INSERT INTO webchat.doc_locks AS l (doc_id, section, user_id, expires_at, tab) VALUES ($1, $2, $3, $4, $6)
               ON CONFLICT (doc_id, section) DO UPDATE SET user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at, tab = EXCLUDED.tab,
                 revision_id = CASE WHEN l.user_id = EXCLUDED.user_id AND l.tab IS NOT DISTINCT FROM EXCLUDED.tab AND l.expires_at > $5 THEN l.revision_id END
               WHERE l.expires_at <= $5 OR (l.user_id = EXCLUDED.user_id AND ($7::boolean OR l.tab IS NOT DISTINCT FROM EXCLUDED.tab))
               RETURNING user_id
             )
             SELECT user_id, true AS held FROM claimed
             UNION ALL
             SELECT user_id, false FROM webchat.doc_locks WHERE doc_id = $1 AND section = $2 AND NOT EXISTS (SELECT 1 FROM claimed)`,
            [docId, section, userId, now + DOC_LOCK_MS, now, tab, take],
          ),
        );
        return row && { userId: row.user_id, held: row.held };
      }),
    unlockSection: async (docId: string, section: string, userId: number, tab: string | null) => {
      await sql.query('DELETE FROM webchat.doc_locks WHERE doc_id = $1 AND section = $2 AND user_id = $3 AND tab IS NOT DISTINCT FROM $4', [docId, section, userId, tab]);
    },
    unlockTab: async (userId: number, tab: string) => {
      await sql.query('DELETE FROM webchat.doc_locks WHERE user_id = $1 AND tab = $2', [userId, tab]);
    },
    renewSectionLock: async (userId: number, docId: string, section: string, tab: string) => {
      await sql.query(
        `UPDATE webchat.doc_locks l SET expires_at = $4
         WHERE l.doc_id = $1 AND l.section = $2 AND l.user_id = $3 AND (l.tab IS NULL OR l.tab = $5)
           AND EXISTS (SELECT 1 FROM webchat.docs d JOIN webchat.members m ON m.conversation_id = d.conversation_id
                       WHERE d.id = l.doc_id AND m.user_id = l.user_id)`,
        [docId, section, userId, Date.now() + DOC_LOCK_MS, tab],
      );
    },

    saveSection(docId: string, conversationId: number, section: string, userId: number, tab: string | null, envelope: EnvelopeDTO) {
      return sql.transaction(async (tx): Promise<DocRevisionDTO | KeyRefusal | null> => {
        const refused = await keyRefusal(tx, conversationId, userId, [envelope.kid]);
        if (refused) return refused;
        const now = Date.now();
        const lock = await one(
          tx.query<{ revision_id: number | null }>(
            `SELECT revision_id FROM webchat.doc_locks
             WHERE doc_id = $1 AND section = $2 AND user_id = $3 AND expires_at > $4 AND tab IS NOT DISTINCT FROM $5 FOR UPDATE`,
            [docId, section, userId, now, tab],
          ),
        );
        if (!lock) return null;
        const json = JSON.stringify(envelope);
        const row = (await one(
          lock.revision_id
            ? tx.query<DocRevisionRow>('UPDATE webchat.doc_revisions SET envelope = $1, updated_at = $2 WHERE id = $3 RETURNING *', [
                json,
                now,
                lock.revision_id,
              ])
            : tx.query<DocRevisionRow>(
                `INSERT INTO webchat.doc_revisions (doc_id, section, author_id, envelope, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $5) RETURNING *`,
                [docId, section, userId, json, now],
              ),
        ))!;
        await tx.query('UPDATE webchat.doc_locks SET revision_id = $1, expires_at = $2 WHERE doc_id = $3 AND section = $4', [
          row.id,
          now + DOC_LOCK_MS,
          docId,
          section,
        ]);
        await tx.query('UPDATE webchat.docs SET version = version + 1, updated_by = $1, updated_at = $2 WHERE id = $3', [
          userId,
          now,
          docId,
        ]);
        return toDocRevisionDTO(row);
      });
    },
    deleteDoc: async (docId: string) => {
      await sql.query('DELETE FROM webchat.docs WHERE id = $1', [docId]);
    },
  };
}
