import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http';
import https from 'node:https';
import { SILENT_MS } from '../shared/types.ts';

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

export async function sendWhole(url: string | URL, options: Omit<NonNullable<Parameters<typeof send>[1]>, 'signal'> = {}, firstWait = SILENT_MS) {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const heard = (wait = SILENT_MS) => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), wait);
  };
  heard(firstWait);
  try {
    const answer = await send(url, { ...options, signal: abort.signal });
    const { status, ok, headers } = answer;
    const parts: Buffer[] = [];
    try {
      for await (const part of answer) {
        heard();
        parts.push(part as Buffer);
      }
    } catch {
      return { status, ok, headers };
    }
    return { status, ok, headers, bytes: new Uint8Array(Buffer.concat(parts)) };
  } finally {
    clearTimeout(timer);
  }
}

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
    const res = await sendWhole(`${this.baseUrl}/api${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), cookie: this.cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(() => {
      throw new ApiError(0, 'Cannot reach the server.');
    });
    for (const line of res.headers['set-cookie'] ?? []) {
      const pair = line.split(';')[0]!;
      const name = pair.slice(0, pair.indexOf('=') + 1);
      this.cookie = [...this.cookie.split('; ').filter((c) => c && !c.startsWith(name)), pair].join('; ');
    }
    if (res.status === 204) return undefined as T;
    let data: { error?: string; code?: string };
    try {
      data = JSON.parse(new TextDecoder().decode(res.bytes)) as { error?: string; code?: string };
    } catch {
      if (res.ok) throw new ApiError(res.status, 'The server answer broke off.');
      data = {};
    }
    if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status}).`, data.code);
    return data as T;
  }
}
