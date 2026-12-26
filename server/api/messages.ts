import type { Router } from 'express';
import { FILE_OVERHEAD, randomBytes, toBase64Url } from '../../shared/e2ee.js';
import { UPLOAD_MS } from '../files.js';
import { notifyNewMessage } from '../notify.js';
import { LIMITS, type MessageKind, type UploadDTO } from '../../shared/types.js';
import { HttpError, MAX_ID, base64url, chatKey, currentUser, envelope, inBackground, positiveInt } from './helpers.js';
import type { Context } from './context.js';

export function messagesRoutes(router: Router, { db, push, files, config, sweepFiles, requireAuth, requireMember, keyError, requireCurrentKey, requireKeys }: Context) {
  router.post('/conversations/:id/key', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const conversationId = positiveInt(req.params.id, 'Chat id');
    await requireMember(conversationId, me.id);
    const memberIds = await db.memberIds(conversationId);
    await requireKeys(memberIds);
    const key = chatKey(req.body, memberIds);
    const result = await db.setConversationKey(conversationId, key.keyId, me.id, key.wrappedKeys);
    if (result === 'has_key') throw new HttpError(409, 'This chat already has a key.', 'has_key');
    if (result === 'stale') throw new HttpError(409, 'The group changed while you were editing. Try again.', 'stale_group');
    res.json(await db.conversationFor(me.id, conversationId));
  });

  router.get('/conversations/:id/key/:keyId', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const conversationId = positiveInt(req.params.id, 'Chat id');
    await requireMember(conversationId, me.id);
    const copy = await db.copyForOther(conversationId, String(req.params.keyId), me.id);
    if (!copy) throw keyError('stale_key');
    res.json(copy);
  });

  router.get('/conversations/:id/messages', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const conversationId = positiveInt(req.params.id, 'Chat id');
    await requireMember(conversationId, me.id);
    const params = new URL(req.originalUrl, 'http://localhost').searchParams;
    const beforeParam = params.get('before');
    const before = beforeParam === null ? MAX_ID : positiveInt(beforeParam, 'before');
    res.json(await db.messagesBefore(conversationId, before, params.get('long') === '1' ? LIMITS.longPageSize : LIMITS.pageSize, params.get('events') === '1'));
  });

  router.post('/conversations/:id/messages', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const conversationId = positiveInt(req.params.id, 'Chat id');
    const sealed = envelope(req.body?.envelope, me.agent_owner === null ? LIMITS.ciphertextLength : LIMITS.docCiphertextLength);
    const clientId = base64url(req.body?.clientId, 'clientId', 1, 64);
    const kinds = ['reaction', 'sync', ...(me.agent_owner === null ? [] : ['events'])];
    const kind: Exclude<MessageKind, 'github'> = kinds.includes(req.body?.kind) ? req.body.kind : 'message';
    if (req.body?.kind !== undefined && req.body.kind !== kind) throw new HttpError(400, 'Unknown message kind.');
    await requireCurrentKey(conversationId, me.id, [sealed.kid]);
    if (!(await db.takeRateLimit(`send:${me.id}`, 30, 10_000))) throw new HttpError(429, 'Slow down a little.');
    const named = [...(req.body?.fileId !== undefined ? [req.body.fileId] : []), ...(Array.isArray(req.body?.fileIds) ? req.body.fileIds : [])];
    if (named.length > LIMITS.promptFiles) throw new HttpError(400, `A message names at most ${LIMITS.promptFiles} files.`);
    const marked = await Promise.all(named.map((id) => db.markFileSent(base64url(id, 'File id', 22), conversationId, me.id)));
    if (marked.includes(false)) throw new HttpError(409, 'The file is no longer on the server. Attach it again.', 'file_gone');

    const urgent = req.body?.urgent === true;
    if (urgent && kind !== 'message') throw new HttpError(400, 'Only a message can be urgent.');
    const stored = await db.insertMessage(conversationId, me.id, kind, sealed, urgent, clientId);
    if (typeof stored === 'string') throw keyError(stored);
    const { message, repeated } = stored;
    if (!repeated) inBackground(notifyNewMessage(db, push, config, message, me), config.logger);
    res.status(repeated ? 200 : 201).json(message);
  });

  router.post('/conversations/:id/files', requireAuth, async (req, res) => {
    if (!files) throw new HttpError(404, 'This server keeps no files.', 'files_off');
    const me = currentUser(res);
    const conversationId = positiveInt(req.params.id, 'Chat id');
    const size = Number(req.body?.size);
    if (!Number.isInteger(size) || size <= FILE_OVERHEAD || size > LIMITS.fileBytes + FILE_OVERHEAD) {
      throw new HttpError(400, 'A file is at most 10 MB.');
    }
    const kept = req.body?.keep === true;
    await requireMember(conversationId, me.id);
    if (kept && (await db.getConversation(conversationId))?.type !== 'channel') throw new HttpError(400, 'Only a team keeps files.');
    if (!(await db.takeRateLimit(`upload:${me.id}`, 20, 60_000))) throw new HttpError(429, 'Slow down a little.');
    await sweepFiles();
    const id = toBase64Url(randomBytes(16));
    const refused = await db.insertFile(id, conversationId, me.id, size, kept);
    if (refused === 'not_member') throw keyError(refused);
    if (refused === 'context_full') {
      throw new HttpError(507, `The team's context holds at most ${LIMITS.contextBytes / 1024 / 1024} MB. Delete something from it first.`, 'context_full');
    }
    if (refused === 'own_storage_full') {
      const share = LIMITS.storedBytesPerPerson / 1024 / 1024;
      throw new HttpError(507, `Your files fill your share of this server, ${share} MB. Try again when older ones expire.`, 'own_storage_full');
    }
    if (refused === 'storage_full') {
      throw new HttpError(507, 'The server is full of files. Try again when older ones expire.', 'storage_full');
    }
    if (refused === 'own_upload_limit') {
      throw new HttpError(429, `You sent your share of files this month, ${LIMITS.uploadsPerPerson}. Try again next month.`, 'own_upload_limit');
    }
    if (refused === 'upload_limit') {
      throw new HttpError(429, 'This server took all the files it can this month.', 'upload_limit');
    }
    const body: UploadDTO = { id, url: await files.uploadUrl(id, size, Date.now() + UPLOAD_MS) };
    res.status(201).json(body);
  });

  router.get('/files/:id', requireAuth, async (req, res) => {
    if (!files) throw new HttpError(404, 'This server keeps no files.', 'files_off');
    const file = await db.getFile(base64url(req.params.id, 'File id', 22));
    if (!file?.conversation_id) throw new HttpError(404, 'File not found.');
    await requireMember(file.conversation_id, currentUser(res).id);
    const expires = file.kept ? Infinity : file.created_at + LIMITS.fileDays * 86_400_000;
    if (expires <= Date.now()) throw new HttpError(410, 'No longer on the server.', 'expired');
    res.json({ url: await files.downloadUrl(file.id, Math.min(expires, Date.now() + 3_600_000)) });
  });

  router.delete('/files/:id', requireAuth, async (req, res) => {
    if (!files) throw new HttpError(404, 'This server keeps no files.', 'files_off');
    const file = await db.getFile(base64url(req.params.id, 'File id', 22));
    if (!file?.conversation_id || !file.kept) throw new HttpError(404, 'File not found.');
    await requireMember(file.conversation_id, currentUser(res).id);
    await files.delete([file.id]);
    await db.deleteFiles([file.id]);
    res.status(204).end();
  });

  router.post('/conversations/:id/read', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const conversationId = positiveInt(req.params.id, 'Chat id');
    await requireMember(conversationId, me.id);
    await db.markRead(conversationId, me.id, positiveInt(req.body?.messageId, 'messageId'));
    res.status(204).end();
  });

  router.put('/conversations/:id/mute', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const conversationId = positiveInt(req.params.id, 'Chat id');
    const muted = req.body?.muted;
    if (typeof muted !== 'boolean') throw new HttpError(400, 'muted must be true or false.');
    await requireMember(conversationId, me.id);
    await db.setMuted(conversationId, me.id, muted);
    res.status(204).end();
  });

  router.post('/delivered', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const conversationId = positiveInt(req.body?.conversationId, 'conversationId');
    const messageId = positiveInt(req.body?.messageId, 'messageId');
    await requireMember(conversationId, me.id);
    await db.markDelivered(me.id, new Map([[conversationId, messageId]]));
    res.status(204).end();
  });
}
