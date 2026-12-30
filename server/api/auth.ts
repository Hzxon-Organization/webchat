import type { Router } from 'express';
import pkg from '../../package.json' with { type: 'json' };
import { DEVICE_COOKIE, dummyPasswordHash, hashPassword, KNOWN_COOKIE, parseCookies, safeEqual, SESSION_COOKIE, verifyPassword } from '../auth.js';
import { keyBackupOf, toUserDTO, type UserRow } from '../db.js';
import { LIMITS, type ConfigDTO, type LoginResponse } from '../../shared/types.js';
import { HttpError, USERNAME, accountKeys, currentUser, inBackground, loginKey, refuseAgent, text } from './helpers.js';
import type { Context } from './context.js';

function refuseOldAccount(user: UserRow | undefined) {
  if (user?.auth_version === 1) {
    throw new HttpError(403, 'This account is from before encryption and can no longer sign in. Ask the owner of this site for help.');
  }
}

export function authRoutes(router: Router, { db, push, github, files, config, inviteCode, kdfSalt, sweepFiles, startSession, markDevice, authLimitKey, limitAuth, limitName, requireAuth }: Context) {
  router.get('/config', (_req, res) => {
    const body: ConfigDTO = { vapidPublicKey: push.publicKey, kdfSalt, release: pkg.version, files: files !== null };
    res.json(body);
  });

  router.post('/auth/register', limitAuth, async (req, res) => {
    if (parseCookies(req.headers.cookie)[DEVICE_COOKIE]) {
      throw new HttpError(403, 'This device already has a WebChat account. Sign in to it instead.');
    }
    const username = text(req.body?.username, 'Username', 3, 24);
    if (!USERNAME.test(username)) throw new HttpError(400, 'Username can use letters, numbers, dots and underscores.');
    const displayName = text(req.body?.displayName, 'Name', 1, LIMITS.displayNameLength);
    const authKey = loginKey(req.body);
    const keys = accountKeys(req.body?.keys);
    if (!safeEqual(String(req.body?.inviteCode ?? '').trim(), inviteCode)) {
      throw new HttpError(403, 'Invite code is wrong. Ask the owner for it.');
    }
    const user = await db.createUser(username, displayName, await hashPassword(authKey), keys);
    if (!user) throw new HttpError(409, 'That username is taken.');
    await db.returnRateLimit(authLimitKey(req));
    await startSession(req, res, user);
    res.status(201).json(toUserDTO(user));
  });

  router.post('/auth/login', limitAuth, async (req, res) => {
    // Postgres may lowercase \u0130 to a plain i, and JavaScript does not.
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    const authKey = typeof req.body?.authKey === 'string' ? req.body.authKey : '';
    const user = await db.findUserByUsername(username);
    refuseOldAccount(user);
    const nameLimitKey = await limitName(req, username, user);
    const valid = await verifyPassword(authKey, user?.password_hash ?? (await dummyPasswordHash()));
    if (!user || !valid) throw new HttpError(401, 'Wrong username or password.');
    await db.returnRateLimit(authLimitKey(req));
    await db.returnRateLimit(nameLimitKey);
    refuseAgent(user);
    await startSession(req, res, user);
    inBackground(db.purgeExpired(), config.logger);
    const body: LoginResponse = { user: toUserDTO(user), backup: keyBackupOf(user) };
    res.json(body);
  });

  router.post(['/auth/backup', '/keys/backup'], limitAuth, requireAuth, async (req, res) => {
    const me = currentUser(res);
    refuseOldAccount(me);
    const nameLimitKey = await limitName(req, me.username.toLowerCase(), me);
    if (!(await verifyPassword(loginKey(req.body), me.password_hash))) throw new HttpError(403, 'Wrong password.');
    await db.returnRateLimit(authLimitKey(req));
    await db.returnRateLimit(nameLimitKey);
    const body: LoginResponse = { user: toUserDTO(me), backup: keyBackupOf(me) };
    res.json(body);
  });

  router.post('/auth/logout', requireAuth, async (req, res) => {
    if (typeof req.body?.endpoint === 'string') await db.deleteUserPushSubscription(req.body.endpoint, currentUser(res).id);
    await db.deleteSession(res.locals.sessionHash!);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    markDevice(req, res);
    res.status(204).end();
  });

  router.delete('/auth/account', requireAuth, async (_req, res) => {
    const me = currentUser(res);
    const removed = await db.deleteUser(me.id);
    if (!removed) {
      throw new HttpError(409, 'Hand over or delete the teams and groups you own first.', 'owner');
    }
    await github.revoke(removed);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.clearCookie(DEVICE_COOKIE, { path: '/' });
    res.clearCookie(KNOWN_COOKIE, { path: '/api/auth' });
    inBackground(sweepFiles(), config.logger);
    res.status(204).end();
  });
}
