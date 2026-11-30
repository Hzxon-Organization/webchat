import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

// client/src/docs.ts reaches modules that touch the browser when they load, so these stand in for
// it. attention.ts checks every 10 seconds whether the user looks, which would keep Node running.
const { setInterval } = globalThis;
const events = new EventTarget();
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events),
  matchMedia: () => ({ matches: false }),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => true }),
  setInterval: (...args: Parameters<typeof setInterval>) => setInterval(...args).unref(),
});

// The paths live in variables so the tools tsconfig, which has no DOM types, does not typecheck
// the client modules. tsx still loads them.
const clientDocs = '../client/src/docs.ts';
const clientApi = '../client/src/api.ts';
const clientKeyring = '../client/src/e2ee/keyring.ts';
const clientKeystore = '../client/src/e2ee/keystore.ts';
const { beginEditing, startEditing, stopEditing } = await import(clientDocs);
const { api } = await import(clientApi);
const { keyring } = await import(clientKeyring);
const { keystore } = await import(clientKeystore);

const doc = { id: 'doc1', conversationId: 1, locks: [] };
// What the server holds for each section, the device's draft, and the requests the page made.
let server: Map<string, string>;
let draft: string | undefined;
let calls: string[];

beforeEach(() => {
  server = new Map();
  draft = undefined;
  calls = [];
  Object.assign(api, {
    lockSection: async (docId: string, section: string) => void calls.push(`lock ${docId} ${section}`),
    unlockSection: async (docId: string, section: string) => void calls.push(`unlock ${docId} ${section}`),
    docSections: async () => [...server.keys()].map((section, i) => ({ id: i + 1, section, authorId: 2, createdAt: 1, updatedAt: 1, envelope: section })),
  });
  // Each revision's envelope names its section, which opens to the text the server holds now.
  keyring.openDoc = async (revision: { envelope: string }) => ({ text: server.get(revision.envelope)!, pos: 1 });
  // meId is 0 until the page starts.
  keystore.getDraft = async () => (draft === undefined ? undefined : { userId: 0, text: draft });
});

describe('Editing a doc section in client/src/docs.ts (R-020, D-081)', () => {
  test('an edit starts from the section as the server holds it under the lock, not as the page last showed it', async () => {
    server.set('s1', 'Bo saved this a moment ago.');
    const editing = await beginEditing(doc, 's1', 'The page still shows this.', 1, false);
    assert.equal(editing.saved, 'Bo saved this a moment ago.');
    assert.equal(editing.text, 'Bo saved this a moment ago.');
    assert.deepEqual(calls, ['lock doc1 s1']);
  });

  test('a draft kept on the device comes back, unless it is what the page showed', async () => {
    server.set('s1', 'Bo saved this a moment ago.');
    draft = 'Typed before the tab closed.';
    assert.equal((await beginEditing(doc, 's1', 'The page still shows this.', 1, false)).text, draft);
    draft = 'The page still shows this.';
    assert.equal((await beginEditing(doc, 's1', 'The page still shows this.', 1, false)).text, 'Bo saved this a moment ago.');
  });

  test('a read that fails under the lock lets the lock go', async () => {
    api.docSections = async () => {
      throw new Error('offline');
    };
    await assert.rejects(beginEditing(doc, 's1', 'The page still shows this.', 1, false), /offline/);
    assert.deepEqual(calls, ['lock doc1 s1', 'unlock doc1 s1']);
  });
});

describe('Editing sessions in client/src/docs.ts, of which a tab renews one (R-020)', () => {
  test('a closed editor that ends after a newer one took its section leaves that one the lock', async () => {
    const closed = await startEditing('doc1', 's1');
    // The closed editor's last save lands while the newer editor still asks for the lock.
    let locked = () => {};
    api.lockSection = (docId: string, section: string) =>
      new Promise<void>((resolve) => {
        calls.push(`lock ${docId} ${section}`);
        locked = resolve;
      });
    const opening = startEditing('doc1', 's1');
    await stopEditing(closed);
    locked();
    const open = await opening;
    assert.deepEqual(calls, ['lock doc1 s1', 'lock doc1 s1']);
    await stopEditing(open);
    assert.deepEqual(calls, ['lock doc1 s1', 'lock doc1 s1', 'unlock doc1 s1']);
  });

  test('one that ends after a newer one took another section still frees its own', async () => {
    const closed = await startEditing('doc1', 's1');
    await startEditing('doc1', 's2');
    await stopEditing(closed);
    assert.deepEqual(calls, ['lock doc1 s1', 'lock doc1 s2', 'unlock doc1 s1']);
  });
});
