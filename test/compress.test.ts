import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import zlib from 'node:zlib';
import { AgentClient } from '../agent/client.ts';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { createTestApp } from './database.ts';

describe('the built client is sent compressed (D-180)', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'webchat-compress-'));
  const root = path.join(temp, '.checkout');
  const assets = path.join(root, 'dist', 'client', 'assets');
  const script = 'console.log("a bundle that compresses well");\n'.repeat(500);
  let instance: WebChatApp;
  let server: http.Server;
  let port: number;

  /** Node's own client, because fetch decodes the body and hides its size on the wire. */
  const get = (file: string, acceptEncoding?: string, cookie = '') =>
    new Promise<{ headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      const headers = { cookie, ...(acceptEncoding && { 'accept-encoding': acceptEncoding }) };
      http.get({ host: '127.0.0.1', port, path: file, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
      }).on('error', reject);
    });

  before(async () => {
    fs.mkdirSync(assets, { recursive: true });
    fs.writeFileSync(path.join(root, 'dist', 'client', 'index.html'), '<head></head>');
    fs.writeFileSync(path.join(assets, 'index-abc123.js'), script);
    execFileSync(process.execPath, [path.resolve('scripts', 'compress.ts')], { cwd: root });
    const config = loadConfig({ PGLITE_DIR: ':memory:', CLIENT_DIR: path.join(root, 'dist', 'client') });
    instance = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
    server = http.createServer(instance.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await instance.close();
    fs.rmSync(temp, { recursive: true, force: true });
  });

  test('a browser that accepts brotli gets the smaller brotli copy, cached for a year', async () => {
    const { headers, body } = await get('/assets/index-abc123.js', 'gzip, deflate, br, zstd');
    assert.equal(headers['content-encoding'], 'br');
    assert.match(headers['content-type'] ?? '', /^text\/javascript/);
    assert.equal(headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.match(headers.vary ?? '', /Accept-Encoding/);
    assert.ok(body.length < script.length / 10);
    assert.equal(zlib.brotliDecompressSync(body).toString(), script);
  });

  test('a browser that accepts only gzip gets the gzip copy', async () => {
    const { headers, body } = await get('/assets/index-abc123.js', 'gzip');
    assert.equal(headers['content-encoding'], 'gzip');
    assert.equal(zlib.gunzipSync(body).toString(), script);
  });

  test('a client that accepts neither gets the file as it is', async () => {
    const { headers, body } = await get('/assets/index-abc123.js');
    assert.equal(headers['content-encoding'], undefined);
    assert.equal(headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.match(headers.vary ?? '', /Accept-Encoding/);
    assert.equal(body.toString(), script);
  });

  test('a client that asks gets a large API answer in brotli, and a short answer stays plain (D-272)', async () => {
    const account = { server: `http://127.0.0.1:${port}`, password: 'a good long password', kdfIterations: 1000 };
    const people = await Promise.all(
      Array.from({ length: 6 }, (_, i) => AgentClient.signUp(path.join(temp, `${i}.json`), { ...account, username: `person${i}` }, `Person ${i}`, instance.inviteCode)),
    );
    const { cookie } = people[0]!.api;
    const plain = await get('/api/bootstrap', undefined, cookie);
    assert.equal(plain.headers['content-encoding'], undefined);
    const small = await get('/api/bootstrap', 'gzip, deflate, br, zstd', cookie);
    assert.equal(small.headers['content-encoding'], 'br');
    assert.match(small.headers['content-type'] ?? '', /^application\/json/);
    assert.match(small.headers.vary ?? '', /Accept-Encoding/);
    assert.ok(small.body.length < plain.body.length * 0.8);
    assert.deepEqual(JSON.parse(zlib.brotliDecompressSync(small.body).toString()).users.length, 5);
    assert.equal((await get('/api/config', 'br')).headers['content-encoding'], undefined);
  });
});
