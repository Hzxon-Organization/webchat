import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import type { IncomingMessage, Server } from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { isSea } from 'node:sea';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { http } from './api.ts';
import { onPath } from './claude.ts';
import { isCredential } from './harness.ts';
import { layoutFor } from './lockroom.ts';
import { onRunPort, real } from './rulebook.ts';

const BIN = path.join('out', 'Default', 'gen', 'src', 'bin', 'chrome-devtools-mcp.js');

export const browserDir = () => {
  const own = isSea() ? '' : path.join(import.meta.dirname, '..', 'node_modules', 'chrome-devtools-mcp');
  return own && existsSync(own) ? own : path.join(layoutFor(process.platform === 'darwin' ? 'darwin' : 'linux').programDir, 'chrome-devtools-mcp');
};

export async function runBrowser(args: string[]) {
  const entry = path.join(browserDir(), BIN);
  process.argv = [process.argv[0]!, entry, ...args];
  const load = new vm.Script('(url) => import(url)', { importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER }).runInThisContext() as (url: string) => Promise<unknown>;
  await load(pathToFileURL(entry).href);
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

const answers = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = net.connect(port, 'localhost', () => (socket.destroy(), resolve(true)));
    socket.on('error', () => resolve(false));
  });

const REFUSED = 'WebChat’s proxy passes only this run’s dev server.';

