import assert from 'node:assert/strict';
import { afterEach, before, describe, test } from 'node:test';
import { keyedQueue } from '../client/src/queue.ts';
import { uploadMs } from '../shared/types.ts';

// The client module opens a BroadcastChannel when it loads. Node has that global too, and an open
// channel would keep this process alive after the tests.
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;

const clientApi = '../client/src/api.ts';
const clientFetch = '../client/src/fetch.ts';

type Answer = { status: number; body: string | null };

describe('The request helper in client/src/api.ts', () => {
  let api: {
    sync: (input: unknown) => Promise<unknown>;
    logout: () => Promise<void>;
    sendMessage: (conversationId: number, input: unknown) => Promise<unknown>;
    bootstrap: () => Promise<unknown>;
    bootstrapEarly: () => void;
  } & Record<string, (...args: unknown[]) => Promise<unknown>>;
  let fetchWhole: (url: string, init?: RequestInit, firstWait?: number) => Promise<{ bytes: Promise<Uint8Array> }>;
  let ApiError: new (...args: never[]) => Error & { status: number };
  const originalFetch = globalThis.fetch;

  before(async () => {
    const mod = await import(clientApi);
    api = mod.api;
    fetchWhole = (await import(clientFetch)).fetchWhole;
    ApiError = mod.ApiError;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function answerWith({ status, body }: Answer) {
    globalThis.fetch = async () => new Response(body, { status });
  }

  test('a 2xx whose body breaks off is an error, not an empty success (K-7)', async () => {
    answerWith({ status: 200, body: '{"changed":true,"stamp":"a","cursor":12' });
    await assert.rejects(api.sync({ cursor: 12 }), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 200);
      assert.equal(error.message, 'The server answer broke off. Try again.');
      return true;
    });
  });

  test('a failed answer with a broken body still reports its status', async () => {
    answerWith({ status: 500, body: '<html>Bad gateway' });
    await assert.rejects(api.sync({ cursor: 12 }), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 500);
      assert.equal(error.message, 'Request failed (500).');
      return true;
    });
  });

  test('a 204 has no body and resolves to nothing', async () => {
    answerWith({ status: 204, body: null });
    assert.equal(await api.logout(), undefined);
  });

  test('an id with a path in it stays one part of the address, and an id without one is sent as it is (K-144)', async () => {
    const calls: Array<[name: string, before: string, after: string, ...first: string[]]> = [
      ['deleteDoc', '/docs/', ''],
      ['docSections', '/docs/', ''],
      ['docWords', '/docs/', '/words'],
      ['sectionHistory', '/docs/d1/sections/', '', 'd1'],
      ['lockSection', '/docs/d1/sections/', '/lock', 'd1'],
      ['unlockSection', '/docs/d1/sections/', '/lock', 'd1'],
      ['saveSection', '/docs/d1/sections/', '', 'd1'],
      ['deleteFile', '/files/', ''],
      ['fileAddress', '/files/', ''],
      ['pairing', '/pairings/', ''],
      ['approvePairing', '/pairings/', '/approve'],
    ];
    const asked: string[] = [];
    globalThis.fetch = async (url) => (asked.push(new URL(String(url), 'https://chat.test').pathname), Response.json([]));
    const id = '-aZ09_bcdef';
    for (const [name, , , ...first] of calls) await api[name]!(...first, id);
    assert.deepEqual(asked.splice(0), calls.map(([, before, after]) => `/api${before}${id}${after}`));
    const away = '../../../conversations/12/leave?';
    for (const [name, , , ...first] of calls) await api[name]!(...first, away);
    assert.deepEqual(asked, calls.map(([, before, after]) => `/api${before}${encodeURIComponent(away)}${after}`));
  });

  test('a request drops what the browser cache holds and never reads it, as a restored tab would (K-198, D-320)', async () => {
    let cache: RequestInit['cache'];
    globalThis.fetch = async (_url, init) => ((cache = init?.cache), Response.json({}));
    await api.bootstrap();
    assert.equal(cache, 'reload');
  });

  test('the first check-in may leave before anyone asks, and answers the first ask only (D-230)', async () => {
    let sent = 0;
    globalThis.fetch = async () => (sent++, new Response('{"cursor":1}', { status: 200 }));
    api.bootstrapEarly();
    assert.equal(sent, 1);
    assert.deepEqual(await api.bootstrap(), { cursor: 1 });
    assert.equal(sent, 1, 'the ask took the early answer');
    await api.bootstrap();
    assert.equal(sent, 2, 'a later ask goes to the server');
  });

  test('an early check-in that fails tells the first ask, and is no unhandled rejection before it', async () => {
    answerWith({ status: 401, body: '{"error":"Sign in."}' });
    api.bootstrapEarly();
    await new Promise((resolve) => setImmediate(resolve));
    await assert.rejects(api.bootstrap(), (error: unknown) => error instanceof ApiError && error.status === 401);
  });

  test('a send that never gets an answer fails after a minute, and the next send in its chat goes out (K-32)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    globalThis.fetch = (_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    const enqueue = keyedQueue();
    const stuck = enqueue(1, () => api.sendMessage(1, {}));
    const next = enqueue(1, async () => 'next');
    const turn = () => new Promise((resolve) => setImmediate(resolve));
    await turn();
    t.mock.timers.tick(60_000);
    await turn();
    const result = await Promise.race([Promise.allSettled([stuck, next]), turn().then(() => 'still waiting')]);
    assert.notEqual(result, 'still waiting');
    await assert.rejects(stuck, (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 0);
      return true;
    });
    assert.equal(await next, 'next');
  });

  const answerInParts = () => {
    let body!: ReadableStreamDefaultController<Uint8Array>;
    globalThis.fetch = async (_input: unknown, init?: RequestInit) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            body = controller;
            init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
          },
        }),
      );
    return { say: (text: string) => body.enqueue(new TextEncoder().encode(text)), end: () => body.close() };
  };
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  test('an answer or a file that stops halfway fails after a minute with no new byte (K-530)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const answer = answerInParts();
    for (const ask of [() => api.bootstrap(), () => fetchWhole('/file').then((whole) => whole.bytes)]) {
      const asked = ask();
      let failed = false;
      asked.catch(() => (failed = true));
      await settle();
      answer.say('{"cursor"');
      await settle();
      t.mock.timers.tick(59_000);
      await settle();
      assert.equal(failed, false);
      t.mock.timers.tick(1000);
      await settle();
      assert.equal(failed, true);
    }
  });

  test('a photo whose upload gets no answer fails in time for its size, and the next message in its chat goes out (K-531)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    globalThis.fetch = (_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    const enqueue = keyedQueue();
    const photo = enqueue(1, () => fetchWhole('/file', { method: 'PUT' }, uploadMs(480_000)));
    let gone = false;
    const next = enqueue(1, async () => (gone = true));
    photo.catch(() => undefined);
    await settle();
    t.mock.timers.tick(119_000);
    await settle();
    assert.equal(gone, false, 'a slow line gets a minute more for its 480 kB');
    t.mock.timers.tick(1000);
    assert.equal(await next, true);
    await assert.rejects(photo);
  });

  test('a slow answer that keeps coming is read whole, however long it takes (K-32, K-530)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const answer = answerInParts();
    const asked = api.bootstrap();
    await settle();
    for (const part of ['{"cur', 'sor"', ':', '7', '}']) {
      answer.say(part);
      await settle();
      t.mock.timers.tick(50_000);
    }
    answer.end();
    assert.deepEqual(await asked, { cursor: 7 });
  });
});
