import type { Router } from 'express';
import { LIMITS, type CreateDocInput } from '../../shared/types.js';
import { HttpError, currentUser, docId, docSection, envelope, positiveInt } from './helpers.js';
import type { Context } from './context.js';

const tabOf = (body: unknown) => {
  const tabId = (body as { tabId?: unknown } | undefined)?.tabId;
  return typeof tabId === 'string' && tabId.length <= 64 ? tabId : null;
};

export function docsRoutes(router: Router, { db, requireAuth, requireMember, requireProjectOwner, keyError, requireCurrentKey, requireDoc }: Context) {
  router.post('/docs', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const input = (req.body ?? {}) as Partial<CreateDocInput>;
    const id = docId(input.id);
    const conversationId = positiveInt(input.conversationId, 'Chat id');
    const raw = Array.isArray(input.revisions) ? input.revisions : [];
    const revisions = raw.map((r) => ({ section: docSection(r?.section), envelope: envelope(r?.envelope, LIMITS.docCiphertextLength) }));
    const sections = new Set(revisions.map((r) => r.section));
    if (!sections.has('title') || sections.size !== revisions.length || revisions.length > LIMITS.docSectionsAtOnce + 1) {
      throw new HttpError(400, `A doc needs a title and at most ${LIMITS.docSectionsAtOnce} sections, each once.`);
    }
    await requireMember(conversationId, me.id);
    if ((await db.getConversation(conversationId))?.type !== 'channel') throw new HttpError(400, 'Docs belong to a team.');
    await requireCurrentKey(conversationId, me.id, revisions.map((r) => r.envelope.kid));
    if (!(await db.takeRateLimit(`docs:${me.id}`, 30, 10_000))) throw new HttpError(429, 'Slow down a little.');
    const refused = await db.createDoc(id, conversationId, me.id, revisions);
    if (refused === 'id_taken') throw new HttpError(409, 'A doc with this id exists.');
    if (refused) throw keyError(refused);
    res.status(201).json(await db.docFor(me.id, id));
  });

  router.get('/docs/:id', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const doc = await requireDoc(docId(req.params.id), me.id);
    res.json(await db.docSections(doc.id));
  });

  router.get('/docs/:id/words', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const doc = await requireDoc(docId(req.params.id), me.id);
    res.json(await db.docWords(doc.id));
  });

  router.delete('/docs/:id', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const doc = await requireDoc(docId(req.params.id), me.id);
    if (doc.created_by !== me.id) await requireProjectOwner((await db.getConversation(doc.conversation_id))!.project_id!, me.id);
    await db.deleteDoc(doc.id);
    res.status(204).end();
  });

  router.get('/docs/:id/sections/:section', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const doc = await requireDoc(docId(req.params.id), me.id);
    res.json(await db.sectionHistory(doc.id, docSection(req.params.section)));
  });

  router.post('/docs/:id/sections/:section/lock', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const doc = await requireDoc(docId(req.params.id), me.id);
    const lock = await db.lockSection(doc.id, docSection(req.params.section), me.id, tabOf(req.body), req.body?.take === true);
    if (!lock?.held) {
      const holder = lock?.userId;
      if (holder === me.id) throw new HttpError(409, 'You are editing this section in another tab or on another device. Finish there first.', 'own_lock');
      const name = holder ? (await db.getUser(holder))?.display_name : undefined;
      throw new HttpError(409, `${name ?? 'Someone'} is editing this section. Try again when they are done.`, 'locked');
    }
    res.status(204).end();
  });

  router.delete('/docs/:id/sections/:section/lock', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const doc = await requireDoc(docId(req.params.id), me.id);
    await db.unlockSection(doc.id, docSection(req.params.section), me.id, tabOf(req.body));
    res.status(204).end();
  });

  router.put('/docs/:id/sections/:section', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const doc = await requireDoc(docId(req.params.id), me.id);
    const sealed = envelope(req.body?.envelope, LIMITS.docCiphertextLength);
    await requireCurrentKey(doc.conversation_id, me.id, [sealed.kid]);
    if (!(await db.takeRateLimit(`docs:${me.id}`, 30, 10_000))) throw new HttpError(429, 'Slow down a little.');
    const revision = await db.saveSection(doc.id, doc.conversation_id, docSection(req.params.section), me.id, tabOf(req.body), sealed);
    if (!revision) throw new HttpError(409, 'This section is being edited somewhere else now.', 'not_locked');
    if (typeof revision === 'string') throw keyError(revision);
    res.json(revision);
  });
}
