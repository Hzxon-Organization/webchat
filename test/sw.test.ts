import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import type { PushPayload, WorkerToPageMessage } from '../shared/types.ts';

type Listener = (event: unknown) => void;
const listeners = new Map<string, Listener>();
const NEW_ENDPOINT = 'https://updates.push.services.mozilla.com/wpush/v2/new';
const pages = [0, 1].map(() => ({ received: [] as WorkerToPageMessage[] }));
const posts: { url: string; body: unknown }[] = [];
type Shown = { tag: string; body: string; requireInteraction: boolean };
const notifications: (Shown & { closed: boolean; close(): void })[] = [];

const saved = new Map<string, Map<string, string>>();
let offline = false;
let served = 'new';
const pathOf = (request: string | { url: string }) => new URL(typeof request === 'string' ? request : request.url, 'https://chat.test').pathname;
Object.assign(globalThis, {
  SHELL: { name: 'shell-new', files: ['/', '/assets/index-new.js'] },
  location: { origin: 'https://chat.test' },
  caches: {
    keys: async () => [...saved.keys()],
    delete: async (name: string) => saved.delete(name),
    open: async (name: string) => {
      const files = saved.get(name) ?? saved.set(name, new Map()).get(name)!;
      return {
        addAll: async (paths: string[]) => {
          if (offline) throw new TypeError('Failed to fetch');
          for (const file of paths) files.set(file, `${served} ${file}`);
        },
      };
    },
    match: async (request: string | { url: string }, { cacheName }: { cacheName?: string } = {}) => {
      for (const [name, files] of saved) {
        const body = (!cacheName || cacheName === name) && files.get(pathOf(request));
        if (body) return new Response(body);
      }
    },
  },
  self: {
    skipWaiting: async () => {},
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    clients: {
      claim: async () => {},
      matchAll: async () => pages.map((page) => ({ postMessage: (m: WorkerToPageMessage) => page.received.push(m) })),
    },
    registration: {
      pushManager: {
        subscribe: async () => ({
          endpoint: NEW_ENDPOINT,
          toJSON: () => ({ endpoint: NEW_ENDPOINT, keys: { p256dh: 'p', auth: 'a' } }),
        }),
      },
      getNotifications: async ({ tag }: { tag: string }) => notifications.filter((n) => n.tag === tag && !n.closed),
      showNotification: async (_title: string, { tag, body, requireInteraction }: Shown) => {
        notifications.push({ tag, body, requireInteraction, closed: false, close() { this.closed = true; } });
      },
    },
  },
  fetch: async (url: string | { url: string }, init?: RequestInit) => {
    if (typeof url !== 'string') {
      if (offline) throw new TypeError('Failed to fetch');
      return new Response(`network ${pathOf(url)}`);
    }
    if (init?.method === 'POST') posts.push({ url, body: JSON.parse(init.body as string) });
    return new Response(url === '/api/config' ? JSON.stringify({ vapidPublicKey: 'AQAB' }) : null);
  },
});

const worker = '../client/src/sw.ts';

