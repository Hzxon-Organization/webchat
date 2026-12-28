import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import zlib from 'node:zlib';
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

describe('The check-ins of an agent share a connection (D-425)', () => {
  const asked: Array<{ path: string; connection: number }> = [];
  const connections: Socket[] = [];
  let reply: (req: http.IncomingMessage, res: http.ServerResponse) => void;
  const answers = (_: unknown, res: http.ServerResponse) => void res.end('{"changed":false}');
  const server = http.createServer((req, res) => {
    asked.push({ path: req.url!, connection: connections.indexOf(req.socket) });
    reply(req, res);
  });
  server.keepAliveTimeout = 0;
  server.on('connection', (socket) => connections.push(socket));
  let baseUrl: string;
  const used = () => asked.map((a) => a.connection);

  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  beforeEach(() => {
    asked.length = 0;
    connections.length = 0;
    reply = answers;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });

  test('a check-in uses the connection of the last one, although Node would have dropped it after 5 seconds', async () => {
    const api = new Api(baseUrl);
    await api.request('POST', '/sync', {});
    await sleep(5500);
    await api.request('POST', '/sync', {});
    assert.deepEqual(used(), [0, 0]);
  });

  test('a check-in on a connection that died while it was idle goes out again on a new one, at once or after 10 seconds', async (t) => {
    for (const dies of [(req: http.IncomingMessage) => void req.socket.destroy(), () => undefined]) {
      asked.length = connections.length = 0;
      reply = answers;
      const api = new Api(baseUrl);
      await api.request('POST', '/sync', {});
      reply = (req, res) => (req.socket === connections[0] ? dies(req) : answers(req, res));
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const answer = api.request('POST', '/sync', {});
      for (const end = performance.now() + 5000; asked.length < 2 && performance.now() < end; ) await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(10_000);
      assert.deepEqual(await answer, { changed: false });
      t.mock.timers.reset();
      assert.deepEqual(used(), [0, 0, 1]);
    }
  });

  test('only a check-in goes out again: a message whose connection drops fails', async () => {
    const api = new Api(baseUrl);
    await api.request('POST', '/conversations/1/messages', {});
    reply = (req) => void req.socket.destroy();
    await assert.rejects(api.request('POST', '/conversations/1/messages', {}), { status: 0 });
    assert.equal(asked.length, 2);
  });

  test('an answer in brotli is read, and one that is cut off fails', async () => {
    const api = new Api(baseUrl);
    const packed = zlib.brotliCompressSync(JSON.stringify({ users: Array.from({ length: 200 }, (_, id) => ({ id })) }));
    let accepts: unknown;
    let bytes = packed;
    reply = (req, res) => {
      accepts = req.headers['accept-encoding'];
      res.writeHead(200, { 'content-encoding': 'br' }).end(bytes);
    };
    assert.equal((await api.request<{ users: unknown[] }>('GET', '/bootstrap')).users.length, 200);
    assert.equal(accepts, 'br');
    bytes = packed.subarray(0, packed.length / 2);
    await assert.rejects(api.request('GET', '/bootstrap'), { status: 200, message: 'The server answer broke off.' });
  });
});
