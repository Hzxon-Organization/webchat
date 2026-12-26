export const rows = new Map<string, unknown>();
export const failing = new Set<string>();

type Range = { includes: (key: string) => boolean };
const keysIn = (at: string | Range) => (typeof at === 'string' ? [at] : [...rows.keys()].filter((key) => at.includes(key)).sort());
let turn = Promise.resolve();

function transaction() {
  const asked: Array<() => void> = [];
  const ask = (work: () => unknown) => {
    const request: { result: unknown; onsuccess?: () => void } = { result: undefined };
    asked.push(() => {
      request.result = work();
      request.onsuccess?.();
    });
    return request;
  };
  const store = {
    get: (key: string) =>
      ask(() => {
        if (failing.delete(key)) throw tx.error;
        return structuredClone(rows.get(key));
      }),
    put: (value: unknown, key: string) => {
      const copy = structuredClone(value);
      return ask(() => rows.set(key, copy) && key);
    },
    delete: (at: string | Range) => ask(() => keysIn(at).forEach((key) => rows.delete(key))),
    getAll: (at: Range) => ask(() => keysIn(at).map((key) => structuredClone(rows.get(key)))),
    getAllKeys: (at: Range) => ask(() => keysIn(at)),
  };
  const tx: { oncomplete?: () => void; onabort?: () => void; error: Error; objectStore: () => typeof store } = {
    error: new Error('The transaction aborted.'),
    objectStore: () => store,
  };
  turn = turn.then(async () => {
    await null;
    const before = [...rows];
    try {
      for (let next = asked.shift(); next; next = asked.shift()) next();
      tx.oncomplete?.();
    } catch {
      rows.clear();
      for (const [key, value] of before) rows.set(key, value);
      tx.onabort?.();
    }
  });
  return tx;
}

const range = (lower?: string, upper?: string, lowerOpen = false, upperOpen = false): Range => ({
  includes: (key) => (lower === undefined || (lowerOpen ? key > lower : key >= lower)) && (upper === undefined || (upperOpen ? key < upper : key <= upper)),
});

Object.assign(globalThis, {
  indexedDB: {
    open() {
      const request: { result: object; onsuccess?: () => void } = { result: { transaction } };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
  },
  IDBKeyRange: {
    bound: range,
    lowerBound: (lower: string, open?: boolean) => range(lower, undefined, open),
    upperBound: (upper: string, open?: boolean) => range(undefined, upper, false, open),
  },
});
