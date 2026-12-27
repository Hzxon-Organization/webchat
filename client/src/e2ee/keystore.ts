import type { Identity, MessageContent } from '../../../shared/e2ee';
import type { Taken } from '../../../shared/keyring';
import type { BootstrapDTO, MessageDTO, PublicKeysDTO } from '../../../shared/types';

const DB_NAME = 'webchat-keys';
const STORE = 'keys';

export interface StoredIdentity {
  userId: number;
  identity: Identity;
}

export interface StoredDraft {
  userId: number;
  text: string;
  base?: string;
}

export interface SharedRecords {
  pins: Record<number, string>;
  replaced: Record<number, string[]>;
  verified: Record<number, string>;
  'group-members': Record<number, number[]>;
  holders: Record<string, Record<number, boolean>>;
  had: Record<string, number[]>;
  'docs-seen': Record<string, number>;
  dismissed: number[];
  'taken:agents': Record<number, number[]>;
}

export type StoredStart = Pick<BootstrapDTO, 'me' | 'users' | 'projects' | 'conversations' | 'docs'>;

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

const writeAs = (userId: number | undefined, write: (store: IDBObjectStore) => void, orNobody = false) =>
  run<unknown>('readwrite', (s) => {
    const identity: IDBRequest<StoredIdentity | undefined> = s.get('identity');
    identity.onsuccess = () => {
      if (identity.result ? identity.result.userId === userId : orNobody) write(s);
    };
    return identity;
  });

function update<T>(store: IDBObjectStore, key: string, change: (kept: T | undefined) => T | undefined) {
  const kept: IDBRequest<T | undefined> = store.get(key);
  kept.onsuccess = () => {
    const next = change(kept.result);
    if (next !== undefined) store.put(next, key);
  };
  return kept;
}

async function setUnlessChanged<T>(key: string, next: T, judged: T | undefined): Promise<T | undefined> {
  let other: T | undefined;
  await run('readwrite', (s) =>
    update<T>(s, key, (kept) => {
      if (kept === undefined || JSON.stringify(kept) === JSON.stringify(judged)) return next;
      other = kept;
    }),
  );
  return other;
}

const ID_DIGITS = 16;
const historyOf = (userId: number, conversationId: number) => `history:${userId}:${conversationId}:`;
const allUnder = (prefix: string) => IDBKeyRange.bound(prefix, `${prefix}:`);

