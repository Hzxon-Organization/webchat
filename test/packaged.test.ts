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
import { accountFile, agentSocket, answers } from '../agent/socket.ts';
import { waitFor } from './agentHelpers.ts';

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
  test(`a packaged app started with --${name} lets no debugger in, and its agent starts and stops (K-152)`, { skip: app ? false : 'needs a packaged app', timeout: 60_000 }, async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'k152-'));
    await fs.mkdir(path.dirname(accountFile(home)));
    await fs.writeFile(accountFile(home), '{}');
    const port = await freePort();
    const child = spawn(path.resolve(app!), [name.endsWith('pipe') ? `--${name}` : `--${name}=${port}`, `--user-data-dir=${path.join(home, 'data')}`, '--host-resolver-rules=MAP * ~NOTFOUND'], {
      env: { ...process.env, WEBCHAT_AGENT_HOME: home },
      stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'],
    });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    let heard = '';
    // Chromium's debugging pipe reads commands on descriptor 3 and answers on 4, each ended by a zero byte.
    (child.stdio[3] as Writable).on('error', () => undefined).write('{"id":1,"method":"Browser.getVersion"}\0');
    (child.stdio[4] as Readable).on('data', (chunk: Buffer) => (heard += chunk));
    try {
      // The app starts its agent once the page has settled, long after it would open a port.
      for (let up = false; !up; await sleep(100)) {
        up = await answers(agentSocket(home));
        assert.equal(heard, '', 'the pipe answers');
        assert.equal(await connects(port), false, 'the port is open');
      }
      // On Windows the agent saves no PATH.
      const saved = await fs.readFile(path.join(home, 'path'), 'utf8').catch(() => '');
      assert.deepEqual(saved.split(path.delimiter).filter((dir) => existsSync(path.join(dir, 'AppRun'))), [], 'the PATH the agent saves holds the AppImage’s own folder');
    } finally {
      child.kill();
      await exited;
    }
    await waitFor('the agent stops with the app', async () => !(await answers(agentSocket(home))));
  });
}
