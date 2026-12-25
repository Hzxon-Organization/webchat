import crypto from 'node:crypto';
import { randomBytes, toBase64Url } from '../shared/e2ee.js';
import type { PushPayload } from '../shared/types.js';
import { createApns } from './apns.js';
import { hashToken } from './auth.js';
import type { Config } from './config.js';
import type { Db } from './db.js';

export const BARK_TOPIC = 'me.fin.bark';
const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
/** AES-256-GCM, as the sample code in Bark's encryption settings makes it. */
const CIPHER_KEY_LENGTH = 32;
const MAX_PAYLOAD_BYTES = 3000;
const SEALED = 'v1.';
/** The initial value that RFC 5649 sets for AES key wrap, which seals one token to the same text each time. */
const KEY_WRAP_IV = Buffer.from('A65959A6', 'hex');

export type Bark = Awaited<ReturnType<typeof createBark>>;

export const newLinkToken = () => toBase64Url(randomBytes(32));
export const newDeviceKey = () => toBase64Url(randomBytes(16));

export function newCipherKey(): string {
  let key = '';
  for (let i = 0; i < CIPHER_KEY_LENGTH; i++) key += KEY_ALPHABET[crypto.randomInt(KEY_ALPHABET.length)];
  return key;
}

export function barkFields(payload: PushPayload, origin: string): Record<string, string> {
  const fields: Record<string, string> = {
    title: payload.title,
    body: payload.bodyPrefix + (payload.body || (payload.urgent ? 'Urgent message. Open the chat to read it.' : 'New message')),
    // Bark stacks alerts with the same group, one stack per chat.
    group: payload.conversationId === null ? payload.tag : `chat-${payload.conversationId}`,
    url: payload.url ?? (payload.conversationId === null ? origin : `${origin}/?chat=${payload.conversationId}`),
    sound: payload.urgent ? 'alarm.caf' : '1107.caf',
    // A critical alert rings through silent mode and Do Not Disturb, where the person allowed
    // critical alerts for Bark (D-079). "call" makes Bark ring for 30 seconds.
    level: payload.urgent ? 'critical' : 'active',
  };
  if (payload.urgent) fields.call = '1';
  if (payload.unreadTotal !== null) fields.badge = String(payload.unreadTotal);
  return fields;
}

/**
 * The payload as Bark's notification extension reads it: the alert under "aps", every other
 * field at the top level. With a cipher key, everything goes inside "ciphertext" instead, and
 * Apple sees only the placeholder, which Bark replaces after decrypting on the phone.
 */
