import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http';
import https from 'node:https';
import { json } from 'node:stream/consumers';

export const http = process.getBuiltinModule('node:http');

export const send = (url: string | URL, { body, ...options }: { method?: string; headers?: OutgoingHttpHeaders; body?: string | Uint8Array; signal?: AbortSignal } = {}) =>
  new Promise<IncomingMessage & { status: number; ok: boolean }>((resolve, reject) => {
    const target = new URL(url);
    (target.protocol === 'https:' ? https : http)
      .request(target, options, (answer) => {
        const status = answer.statusCode ?? 0;
        resolve(Object.assign(answer, { status, ok: status >= 200 && status < 300 }));
      })
      .on('error', reject)
      .end(body);
  });

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

const ANSWER_TIMEOUT_MS = 60_000;

export class Api {
  constructor(
    readonly baseUrl: string,
    public cookie = '',
  ) {
    const { protocol, hostname } = new URL(baseUrl);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(hostname) || hostname.endsWith('.localhost');
    if (protocol !== 'https:' && !local) {
      throw new Error(`Use the https:// address of the server, not ${baseUrl}.`);
    }
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await send(`${this.baseUrl}/api${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), cookie: this.cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    }).catch(() => {
      throw new ApiError(0, 'Cannot reach the server.');
    });
    for (const line of res.headers['set-cookie'] ?? []) {
      const pair = line.split(';')[0]!;
      const name = pair.slice(0, pair.indexOf('=') + 1);
      this.cookie = [...this.cookie.split('; ').filter((c) => c && !c.startsWith(name)), pair].join('; ');
    }
    if (res.status === 204) {
      res.resume();
      return undefined as T;
    }
    let data: { error?: string; code?: string };
    try {
      data = (await json(res)) as { error?: string; code?: string };
    } catch {
      if (res.ok) throw new ApiError(res.status, 'The server answer broke off.');
      data = {};
    }
    if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status}).`, data.code);
    return data as T;
  }
}
