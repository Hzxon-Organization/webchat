// Requests to /api from Node (R-027). The page's api.ts relies on the browser for the cookie
// jar, the origin and the account check; this one keeps the session cookie itself and takes the
// server's URL. Both read answers by the same rule (D-056).
import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http';
import https from 'node:https';
import { json } from 'node:stream/consumers';

/**
 * node:http for the whole agent, never through `import`: an import reads every export, and three of
 * http's load Node's fetch library, which then holds 5 MB of the agent's memory (D-232).
 */
export const http = process.getBuiltinModule('node:http');

/**
 * One request over node:http, which the agent uses in place of fetch: a first fetch takes 2 MB more
 * on Electron's Node and 15 MB more on Node 26 (D-232). It follows no redirect and asks for no
 * compression: the server's answers and its file addresses need neither.
 */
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

/** How long a request waits for its answer to start (D-077). */
const ANSWER_TIMEOUT_MS = 60_000;

export class Api {
  constructor(
    readonly baseUrl: string,
    /** The cookies the server set, as a Cookie header: the session, and the device mark of D-080. */
    public cookie = '',
  ) {
    // A sign-in sends the login key, so it never travels in the clear, except on this machine (K-47).
    // Every name under .localhost is this machine too, such as alice.localhost in AGENTS.md (K-48).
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
    // Like a browser, a new cookie replaces the one of the same name and leaves the others.
    for (const line of res.headers['set-cookie'] ?? []) {
      const pair = line.split(';')[0]!;
      const name = pair.slice(0, pair.indexOf('=') + 1);
      this.cookie = [...this.cookie.split('; ').filter((c) => c && !c.startsWith(name)), pair].join('; ');
    }
    if (res.status === 204) {
      // An answer nobody reads keeps its connection.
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
