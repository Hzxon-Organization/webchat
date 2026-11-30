import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import { diskStore } from '../server/files.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('the self-hosted file store (server/files.ts)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webchat-store-'));
  const store = diskStore(dir, 'test-secret');
  const server = http.createServer(express().use('/api', store.router!));
  let base: string;
  const newId = () => crypto.randomBytes(16).toString('base64url');
  const downloadUrl = async (id: string) => new URL(await store.downloadUrl(id, Date.now() + 60_000), base);

  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('a dropped download closes its file', async () => {
    const id = newId();
    const file = path.join(dir, id);
    // Far more than the sockets buffer, so the server is still reading the file when a download drops.
    fs.writeFileSync(file, crypto.randomBytes(16 * 1024 * 1024));
    const { dev, ino } = fs.statSync(file);
    /** The descriptors this process holds open on the file. */
    const openOnFile = () =>
      fs.readdirSync('/dev/fd').filter((fd) => {
        try {
          const stat = fs.fstatSync(Number(fd));
          return stat.dev === dev && stat.ino === ino;
        } catch {
          return false; // the one readdirSync listed with, closed by now
        }
      }).length;
    const url = await downloadUrl(id);
    for (let i = 0; i < 5; i++) {
      const controller = new AbortController();
      const res = await fetch(url, { signal: controller.signal });
      await res.body!.getReader().read();
      controller.abort();
    }
    for (let waited = 0; openOnFile() > 0 && waited < 2000; waited += 50) await sleep(50);
    assert.equal(openOnFile(), 0);
  });

  test('a file that cannot be read drops only its download', { timeout: 5000 }, async () => {
    const id = newId();
    // It exists, so the route reads it, and the read fails, as for a file swept after the check.
    fs.mkdirSync(path.join(dir, id));
    await assert.rejects(fetch(await downloadUrl(id)));
  });
});
