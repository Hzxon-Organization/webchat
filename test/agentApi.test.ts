import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { Api, ApiError } from '../agent/api.ts';

describe('The request helper in agent/api.ts', () => {
  let answer: http.ServerResponse | undefined;
  let api: Api;
  const server = http.createServer((_, res) => (answer = res));
  const until = async (check: () => unknown) => {
    for (const end = performance.now() + 5000; !check() && performance.now() < end; ) await new Promise((resolve) => setImmediate(resolve));
    assert.ok(check());
  };
  const pause = async () => {
    for (const end = performance.now() + 30; performance.now() < end; ) await new Promise((resolve) => setImmediate(resolve));
  };

  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    api = new Api(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });

  test('an answer that keeps coming is read whole, however long it takes (K-533)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    answer = undefined;
    const asked = api.request('GET', '/sync');
    await until(() => answer);
    for (const part of ['{"cur', 'sor"', ':', '7', '}']) {
      answer!.write(part);
      await pause();
      t.mock.timers.tick(50_000);
    }
    answer!.end();
    assert.deepEqual(await asked, { cursor: 7 });
  });

  test('an answer that never starts, or stops halfway, fails after a minute with no new byte (K-533)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    for (const [part, status] of [['', 0], ['{"cursor"', 200]] as const) {
      answer = undefined;
      const asked = api.request('GET', '/sync').then(() => undefined, (error: unknown) => error);
      let ended = false;
      void asked.then(() => (ended = true));
      await until(() => answer);
      if (part) answer!.write(part);
      await pause();
      t.mock.timers.tick(59_000);
      await pause();
      assert.equal(ended, false);
      t.mock.timers.tick(1000);
      const error = await asked;
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, status);
    }
  });
});
