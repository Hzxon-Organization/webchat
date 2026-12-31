import { type Request, type Response } from 'express';
import http from 'node:http';
import { isIPv6 } from 'node:net';
import type { Config } from '../config.js';
import { type LeaveRefusal, type ProjectChangeRefusal, type UserRow } from '../db.js';
import { SEALED_BYTES } from '../files.js';
import { isChannelName, LIMITS, uploadMs, type AccountKeysInput, type ChatKeyInput, type EnvelopeDTO, type KeyLinkInput, type RotatedChannelKeyInput, type RotatedKeyInput } from '../../shared/types.js';

declare global {
  namespace Express {
    interface Locals {
      user?: UserRow;
      sessionHash?: string;
    }
  }
}

export class HttpError extends Error {
  status: number;
  code: string | undefined;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// A provider gives one IPv6 customer at least a whole /64. A dual-stack socket writes IPv4 as ::ffff:192.0.2.1.
export function networkOf(ip = 'unknown'): string {
  const address = ip.replace(/^::ffff:(?=[\d.]+$)/i, '');
  if (!isIPv6(address)) return address;
  const missing = 8 - address.split(':').filter(Boolean).length;
  return address.replace('::', `:${'0:'.repeat(missing)}`).split(':').filter(Boolean).slice(0, 4).join(':');
}

export const USERNAME = /^[a-z0-9_.]{3,24}$/i;

export const GITHUB_STATE_COOKIE = 'webchat_github';
export const GITHUB_APP_COOKIE = 'webchat_github_app';

export function text(value: unknown, field: string, min: number, max: number): string {
  const result = typeof value === 'string' ? value.trim() : '';
  if (result.length < min || result.length > max) {
    throw new HttpError(400, `${field} must be ${min}-${max} characters.`);
  }
  return result;
}

export const MAX_ID = 2_147_483_647; // Postgres INTEGER

export function positiveInt(value: unknown, field: string): number {
  const result = Number(value);
  if (!Number.isInteger(result) || result <= 0 || result > MAX_ID) throw new HttpError(400, `${field} is invalid.`);
  return result;
}

export const BASE64URL = /^[A-Za-z0-9_-]+$/;

export function base64url(value: unknown, field: string, min: number, max = min): string {
  if (typeof value !== 'string' || value.length < min || value.length > max || !BASE64URL.test(value)) {
    throw new HttpError(400, `${field} is invalid.`);
  }
  return value;
}

export const loginKey = (body: unknown) => base64url((body as { authKey?: unknown } | undefined)?.authKey, 'Login key', 43);

export function accountKeys(value: unknown): AccountKeysInput {
  const keys = value as Partial<AccountKeysInput> | undefined;
  return {
    dh: base64url(keys?.dh, 'Encryption key', 87),
    sign: base64url(keys?.sign, 'Signing key', 87),
    backup: {
      iv: base64url(keys?.backup?.iv, 'Key backup', 16),
      data: base64url(keys?.backup?.data, 'Key backup', 100, 2000),
    },
  };
}

export function wrappedChatKey(value: unknown): ChatKeyInput {
  const key = value as Partial<ChatKeyInput> | undefined;
  const list: unknown[] = Array.isArray(key?.wrappedKeys) ? key.wrappedKeys : [];
  const wrappedKeys = list.map((item) => {
    const k = item as { userId?: unknown; iv?: unknown; data?: unknown } | undefined;
    return { userId: positiveInt(k?.userId, 'userId'), iv: base64url(k?.iv, 'Wrapped key', 16), data: base64url(k?.data, 'Wrapped key', 64) };
  });
  if (new Set(wrappedKeys.map((k) => k.userId)).size !== wrappedKeys.length) {
    throw new HttpError(400, 'The chat key must be wrapped once for every member.');
  }
  return { keyId: base64url(key?.keyId, 'Chat key id', 22), wrappedKeys };
}

export function rotatedKey(value: unknown): RotatedKeyInput {
  const link = (value as { link?: Partial<KeyLinkInput> } | undefined)?.link;
  return {
    ...wrappedChatKey(value),
    link: {
      previousKeyId: base64url(link?.previousKeyId, 'Chat key id', 22),
      iv: base64url(link?.iv, 'Key link', 16),
      data: base64url(link?.data, 'Key link', 64),
    },
  };
}

export function chatKey(value: unknown, memberIds: number[]): ChatKeyInput {
  const key = wrappedChatKey(value);
  const ids = new Set(key.wrappedKeys.map((k) => k.userId));
  if (ids.size !== memberIds.length || memberIds.some((id) => !ids.has(id))) {
    throw new HttpError(400, 'The chat key must be wrapped once for every member.');
  }
  return key;
}

export function userIds(value: unknown, field: string, without: number): number[] {
  const raw: unknown[] = Array.isArray(value) ? value : [];
  return [...new Set(raw.map((v) => positiveInt(v, field)))].filter((id) => id !== without);
}

export function channelName(value: unknown): string {
  const name = text(value, 'Channel name', 1, LIMITS.channelNameLength);
  if (!isChannelName(name)) throw new HttpError(400, 'Channel names use lowercase letters, numbers and single hyphens.');
  return name;
}

export function githubId(value: unknown, field: string): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result <= 0) throw new HttpError(400, `${field} is invalid.`);
  return result;
}

