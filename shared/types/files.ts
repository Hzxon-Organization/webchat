

export interface FileDTO {
  id: string;
  key: string;
  hash?: string;
  name: string;
  type: string;
  size: number;
  width?: number;
  height?: number;
  preview?: string;
}

export interface UploadDTO {
  id: string;
  url: string;
}

export const FILE_ID = /^[A-Za-z0-9_-]{22}$/;
export const FILE_KEY = /^[A-Za-z0-9_-]{43}$/;
export const isFileHash = (value: unknown): value is string | undefined => value === undefined || (typeof value === 'string' && FILE_KEY.test(value));
export const isSize = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

export const ZIP = [[0x50, 0x4b, 0x03, 0x04], [0x50, 0x4b, 0x05, 0x06]];
export const OLE = [[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]];
export const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
export const FILE_TYPES: Record<string, { type: string; starts: number[][] }> = {
  jpg: { type: 'image/jpeg', starts: [[0xff, 0xd8, 0xff]] },
  jpeg: { type: 'image/jpeg', starts: [[0xff, 0xd8, 0xff]] },
  png: { type: 'image/png', starts: [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]] },
  gif: { type: 'image/gif', starts: [text('GIF87a'), text('GIF89a')] },
  webp: { type: 'image/webp', starts: [text('RIFF')] },
  pdf: { type: 'application/pdf', starts: [text('%PDF-')] },
  doc: { type: 'application/msword', starts: OLE },
  ppt: { type: 'application/vnd.ms-powerpoint', starts: OLE },
  xls: { type: 'application/vnd.ms-excel', starts: OLE },
  docx: { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', starts: ZIP },
  pptx: { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', starts: ZIP },
  xlsx: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', starts: ZIP },
  zip: { type: 'application/zip', starts: ZIP },
  txt: { type: 'text/plain', starts: [[]] },
};

export const FILE_TYPE_LIST = [...new Set(Object.values(FILE_TYPES).map((t) => t.type))];
export const FILE_EXTENSIONS = Object.keys(FILE_TYPES).map((e) => `.${e}`);
export const isPhotoType = (type: string) => type.startsWith('image/');

/** A name without the marks that turn the letters after them around, with which `fdp.txt` reads as `txt.pdf`. */
export const plainName = (name: string) => name.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');

export function fileTypeOf(name: string, bytes: Uint8Array): string | null {
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const entry = Object.hasOwn(FILE_TYPES, extension) ? FILE_TYPES[extension] : undefined;
  if (!entry || !name.includes('.')) return null;
  if (!entry.starts.some((start) => start.every((b, i) => bytes[i] === b))) return null;
  if (entry.type === 'image/webp' && String.fromCharCode(...bytes.subarray(8, 12)) !== 'WEBP') return null;
  if (entry.type === 'text/plain') {
    try {
      if (new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true }).includes('\0')) return null;
    } catch {
      return null;
    }
  }
  return entry.type;
}
