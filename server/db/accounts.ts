import { type AccountKeysInput } from '../../shared/types.js';
import type { Sql } from '../sql.js';
import { ATTENTION_TTL_MS, type UserRow, one } from './rows.js';
import type { Helpers } from './helpers.js';

export function accountsQueries(sql: Sql, { removeAccount }: Helpers) {
  return {

    createUser: async (username: string, displayName: string, loginKeyHash: string, keys: AccountKeysInput) =>
      one(
        sql.query<UserRow>(
          `INSERT INTO webchat.users
             (username, display_name, password_hash, created_at, auth_version, dh_public, sign_public, key_backup)
           VALUES ($1, $2, $3, $4, 2, $5, $6, $7)
           ON CONFLICT DO NOTHING RETURNING *`,
          [username, displayName, loginKeyHash, Date.now(), keys.dh, keys.sign, JSON.stringify(keys.backup)],
        ),
      ),
    deleteUser(userId: number) {
      return sql.transaction(async (tx) => {
        const removed = await removeAccount(tx, userId);
        if (!removed) return false;
        for (const { id } of await tx.query<{ id: number }>(
          'SELECT id FROM webchat.users WHERE agent_owner = $1 AND deleted_at IS NULL ORDER BY id',
          [userId],
        )) {
          const agent = await removeAccount(tx, id);
          if (!agent) throw new Error(`Agent ${id} owns a team or group with others in it.`);
          removed.push(...agent);
        }
        return removed;
      });
    },

    getUser: (id: number) => one(sql.query<UserRow>('SELECT * FROM webchat.users WHERE id = $1', [id])),
    findUserByUsername: (username: string) =>
      one(sql.query<UserRow>('SELECT * FROM webchat.users WHERE lower(username) = lower($1) AND deleted_at IS NULL', [username])),
    listUsers: () => sql.query<UserRow>('SELECT * FROM webchat.users ORDER BY lower(display_name), id'),

    async checkIn(userId: number, attentive: boolean, tabId: string, endpoint: string | null) {
      const now = Date.now();
      if (attentive) {
        await sql.query(
          `UPDATE webchat.users SET last_active_at = $2, attentive_until = $3, attentive_tab = $4, attentive_endpoint = $5
           WHERE id = $1 AND deleted_at IS NULL`,
          [userId, now, now + ATTENTION_TTL_MS, tabId, endpoint],
        );
      } else {
        await sql.query(
          `UPDATE webchat.users SET attentive_until = 0
           WHERE id = $1 AND attentive_tab = $2 AND attentive_until > 0`,
          [userId, tabId],
        );
      }
    },

    createSession: async (tokenHash: string, userId: number, expiresAt: number) => {
      await sql.query(
        'INSERT INTO webchat.sessions (token_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
        [tokenHash, userId, Date.now(), expiresAt],
      );
    },
    sessionUser: (tokenHash: string) =>
      one(
        sql.query<UserRow>(
          `SELECT u.* FROM webchat.sessions s JOIN webchat.users u ON u.id = s.user_id
           WHERE s.token_hash = $1 AND s.expires_at > $2 AND u.deleted_at IS NULL`,
          [tokenHash, Date.now()],
        ),
      ),
    deleteSession: async (tokenHash: string) => {
      await sql.query('DELETE FROM webchat.sessions WHERE token_hash = $1', [tokenHash]);
    },
  };
}
