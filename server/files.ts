// Where the ciphertext of photos and files lives (R-005, D-123): a folder on the server. The server
// hands out signed addresses, and a member's client uploads with one PUT and downloads with one GET.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { promisify } from 'node:util';
import express from 'express';
import { FILE_ID, FILE_OVERHEAD } from '../shared/e2ee.js';
import { LIMITS } from '../shared/types.js';
import { safeEqual } from './auth.js';

export interface FileStore {
  /** An address that takes one PUT of at most `size` bytes until `until` (ms). */
  uploadUrl(id: string, size: number, until: number): Promise<string>;
  /** An address that answers a GET with the ciphertext until `until` (ms). */
  downloadUrl(id: string, until: number): Promise<string>;
  delete(ids: string[]): Promise<void>;
  /** The routes behind the store's addresses, which take raw bodies and go before the JSON parser. */
  router?: express.Router;
}

/**
 * A folder on the server. Its addresses are routes of the app signed with a secret of the
 * deployment, so they work for any member's client with no session.
 */
export function diskStore(dir: string, secret: string): FileStore {
  const sign = (op: string, id: string, size: number, until: number) =>
    crypto.createHmac('sha256', secret).update(`${op}:${id}:${size}:${until}`).digest('base64url');
  const address = (op: string, id: string, size: number, until: number) =>
    `/api/files/${id}/data?${new URLSearchParams({ size: String(size), until: String(until), sig: sign(op, id, size, until) })}`;

  /** The id and size an address was signed for, or nothing. Query strings through the URL API (D-012). */
  function signed(req: express.Request, op: string) {
    const id = String(req.params.id);
    const query = new URL(req.originalUrl, 'http://localhost').searchParams;
    const [size, until] = [Number(query.get('size')), Number(query.get('until'))];
    const valid = FILE_ID.test(id) && until > Date.now() && safeEqual(query.get('sig') ?? '', sign(op, id, size, until));
    return valid ? { file: path.join(dir, id), size } : undefined;
  }

  const router = express.Router();
  const readBody = promisify(express.raw({ type: () => true, limit: LIMITS.fileBytes + FILE_OVERHEAD }));
  router.put('/files/:id/data', async (req, res) => {
    const target = signed(req, 'put');
    if (!target) return void res.status(403).json({ error: 'This upload address is not valid.' });
    // Read only for a valid address, so a forged one costs no memory, and an upload that starts in
    // time may end after its address expires, as with a presigned URL.
    await readBody(req, res);
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length > target.size) return void res.status(413).json({ error: 'The file is larger than its upload address allows.' });
    await fs.promises.mkdir(dir, { recursive: true });
    // "wx": an address takes one upload, and never replaces a file.
    await fs.promises.writeFile(target.file, body, { flag: 'wx' });
    res.status(204).end();
  });
  router.get('/files/:id/data', (req, res) => {
    const target = signed(req, 'get');
    if (!target || !fs.existsSync(target.file)) return void res.status(404).json({ error: 'File not found.' });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, no-store');
    // Unlike pipe, pipeline closes the file when a download drops, and a read error, such as a file
    // swept since the check, ends only this download, not the process.
    pipeline(fs.createReadStream(target.file), res, () => undefined);
  });

  return {
    uploadUrl: async (id, size, until) => address('put', id, size, until),
    downloadUrl: async (id, until) => address('get', id, 0, until),
    delete: async (ids) => {
      await Promise.all(ids.map((id) => fs.promises.rm(path.join(dir, id), { force: true })));
    },
    router,
  };
}
