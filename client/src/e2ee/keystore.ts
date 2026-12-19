import type { Identity, MessageContent } from '../../../shared/e2ee';
import type { PublicKeysDTO } from '../../../shared/types';

const DB_NAME = 'webchat-keys';
const STORE = 'keys';

export interface StoredIdentity {
  userId: number;
  identity: Identity;
}

export interface StoredDraft {
  userId: number;
  text: string;
}

export interface StoredUnsent {
  userId: number;
  tabId: string;
  conversationId: number;
  clientId: string;
  urgent: boolean;
  createdAt: number;
  content: MessageContent;
  blob?: Blob;
}

let opening: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      opening = undefined;
      reject(request.error);
    };
  });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = action(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const get = <T>(key: string) => run<T | undefined>('readonly', (s) => s.get(key));
const set = (key: string, value: unknown) => run<IDBValidKey>('readwrite', (s) => s.put(value, key));
const remove = (key: string) => run<undefined>('readwrite', (s) => s.delete(key));

export const keystore = {
  open: () => void database().catch(() => undefined),

  getIdentity: () => get<StoredIdentity>('identity'),
  setIdentity: (value: StoredIdentity) => set('identity', value),

  getChatKey: (conversationId: number, keyId: string) => get<CryptoKey>(`chat:${conversationId}:${keyId}`),
  setChatKey: (conversationId: number, keyId: string, key: CryptoKey) => set(`chat:${conversationId}:${keyId}`, key),

  getReplaced: () => get<Record<number, string[]>>('replaced'),
  setReplaced: (replaced: Record<number, string[]>) => set('replaced', replaced),

  getDirectory: () => get<Record<number, PublicKeysDTO>>('directory'),
  setDirectory: (directory: Record<number, PublicKeysDTO>) => set('directory', directory),

  getPins: () => get<Record<number, string>>('pins'),
  setPins: (pins: Record<number, string>) => set('pins', pins),

  getVerified: () => get<Record<number, string>>('verified'),
  setVerified: (verified: Record<number, string>) => set('verified', verified),

  getDraft: (name: number | string) => get<StoredDraft>(`draft:${name}`),
  setDraft: (name: number | string, draft: StoredDraft) => set(`draft:${name}`, draft),
  deleteDraft: (name: number | string) => remove(`draft:${name}`),

  getDocsSeen: () => get<Record<string, number>>('docs-seen'),
  setDocsSeen: (seen: Record<string, number>) => set('docs-seen', seen),

  getUnsent: () => run<StoredUnsent[]>('readonly', (s) => s.getAll(IDBKeyRange.bound('unsent:', 'unsent;', false, true))),
  setUnsent: (message: StoredUnsent) => set(`unsent:${message.clientId}`, message),
  deleteUnsent: (clientId: string) => remove(`unsent:${clientId}`),

  getDismissed: () => get<number[]>('dismissed'),
  setDismissed: (ids: number[]) => set('dismissed', ids),

  clearKeys: () =>
    run<undefined>('readwrite', (s) => {
      s.delete(IDBKeyRange.upperBound('pins', true));
      s.delete(IDBKeyRange.bound('pins', 'replaced', true, true));
      return s.delete(IDBKeyRange.lowerBound('replaced', true));
    }),
};