export function projectRefusal(refusal: ProjectChangeRefusal): HttpError {
  if (refusal === 'name_taken') return new HttpError(409, 'This team already has a channel with that name.', 'name_taken');
  if (refusal === 'already_member') return new HttpError(409, 'Someone you picked is already in this team.', 'already_member');
  if (refusal === 'owner') return new HttpError(409, 'Make someone else the owner before you leave.', 'owner');
  return new HttpError(409, 'The team changed while you were editing. Try again.', 'stale_project');
}

export function leaveRefusal(refusal: LeaveRefusal): HttpError {
  if (refusal === 'owner') return new HttpError(409, 'Make someone else the owner before you leave.', 'owner');
  if (refusal === 'last_member') return new HttpError(409, 'You are the last member. Delete the group instead.', 'last_member');
  return new HttpError(409, 'The group changed while you were editing. Try again.', 'stale_group');
}

export function rotatedChannelKeys(value: unknown): RotatedChannelKeyInput[] {
  const list: unknown[] = Array.isArray(value) ? value : [];
  return list.map((item) => {
    const k = item as { conversationId?: unknown } | undefined;
    return { conversationId: positiveInt(k?.conversationId, 'conversationId'), ...rotatedKey(item) };
  });
}

export function envelope(value: unknown, maxLength: number = LIMITS.ciphertextLength): EnvelopeDTO {
  const e = value as Partial<EnvelopeDTO> | undefined;
  if (e?.v !== 1) throw new HttpError(400, 'Messages must be encrypted.');
  return {
    v: 1,
    kid: base64url(e.kid, 'Chat key id', 22),
    iv: base64url(e.iv, 'Message', 16),
    ct: base64url(e.ct, 'Message', 22, maxLength),
    sig: base64url(e.sig, 'Signature', 86),
  };
}

export const docId = (value: unknown) => base64url(value, 'Doc id', 22);

export const docSection = (value: unknown) => (value === 'title' ? value : base64url(value, 'Section', 11));

export function refuseAgent(user: UserRow) {
  if (user.agent_owner !== null) throw new HttpError(403, 'WebChat has no coding agents any more. Run "webchat-agent uninstall" on this computer.', 'agents_gone');
}

export function currentUser(res: Response): UserRow {
  const user = res.locals.user;
  if (!user) throw new HttpError(401, 'Sign in first.');
  return user;
}

export const queryOf = (req: Request) => new URL(req.originalUrl, 'http://localhost').searchParams;

const background = new Set<Promise<unknown>>();

export function inBackground(work: Promise<unknown>, logger: Config['logger']) {
  const tracked: Promise<unknown> = work
    .catch((error: unknown) => logger.error('Background work failed', error))
    .finally(() => background.delete(tracked));
  background.add(tracked);
}

export async function backgroundDone() {
  while (background.size > 0) await Promise.allSettled(background);
}

// Node answers 408 to a request that is still arriving after requestTimeout, and takes only whole milliseconds.
export const createServer = (listener: http.RequestListener) => http.createServer({ requestTimeout: Math.ceil(uploadMs(SEALED_BYTES)) }, listener);

export async function stopServer(server: http.Server, close: () => Promise<void>) {
  // A proxy keeps its connections open and reuses them, which would keep the server from closing:
  // each answer from now on closes its connection, and connections that fall idle are closed.
  server.prependListener('request', (_req, res) => res.setHeader('connection', 'close'));
  const sweep = setInterval(() => server.closeIdleConnections(), 250);
  await new Promise((resolve) => server.close(resolve));
  clearInterval(sweep);
  await backgroundDone();
  await close();
}
