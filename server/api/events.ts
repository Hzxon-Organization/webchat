import type { Router } from 'express';
import { HttpError, currentUser } from './helpers.js';
import type { Context } from './context.js';

export function eventsRoutes(router: Router, { rings, requireAuth }: Context) {
  /**
   * Server-Sent Events: one stream per page or agent, which gets `ring` when something its account
   * sees has changed. It holds no content, so the page or agent then checks in with POST /api/sync
   * (D-201).
   */
  router.get('/events', requireAuth, async (_req, res) => {
    if (!(await rings.open(currentUser(res).id, res))) throw new HttpError(503, 'The server is stopping.');
  });
}
