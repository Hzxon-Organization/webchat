import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import zlib from 'node:zlib';
import { createApp, type WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';

describe('the built client is sent compressed (D-180)', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'webchat-compress-'));
  // A dot folder above the app, as in a worktree under `.claude`, once hid every copy.
  const root = path.join(temp, '.checkout');
  const assets = path.join(root, 'dist', 'client', 'assets');
  const script = 'console.log("a bundle that compresses well");\n'.repeat(500);
  let instance: WebChatApp;
  let server: http.Server;
  let port: number;

  /** Node's own client, because fetch decodes the body and hides its size on the wire. */
  const get = (file: string, acceptEncoding?: string) =>
    new Promise<{ headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      const headers = acceptEncoding ? { 'accept-encoding': acceptEncoding } : {};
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
    // The build step itself, run where `npm run build` runs it.
    execFileSync(process.execPath, [path.resolve('scripts', 'compress.ts')], { cwd: root });
    const config = loadConfig({ PGLITE_DIR: ':memory:', CLIENT_DIR: path.join(root, 'dist', 'client') });
    instance = await createApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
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
    // Chrome's own header lists gzip first, and still gets brotli.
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
});
