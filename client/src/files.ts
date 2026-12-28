import { decryptFile } from '../../shared/e2ee';
import { fileTypeOf, isPhotoType, LIMITS, plainName, type FileDTO } from '../../shared/types';
import { api } from './api';
import { fetchWhole } from './fetch';

export interface Attachment {
  blob: Blob;
  file: FileDTO;
}

export const formatSize = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export const fileText = (file: FileDTO) => (isPhotoType(file.type) ? '📷 Photo' : `📎 ${file.name}, ${formatSize(file.size)}`);

export const isExpired = (sentAt: number) => sentAt + LIMITS.fileDays * 86_400_000 <= Date.now();

function draw(image: ImageBitmap, width: number, height: number) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [width, height];
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

const toBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The photo could not be read.'))), 'image/jpeg', 0.85));

function previewOf(image: ImageBitmap): string {
  const scale = 8 / Math.max(image.width, image.height);
  return draw(image, Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale))).toDataURL('image/png');
}

export async function prepareFile(picked: File): Promise<Attachment> {
  if (!picked.size) throw new Error(`${picked.name} is empty.`);
  const head = new Uint8Array(await picked.slice(0, picked.size > LIMITS.fileBytes ? 16 : picked.size).arrayBuffer());
  const type = fileTypeOf(picked.name, head);
  if (!type) throw new Error('WebChat sends photos, PDFs, Office files, text and zip files only.');
  if (!isPhotoType(type)) {
    if (picked.size > LIMITS.fileBytes) throw new Error('A file is at most 10 MB.');
    return { blob: picked, file: { id: '', key: '', name: plainName(picked.name).slice(-LIMITS.fileNameLength), type, size: picked.size } };
  }
  const image = await createImageBitmap(picked);
  const scale = Math.min(1, LIMITS.photoPixels / Math.max(image.width, image.height));
  const [width, height] = [Math.round(image.width * scale), Math.round(image.height * scale)];
  const blob = await toBlob(draw(image, width, height));
  const preview = previewOf(image);
  image.close();
  const name = `${plainName(picked.name).replace(/\.[^.]*$/, '').slice(0, LIMITS.photoNameLength - 4)}.jpg`;
  return { blob, file: { id: '', key: '', name, type: 'image/jpeg', size: blob.size, width, height, preview } };
}

export class RefusedFileError extends Error {}

export async function fileBytes(file: Pick<FileDTO, 'id' | 'key' | 'hash'>) {
  const { url } = await api.fileAddress(file.id);
  const { res, bytes } = await fetchWhole(url);
  if (!res.ok) throw new Error('The file could not be downloaded.');
  return decryptFile(file, await bytes);
}

const opened = new Map<string, Promise<string>>();
export const openedName = (file: FileDTO) => JSON.stringify([file.id, file.key, file.hash, file.name, file.type]);

export function openFile(file: FileDTO): Promise<string> {
  const name = openedName(file);
  let url = opened.get(name);
  if (!url) {
    url = (async () => {
      const plain = await fileBytes(file);
      if (fileTypeOf(file.name, plain) !== file.type) throw new RefusedFileError('This file was refused: its contents do not match its name.');
      return URL.createObjectURL(new Blob([plain], { type: file.type }));
    })();
    url.catch(() => opened.delete(name));
    opened.set(name, url);
  }
  return url;
}

export async function downloadFile(file: FileDTO) {
  const link = document.createElement('a');
  link.href = await openFile(file);
  link.download = file.name;
  link.click();
  opened.delete(openedName(file));
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
