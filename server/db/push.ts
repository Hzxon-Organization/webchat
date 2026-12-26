import type { Sql } from '../sql.js';
import { type PushSubscriptionRow } from './rows.js';
import type { Helpers } from './helpers.js';

export function pushQueries(sql: Sql, { lockLiveUsers }: Helpers) {
  return {

    savePushSubscription: (userId: number, endpoint: string, p256dh: string, auth: string) =>
      sql.transaction(async (tx) => {
        if (!(await lockLiveUsers(tx, [userId]))) return false;
        const key = await tx.query(
          `INSERT INTO webchat.push_keys (p256dh, user_id) VALUES ($1, $2)
           ON CONFLICT (p256dh) DO UPDATE SET user_id = EXCLUDED.user_id WHERE push_keys.user_id = EXCLUDED.user_id
           RETURNING p256dh`,
          [p256dh, userId],
        );
        if (!key.length) return false;
        const saved = await tx.query(
          `INSERT INTO webchat.push_subscriptions (endpoint, user_id, p256dh, auth, created_at) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth
           WHERE push_subscriptions.user_id = EXCLUDED.user_id
           RETURNING endpoint`,
          [endpoint, userId, p256dh, auth, Date.now()],
        );
        return saved.length > 0;
      }),
    deletePushSubscription: async (endpoint: string) => {
      await sql.query('DELETE FROM webchat.push_subscriptions WHERE endpoint = $1', [endpoint]);
    },
    deleteUserPushSubscription: async (endpoint: string, userId: number) => {
      await sql.query('DELETE FROM webchat.push_subscriptions WHERE endpoint = $1 AND user_id = $2', [endpoint, userId]);
    },
    pushSubscriptionsFor: (userId: number) =>
      sql.query<PushSubscriptionRow>(
        'SELECT endpoint, user_id, p256dh, auth FROM webchat.push_subscriptions WHERE user_id = $1',
        [userId],
      ),
  };
}
