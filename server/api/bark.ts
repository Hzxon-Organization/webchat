import type { Router } from 'express';
import { type Request, type Response } from 'express';
import { newCipherKey, newDeviceKey, newLinkToken } from '../bark.js';
import { type BarkDTO } from '../../shared/types.js';
import { BASE64URL, HttpError, currentUser } from './helpers.js';
import type { Context } from './context.js';

export function barkRoutes(router: Router, { db, bark, requireAuth }: Context) {

  async function barkView(userId: number): Promise<BarkDTO> {
    const link = bark.configured ? await db.barkLinkFor(userId) : undefined;
    const token = link && bark.openLink(link.token);
    if (!link || !token) return { configured: bark.configured, link: null };
    const devices = await db.barkDevicesFor(userId);
    return {
      configured: true,
      link: {
        serverUrl: `${link.origin}/api/bark/${token}`,
        cipherKey: link.cipher_key && bark.openLink(link.cipher_key),
        devices: devices.map((d) => ({ key: d.device_key, registeredAt: d.created_at, seenAt: d.seen_at })),
      },
    };
  }

  const requestOrigin = (req: Request) => {
    const origin = req.get('origin');
    return origin && /^https?:\/\/[^/]+$/.test(origin) ? origin : `${req.protocol}://${req.get('host')}`;
  };

  router.get('/bark', requireAuth, async (_req, res) => {
    res.json(await barkView(currentUser(res).id));
  });

  router.post('/bark/link', requireAuth, async (req, res) => {
    if (!bark.configured) throw new HttpError(409, 'This server has no key for Bark yet.', 'bark_off');
    const me = currentUser(res);
    const stored = await db.barkLinkFor(me.id);
    if (stored && !bark.openLink(stored.token)) await db.deleteBarkLink(me.id);
    await db.createBarkLink(me.id, bark.sealLinkToken(newLinkToken()), requestOrigin(req));
    res.json(await barkView(me.id));
  });

  router.delete('/bark/link', requireAuth, async (_req, res) => {
    const me = currentUser(res);
    await db.deleteBarkLink(me.id);
    res.json(await barkView(me.id));
  });

  router.put('/bark/encryption', requireAuth, async (req, res) => {
    const me = currentUser(res);
    if (!(await db.barkLinkFor(me.id))) throw new HttpError(404, 'Link Bark first.');
    await db.setBarkCipherKey(me.id, req.body?.enabled === true ? bark.sealLinkKey(newCipherKey()) : null);
    res.json(await barkView(me.id));
  });

  async function barkLinkOf(req: Request) {
    if (!(await db.takeRateLimit(`bark:${req.ip ?? 'unknown'}`, 120, 15 * 60_000))) {
      throw new HttpError(429, 'Too many requests. Try again in 15 minutes.');
    }
    const token = req.params.token;
    const link =
      typeof token === 'string' && token.length === 43 && BASE64URL.test(token) ? await bark.linkByToken(token) : undefined;
    if (!link || !bark.configured) throw new HttpError(404, 'Unknown server link.');
    return link;
  }

  const barkAnswer = (res: Response, message: string, data?: Record<string, string>) =>
    res.json({ code: 200, message, timestamp: Math.floor(Date.now() / 1000), ...(data ? { data } : {}) });

  router.get('/bark/:token/ping', async (req, res) => {
    await barkLinkOf(req);
    barkAnswer(res, 'pong');
  });

  async function registerBark(req: Request, res: Response) {
    const link = await barkLinkOf(req);
    const query = new URL(req.originalUrl, 'http://localhost').searchParams;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const field = (...names: string[]) => {
      for (const name of names) {
        const value = query.get(name) ?? body[name];
        if (typeof value === 'string' && value) return value;
      }
      return '';
    };
    const deviceToken = field('devicetoken', 'device_token').toLowerCase();
    const key = field('key', 'device_key');
    if (!/^[0-9a-f]{32,200}$/.test(deviceToken)) throw new HttpError(400, 'device token is invalid');
    if (key && !(key.length === 22 && BASE64URL.test(key))) throw new HttpError(400, 'device key is invalid');
    const device = await db.registerBarkDevice(link.user_id, bark.seal(deviceToken), key || null, newDeviceKey());
    if (!device) throw new HttpError(404, 'Unknown server link.');
    barkAnswer(res, 'success', { key: device.device_key, device_key: device.device_key, device_token: deviceToken });
  }
  router.get('/bark/:token/register', registerBark);
  router.post('/bark/:token/register', registerBark);
}
