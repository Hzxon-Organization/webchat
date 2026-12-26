import { type NextFunction, type Request, type Response } from 'express';
import { DEVICE_COOKIE, hashToken, KNOWN_COOKIE, knownToken, newSessionToken, parseCookies, safeEqual, SESSION_COOKIE } from '../auth.js';
import { type Bark } from '../bark.js';
import type { Config } from '../config.js';
import type { FileStore } from '../files.js';
import { type Db, type UserRow } from '../db.js';
import type { KeyRefusal } from '../db/helpers.js';
import { type Github } from '../github.js';
import type { GithubApp } from '../githubApp.js';
import type { Land } from '../land.js';
import type { Push } from '../push.js';
import type { Rings } from '../rings.js';
import { type FirstChatKeyInput, type MessageDTO } from '../../shared/types.js';
import { HttpError, MAX_ID, chatKey, networkOf, positiveInt, wrappedChatKey } from './helpers.js';

export interface ApiDeps {
  db: Db;
  rings: Rings;
  push: Push;
  bark: Bark;
  github: Github;
  githubApp: GithubApp;
  land: Land;
  files: FileStore | null;
  config: Config;
  inviteCode: string;
  kdfSalt: string;
}

export function createContext({ db, rings, push, bark, github, githubApp, land, files, config, inviteCode, kdfSalt }: ApiDeps) {
  async function sweepFiles() {
    if (!files) return;
    await files.deleteOrphans();
    const ids = await db.sweepableFiles(Date.now());
    if (ids.length === 0) return;
    await files.delete(ids);
    await db.deleteFiles(ids);
  }

  function startSession(req: Request, res: Response, user: UserRow) {
    const { token, tokenHash } = newSessionToken();
    const maxAge = config.sessionDays * 24 * 3600_000;
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge, path: '/' });
    markDevice(req, res);
    res.cookie(KNOWN_COOKIE, knownToken(user.password_hash), { ...deviceCookie(req), path: '/api/auth' });
    return db.createSession(tokenHash, user.id, Date.now() + maxAge);
  }

  const deviceCookie = (req: Request) => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 400 * 24 * 3600_000 }) as const;

  function markDevice(req: Request, res: Response) {
    res.cookie(DEVICE_COOKIE, '1', { ...deviceCookie(req), path: '/' });
  }

  const authLimitKey = (req: Request) => `auth:${networkOf(req.ip)}`;
  const nameSalt = crypto.randomUUID();

  async function limitAuth(req: Request, _res: Response, next: NextFunction) {
    if (!(await db.takeRateLimit(authLimitKey(req), 20, 15 * 60_000))) {
      throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    }
    next();
  }

  async function limitName(req: Request, username: string, user: UserRow | undefined) {
    const known = user && safeEqual(parseCookies(req.headers.cookie)[KNOWN_COOKIE] ?? '', knownToken(user.password_hash));
    const key = `${known ? 'known' : 'name'}:${hashToken(nameSalt + username)}`;
    if (!(await db.takeRateLimit(key, 50, 15 * 60_000))) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    return key;
  }

  async function sessionOf(req: Request) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const sessionHash = token ? hashToken(token) : undefined;
    const user = sessionHash ? await db.sessionUser(sessionHash) : undefined;
    return { user, sessionHash };
  }

  async function requireAuth(req: Request, res: Response, next: NextFunction) {
    const { user, sessionHash } = await sessionOf(req);
    if (!user) throw new HttpError(401, 'Sign in first.');
    const expected = req.get('x-webchat-user');
    if (expected !== undefined && Number(expected) !== user.id) {
      throw new HttpError(409, 'This browser signed in to another account in a different tab.', 'account_changed');
    }
    res.locals.user = user;
    res.locals.sessionHash = sessionHash;
    next();
  }

  async function requireMember(conversationId: number, userId: number) {
    if (!(await db.isMember(conversationId, userId))) throw new HttpError(404, 'Chat not found.');
  }

  async function requireProjectMember(projectId: number, userId: number) {
    if (!(await db.isProjectMember(projectId, userId))) throw new HttpError(404, 'Team not found.');
  }

  async function requireProjectOwner(projectId: number, userId: number) {
    await requireProjectMember(projectId, userId);
    if ((await db.getProject(projectId))?.created_by !== userId) {
      throw new HttpError(403, 'Only the owner of this team can do that.', 'not_owner');
    }
  }

  async function requireGroupOwner(conversationId: number, userId: number) {
    await requireMember(conversationId, userId);
    const chat = await db.getConversation(conversationId);
    if (chat?.type !== 'group') throw new HttpError(400, 'Only a group can be deleted or have people removed.');
    if (chat.created_by !== null && chat.created_by !== userId) {
      throw new HttpError(403, 'Only the owner of this group can do that.', 'not_owner');
    }
  }

  async function newOwnerOf(body: { userId?: unknown } | undefined) {
    const userId = positiveInt(body?.userId, 'userId');
    if ((await db.getUser(userId))?.agent_owner) throw new HttpError(400, 'An agent cannot own a team or group.', 'agent_owner');
    return userId;
  }

  const ownsProject = async (projectId: number, userId: number) =>
    Number.isInteger(projectId) &&
    projectId > 0 &&
    projectId <= MAX_ID &&
    (await db.isProjectMember(projectId, userId)) &&
    (await db.getProject(projectId))?.created_by === userId;

  const keyError = (refused: KeyRefusal) =>
    ({
      not_member: new HttpError(404, 'Chat not found.'),
      no_chat_key: new HttpError(409, 'Set up encryption for this chat first.', 'no_chat_key'),
      needs_new_key: new HttpError(409, 'Someone left this chat, so it needs a new key first.', 'needs_new_key'),
      stale_key: new HttpError(409, 'This chat uses a different key. Reload and try again.', 'stale_key'),
    })[refused];

  async function requireCurrentKey(conversationId: number, userId: number, keyIds: string[]) {
    const refused = await db.keyRefusal(conversationId, userId, keyIds);
    if (refused) throw keyError(refused);
  }

  async function requireDoc(id: string, userId: number) {
    const doc = await db.getDoc(id);
    if (!doc || !(await db.isMember(doc.conversation_id, userId))) throw new HttpError(404, 'Doc not found.');
    return doc;
  }

  async function requireKeys(userIds: number[], ownerIsIn: (ownerId: number) => boolean | Promise<boolean> = () => true) {
    for (const id of userIds) {
      const user = await db.getUser(id);
      if (!user || user.deleted_at !== null) throw new HttpError(404, 'Person not found.');
      if (!user.dh_public) {
        throw new HttpError(409, `${user.display_name} has not set up encryption yet. They need to sign in again.`, 'no_keys');
      }
      if (user.agent_owner !== null && !userIds.includes(user.agent_owner) && !(await ownerIsIn(user.agent_owner))) {
        throw new HttpError(409, `${user.display_name} is an agent. Add its owner first.`, 'owner_missing');
      }
    }
  }

  async function firstKey(value: unknown, userId: number, memberIds?: number[]): Promise<FirstChatKeyInput> {
    const key = memberIds ? chatKey(value, memberIds) : wrappedChatKey(value);
    const conversationId = positiveInt((value as { conversationId?: unknown } | undefined)?.conversationId, 'Chat id');
    if (!(await db.takeConversationId(conversationId, userId))) throw new HttpError(400, 'That chat id was not reserved for you.');
    return { ...key, conversationId };
  }

  function markDeliveredFrom(userId: number, messages: MessageDTO[]) {
    const upTo = new Map<number, number>();
    for (const m of messages) {
      if (m.senderId !== userId) upTo.set(m.conversationId, Math.max(upTo.get(m.conversationId) ?? 0, m.id));
    }
    return upTo.size > 0 ? db.markDelivered(userId, upTo) : Promise.resolve();
  }

  return { db, rings, push, bark, github, githubApp, land, files, config, inviteCode, kdfSalt, sweepFiles, startSession, markDevice, authLimitKey, limitAuth, limitName, sessionOf, requireAuth, requireMember, requireProjectMember, requireProjectOwner, requireGroupOwner, newOwnerOf, ownsProject, keyError, requireCurrentKey, requireDoc, requireKeys, firstKey, markDeliveredFrom };
}

export type Context = ReturnType<typeof createContext>;
