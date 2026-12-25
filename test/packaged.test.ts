import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { AgentClient } from '../agent/client.ts';
import { accountFile, agentSocket, answers } from '../agent/socket.ts';
import { loadConfig } from '../server/config.ts';
import { newPairingCode } from '../shared/e2ee.ts';
import { approve, connect, KDF_ROUNDS, newChatKey, PASSWORD, sh, waitFor } from './agentHelpers.ts';
import { createTestApp } from './database.ts';
import { FAKE_CODEX } from './fakes.ts';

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

// A harness that is a console program and hands its own streams to another one, Node.
const CODEX = `using System; using System.Diagnostics; using System.IO;
class Codex {
  static int Main(string[] args) {
    if (args[0] == "--version") Console.WriteLine("codex-cli 0.58.0");
    if (args[0] != "app-server") return 0;
    var script = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "codex.mjs");
    var node = Process.Start(new ProcessStartInfo("node", "\\"" + script + "\\"") { UseShellExecute = false });
    node.WaitForExit();
    return node.ExitCode;
  }
}`;

const WATCH = `using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class Watch {
  delegate bool Each(IntPtr window, IntPtr more);
  [DllImport("user32")] static extern bool EnumWindows(Each each, IntPtr more);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
  public static void Run() {
    var seen = new HashSet<IntPtr>();
    for (var first = true; ; first = false) {
      EnumWindows((window, more) => {
        var kind = new StringBuilder(99);
        GetClassName(window, kind, 99);
        // The windows of the old console and of Windows Terminal.
        if (IsWindowVisible(window) && seen.Add(window) && !first && (kind.ToString() == "ConsoleWindowClass" || kind.ToString() == "CASCADIA_HOSTING_WINDOW_CLASS")) Console.WriteLine(kind);
        return true;
      }, IntPtr.Zero);
      if (first) Console.WriteLine("watching");
      Thread.Sleep(5);
    }
  }
}`;

test('on Windows the app, its agent, git, a harness and what that starts open no console window (K-151)', { skip: app && process.platform === 'win32' ? false : 'needs a packaged app on Windows', timeout: 120_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'k151-'));
  const [bin, home] = [path.join(dir, 'bin'), path.join(dir, 'agent')];
  await fs.mkdir(bin);
  // The agent looks for a file with no .exe (K-307), and Windows starts the codex.exe beside it.
  await fs.writeFile(path.join(bin, 'codex'), '');
  await fs.writeFile(path.join(bin, 'codex.mjs'), FAKE_CODEX);
  await fs.writeFile(path.join(dir, 'codex.cs'), CODEX);
  await fs.writeFile(path.join(dir, 'watch.cs'), WATCH);
  const powershell = (command: string) => ['-NoProfile', '-NonInteractive', '-Command', command];
  await sh('powershell', powershell(`Add-Type -Path '${path.join(dir, 'codex.cs')}' -OutputType ConsoleApplication -OutputAssembly '${path.join(bin, 'codex.exe')}'`));

  const instance = await createTestApp({ ...loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', SESSION_DAYS: '1', FILES_DIR: path.join(dir, 'files') }), logger: { info() {}, warn() {}, error() {} } });
  const server = http.createServer(instance.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const alice = await AgentClient.signUp(path.join(dir, 'alice.json'), { server: url, username: 'alice', password: PASSWORD, kdfIterations: KDF_ROUNDS }, 'Alice', 'friends-only');
  const code = newPairingCode();
  const [agent] = await Promise.all([approve(alice, code, 'Laptop'), AgentClient.pair(accountFile(home), url, code, 10, [{ name: 'Codex' }])]);
  await connect(path.dirname(accountFile(home)), 'acme/app', dir);
  await alice.sync();
  const { id: chat } = await alice.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(alice, [alice.id, agent.id]) });

  let seen = '';
  const watch = spawn('powershell', powershell(`Add-Type -Path '${path.join(dir, 'watch.cs')}'; [Watch]::Run()`), { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  watch.stdout.on('data', (chunk: Buffer) => (seen += chunk));
  await waitFor('the watcher runs', () => seen !== '');
  seen = '';
  const child = spawn(path.resolve(app!), [`--user-data-dir=${path.join(dir, 'data')}`, '--host-resolver-rules=MAP * ~NOTFOUND'], {
    env: { ...process.env, PATH: `${bin};${process.env.PATH}`, WEBCHAT_AGENT_HOME: home, FAKE_CODEX_LOG: path.join(dir, 'codex.log') },
    stdio: 'ignore',
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  try {
    // A new agent answers only what comes after its first check-in.
    await waitFor('the agent checks in', async () => (await alice.sync(), !!alice.users.get(agent.id)?.online));
    await alice.send(chat, { text: 'Does it add?', prompt: { kind: 'prompt', sentAt: Date.now() } });
    let said: string | undefined;
    await waitFor('the agent answers', async () => !!(said ??= (await alice.sync()).find((m) => m.senderId === agent.id && ['answer', 'failed'].includes(m.content?.prompt?.kind ?? ''))?.content!.text));
    assert.equal(said, 'It adds.');
    assert.equal(seen, '', 'a console window opened');
    await sh('cmd', ['/c', 'start', 'ping', '-n', '2', '127.0.0.1']);
    await waitFor('the watcher sees a console window', () => seen !== '');
  } finally {
    child.kill();
    await exited;
    watch.kill();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await instance.close();
  }
});
