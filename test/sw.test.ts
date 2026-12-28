import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { createIdentity, encryptMessage, importChatKey, importIdentity, newChatKeyBytes } from '../shared/e2ee.ts';
import type { PushPayload, WorkerToPageMessage } from '../shared/types.ts';

type Listener = (event: unknown) => void;
const listeners = new Map<string, Listener>();
const NEW_ENDPOINT = 'https://updates.push.services.mozilla.com/wpush/v2/new';
const pages = [0, 1].map(() => ({ received: [] as WorkerToPageMessage[] }));
const opened: string[] = [];
let unsubscribed = 0;
const posts: { url: string; body: unknown }[] = [];
type Shown = { tag: string; body: string; requireInteraction: boolean; data: unknown };
const notifications: (Shown & { closed: boolean; close(): void })[] = [];

const saved = new Map<string, Map<string, string>>();
let offline = false;
let silent = false;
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
    location: { origin: 'https://chat.test' },
    skipWaiting: async () => {},
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    clients: {
      claim: async () => {},
      matchAll: async () => pages.map((page) => ({ url: 'https://chat.test/', focus: async () => opened.push('the open tab'), postMessage: (m: WorkerToPageMessage) => page.received.push(m) })),
      openWindow: async (url: string) => opened.push(url),
    },
    registration: {
      pushManager: {
        getSubscription: async () => ({ endpoint: NEW_ENDPOINT, unsubscribe: async () => unsubscribed++ }),
        subscribe: async () => ({
          endpoint: NEW_ENDPOINT,
          toJSON: () => ({ endpoint: NEW_ENDPOINT, keys: { p256dh: 'p', auth: 'a' } }),
        }),
      },
      getNotifications: async ({ tag }: { tag: string }) => notifications.filter((n) => n.tag === tag && !n.closed),
      showNotification: async (_title: string, { tag, body, requireInteraction, data }: Shown) => {
        notifications.push({ tag, body, requireInteraction, data, closed: false, close() { this.closed = true; } });
      },
    },
  },
  fetch: async (url: string | { url: string }, init?: RequestInit) => {
    if (typeof url !== 'string') {
      if (offline) throw new TypeError('Failed to fetch');
      return new Response(`network ${pathOf(url)}`);
    }
    if (silent) return new Promise<Response>(() => undefined);
    if (init?.method === 'POST') posts.push({ url, body: JSON.parse(init.body as string) });
    return new Response(url === '/api/config' ? JSON.stringify({ vapidPublicKey: 'AQAB' }) : null);
  },
});

const [worker, clientKeystore] = ['../client/src/sw.ts', '../client/src/e2ee/keystore.ts'];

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

  const urgentPush: PushPayload = {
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
  const receive = async (payload: PushPayload) => {
    const waits: Promise<unknown>[] = [];
    listeners.get('push')!({ data: { json: () => payload }, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await waits[0];
  };

  test('a message shows its notification while the server gives no answer (K-532)', async () => {
    silent = true;
    try {
      await Promise.race([receive({ ...urgentPush, urgent: false, tag: 'no-answer' }), new Promise((resolve) => setTimeout(resolve, 200))]);
      assert.equal(notifications.filter((n) => n.tag === 'no-answer').length, 1);
    } finally {
      silent = false;
      notifications.length = 0;
    }
  });

  test('closes the last ring of an urgent message before it shows the next, so every browser sounds (D-079)', async (t) => {
    const alice = await createIdentity();
    const key = await importChatKey(newChatKeyBytes());
    const { keystore } = await import(clientKeystore);
    t.mock.method(keystore, 'getChatKey', async () => key);
    t.mock.method(keystore, 'getDirectory', async () => ({ 2: alice.publicKeys }));
    const meta = { conversationId: 1, senderId: 2, urgent: true, clientId: 'c' };
    const envelope = await encryptMessage(key, 'k1', (await importIdentity(alice)).signPrivate, meta, 'Call me');
    for (let ring = 0; ring < 2; ring++) await receive({ ...urgentPush, envelope });
    assert.deepEqual(
      notifications.map((n) => [n.tag, n.body, n.requireInteraction, n.closed]),
      [
        ['urgent-7', 'Call me', true, true],
        ['urgent-7', 'Call me', true, false],
      ],
    );
  });

  test('an urgent push with no envelope, such as a message too long for one, shows as an ordinary message (D-016, D-017)', async () => {
    await receive({ ...urgentPush, tag: 'urgent-9' });
    const { tag, body, requireInteraction } = notifications.at(-1)!;
    assert.deepEqual({ tag, body, requireInteraction }, { tag: 'urgent-9', body: 'New message', requireInteraction: false });
  });

  test('an urgent push whose envelope does not open here shows as an ordinary encrypted message (D-016, D-017)', async () => {
    await receive({ ...urgentPush, tag: 'urgent-8', envelope: { v: 1, kid: 'k', iv: 'i', ct: 'c', sig: 's' } });
    const { tag, body, requireInteraction } = notifications.at(-1)!;
    assert.deepEqual({ tag, body, requireInteraction }, { tag: 'urgent-8', body: 'New encrypted message', requireInteraction: false });
  });

  test('a push to a browser that holds no account shows nothing and ends the subscription (D-347)', async (t) => {
    const { keystore } = await import(clientKeystore);
    t.mock.method(keystore, 'getIdentity', async () => undefined);
    [notifications.length, posts.length] = [0, 0];
    for (const kind of ['message', 'project', 'sync'] as const) await receive({ ...urgentPush, kind });
    assert.deepEqual([notifications, posts, unsubscribed], [[], [], 3]);
  });

  const click = async (url: string) => {
    await receive({ ...urgentPush, kind: 'github', urgent: false, conversationId: null, messageId: null, url });
    let done: Promise<unknown> = Promise.resolve();
    listeners.get('notificationclick')!({ notification: notifications.at(-1), waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    return opened.splice(0);
  };

  test('a click opens a page of WebChat or of GitHub (K-140)', async () => {
    for (const url of ['https://github.com/acme/app/pull/7', 'https://chat.test/?chat=7']) assert.deepEqual(await click(url), [url]);
  });

  for (const url of ['https://evil.test/sign-in', 'https://github.com.evil.test/', 'https://github.com@evil.test/', '//evil.test/', 'http://github.com/']) {
    test(`a click never opens ${url}, and shows WebChat instead (K-140)`, async () => {
      assert.deepEqual(await click(url), ['the open tab']);
    });
  }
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
