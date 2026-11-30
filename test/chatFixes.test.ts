import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createIdentity, encryptFile, importChatKey, newChatKeyBytes, newKeyId } from '../shared/e2ee.ts';

// The page's modules run in a browser. This stands in for the little of it they touch when they
// load: attention.ts listens on the window and the document, and checks again every 10 seconds,
// which must not keep this process alive. api.ts opens a BroadcastChannel, which Node has too and
// which would keep it alive as well. The keyring keeps its keys in IndexedDB, here a map.
const noop = () => undefined;
const events = { addEventListener: noop, removeEventListener: noop };
const realSetInterval = globalThis.setInterval;
const rows = new Map<string, unknown>();
Object.assign(globalThis, {
  window: { ...events, matchMedia: () => ({ matches: false }) },
  document: { ...events, visibilityState: 'visible', hasFocus: () => true },
  setInterval: (...args: Parameters<typeof setInterval>) => realSetInterval(...args).unref(),
  indexedDB: {
    open() {
      const transaction = () => {
        const tx = { oncomplete: noop, objectStore: () => store };
        // keystore sets oncomplete after it makes the request, so complete on the next tick.
        const answer = (result: unknown) => (queueMicrotask(() => tx.oncomplete()), { result });
        const store = { get: (key: string) => answer(rows.get(key)), put: (value: unknown, key: string) => answer(rows.set(key, value)), delete: () => answer(undefined) };
        return tx;
      };
      const request = { result: { transaction }, onsuccess: noop };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  },
  IDBKeyRange: { upperBound: noop, lowerBound: noop },
});
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;

// In variables, so the tools tsconfig, which has no DOM types, does not typecheck the client modules.
const [clientCore, clientApi, clientKeyring, clientFiles] = ['../client/src/chat/core.ts', '../client/src/api.ts', '../client/src/e2ee/keyring.ts', '../client/src/files.ts'];
const { openDocs, shouldAlert } = await import(clientCore);
const { api } = await import(clientApi);
const { keyring } = await import(clientKeyring);
const { openFile, RefusedFileError } = await import(clientFiles);

describe('Alerts in client/src/chat/core.ts', () => {
  test('a message whose signature does not check out never alerts, so the server cannot ring the urgent alarm (D-016, D-078)', () => {
    // Before the page starts, the user is account 0, and nothing is read yet.
    const conversation = { id: 9, members: [{ userId: 0, lastReadId: 0, lastDeliveredId: 0 }] };
    const message = { id: 5, conversationId: 9, senderId: 2, kind: 'message', urgent: true, board: null, security: 'encrypted' };
    assert.equal(shouldAlert(message, conversation), true);
    assert.equal(shouldAlert({ ...message, security: 'failed' }, conversation), false);
  });
});

describe('Doc revisions on the page, in client/src/api.ts and client/src/chat/core.ts', () => {
  test("a revision opens only in the doc and section the page asked for, not the ones the server's row names (D-081)", async () => {
    const [ME, CHAT] = [1, 10];
    const secrets = await createIdentity();
    const keysOf = () => secrets.publicKeys;
    await keyring.adopt(ME, secrets);
    const keyId = newKeyId();
    const key = await importChatKey(newChatKeyBytes());
    await keyring.remember(CHAT, keyId, key);
    // Every doc of a project is sealed with its #general's key.
    const general = { id: CHAT, keyId, myKey: { wrappedBy: ME }, members: [], keyLinks: [] };
    let id = 0;
    const revision = async (docId: string, section: string, text: string) => ({
      id: ++id,
      docId,
      section,
      authorId: ME,
      envelope: await keyring.sealDoc(key, keyId, { conversationId: CHAT, docId, section }, { text }),
      createdAt: 1,
      updatedAt: 1,
    });
    const answers = new Map<string, unknown>();
    globalThis.fetch = async (url) => new Response(JSON.stringify(answers.get(String(url))));
    const opened = async (rows: Promise<{ docId: string }[]>) => (await keyring.openDoc((await rows)[0], general, keysOf))?.text ?? null;

    // A section of doc X, which the server hands out as doc Y's, and as another section's history.
    const secret = await revision('X', 's1', 'Fire Bo');
    answers.set('/api/docs/X', [secret]).set('/api/docs/Y', [secret]).set('/api/docs/Y/words', [secret]);
    answers.set('/api/docs/X/sections/s1', [secret]).set('/api/docs/X/sections/s2', [secret]);
    assert.equal(await opened(api.docSections('X')), 'Fire Bo');
    assert.equal(await opened(api.sectionHistory('X', 's1')), 'Fire Bo');
    assert.equal(await opened(api.docSections('Y')), null);
    assert.equal(await opened(api.docWords('Y')), null);
    assert.equal(await opened(api.sectionHistory('X', 's2')), null);

    // Doc X's title, given to doc Y as well.
    const title = await revision('X', 'title', 'Layoffs');
    const doc = (docId: string) => ({ id: docId, conversationId: CHAT, title });
    const [x, y] = await openDocs([doc('X'), doc('Y')], [general], keysOf);
    assert.deepEqual([x.name, y.name], ['Layoffs', 'Doc that could not be decrypted']);
  });
});

describe('Files on the page, in client/src/files.ts', () => {
  test('every message that names a file has it checked again, even when the page opened it already (D-123)', async () => {
    // A photo whose bytes could pass for another format too, as a polyglot's do.
    const plain = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode('<script>')]);
    const sealed = await encryptFile(plain);
    const id = 'f'.repeat(22);
    globalThis.fetch = async (url) => new Response(String(url) === `/api/files/${id}` ? JSON.stringify({ url: 'https://files.test/f' }) : sealed.data);
    const photo = { id, key: sealed.key, name: 'a.jpg', type: 'image/jpeg', size: plain.length };
    assert.match(await openFile(photo), /^blob:/);
    // Another message that names the same upload as a script, or with a key that does not open it.
    await assert.rejects(openFile({ ...photo, name: 'invoice.hta', type: 'text/plain' }), RefusedFileError);
    await assert.rejects(openFile({ ...photo, key: (await encryptFile(plain)).key }), /file decryption failed/);
  });
});
