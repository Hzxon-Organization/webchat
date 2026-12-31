import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createServer, inBackground, stopServer } from '../server/api/helpers.js';
import { FILE_OVERHEAD } from '../shared/e2ee.js';
import { LIMITS, uploadMs } from '../shared/types.js';

const logger = { info() {}, warn() {}, error() {} };
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('a stopping server answers its requests and ends their pushes before the database closes (D-005)', async () => {
  const order: string[] = [];
  let arrived!: () => void;
  const received = new Promise<void>((resolve) => (arrived = resolve));
  const server = http.createServer((_req, res) => {
    arrived();
    inBackground(later(100).then(() => order.push('push sent')), logger);
    void later(50).then(() => {
      order.push('request answered');
      res.end();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const answer = fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await received;
  const stopping = Date.now();
  await stopServer(server, async () => {
    order.push('database closed');
  });
  await answer;
  assert.deepEqual(order, ['request answered', 'push sent', 'database closed']);
  assert.ok(Date.now() - stopping < 2000, 'an open connection kept the server from stopping');
});

test('the server takes an upload for as long as the page waits for it, and headers no longer than before (D-077)', () => {
  const server = createServer(() => undefined);
  const page = uploadMs(LIMITS.fileBytes + FILE_OVERHEAD);
  assert.ok(server.requestTimeout >= page, `the server cuts an upload off after ${server.requestTimeout} ms, and the page waits ${page} ms`);
  assert.equal(server.headersTimeout, http.createServer().headersTimeout);
});
