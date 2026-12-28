import { SILENT_MS } from '../../shared/types';

export async function fetchWhole(url: string, init: RequestInit = {}, firstWait = SILENT_MS) {
  // A timer and not AbortSignal.timeout, which iOS 15.4 lacks (D-052).
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const heard = (wait = SILENT_MS) => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), wait);
  };
  heard(firstWait);
  const res = await fetch(url, { ...init, signal: abort.signal }).catch((error: unknown) => {
    clearTimeout(timer);
    throw error;
  });
  const read = async () => {
    heard();
    const parts: BlobPart[] = [];
    try {
      const reader = res.body?.getReader();
      for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
        heard();
        parts.push(part.value);
      }
    } finally {
      clearTimeout(timer);
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  };
  const bytes = read();
  bytes.catch(() => undefined);
  return { res, bytes };
}
