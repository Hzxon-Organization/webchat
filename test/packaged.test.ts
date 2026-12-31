import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

const app = process.env.WEBCHAT_PACKAGED_APP;

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

const connects = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    s.once('connect', () => (s.destroy(), resolve(true))).once('error', () => resolve(false));
  });

for (const name of ['remote-debugging-port', 'remote-debugging-pipe', 'inspect', 'inspect-brk', 'inspect-brk-node']) {
  test(`a packaged app started with --${name} lets no debugger in (K-152)`, { skip: app ? false : 'needs a packaged app', timeout: 60_000 }, async () => {
    const data = await fs.mkdtemp(path.join(os.tmpdir(), 'k152-'));
    const port = await freePort();
    const child = spawn(path.resolve(app!), [name.endsWith('pipe') ? `--${name}` : `--${name}=${port}`, `--user-data-dir=${data}`, '--host-resolver-rules=MAP * ~NOTFOUND'], {
      stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'],
    });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    const pageHasStorage = () => ['Local Storage', 'Session Storage'].some((name) => existsSync(path.join(data, name)));
    let heard = '';
    // Chromium's debugging pipe reads commands on descriptor 3 and answers on 4, each ended by a zero byte.
    (child.stdio[3] as Writable).on('error', () => undefined).write('{"id":1,"method":"Browser.getVersion"}\0');
    (child.stdio[4] as Readable).on('data', (chunk: Buffer) => (heard += chunk));
    try {
      // Chromium makes this folder for the window's page, after it would open a port.
      for (let settled = 0; settled < 20; await sleep(100)) {
        if (pageHasStorage()) settled++;
        assert.equal(child.exitCode, null, 'the app stopped');
        assert.equal(heard, '', 'the pipe answers');
        assert.equal(await connects(port), false, 'the port is open');
      }
    } finally {
      child.kill();
      await exited;
    }
  });
}
