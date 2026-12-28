import { type EnvelopeDTO, type MessageDTO, type MessageKind } from '../../shared/types.js';
import type { Sql } from '../sql.js';
import { AGENT_ONLINE_WINDOW_MS, type MessageRow, ONLINE_WINDOW_MS, SYNC_OVERLAP_MS, SYNC_PAGE_BYTES, SYNC_PAGE_SIZE, UNREAD_COUNT, one, toMessageDTO, unreadUrgentFrom } from './rows.js';
import type { Helpers, KeyRefusal } from './helpers.js';

export function messagesQueries(sql: Sql, { markRead, keyRefusal }: Helpers) {
  return {

    insertMessage(
      conversationId: number,
      senderId: number,
      kind: Exclude<MessageKind, 'github'>,
      envelope: EnvelopeDTO,
      urgent: boolean,
      clientId: string,
    ) {
      return sql.transaction(async (tx): Promise<{ message: MessageDTO; repeated: boolean } | KeyRefusal> => {
        const refused = await keyRefusal(tx, conversationId, senderId, [envelope.kid]);
        if (refused) return refused;
        const now = Date.now();
        const row = await one(
          tx.query<MessageRow>(
            `INSERT INTO webchat.messages (conversation_id, sender_id, kind, body, envelope, urgent, client_id, created_at)
             VALUES ($1, $2, $3, '', $4, $5, $6, $7)
             ON CONFLICT (conversation_id, sender_id, client_id) WHERE client_id IS NOT NULL DO NOTHING RETURNING *`,
            [conversationId, senderId, kind, JSON.stringify(envelope), urgent, clientId, now],
          ),
        );
        if (!row) {
          const stored = (await one(
            tx.query<MessageRow>('SELECT * FROM webchat.messages WHERE conversation_id = $1 AND sender_id = $2 AND client_id = $3', [
              conversationId,
              senderId,
              clientId,
            ]),
          ))!;
          return { message: toMessageDTO(stored), repeated: true };
        }
        if (kind === 'message') {
          await tx.query(
            `UPDATE webchat.conversations
             SET last_message_id = GREATEST(last_message_id, $1), last_event_id = GREATEST(last_event_id, $1), updated_at = $2
             WHERE id = $3`,
            [row.id, now, conversationId],
          );
          await markRead(tx, conversationId, senderId, row.id);
        } else {
          await tx.query('UPDATE webchat.conversations SET last_event_id = GREATEST(last_event_id, $1) WHERE id = $2', [
            row.id,
            conversationId,
          ]);
        }
        return { message: toMessageDTO(row), repeated: false };
      });
    },
    messagesBefore: async (conversationId: number, beforeId: number, limit: number, events = false) =>
      (
        await sql.query<MessageRow>(
          `SELECT * FROM webchat.messages WHERE conversation_id = $1 AND id < $2::bigint AND (kind = 'events') = $4 ORDER BY id DESC LIMIT $3`,
          [conversationId, beforeId, limit, events],
        )
      )
        .reverse()
        .map(toMessageDTO),

    async markRead(conversationId: number, userId: number, messageId: number) {
      const newest = await one(
        sql.query<{ last_message_id: number }>('SELECT last_message_id FROM webchat.conversations WHERE id = $1', [
          conversationId,
        ]),
      );
      return markRead(sql, conversationId, userId, Math.min(messageId, newest?.last_message_id ?? 0));
    },

    async markDelivered(userId: number, upTo: Map<number, number>) {
      for (const [conversationId, messageId] of upTo) {
        await sql.query(
          `UPDATE webchat.members m SET last_delivered_id = LEAST($1, c.last_event_id)
           FROM webchat.conversations c
           WHERE c.id = m.conversation_id AND m.conversation_id = $2 AND m.user_id = $3
             AND m.last_delivered_id < LEAST($1, c.last_event_id)`,
          [messageId, conversationId, userId],
        );
      }
    },

    setMuted: async (conversationId: number, userId: number, muted: boolean) => {
      await sql.query('UPDATE webchat.members SET muted = $1 WHERE conversation_id = $2 AND user_id = $3', [muted, conversationId, userId]);
    },

    unreadTotal: async (userId: number) =>
      (
        await one(
          sql.query<{ total: number }>(
            `SELECT COALESCE(SUM(${UNREAD_COUNT}), 0)::int AS total FROM webchat.members m WHERE m.user_id = $1 AND NOT m.muted`,
            [userId],
          ),
        )
      )?.total ?? 0,

    async stamp(userId: number): Promise<string> {
      const row = await one(
        sql.query<{
          messages: string;
          pointers: number;
          chats: number;
          seats: number;
          keyed: number;
          rekeyed: number;
          owners: string;
          people: number;
          withKeys: number;
          online: string | null;
          agents: string | null;
          repos: string | null;
          docs: string;
          locks: string;
          muted: string;
        }>(
          `WITH mine AS (SELECT conversation_id, muted FROM webchat.members WHERE user_id = $1)
           SELECT
             (SELECT COALESCE(string_agg(id || ':' || last_event_id, ',' ORDER BY id), '') FROM webchat.conversations
               WHERE id IN (SELECT conversation_id FROM mine)) AS messages,
             (SELECT COUNT(*)::int FROM webchat.conversations
               WHERE id IN (SELECT conversation_id FROM mine) AND key_id IS NOT NULL) AS keyed,
             -- A deleted account keeps its public keys, so it leaves this count for pages to learn it is gone.
             (SELECT COUNT(*)::int FROM webchat.users WHERE dh_public IS NOT NULL AND deleted_at IS NULL) AS "withKeys",
             -- BIGINT, so two INTEGER pointers near the top of their range cannot overflow the sum.
             (SELECT COALESCE(SUM(last_read_id::bigint + last_delivered_id), 0) FROM webchat.members
               WHERE conversation_id IN (SELECT conversation_id FROM mine)) AS pointers,
             (SELECT COUNT(*)::int FROM mine) AS chats,
             -- Join times rather than a count, so one person leaving and another joining between
             -- two check-ins still changes it.
             (SELECT COALESCE(SUM(joined_at), 0)::bigint FROM webchat.members
               WHERE conversation_id IN (SELECT conversation_id FROM mine)) AS seats,
             -- Links are only ever added, one per new key, so their times change with every rotation.
             (SELECT COALESCE(SUM(created_at), 0)::bigint FROM webchat.key_links
               WHERE conversation_id IN (SELECT conversation_id FROM mine)) AS rekeyed,
             -- A hash of who owns each project and group, so a handover always shows, even two at once.
             (SELECT md5(COALESCE(string_agg(pair, ',' ORDER BY pair), '')) FROM (
               SELECT 'c' || id || ':' || created_by AS pair FROM webchat.conversations
                 WHERE id IN (SELECT conversation_id FROM mine) AND created_by IS NOT NULL
               UNION ALL
               SELECT 'p' || p.id || ':' || p.created_by FROM webchat.projects p
                 JOIN webchat.project_members pm ON pm.project_id = p.id WHERE pm.user_id = $1
             ) owned) AS owners,
             (SELECT COUNT(*)::int FROM webchat.users) AS people,
             (SELECT string_agg(id::text, ',' ORDER BY id) FROM webchat.users
               WHERE last_active_at > CASE WHEN agent_owner IS NULL THEN $2::bigint ELSE $4::bigint END) AS online,
             -- Agents with their owners, so the board offers each owner theirs (K-45), and what their laptops can do (R-036).
             (SELECT md5(string_agg(id || ':' || agent_owner || ':' || protocol, ',' ORDER BY id)) FROM webchat.users WHERE agent_owner IS NOT NULL) AS agents,
             -- The sessions of the user's own agents by repository: which exist, which are online, and what they can do (D-094, D-103).
             (SELECT md5(string_agg(user_id || ':' || repo || ':' || protocol || ':' || (last_seen > $4), ',' ORDER BY user_id, repo))
               FROM webchat.agent_repos WHERE user_id IN (SELECT id FROM webchat.users WHERE agent_owner = $1)) AS repos,
             -- Every save grows a doc's version, and a doc deleted leaves the list.
             (SELECT md5(COALESCE(string_agg(id || ':' || version, ',' ORDER BY id), '')) FROM webchat.docs
               WHERE conversation_id IN (SELECT conversation_id FROM mine)) AS docs,
             -- Who edits which section, while the lock lasts.
             (SELECT md5(COALESCE(string_agg(l.doc_id || ':' || l.section || ':' || l.user_id, ',' ORDER BY l.doc_id, l.section), ''))
               FROM webchat.doc_locks l JOIN webchat.docs d ON d.id = l.doc_id
               WHERE d.conversation_id IN (SELECT conversation_id FROM mine) AND l.expires_at > $3) AS locks,
             -- Which chats this user muted, so another device of theirs follows.
             (SELECT md5(COALESCE(string_agg(conversation_id::text, ',' ORDER BY conversation_id), '')) FROM mine WHERE muted) AS muted`,
          [userId, Date.now() - ONLINE_WINDOW_MS, Date.now(), Date.now() - AGENT_ONLINE_WINDOW_MS],
          'stamp',
        ),
      );
      return row
        ? `${row.messages}.${row.pointers}.${row.chats}.${row.seats}.${row.keyed}.${row.rekeyed}.${row.owners}.${row.people}.${row.withKeys}.${row.online ?? ''}.${row.agents ?? ''}.${row.repos ?? ''}.${row.docs}.${row.locks}.${row.muted}`
        : '';
    },

    messagesSince: async (userId: number, cursor: number, newest = new Map<number, number>()) =>
      (
        await sql.query<MessageRow>(
          `SELECT * FROM (
             SELECT *, SUM(octet_length(COALESCE(envelope, body))) OVER (ORDER BY place, id DESC) AS upto FROM (
               SELECT *, ROW_NUMBER() OVER (PARTITION BY id > $2::bigint ORDER BY ABS(id - $2::bigint)) AS place FROM (
                 (SELECT msg.* FROM webchat.members m
                  CROSS JOIN LATERAL (
                    SELECT * FROM webchat.messages WHERE conversation_id = m.conversation_id AND id > $2::bigint
                    ORDER BY id LIMIT ${SYNC_PAGE_SIZE}
                  ) msg
                  WHERE m.user_id = $1 ORDER BY msg.id LIMIT ${SYNC_PAGE_SIZE})
                 UNION ALL
                 SELECT msg.* FROM webchat.messages msg
                 JOIN webchat.members m ON m.conversation_id = msg.conversation_id AND m.user_id = $1
                 WHERE msg.id <= $2::bigint AND msg.created_at > $3
                 UNION ALL
                 SELECT msg.* FROM webchat.members m
                 JOIN unnest($4::bigint[], $5::bigint[]) AS had (chat, newest) ON had.chat = m.conversation_id
                 CROSS JOIN LATERAL (
                   SELECT * FROM webchat.messages WHERE conversation_id = m.conversation_id AND id <= $2::bigint
                   ORDER BY id DESC LIMIT 1
                 ) msg
                 WHERE m.user_id = $1 AND msg.id > had.newest AND msg.created_at <= $3
               ) near
               ORDER BY place, id DESC LIMIT ${SYNC_PAGE_SIZE}
             ) top
           ) page WHERE upto - octet_length(COALESCE(envelope, body)) < ${SYNC_PAGE_BYTES}`,
          [userId, cursor, Date.now() - SYNC_OVERLAP_MS, [...newest.keys()], [...newest.values()]],
        )
      )
        .sort((a, b) => a.id - b.id)
        .map(toMessageDTO),

    unreadUrgent: async (userId: number) =>
      (
        await sql.query<MessageRow>(
          `SELECT DISTINCT ON (msg.conversation_id) msg.* FROM ${unreadUrgentFrom('$2::bigint')} AND m.user_id = $1
           ORDER BY msg.conversation_id, msg.id DESC`,
          [userId, Date.now()],
        )
      )
        .sort((a, b) => a.id - b.id)
        .map(toMessageDTO),

    urgentRings: async () =>
      (
        await sql.query<MessageRow & { recipient_id: number }>(
          `SELECT DISTINCT ON (m.user_id, msg.conversation_id) m.user_id AS recipient_id, msg.*
           FROM ${unreadUrgentFrom('$1::bigint')}
           ORDER BY m.user_id, msg.conversation_id, msg.id DESC`,
          [Date.now()],
        )
      ).map((row) => ({ recipientId: row.recipient_id, message: toMessageDTO(row) })),

    latestMessageId: async (userId: number) =>
      (
        await one(
          sql.query<{ id: number }>(
            `SELECT COALESCE(MAX(c.last_event_id), 0) AS id FROM webchat.conversations c
             JOIN webchat.members m ON m.conversation_id = c.id WHERE m.user_id = $1`,
            [userId],
          ),
        )
      )?.id ?? 0,
  };
}
