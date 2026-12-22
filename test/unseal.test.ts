import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createIdentity, decryptContent, encryptMessage, importChatKey, importIdentity, newChatKeyBytes } from '../shared/e2ee.ts';

const clientUnseal = '../client/src/e2ee/unseal.ts';
const { unseal } = await import(clientUnseal);

const secrets = await createIdentity();
const { signPrivate } = await importIdentity(secrets);
const key = await importChatKey(newChatKeyBytes());
const meta = (i: number) => ({ conversationId: 1, senderId: 2, urgent: false, clientId: `c${i}` });
const page = await Promise.all(Array.from({ length: 50 }, async (_, i) => [key, secrets.publicKeys.sign, meta(i), await encryptMessage(key, 'k', signPrivate, meta(i), `Text ${i}`)] as const));
const texts = page.map((_, i) => `Text ${i}`);
const open = async (sealed: typeof page) => (await Promise.all(sealed.map((s) => unseal(...s)))).map((c) => c.text);

let posted = 0;
let started = 0;
class FakeWorker {
  constructor() {
    started++;
  }
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  async postMessage(jobs: Parameters<typeof decryptContent>[]) {
    posted += jobs.length;
    const data = await Promise.all(jobs.map((job) => decryptContent(...job).catch(() => null)));
    this.onmessage?.({ data });
  }
  terminate() {}
}
const use = (worker: unknown) => Object.assign(globalThis, { Worker: worker });

describe('Opening messages in client/src/e2ee/unseal.ts (D-259)', () => {
  afterEach(() => {
    posted = started = 0;
    use(undefined);
  });

  test('a few messages open on the page, with no worker', async () => {
    use(FakeWorker);
    assert.deepEqual(await open(page.slice(0, 5)), texts.slice(0, 5));
    assert.equal(posted, 0);
  });

  test('a page opens the same when its worker does not load', async () => {
    use(
      class extends FakeWorker {
        override async postMessage() {
          this.onerror?.();
        }
      },
    );
    assert.deepEqual(await open(page), texts);
  });

  test('workers share a page, and a message with another signature is refused', async () => {
    use(FakeWorker);
    assert.deepEqual(await open(page), texts);
    assert.equal(posted, 50);
    assert.equal(started, Math.min(2, navigator.hardwareConcurrency));
    const altered = page.map((s, i) => (i === 7 ? ([s[0], s[1], { ...s[2], urgent: true }, s[3]] as const) : s));
    const results = await Promise.allSettled(altered.map((s) => unseal(...s)));
    assert.deepEqual(results.flatMap((r, i) => (r.status === 'rejected' ? [i] : [])), [7]);
  });
});
