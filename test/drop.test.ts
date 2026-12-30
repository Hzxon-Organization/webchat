import { FakeElement } from './fakeBrowser.ts';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

const dropModule = '../client/src/drop.ts';
const { catchFiles } = await import(dropModule);

const { window } = globalThis as unknown as Record<'window', EventTarget>;
let letGo: () => void;
beforeEach(() => (letGo = catchFiles()));
afterEach(() => letGo());

/** It returns whether the page kept the browser from its own action. */
function drag(type: 'dragover' | 'drop', types: string[]) {
  const dataTransfer = { types, dropEffect: 'copy' };
  const event = Object.defineProperties(new Event(type, { cancelable: true }), { target: { value: new FakeElement('main') }, dataTransfer: { value: dataTransfer } });
  window.dispatchEvent(event);
  return { kept: event.defaultPrevented, effect: dataTransfer.dropEffect };
}

test('the browser never opens a file that is dropped on the page (R-29)', () => {
  assert.deepEqual(drag('dragover', ['Files']), { kept: true, effect: 'none' });
  assert.equal(drag('drop', ['Files']).kept, true);
});

test('dragged text keeps its way into a message box (R-29)', () => {
  for (const type of ['dragover', 'drop'] as const) assert.equal(drag(type, ['text/plain']).kept, false);
});
