import { type ConversationType, type RotatedKeyInput, type WrappedKeyInput } from '../../shared/types.js';
import type { Sql } from '../sql.js';
import { type FirstKey, type LeaveRefusal, one, sameIds } from './rows.js';
import type { Helpers } from './helpers.js';

export function conversationsQueries(sql: Sql, { conversations, insertWrappedKeys, lockLiveUsers, lockProject, chatMembers, withTheirAgents, ownersStay, canReplace, replaceKey, keyRefusal, leaveChat }: Helpers) {
  return {

    findDirect: async (userA: number, userB: number) =>
      (
        await one(
          sql.query<{ id: number }>('SELECT id FROM webchat.conversations WHERE direct_key = $1', [
            `${Math.min(userA, userB)}:${Math.max(userA, userB)}`,
          ]),
        )
      )?.id,

    async reserveConversationId(userId: number): Promise<number> {
      const row = await one(
        sql.query<{ id: number }>(
          `INSERT INTO webchat.conversation_ids (id, user_id, created_at)
           VALUES (nextval(pg_get_serial_sequence('webchat.conversations', 'id')), $1, $2) RETURNING id`,
          [userId, Date.now()],
        ),
      );
      return row!.id;
    },

    takeConversationId: async (conversationId: number, userId: number) =>
      (await one(
        sql.query('DELETE FROM webchat.conversation_ids WHERE id = $1 AND user_id = $2 RETURNING id', [conversationId, userId]),
      )) !== undefined,

    createConversation(type: ConversationType, title: string | null, memberIds: number[], key: FirstKey): Promise<number | undefined> {
      const now = Date.now();
      const directKey = type === 'direct' ? `${Math.min(...memberIds)}:${Math.max(...memberIds)}` : null;
      return sql.transaction(async (tx) => {
        if (!(await lockLiveUsers(tx, memberIds))) return undefined;
        const created = await one(
          tx.query<{ id: number }>(
            `INSERT INTO webchat.conversations (id, type, title, direct_key, created_at, updated_at, key_id, created_by)
             OVERRIDING SYSTEM VALUE VALUES ($1, $2, $3, $4, $5, $5, $6, $7) ON CONFLICT (direct_key) DO NOTHING RETURNING id`,
            [key.conversationId, type, title, directKey, now, key.keyId, type === 'group' ? key.wrappedBy : null],
          ),
        );
        if (!created) {
          const existing = await one(
            tx.query<{ id: number }>('SELECT id FROM webchat.conversations WHERE direct_key = $1', [directKey]),
          );
          return existing!.id;
        }
        for (const userId of memberIds) {
          await tx.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, $3)', [
            created.id,
            userId,
            now,
          ]);
        }
        await insertWrappedKeys(tx, created.id, key.wrappedBy, key.wrappedKeys);
        return created.id;
      });
    },

    setConversationKey(
      conversationId: number,
      keyId: string,
      wrappedBy: number,
      wrappedKeys: WrappedKeyInput[],
    ): Promise<true | 'has_key' | 'stale'> {
      return sql.transaction(async (tx) => {
        const chat = await one(
          tx.query<{ key_id: string | null }>('SELECT key_id FROM webchat.conversations WHERE id = $1 FOR UPDATE', [
            conversationId,
          ]),
        );
        if (chat?.key_id !== null) return 'has_key';
        const memberIds = await chatMembers(tx, conversationId);
        if (!memberIds.includes(wrappedBy) || !sameIds(memberIds, wrappedKeys.map((k) => k.userId))) return 'stale';
        await tx.query(
          `UPDATE webchat.conversations
           SET key_id = $2, created_by = CASE WHEN type = 'group'
             THEN COALESCE(created_by, (SELECT id FROM webchat.users WHERE id = $3 AND agent_owner IS NULL)) ELSE created_by END
           WHERE id = $1`,
          [conversationId, keyId, wrappedBy],
        );
        await insertWrappedKeys(tx, conversationId, wrappedBy, wrappedKeys);
        return true;
      });
    },
    conversationKey: async (conversationId: number) =>
      (await one(
        sql.query<{ key_id: string | null; needs_new_key: boolean }>(
          'SELECT key_id, needs_new_key FROM webchat.conversations WHERE id = $1',
          [conversationId],
        ),
      )) ?? { key_id: null, needs_new_key: false },

    copyForOther: (conversationId: number, keyId: string, wrappedBy: number) =>
      one(
        sql.query<{ iv: string; data: string }>(
          `SELECT k.iv, k.wrapped AS data FROM webchat.conversation_keys k JOIN webchat.conversations c ON c.id = k.conversation_id
           WHERE c.id = $1 AND c.type = 'direct' AND c.key_id = $2 AND k.wrapped_by = $3 AND k.user_id <> $3`,
          [conversationId, keyId, wrappedBy],
        ),
      ),

    keyRefusal: (conversationId: number, userId: number, keyIds: string[]) => keyRefusal(sql, conversationId, userId, keyIds),

    conversationsFor: (userId: number) => conversations(userId, null),
    conversationFor: async (userId: number, conversationId: number) => (await conversations(userId, conversationId))[0],
    getConversation: (conversationId: number) =>
      one(
        sql.query<{ type: ConversationType; created_by: number | null; project_id: number | null }>(
          'SELECT type, created_by, project_id FROM webchat.conversations WHERE id = $1',
          [conversationId],
        ),
      ),

    addGroupMembers(
      conversationId: number,
      addedBy: number,
      userIds: number[],
      key: { keyId: string; wrappedKeys: WrappedKeyInput[] } | null,
    ): Promise<true | 'stale' | 'already_member'> {
      const now = Date.now();
      return sql.transaction(async (tx) => {
        if (!(await lockLiveUsers(tx, userIds))) return 'stale';
        const chat = await one(
          tx.query<{ key_id: string | null; last_message_id: number }>(
            'SELECT key_id, last_message_id FROM webchat.conversations WHERE id = $1 FOR UPDATE',
            [conversationId],
          ),
        );
        const memberIds = (
          await tx.query<{ user_id: number }>('SELECT user_id FROM webchat.members WHERE conversation_id = $1', [
            conversationId,
          ])
        ).map((row) => row.user_id);
        if (!chat || !memberIds.includes(addedBy) || chat.key_id !== (key?.keyId ?? null)) return 'stale';
        if (userIds.some((id) => memberIds.includes(id))) return 'already_member';
        if (!(await ownersStay(tx, userIds, memberIds))) return 'stale';

        for (const userId of userIds) {
          await tx.query(
            `INSERT INTO webchat.members (conversation_id, user_id, joined_at, last_delivered_id, last_read_id)
             VALUES ($1, $2, $3, $4, $4)`,
            [conversationId, userId, now, chat.last_message_id],
          );
        }
        if (key) await insertWrappedKeys(tx, conversationId, addedBy, key.wrappedKeys);
        return true;
      });
    },

    removeGroupMember(
      conversationId: number,
      removedBy: number,
      userId: number,
      key: RotatedKeyInput | null,
    ): Promise<boolean> {
      return sql.transaction(async (tx) => {
        const chat = await one(
          tx.query<{ id: number; key_id: string | null; created_by: number | null }>(
            'SELECT id, key_id, created_by FROM webchat.conversations WHERE id = $1 FOR UPDATE',
            [conversationId],
          ),
        );
        const memberIds = await chatMembers(tx, conversationId);
        if (!chat || !memberIds.includes(userId)) return false;
        const leaving = await withTheirAgents(tx, userId, memberIds);
        const staying = memberIds.filter((id) => !leaving.includes(id));
        if (!staying.includes(removedBy) || (chat.created_by !== null && chat.created_by !== removedBy)) return false;
        if (chat.key_id === null ? key !== null : !(await canReplace(tx, chat, key ?? undefined, staying))) return false;

        await tx.query('DELETE FROM webchat.members WHERE conversation_id = $1 AND user_id = ANY($2)', [conversationId, leaving]);
        if (key) await replaceKey(tx, conversationId, removedBy, key);
        return true;
      });
    },

    leaveGroup(conversationId: number, userId: number): Promise<true | LeaveRefusal> {
      return sql.transaction(async (tx) => {
        const chat = await one(
          tx.query<{ type: ConversationType; created_by: number | null }>(
            'SELECT type, created_by FROM webchat.conversations WHERE id = $1 FOR UPDATE',
            [conversationId],
          ),
        );
        const memberIds = await chatMembers(tx, conversationId);
        if (chat?.type !== 'group' || !memberIds.includes(userId)) return 'stale';
        if (chat.created_by === userId) return 'owner';
        const leaving = await withTheirAgents(tx, userId, memberIds);
        if (leaving.length === memberIds.length) return 'last_member';
        await leaveChat(tx, conversationId, leaving);
        return true;
      });
    },

    handOverGroup(conversationId: number, ownerId: number, newOwnerId: number): Promise<boolean> {
      return sql.transaction(async (tx) => {
        const chat = await one(
          tx.query<{ type: ConversationType; created_by: number | null }>(
            'SELECT type, created_by FROM webchat.conversations WHERE id = $1 FOR UPDATE',
            [conversationId],
          ),
        );
        const owns = chat?.type === 'group' && (chat.created_by === null || chat.created_by === ownerId);
        if (!owns || !(await chatMembers(tx, conversationId)).includes(newOwnerId)) return false;
        await tx.query('UPDATE webchat.conversations SET created_by = $2 WHERE id = $1', [conversationId, newOwnerId]);
        return true;
      });
    },

    replaceConversationKey(conversationId: number, replacedBy: number, key: RotatedKeyInput): Promise<boolean> {
      return sql.transaction(async (tx) => {
        const projectId =
          (
            await one(
              tx.query<{ project_id: number | null }>('SELECT project_id FROM webchat.conversations WHERE id = $1', [
                conversationId,
              ]),
            )
          )?.project_id ?? null;
        if (projectId !== null) await lockProject(tx, projectId);
        const chat = await one(
          tx.query<{ id: number; key_id: string | null; needs_new_key: boolean }>(
            'SELECT id, key_id, needs_new_key FROM webchat.conversations WHERE id = $1 FOR UPDATE',
            [conversationId],
          ),
        );
        const memberIds = await chatMembers(tx, conversationId);
        if (!chat || !memberIds.includes(replacedBy) || !(await canReplace(tx, chat, key, memberIds))) return false;
        await replaceKey(tx, conversationId, replacedBy, key);
        return true;
      });
    },

    deleteConversation: async (conversationId: number) => {
      await sql.query('DELETE FROM webchat.conversations WHERE id = $1', [conversationId]);
    },
    memberIds: (conversationId: number) => chatMembers(sql, conversationId),
    isMember: async (conversationId: number, userId: number) =>
      (
        await sql.query('SELECT 1 FROM webchat.members WHERE conversation_id = $1 AND user_id = $2', [
          conversationId,
          userId,
        ])
      ).length > 0,
  };
}
