// The local channel between the page and the agent (R-077, D-168): the app holds one connection to
// the agent's socket as its page, whichever agent answers there, its own or a login service's. It
// carries the page's stored messages to the agent and the agent's messages and live sessions back.
// It carries no authority: the agent checks what it gets as a message from the server, and the page
// checks what it gets as one too.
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

  /** `heard` takes each notification of the agent, and `closed` when the connection ends. */
  constructor(private readonly options: { socket: () => string; heard: (method: string, params: unknown) => void; retryMs?: number }) {}

  /** Connects, and again whenever the agent goes, such as while it starts or after it restarts. */
  open() {
    if (this.stopped) return;
    const file = this.options.socket();
    const nonce = randomBytes(16).toString('hex');
    const socket = net.connect(file);
    // With a key, the agent gets nothing and is heard only once it proves itself (K-98).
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
            // Another account's pipe under the agent's last name on Windows: the page hears nothing from it.
            if (!proves(file, nonce, result?.proof)) return void socket.destroy();
            this.socket = socket;
            for (const [m, p] of early) this.options.heard(m, p);
            early = undefined;
          } else if (id === undefined && typeof method === 'string') {
            if (early) early.push([method, params]);
            else this.options.heard(method, params);
          }
        } catch {
          // A line that is no JSON is dropped, as the agent's `Peer` drops one.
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
      // The app's own agent listens about 115 ms after the app starts it, so for two seconds the tries
      // come every 25 ms: at 100 ms apart it waited for the second one (D-224, D-230).
      const retry = this.options.retryMs ?? 2000;
      if (!this.stopped) this.timer = setTimeout(() => this.open(), this.misses++ < 80 ? Math.min(retry, 25) : retry);
    });
  }

  /** Hands the agent a message as the server stored it; with no agent connected, its check-in brings it. */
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