export const keystore = {
  getIdentity: () => get<StoredIdentity>('identity'),
  setIdentity: (value: StoredIdentity) => set('identity', value),

  getChatKey: (conversationId: number, keyId: string) => get<CryptoKey>(`chat:${conversationId}:${keyId}`),
  setChatKey: (userId: number, conversationId: number, keyId: string, key: CryptoKey) => writeAs(userId, (s) => s.put(key, `chat:${conversationId}:${keyId}`)),

  getShared: <K extends keyof SharedRecords>(name: K) => get<SharedRecords[K]>(name),
  changeShared: async <K extends keyof SharedRecords>(name: K, userId: number | undefined, change: (kept: SharedRecords[K]) => SharedRecords[K]) => {
    let now: SharedRecords[K] | undefined;
    await writeAs(userId, (s) => update<SharedRecords[K]>(s, name, (kept = (name === 'dismissed' ? [] : {}) as SharedRecords[K]) => (now = change(kept))), name === 'pins' || name === 'replaced' || (name === 'had' && !!userId));
    return now;
  },

  getTaken: (userId: number, conversationId: number) => get<Taken>(`taken:${userId}:${conversationId}`),
  setTaken: (userId: number, conversationId: number, taken: Taken, judged?: Taken) => setUnlessChanged(`taken:${userId}:${conversationId}`, taken, judged),

  getChat: (userId: number, conversationId: number) => get<string>(`taken:${userId}:${conversationId}:chat`),
  setChat: (userId: number, conversationId: number, chat: string, judged?: string) => setUnlessChanged(`taken:${userId}:${conversationId}:chat`, chat, judged),

  getDocChat: (userId: number, docId: string) => get<number>(`taken:${userId}:${docId}:doc`),
  setDocChat: (userId: number, docId: string, conversationId: number) => setUnlessChanged(`taken:${userId}:${docId}:doc`, conversationId, undefined),

  getGeneral: (userId: number, projectId: number) => get<number>(`taken:${userId}:${projectId}:general`),
  setGeneral: (userId: number, projectId: number, conversationId: number) => setUnlessChanged(`taken:${userId}:${projectId}:general`, conversationId, undefined),

  getDirectory: () => get<Record<number, PublicKeysDTO>>('directory'),
  setDirectory: (userId: number, directory: Record<number, PublicKeysDTO>) => writeAs(userId, (s) => s.put(directory, 'directory')),

  getDraft: (name: number | string) => get<StoredDraft>(`draft:${name}`),
  setDraft: (name: number | string, draft: StoredDraft) => writeAs(draft.userId, (s) => s.put(draft, `draft:${name}`)),
  deleteDraft: (name: number | string) => remove(`draft:${name}`),

  getUnsent: () => run<StoredUnsent[]>('readonly', (s) => s.getAll(IDBKeyRange.bound('unsent:', 'unsent;', false, true))),
  setUnsent: (message: StoredUnsent) => writeAs(message.userId, (s) => s.put(message, `unsent:${message.clientId}`)),
  deleteUnsent: (clientId: string) => remove(`unsent:${clientId}`),

  getHistory: async (userId: number, conversationId: number) =>
    (await run<MessageDTO[][]>('readonly', (s) => s.getAll(allUnder(historyOf(userId, conversationId))))).flat(),
  addHistory: (userId: number, conversationId: number, after: number, rows: MessageDTO[]) =>
    writeAs(userId, (s) => {
      const chat = historyOf(userId, conversationId);
      if (after === 0) s.delete(allUnder(chat));
      const keys = s.getAllKeys(allUnder(chat));
      keys.onsuccess = () => {
        const newest = Number(String(keys.result.at(-1) ?? '').slice(-ID_DIGITS));
        const fresh = rows.filter((m) => m.id > newest);
        if (newest >= after && fresh.length > 0) s.put(fresh, chat + String(fresh.at(-1)!.id).padStart(ID_DIGITS, '0'));
      };
    }),
  keepHistory: (userId: number, conversationIds: number[]) =>
    run<unknown>('readwrite', (s) => {
      const kept = conversationIds.map((id) => historyOf(userId, id));
      const keys = s.getAllKeys(allUnder('history:'));
      keys.onsuccess = () => {
        for (const key of keys.result) if (!kept.some((chat) => String(key).startsWith(chat))) s.delete(key);
      };
      return keys;
    }),

  getStart: () => get<StoredStart>('start'),
  setStart: (start: StoredStart) => writeAs(start.me.id, (s) => s.put(start, 'start')),

  clearKeys: async (signedOut: boolean) => {
    await run<undefined>('readwrite', (s) => {
      if (signedOut) s.delete('had');
      s.delete(IDBKeyRange.upperBound('group-members', true));
      s.delete(IDBKeyRange.bound('group-members', 'had', true, true));
      s.delete(IDBKeyRange.bound('had', 'pins', true, true));
      s.delete(IDBKeyRange.bound('pins', 'replaced', true, true));
      s.delete(IDBKeyRange.bound('replaced', 'taken:', true, true));
      return s.delete(IDBKeyRange.lowerBound('taken;'));
    });
    await run<unknown>('readwrite', (s) => {
      const groups = s.get('group-members');
      groups.onsuccess = () => s.put(Object.fromEntries(Object.keys(groups.result ?? {}).map((id) => [id, []])), 'group-members');
      return groups;
    });
  },
};