function proxy(ports: number[]) {
  const server = http.createServer((req, res) => {
    const url = URL.parse(req.url ?? '');
    if (!url || url.protocol !== 'http:' || !onRunPort(url.href, ports)) return void res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end(REFUSED);
    const upstream = http.request({ host: 'localhost', port: url.port, method: req.method, path: url.pathname + url.search, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    upstream.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
    req.pipe(upstream);
  });
  server.on('connect', (req: IncomingMessage, socket: net.Socket, head: Buffer) => {
    socket.on('error', () => undefined);
    const url = URL.parse(`http://${req.url}`);
    if (!url || !onRunPort(url.href, ports)) return void socket.end(`HTTP/1.1 403 Forbidden\r\n\r\n${REFUSED}`);
    const upstream = net.connect(Number(url.port), 'localhost', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(socket).pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
  });
  return server;
}

export function devProfile({ ports, writable, readable, secrets }: { ports: number[]; writable: string[]; readable: string[]; secrets: string[] }) {
  const paths = (dirs: string[]) => dirs.map((dir) => `(subpath ${JSON.stringify(real(dir))})`).join(' ');
  return [
    '(version 1)',
    '(allow default)',
    '(deny network*)',
    ...ports.map((port) => `(allow network-bind network-inbound (local ip "localhost:${port}"))`),
    ...ports.map((port) => `(allow network-outbound (remote ip "localhost:${port}"))`),
    // One rule a folder: the filter takes one path.
    ...writable.map((dir) => `(allow network* (local unix-socket ${paths([dir])}) (remote unix-socket ${paths([dir])}))`),
    '(deny file-write*)',
    `(allow file-write* ${paths(writable)} (literal "/dev/null") (literal "/dev/tty"))`,
    // File contents only: a path's lookup and a stat still work, which Node needs to resolve one.
    `(deny file-read-data ${paths(['/Users', '/Volumes', '/private/tmp', '/private/var/folders', os.homedir()])})`,
    `(allow file-read-data ${paths(readable)})`,
    ...(secrets.length ? [`(deny file-read* ${paths(secrets)})`] : []),
    '(deny mach-lookup)',
    '(deny signal)',
    '(allow signal (target same-sandbox))',
  ].join('\n');
}

const START_MS = 120_000;
const TAIL = 4000;

const running = new Set<Lab>();
process.on('exit', () => running.forEach((lab) => lab.stop()));

export class Lab {
  private dev?: ChildProcess;

  private constructor(
    readonly ports: number[],
    private readonly server: Server,
    private readonly tmp: string,
    private readonly secrets: string[],
  ) {}

  static async open(secrets: string[]) {
    if (process.platform !== 'darwin' || !existsSync(path.join(browserDir(), BIN))) return undefined;
    const ports = [await freePort(), await freePort()];
    const server = proxy(ports);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    // Its real path: Seatbelt matches a socket's path as the program names it, and macOS's temp folder is behind a link.
    return new Lab(ports, server, await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-lab-'))), secrets);
  }

  get proxy() {
    return (this.server.address() as AddressInfo).port;
  }

  mcpServer(cwd: string) {
    const [command, ...args] = isSea() ? [process.execPath, 'browser'] : [process.execPath, path.join(browserDir(), BIN)];
    const chrome = [
      // Loopback goes through the proxy too, which Chrome otherwise skips.
      '--proxy-bypass-list=<-loopback>',
      // WebRTC's UDP would skip a proxy, and so would a name looked up on its own; the rule covers the proxy's own address unless excluded.
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--disable-quic',
    ];
    return {
      type: 'stdio',
      command,
      args: [...args, '--headless', '--isolated', '--viewport=1280x800', '--no-usage-statistics', '--no-performance-crux', '--no-file-navigations', '--no-category-performance', '--no-category-memory', `--filesystemRoot=${cwd}`, `--proxyServer=http://127.0.0.1:${this.proxy}`, ...chrome.map((arg) => `--chromeArg=${arg}`)],
      // In the desktop app this program is the app's Electron, which only the last variable runs as Node (D-224).
      env: { CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1', CHROME_DEVTOOLS_MCP_NO_CONFIG_DISCOVERY: '1', ...(process.versions.electron && { ELECTRON_RUN_AS_NODE: '1' }) },
    };
  }

  async start(command: string, cwd: string) {
    this.stop();
    const [port, port2] = this.ports as [number, number];
    const env = { ...Object.fromEntries(Object.entries(process.env).filter((entry) => !isCredential(entry))), PORT: String(port), PORT_2: String(port2), TMPDIR: this.tmp, npm_config_cache: path.join(this.tmp, 'npm'), npm_config_userconfig: '/dev/null', BROWSER: 'none' };
    const node = await onPath('node');
    const readable = [cwd, this.tmp, ...(node ? [path.dirname(path.dirname(await fs.realpath(node)))] : [])];
    const profile = devProfile({ ports: this.ports, writable: [cwd, this.tmp], readable, secrets: this.secrets });
    const child = (this.dev = spawn('/usr/bin/sandbox-exec', ['-p', profile, '/bin/sh', '-c', command], { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }));
    running.add(this);
    let output = '';
    const take = (chunk: Buffer) => (output = (output + chunk.toString()).slice(-TAIL));
    child.stdout!.on('data', take);
    child.stderr!.on('data', take);
    let code: number | null | undefined;
    child.on('close', (exit) => (code = exit));
    let open: number | undefined;
    for (const deadline = Date.now() + START_MS; open === undefined && code === undefined && Date.now() < deadline; await sleep(250)) {
      const up = await Promise.all(this.ports.map(answers));
      open = this.ports.find((_, i) => up[i]);
    }
    const status =
      open !== undefined ? `answers on port ${open}` : code !== undefined ? `exited with code ${code} before it answered on a port` : `has not answered on either port in ${START_MS / 60_000} minutes, and still runs`;
    const where = `It runs in WebChat’s sandbox with PORT=${port} and PORT_2=${port2}: it can bind and reach only those two ports and writes only this folder, and it ends with this turn. Open it in the browser at http://localhost:<port>/, or as two people at http://alice.localhost:<port>/ and http://bob.localhost:<port>/, since each host keeps its own cookies.`;
    const said = output.trim() ? `\n\nIts output so far:\n${output.trim()}` : '';
    return `\`${command}\` ${status}. ${where}${said}`;
  }

  stop() {
    if (this.dev?.pid) {
      try {
        process.kill(-this.dev.pid, 'SIGKILL');
      } catch {
        // It ended, all of it.
      }
    }
    this.dev = undefined;
    running.delete(this);
  }

  async close() {
    this.stop();
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
    await fs.rm(this.tmp, { recursive: true, force: true });
  }
}
