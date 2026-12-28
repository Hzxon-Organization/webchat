import { decryptContent, fromBase64Url } from '../../shared/e2ee';
import { previewOf, showsEveryPush, type ConfigDTO, type PushPayload, type WorkerToPageMessage } from '../../shared/types';
import { keystore } from './e2ee/keystore';

declare const self: ServiceWorkerGlobalScope;

interface ExtendedNotificationOptions extends NotificationOptions {
  renotify?: boolean;
  vibrate?: number[];
  timestamp?: number;
}

interface PushSubscriptionChangeEvent extends ExtendableEvent {
  readonly oldSubscription: PushSubscription | null;
}

interface RoutedInstallEvent extends ExtendableEvent {
  addRoutes?(rule: { condition: { urlPattern: string }; source: 'network' }): Promise<void>;
}

declare const SHELL: { name: string; files: string[] };
const shell = typeof SHELL === 'undefined' ? null : SHELL;

const saveShell = async () => {
  if (shell) await (await caches.open(shell.name)).addAll(shell.files);
};

self.addEventListener('install', (event: RoutedInstallEvent) => {
  // A browser starts a stopped worker before each request it might answer. Chromium can be told to skip that.
  void event.addRoutes?.({ condition: { urlPattern: '/api/*' }, source: 'network' });
  event.waitUntil(saveShell().catch(() => undefined).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of (await caches.keys()).slice(0, -2)) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

async function savedPage(event: FetchEvent, cacheName: string): Promise<Response> {
  const page = await caches.match('/', { cacheName });
  if (page) return page;
  event.waitUntil(saveShell().catch(() => undefined));
  return fetch(event.request);
}

self.addEventListener('fetch', (event) => {
  const { method, mode, url } = event.request;
  const { origin, pathname } = new URL(url);
  if (!shell || method !== 'GET' || origin !== location.origin) return;
  if (mode === 'navigate' && pathname === '/') event.respondWith(savedPage(event, shell.name));
  if (pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(event.request, { ignoreVary: true }).then((file) => file ?? fetch(event.request)));
  }
});

async function windowClients(): Promise<readonly WindowClient[]> {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true });
}

function post(client: Client, message: WorkerToPageMessage) {
  client.postMessage(message);
}

async function showsEveryPushHere(): Promise<boolean> {
  const subscription = await self.registration.pushManager.getSubscription().catch(() => null);
  return showsEveryPush(subscription?.endpoint ?? null);
}

function preview(text: string, length = 180): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

async function notificationBody(payload: PushPayload): Promise<{ body: string; urgent: boolean; progress?: boolean; ask?: string }> {
  if (payload.kind !== 'message' || !payload.envelope) {
    return { body: payload.body || 'New message', urgent: false };
  }
  const { envelope, conversationId, senderId, clientId } = payload;
  try {
    if (conversationId === null || senderId === null || clientId === null) throw new Error('Incomplete push.');
    const [key, directory] = await Promise.all([keystore.getChatKey(conversationId, envelope.kid), keystore.getDirectory()]);
    const senderKeys = directory?.[senderId];
    if (!key || !senderKeys) throw new Error('Keys are not on this device yet.');
    const content = await decryptContent(key, senderKeys.sign, { conversationId, senderId, urgent: payload.urgent, clientId }, envelope);
    return { body: payload.bodyPrefix + preview(previewOf(content)), urgent: payload.urgent, progress: content.run?.kind === 'progress' || content.permit?.kind === 'settled', ask: content.permit?.kind === 'question' ? clientId : undefined };
  } catch {
    return { body: payload.bodyPrefix + 'New encrypted message', urgent: false };
  }
}

self.addEventListener('push', (event) => {
  let payload: PushPayload;
  try {
    payload = event.data?.json() as PushPayload;
  } catch {
    payload = {
      kind: 'message',
      title: 'New message',
      body: event.data?.text() ?? '',
      bodyPrefix: '',
      urgent: false,
      tag: 'fallback',
      conversationId: null,
      messageId: null,
      senderId: null,
      clientId: null,
      envelope: null,
      unreadTotal: null,
      sentAt: Date.now(),
      url: null,
    };
  }

  event.waitUntil(
    (async () => {
      const clients = await windowClients();
      for (const client of clients) post(client, { type: 'push', payload });
      if (!(await keystore.getIdentity().catch(() => true))) {
        await (await self.registration.pushManager.getSubscription())?.unsubscribe();
        return;
      }
      if (payload.kind === 'reaction' || payload.kind === 'sync') return;

      if (payload.conversationId !== null && payload.messageId !== null) {
        const { conversationId, messageId } = payload;
        event.waitUntil(
          fetch('/api/delivered', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ conversationId, messageId }),
          }).catch(() => undefined),
        );
      }

      const someoneLooking = clients.some((c) => c.focused && c.visibilityState === 'visible');
      const invite = payload.kind === 'project' || payload.kind === 'group';
      const { body, urgent, progress, ask } = await notificationBody(payload);
      const quiet = someoneLooking && !urgent && payload.kind !== 'test' && !invite;
      if (quiet && !(await showsEveryPushHere())) return;

      if (payload.unreadTotal !== null && 'setAppBadge' in self.navigator) {
        await self.navigator.setAppBadge(payload.unreadTotal).catch(() => undefined);
      }

      if (progress && !(await showsEveryPushHere())) return;

      const options: ExtendedNotificationOptions = {
        body,
        tag: ask ? `ask-${ask}` : payload.tag,
        renotify: true,
        requireInteraction: urgent || !!ask,
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-72.png',
        timestamp: payload.sentAt,
        vibrate: urgent ? [400, 150, 400, 150, 400, 150, 800] : [200, 100, 200],
        data: payload.url ? { url: payload.url } : { conversationId: payload.conversationId },
      };
      // Only Chromium knows renotify; Firefox and Safari swap a notification under the same tag in
      // silence, so the old one closes first and the new one sounds.
      if (urgent) {
        for (const old of await self.registration.getNotifications({ tag: payload.tag })) old.close();
      }
      await self.registration.showNotification(payload.title, options);
    })(),
  );
});

const OPENABLE = [`${location.origin}/`, 'https://github.com/'];

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data as { conversationId?: number | null; url?: string } | null;
  const conversationId = data?.conversationId ?? null;

  event.waitUntil(
    (async () => {
      const url = data?.url && new URL(data.url, location.origin).href;
      if (url && OPENABLE.some((start) => url.startsWith(start))) {
        await self.clients.openWindow(url);
        return;
      }
      const clients = await windowClients();
      const existing = clients.find((c) => new URL(c.url).origin === self.location.origin);
      if (existing) {
        await existing.focus();
        if (conversationId !== null) post(existing, { type: 'open-conversation', conversationId });
        return;
      }
      await self.clients.openWindow(conversationId === null ? '/' : `/?chat=${conversationId}`);
    })(),
  );
});

self.addEventListener('pushsubscriptionchange', (rawEvent) => {
  const event = rawEvent as PushSubscriptionChangeEvent;
  event.waitUntil(
    (async () => {
      const config = (await (await fetch('/api/config')).json()) as ConfigDTO;
      if (event.oldSubscription) {
        await fetch('/api/push/unsubscribe', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ endpoint: event.oldSubscription.endpoint }),
        });
      }
      const subscription = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: fromBase64Url(config.vapidPublicKey),
      });
      for (const client of await windowClients()) post(client, { type: 'subscription-changed' });
      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(subscription.toJSON()),
      });
    })(),
  );
});