describe('The service worker in client/src/sw.ts', () => {
  before(async () => {
    await import(worker);
  });

  test('tells every open page when the browser replaces the push subscription (K-17)', async () => {
    let done: Promise<unknown> = Promise.resolve();
    listeners.get('pushsubscriptionchange')!({ oldSubscription: null, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    for (const page of pages) assert.deepEqual(page.received, [{ type: 'subscription-changed' }]);
    assert.deepEqual(posts.map((p) => p.url), ['/api/push/subscribe']);
  });

  test('deletes the endpoint the browser replaced, so pushes stop going to it (K-33)', async () => {
    posts.length = 0;
    let done: Promise<unknown> = Promise.resolve();
    const oldSubscription = { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/old' };
    listeners.get('pushsubscriptionchange')!({ oldSubscription, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    assert.deepEqual(posts, [
      { url: '/api/push/unsubscribe', body: { endpoint: oldSubscription.endpoint } },
      { url: '/api/push/subscribe', body: { endpoint: NEW_ENDPOINT, keys: { p256dh: 'p', auth: 'a' } } },
    ]);
  });

  test('closes the last ring of an urgent message before it shows the next, so every browser sounds (D-079)', async () => {
    const payload: PushPayload = {
      kind: 'message',
      title: 'URGENT from Alice',
      body: '',
      bodyPrefix: '',
      urgent: true,
      tag: 'urgent-7',
      conversationId: 1,
      messageId: 7,
      senderId: 2,
      clientId: 'c',
      envelope: null,
      unreadTotal: null,
      sentAt: 0,
      url: null,
    };
    for (let ring = 0; ring < 2; ring++) {
      let done: Promise<unknown> = Promise.resolve();
      listeners.get('push')!({ data: { json: () => payload }, waitUntil: (p: Promise<unknown>) => (done = p) });
      await done;
    }
    assert.deepEqual(
      notifications.map((n) => [n.tag, n.closed]),
      [
        ['urgent-7', true],
        ['urgent-7', false],
      ],
    );
  });

  test('an urgent push whose envelope does not open here shows as an ordinary encrypted message (D-016, D-017)', async () => {
    const payload: PushPayload = {
      kind: 'message',
      title: 'Alice',
      body: '',
      bodyPrefix: '',
      urgent: true,
      tag: 'urgent-8',
      conversationId: 1,
      messageId: 8,
      senderId: 2,
      clientId: 'c',
      envelope: { v: 1, kid: 'k', iv: 'i', ct: 'c', sig: 's' },
      unreadTotal: null,
      sentAt: 0,
      url: null,
    };
    let done: Promise<unknown> = Promise.resolve();
    listeners.get('push')!({ data: { json: () => payload }, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    const { tag, body, requireInteraction } = notifications.at(-1)!;
    assert.deepEqual({ tag, body, requireInteraction }, { tag: 'urgent-8', body: 'New encrypted message', requireInteraction: false });
  });
});

describe("The page's own files in the service worker (D-273)", () => {
  const run = async (type: string, event: object = {}) => {
    const waits: Promise<unknown>[] = [];
    let answer: Promise<Response> | undefined;
    listeners.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => (answer = p) });
    const text = answer && (await (await answer).text());
    await Promise.all(waits);
    return text;
  };
  const open = (path: string, mode = 'navigate', method = 'GET') => run('fetch', { request: { url: `https://chat.test${path}`, mode, method } });

  test('a launch takes the page and its code from the device, also with no network', async () => {
    saved.clear();
    await run('install');
    await run('activate');
    offline = true;
    assert.equal(await open('/?chat=7'), 'new /');
    assert.equal(await open('/assets/index-new.js', 'cors'), 'new /assets/index-new.js');
    offline = false;
  });

  test('the API, a sign-in on GitHub and what is not a file of the page go to the network untouched', async () => {
    for (const [path, mode, method] of [['/api/sync', 'cors', 'POST'], ['/api/github/callback', 'navigate'], ['/', 'cors'], ['/manifest.webmanifest', 'cors']]) {
      assert.equal(await open(path!, mode, method), undefined, path);
    }
  });

  test('a new version keeps the files of the one before, for a tab still open on it, and no older ones', async () => {
    saved.clear();
    for (const name of ['shell-oldest', 'shell-old']) saved.set(name, new Map([['/', name], [`/assets/${name}.js`, name]]));
    await run('install');
    await run('activate');
    assert.deepEqual([...saved.keys()], ['shell-old', 'shell-new']);
    assert.equal(await open('/'), 'new /');
    assert.equal(await open('/assets/shell-old.js', 'cors'), 'shell-old');
  });

  test('files that did not download leave the worker running, the page comes from the network, and it tries again', async () => {
    saved.clear();
    offline = true;
    await run('install');
    await run('activate');
    offline = false;
    assert.equal(await open('/'), 'network /');
    assert.equal(await open('/'), 'new /');
  });
});
