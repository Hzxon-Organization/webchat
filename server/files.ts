import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { promisify } from 'node:util';
import express from 'express';
import { FILE_OVERHEAD } from '../shared/e2ee.js';
import { FILE_ID, LIMITS } from '../shared/types.js';
import { safeEqual } from './auth.js';

export const UPLOAD_MS = 10 * 60_000;

export interface FileStore {
  uploadUrl(id: string, size: number, until: number): Promise<string>;
  downloadUrl(id: string, until: number): Promise<string>;
  delete(ids: string[]): Promise<void>;
  deleteOrphans(): Promise<void>;
  router?: express.Router;
}

export function diskStore(dir: string, secret: string, known: (ids: string[]) => Promise<string[]>): FileStore {
  const sign = (op: string, id: string, size: number, until: number) =>
    crypto.createHmac('sha256', secret).update(`${op}:${id}:${size}:${until}`).digest('base64url');
  const address = (op: string, id: string, size: number, until: number) =>
    `/api/files/${id}/data?${new URLSearchParams({ size: String(size), until: String(until), sig: sign(op, id, size, until) })}`;

  function signed(req: express.Request, op: string) {
    const id = String(req.params.id);
    const query = new URL(req.originalUrl, 'http://localhost').searchParams;
    const [size, until] = [Number(query.get('size')), Number(query.get('until'))];
    const valid = FILE_ID.test(id) && until > Date.now() && safeEqual(query.get('sig') ?? '', sign(op, id, size, until));
    return valid ? { id, file: path.join(dir, id), size } : undefined;
  }

  const router = express.Router();
  const readBody = promisify(express.raw({ type: () => true, limit: LIMITS.fileBytes + FILE_OVERHEAD }));
  router.put('/files/:id/data', async (req, res) => {
    const target = signed(req, 'put');
    if (!target) return void res.status(403).json({ error: 'This upload address is not valid.' });
    const gone = async () => (await known([target.id])).length === 0;
    if (await gone()) return void res.status(404).json({ error: 'File not found.' });
    await readBody(req, res);
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length > target.size) return void res.status(413).json({ error: 'The file is larger than its upload address allows.' });
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(target.file, body, { flag: 'wx' });
    if (await gone()) {
      await fs.promises.rm(target.file, { force: true });
      return void res.status(404).json({ error: 'File not found.' });
    }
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
    deleteOrphans: async () => {
      await fs.promises.mkdir(dir, { recursive: true });
      const names = (await fs.promises.readdir(dir)).filter((name) => FILE_ID.test(name));
      const rows = new Set(await known(names));
      for (const file of names.filter((name) => !rows.has(name)).map((name) => path.join(dir, name))) {
        const stat = await fs.promises.stat(file).catch(() => undefined);
        if (stat && stat.mtimeMs < Date.now() - UPLOAD_MS) await fs.promises.rm(file, { force: true });
      }
    },
    router,
  };
}
