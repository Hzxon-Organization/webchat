import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

// The page's modules run in a browser. This stands in for the little of it they touch when they
// load: attention.ts listens on the window and the document, and checks again every 10 seconds,
// which must not keep this process alive. api.ts opens a BroadcastChannel, which Node has too and
// which would keep it alive as well.
const noop = () => undefined;
const events = { addEventListener: noop, removeEventListener: noop };
const realSetInterval = globalThis.setInterval;
Object.assign(globalThis, {
  window: { ...events, matchMedia: () => ({ matches: false }) },
  document: { ...events, visibilityState: 'visible', hasFocus: () => true },
  setInterval: (...args: Parameters<typeof setInterval>) => realSetInterval(...args).unref(),
});
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;

// In a variable, so the tools tsconfig, which has no DOM types, does not typecheck the client module.
const clientCore = '../client/src/chat/core.ts';
const { shouldAlert } = await import(clientCore);

describe('Alerts in client/src/chat/core.ts', () => {
  test('a message whose signature does not check out never alerts, so the server cannot ring the urgent alarm (D-016, D-078)', () => {
    // Before the page starts, the user is account 0, and nothing is read yet.
    const conversation = { id: 9, members: [{ userId: 0, lastReadId: 0, lastDeliveredId: 0 }] };
    const message = { id: 5, conversationId: 9, senderId: 2, kind: 'message', urgent: true, board: null, security: 'encrypted' };
    assert.equal(shouldAlert(message, conversation), true);
    assert.equal(shouldAlert({ ...message, security: 'failed' }, conversation), false);
  });
});