export function barkPayload(fields: Record<string, string>, cipherKey: string | null): Record<string, unknown> {
  const aps: Record<string, unknown> = { 'mutable-content': 1, category: 'myNotificationCategory' };
  if (cipherKey === null) {
    const { title, body, sound, group, ...rest } = fields;
    return { aps: { ...aps, alert: { title, body }, sound, 'thread-id': group }, group, ...rest };
  }
  // Bark refuses an IV that is not 12 characters, and uses their UTF-8 bytes.
  const iv = toBase64Url(randomBytes(9));
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(cipherKey, 'utf8'), Buffer.from(iv, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(fields), 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return {
    aps: { ...aps, alert: { title: 'WebChat', body: 'New message' }, sound: '1107.caf' },
    ciphertext: encrypted.toString('base64'),
    iv,
  };
}

export const collapseIdFor = (tag: string) => crypto.createHash('sha256').update(tag).digest('base64url').slice(0, 22);

function tokenCipher(secret: string | undefined, use: string) {
  const key = secret ? Buffer.from(crypto.hkdfSync('sha256', secret, 'webchat', use, 32)) : null;
  return {
    seal(token: string): string {
      if (!key) return token;
      const cipher = crypto.createCipheriv('id-aes256-wrap-pad', key, KEY_WRAP_IV);
      return SEALED + Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]).toString('base64url');
    },
    open(stored: string): string | null {
      if (!stored.startsWith(SEALED)) return stored;
      if (!key) return null;
      const decipher = crypto.createDecipheriv('id-aes256-wrap-pad', key, KEY_WRAP_IV);
      try {
        return Buffer.concat([decipher.update(stored.split('.')[1]!, 'base64url'), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}

export async function createBark(db: Db, config: Config) {
  const tokens = tokenCipher(config.barkTokenSecret, 'bark device token v1');
  const links = tokenCipher(config.barkTokenSecret, 'bark link v1');
  const sealLinkToken = (token: string) => (config.barkTokenSecret ? `${links.seal(token)}.${hashToken(token)}` : token);
  if (config.barkTokenSecret) {
    await db.sealBarkDevices(SEALED, tokens.seal);
    for (const { user_id, token, cipher_key } of await db.barkLinks()) {
      if (!token.startsWith(SEALED)) await db.replaceBarkLinkToken(token, sealLinkToken(token));
      if (cipher_key && !cipher_key.startsWith(SEALED)) await db.setBarkCipherKey(user_id, links.seal(cipher_key));
    }
  }
  const apns = config.barkApnsKey
    ? createApns(db, {
        origin: config.apnsOrigin,
        privateKey: config.barkApnsKey,
        keyId: config.barkApnsKeyId,
        teamId: config.barkApnsTeamId,
        logger: config.logger,
      })
    : null;

  async function linkByToken(token: string) {
    const link = await db.barkLinkByToken(token, hashToken(token));
    if (config.barkTokenSecret && link && links.open(link.token) === null) await db.replaceBarkLinkToken(link.token, sealLinkToken(token));
    return link;
  }

  async function sendToUser(userId: number, payload: PushPayload): Promise<{ sent: number; failed: number }> {
    const none = { sent: 0, failed: 0 };
    if (!apns || payload.kind === 'reaction' || payload.kind === 'sync') return none;
    const link = await db.barkLinkFor(userId);
    if (!link) return none;
    const devices = await db.barkDevicesFor(userId);
    if (devices.length === 0) return none;
    const cipherKey = link.cipher_key && links.open(link.cipher_key);
    if (link.cipher_key && !cipherKey) {
      config.logger.warn(`Bark alert to user ${userId} failed: BARK_TOKEN_SECRET is missing, or not the one that encrypted their alert key. Turning encryption on again in the bell dialog makes a new one.`);
      return { sent: 0, failed: devices.length };
    }

    const fields = barkFields(payload, link.origin);
    let body = barkPayload(fields, cipherKey);
    if (new TextEncoder().encode(JSON.stringify(body)).length > MAX_PAYLOAD_BYTES) {
      body = barkPayload({ ...fields, title: fields.title.slice(0, 100), body: 'New message' }, cipherKey);
    }
    const results = await Promise.all(
      devices.map(async (device) => {
        const deviceToken = tokens.open(device.device_token);
        if (!deviceToken) {
          config.logger.warn(`Bark alert to user ${userId} failed: BARK_TOKEN_SECRET is missing, or not the one that encrypted this phone's token. Opening Bark on the phone registers it again.`);
          return false;
        }
        const result = await apns.send({
          deviceToken,
          topic: BARK_TOPIC,
          ttlSeconds: payload.urgent ? 3 * 24 * 3600 : 24 * 3600,
          collapseId: collapseIdFor(payload.tag),
          payload: body,
        });
        if (result.status === 200) return true;
        if (result.status === 410 || result.reason === 'BadDeviceToken') {
          await db.deleteBarkDevice(device.device_key);
        } else {
          config.logger.warn(`Bark alert to user ${userId} failed (${result.status}): ${result.reason ?? ''}`);
        }
        return false;
      }),
    );
    const sent = results.filter(Boolean).length;
    return { sent, failed: results.length - sent };
  }

  return { configured: apns !== null, seal: tokens.seal, sealLinkToken, sealLinkKey: links.seal, openLink: links.open, linkByToken, sendToUser };
}
