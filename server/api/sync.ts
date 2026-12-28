import type { Router } from 'express';
import { toUserDTO } from '../db.js';
import { MAX_AGENT_LEVEL, type BootstrapDTO, type SyncRequest, type SyncResponse } from '../../shared/types.js';
import { parseCookies, SESSION_COOKIE } from '../auth.js';
import { MAX_ID, checkedInRepos, currentUser, queryOf } from './helpers.js';
import type { Context } from './context.js';

export function syncRoutes(router: Router, { db, requireAuth, markDeliveredFrom }: Context) {
  router.get('/bootstrap', (req, res, next) => {
    if (queryOf(req).has('page') && !parseCookies(req.headers.cookie)[SESSION_COOKIE]) return res.status(204).end();
    next();
  });

  router.get('/bootstrap', requireAuth, async (_req, res) => {
    const me = currentUser(res);
    const stamp = await db.stamp(me.id);
    const [users, projects, conversations, cursor, urgent, docs] = await Promise.all([
      db.listUsers(me.id),
      db.projectsFor(me.id),
      db.conversationsFor(me.id),
      db.latestMessageId(me.id),
      db.unreadUrgent(me.id),
      db.docsFor(me.id),
    ]);
    const now = Date.now();
    const body: BootstrapDTO = {
      me: toUserDTO(me, now),
      users: users.filter((u) => u.id !== me.id).map((u) => toUserDTO(u, now)),
      projects,
      conversations,
      cursor,
      stamp,
      urgent,
      docs,
    };
    res.json(body);
  });

  router.post('/sync', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const input = (req.body ?? {}) as Partial<SyncRequest>;
    const cursor = Number.isInteger(input.cursor) && input.cursor! >= 0 ? Math.min(input.cursor!, MAX_ID) : 0;
    const tabId = typeof input.tabId === 'string' ? input.tabId.slice(0, 64) : '';
    const endpoint = typeof input.endpoint === 'string' && input.endpoint.length <= 1000 ? input.endpoint : null;

    const editing = input.editing;
    await Promise.all([
      db.checkIn(me.id, input.attentive === true, tabId, endpoint, checkedInRepos(input), Number.isInteger(input.protocol) && input.protocol! > 0 && input.protocol! < MAX_AGENT_LEVEL ? input.protocol : 0, Array.isArray(input.repos)),
      typeof editing?.docId === 'string' && typeof editing.section === 'string'
        ? db.renewSectionLock(me.id, editing.docId.slice(0, 64), editing.section.slice(0, 64), tabId)
        : undefined,
    ]);
    const stamp = await db.stamp(me.id);
    if (stamp === input.stamp) {
      const body: SyncResponse = { changed: false, stamp, cursor };
      return res.json(body);
    }

    const messagesPart = (fingerprint: string) => fingerprint.split('.')[0]!;
    const newestIn = (fingerprint: string) => new Map(Array.from(messagesPart(fingerprint).matchAll(/\b(\d{1,10}):(\d{1,10})\b/g), ([, chat, id]) => [Number(chat), Number(id)]));
    const messages = await db.messagesSince(me.id, cursor, newestIn(typeof input.stamp === 'string' ? input.stamp : ''));
    await markDeliveredFrom(me.id, messages);
    const newStamp = await db.stamp(me.id);
    const [users, projects, conversations, docs] = await Promise.all([
      db.listUsers(me.id),
      db.projectsFor(me.id),
      db.conversationsFor(me.id),
      db.docsFor(me.id),
    ]);
    const newCursor = messages.reduce((max, m) => Math.max(max, m.id), cursor);
    const more = messagesPart(newStamp) !== messagesPart(stamp) || (await db.latestMessageId(me.id)) > newCursor;
    const answered = newestIn(stamp);
    for (const m of messages) answered.set(m.conversationId, m.id);
    const now = Date.now();
    const body: SyncResponse = {
      changed: true,
      stamp: more ? Array.from(answered, (pair) => pair.join(':')).join(',') : newStamp,
      more,
      cursor: newCursor,
      users: users.filter((u) => u.id !== me.id).map((u) => toUserDTO(u, now)),
      projects,
      conversations,
      messages,
      docs,
    };
    res.json(body);
  });

  router.post('/away', requireAuth, async (req, res) => {
    const tabId = typeof req.body?.tabId === 'string' ? req.body.tabId.slice(0, 64) : '';
    const me = currentUser(res).id;
    await Promise.all([db.checkIn(me, false, tabId, null), db.unlockTab(me, tabId)]);
    res.status(204).end();
  });
}
