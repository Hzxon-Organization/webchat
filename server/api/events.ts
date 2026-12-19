import type { Router } from 'express';
import { HttpError, currentUser } from './helpers.js';
import type { Context } from './context.js';

export function eventsRoutes(router: Router, { rings, requireAuth }: Context) {
  router.get('/events', requireAuth, async (_req, res) => {
    if (!(await rings.open(currentUser(res).id, res))) throw new HttpError(503, 'The server is stopping.');
  });
}
