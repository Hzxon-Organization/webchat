import webpush from 'web-push';
import { collapseIdFor, type Bark } from './bark.js';
import type { Config } from './config.js';
import type { Db } from './db.js';
import type { PushPayload } from '../shared/types.js';

const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.services.mozilla.com',
  'push.apple.com',
  'notify.windows.com',
];

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export type Push = Awaited<ReturnType<typeof createPush>>;

export async function createPush(db: Db, config: Config, bark: Bark) {
  const { publicKey, privateKey } =
    config.vapidPublicKey && config.vapidPrivateKey
      ? { publicKey: config.vapidPublicKey, privateKey: config.vapidPrivateKey }
      : (JSON.parse(await db.claimMeta('vapid_keys', JSON.stringify(webpush.generateVAPIDKeys()))) as {
          publicKey: string;
          privateKey: string;
        });
  webpush.setVapidDetails(config.vapidSubject, publicKey, privateKey);

  function isAllowedEndpoint(endpoint: string): boolean {
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      return false;
    }
    if (config.extraPushHosts.includes(url.host)) return true;
    return (
      url.protocol === 'https:' &&
      PUSH_SERVICE_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
    );
  }

  async function sendToUser(
    userId: number,
    payload: PushPayload,
    onlyEndpoint?: string,
  ): Promise<{ sent: number; failed: number }> {
    const all = await db.pushSubscriptionsFor(userId);
    const subscriptions = onlyEndpoint ? all.filter((s) => s.endpoint === onlyEndpoint) : all;
    const phones = onlyEndpoint ? Promise.resolve({ sent: 0, failed: 0 }) : bark.sendToUser(userId, payload);
    const body = JSON.stringify(payload);
    const pushes = Promise.all(
      subscriptions.map(async (subscription) => {
        // web-push encrypts and signs the request; fetch sends it. web-push's own sender only
        // speaks HTTPS, which would rule out a local fake push service in tests.
        let request: webpush.RequestDetails;
        try {
          request = webpush.generateRequestDetails(
            { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
            body,
            {
              TTL: payload.urgent ? 3 * 24 * 3600 : 24 * 3600,
              // "high" asks the push service to wake the device now instead of batching for battery.
              urgency: 'high',
              // An urgent message rings again every few seconds (D-079). For an offline device the
              // push service keeps only the newest push with this topic, not one per ring.
              topic: payload.urgent ? collapseIdFor(payload.tag) : undefined,
            },
          );
        } catch (error) {
          // Keys web-push cannot encrypt for fail the same way on every push, so the row is dead.
          config.logger.warn(`Push to user ${userId} dropped a subscription with bad keys: ${String(error)}`);
          await db.deletePushSubscription(subscription.endpoint);
          return false;
        }
        try {
          const response = await fetch(request.endpoint, {
            method: request.method,
            headers: request.headers as Record<string, string>,
            body: request.body,
            signal: AbortSignal.timeout(10_000),
          });
          if (response.ok) return true;
          if (response.status === 404 || response.status === 410) {
            await db.deletePushSubscription(subscription.endpoint);
          } else {
            const detail = (await response.text()).slice(0, 200);
            config.logger.warn(`Push to user ${userId} failed (${response.status}): ${detail}`);
          }
        } catch (error) {
          config.logger.warn(`Push to user ${userId} failed (network error): ${String(error)}`);
        }
        return false;
      }),
    );
    const [results, viaBark] = await Promise.all([pushes, phones]);
    const sent = results.filter(Boolean).length + viaBark.sent;
    return { sent, failed: results.length - results.filter(Boolean).length + viaBark.failed };
  }

  return { publicKey, isAllowedEndpoint, sendToUser };
}
