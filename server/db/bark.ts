import type { Sql } from '../sql.js';
import { type BarkDeviceRow, type BarkLinkRow, one } from './rows.js';
import type { Helpers } from './helpers.js';

export function barkQueries(sql: Sql, { lockLiveUsers }: Helpers) {
  return {

    barkLinkFor: (userId: number) => one(sql.query<BarkLinkRow>('SELECT * FROM webchat.bark_links WHERE user_id = $1', [userId])),
    barkLinks: () => sql.query<BarkLinkRow>('SELECT * FROM webchat.bark_links'),
    barkLinkByToken: (token: string, hash: string) =>
      one(sql.query<BarkLinkRow>("SELECT * FROM webchat.bark_links WHERE token = $1 OR split_part(token, '.', 3) = $2", [token, hash])),
    createBarkLink: (userId: number, token: string, origin: string) =>
      sql.transaction(async (tx) => {
        if (!(await lockLiveUsers(tx, [userId]))) return;
        await tx.query(
          `INSERT INTO webchat.bark_links (user_id, token, origin, cipher_key, created_at) VALUES ($1, $2, $3, NULL, $4)
           ON CONFLICT (user_id) DO NOTHING`,
          [userId, token, origin, Date.now()],
        );
      }),
    replaceBarkLinkToken: async (stored: string, token: string) => {
      await sql.query('UPDATE webchat.bark_links SET token = $2 WHERE token = $1', [stored, token]);
    },
    setBarkCipherKey: async (userId: number, cipherKey: string | null) => {
      await sql.query('UPDATE webchat.bark_links SET cipher_key = $2 WHERE user_id = $1', [userId, cipherKey]);
    },
    deleteBarkLink: async (userId: number) => {
      await sql.query('DELETE FROM webchat.bark_devices WHERE user_id = $1', [userId]);
      await sql.query('DELETE FROM webchat.bark_links WHERE user_id = $1', [userId]);
    },
    registerBarkDevice: (userId: number, deviceToken: string, key: string | null, newKey: string) =>
      sql.transaction(async (tx): Promise<BarkDeviceRow | undefined> => {
        if (!(await lockLiveUsers(tx, [userId]))) return undefined;
        const now = Date.now();
        await tx.query('DELETE FROM webchat.bark_devices WHERE device_token = $1 AND user_id <> $2', [deviceToken, userId]);
        const existing = await one(
          tx.query<BarkDeviceRow>(
            'SELECT * FROM webchat.bark_devices WHERE user_id = $1 AND (device_token = $2 OR device_key = $3) ORDER BY created_at LIMIT 1',
            [userId, deviceToken, key ?? ''],
          ),
        );
        if (existing) {
          await tx.query('DELETE FROM webchat.bark_devices WHERE device_token = $1 AND device_key <> $2', [deviceToken, existing.device_key]);
          await tx.query('UPDATE webchat.bark_devices SET device_token = $2, seen_at = $3 WHERE device_key = $1', [
            existing.device_key,
            deviceToken,
            now,
          ]);
          return { ...existing, device_token: deviceToken, seen_at: now };
        }
        await tx.query(
          'INSERT INTO webchat.bark_devices (device_key, user_id, device_token, created_at, seen_at) VALUES ($1, $2, $3, $4, $5)',
          [newKey, userId, deviceToken, now, now],
        );
        return { device_key: newKey, user_id: userId, device_token: deviceToken, created_at: now, seen_at: now };
      }),
    sealBarkDevices: (sealed: string, seal: (token: string) => string) =>
      sql.transaction(async (tx) => {
        const plain = await tx.query<BarkDeviceRow>('SELECT * FROM webchat.bark_devices WHERE NOT starts_with(device_token, $1)', [sealed]);
        for (const { device_key, device_token } of plain) {
          const token = seal(device_token);
          await tx.query('DELETE FROM webchat.bark_devices WHERE device_token = $1', [token]);
          await tx.query('UPDATE webchat.bark_devices SET device_token = $2 WHERE device_key = $1', [device_key, token]);
        }
      }),
    barkDevicesFor: (userId: number) =>
      sql.query<BarkDeviceRow>('SELECT * FROM webchat.bark_devices WHERE user_id = $1 ORDER BY created_at', [userId]),
    deleteBarkDevice: async (deviceKey: string) => {
      await sql.query('DELETE FROM webchat.bark_devices WHERE device_key = $1', [deviceKey]);
    },
  };
}
