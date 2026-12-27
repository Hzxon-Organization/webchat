import type { Readable, Writable } from 'node:stream';
import readline from 'node:readline';
import { messageOf } from './runs.ts';

export class RpcError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

type Message = { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string } };

export interface PeerOptions {
  input: Readable;
  output: Writable;
  handle?: (method: string, params: any) => Promise<unknown>;
  notified?: (method: string, params: any) => void;
  closed?: () => void;
}

export class Peer {
  private next = 1;
  private waiting = new Map<number | string, { resolve: (result: any) => void; reject: (error: Error) => void }>();
  private output: Writable;

  constructor({ input, output, handle, notified, closed }: PeerOptions) {
    this.output = output;
    readline.createInterface({ input }).on('line', (line) => {
      let message: Message;
      try {
        message = (JSON.parse(line) ?? {}) as Message;
      } catch {
        return;
      }
      if (message.method !== undefined) {
        if (message.id === undefined) {
          try {
            notified?.(message.method, message.params);
          } catch {}
          return;
        }
        const id = message.id;
        const method = message.method;
        Promise.resolve()
          .then(() => handle?.(method, message.params) ?? Promise.reject(new Error(`Unknown method ${method}.`)))
          .then(
            (result) => this.send({ id, result: result ?? null }),
            (error: unknown) => this.send({ id, error: { code: error instanceof RpcError ? error.code : -32601, message: messageOf(error) } }),
          );
      } else if (message.id !== undefined) {
        const call = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        if (message.error) call?.reject(new RpcError(message.error.code, message.error.message));
        else call?.resolve(message.result);
      }
    })
      .on('close', () => closed?.())
      // On Linux a child's pipes are socket pairs, so one that exits with output unread resets them,
      // and readline passes the failed read on; the exit says why.
      .on('error', () => undefined);
    this.output.on('error', () => undefined);
  }

  fail(error: Error) {
    for (const call of this.waiting.values()) call.reject(error);
    this.waiting.clear();
  }

  private send(message: object) {
    this.output.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  notify(method: string, params?: object) {
    this.send({ method, params });
  }

  request<T = any>(method: string, params?: object) {
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.send({ id, method, params });
    });
  }
}

export const mcpInit = (params: { protocolVersion?: string } = {}, listChanged = false) => ({
  protocolVersion: params.protocolVersion ?? '2025-06-18',
  capabilities: { tools: listChanged ? { listChanged } : {} },
  serverInfo: { name: 'webchat', version: '1' },
});
