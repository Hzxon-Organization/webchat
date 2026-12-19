import { randomBytes } from 'node:crypto';
import net from 'node:net';
import readline from 'node:readline';
import { keyOf, proves } from '../agent/socket.ts';

export class Channel {
  private socket?: net.Socket;
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private next = 1;
  private misses = 0;

  constructor(private readonly options: { socket: () => string; heard: (method: string, params: unknown) => void; retryMs?: number }) {}

  open() {
    if (this.stopped) return;
    const file = this.options.socket();
    const nonce = randomBytes(16).toString('hex');
    const socket = net.connect(file);
    let early: Array<[string, unknown]> | undefined = keyOf(file) ? [] : undefined;
    let hello = 0;
    socket.once('connect', () => {
      if (!early) this.socket = socket;
      hello = this.next;
      this.send('hello', { role: 'page', version: '', nonce }, socket);
    });
    readline
      .createInterface({ input: socket })
      .on('line', (line) => {
        try {
          const { id, method, params, result } = JSON.parse(line) as { id?: unknown; method?: unknown; params?: unknown; result?: { proof?: unknown } };
          if (early && id === hello) {
            if (!proves(file, nonce, result?.proof)) return void socket.destroy();
            this.socket = socket;
            for (const [m, p] of early) this.options.heard(m, p);
            early = undefined;
          } else if (id === undefined && typeof method === 'string') {
            if (early) early.push([method, params]);
            else this.options.heard(method, params);
          }
        } catch {
        }
      })
      // readline passes on its socket's error, such as no agent on the socket yet; the close below retries.
      .on('error', () => undefined);
    socket.on('error', () => undefined).once('close', () => {
      if (this.socket === socket) {
        this.options.heard('closed', undefined);
        this.misses = 0;
      }
      this.socket = undefined;
      const retry = this.options.retryMs ?? 2000;
      if (!this.stopped) this.timer = setTimeout(() => this.open(), this.misses++ < 80 ? Math.min(retry, 25) : retry);
    });
  }

  deliver(message: unknown) {
    if (this.socket) this.send('deliver', { message });
  }

  close() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.socket?.destroy();
  }

  private send(method: string, params: object, socket = this.socket) {
    socket?.write(`${JSON.stringify({ jsonrpc: '2.0', id: this.next++, method, params })}\n`);
  }
}
