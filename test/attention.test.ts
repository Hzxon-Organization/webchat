// Whether the user looks at the page, in the desktop app (D-179). A hidden window keeps its page
// running, and with background throttling off Electron reports it visible and focused, so only the
// app can say it is hidden.
import './fakeBrowser.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';

let shown: (visible: boolean) => void = () => {};
Object.assign(globalThis, { webchatDesktop: { pair: async () => ({ ok: true, text: '' }), onShown: (listener: typeof shown) => (shown = listener) } });
// A path in a variable, so the tools' typecheck, which has no DOM, does not follow it.
const clientAttention = '../client/src/attention.ts';
const { attention } = await import(clientAttention);
const input = () => (globalThis as unknown as EventTarget).dispatchEvent(new Event('pointerdown'));

test('the page in a hidden desktop window counts as away, though Electron calls it visible and focused', () => {
  input();
  assert.equal(attention.isAttentive(), true, 'shown, focused and just used');
  shown(false);
  assert.equal(attention.isAttentive(), false, 'its window closed to the Dock');
  shown(true);
  input();
  assert.equal(attention.isAttentive(), true, 'shown again and used');
});

test('the page in a hidden desktop window shows nothing, and gives the focus back when shown (D-233)', () => {
  const page = (globalThis as unknown as { document: { activeElement: unknown; documentElement: { style: { visibility: string } } } }).document;
  let focusedAgain = 0;
  page.activeElement = { focus: () => focusedAgain++ };
  shown(false);
  assert.equal(page.documentElement.style.visibility, 'hidden');
  // Hiding took the focus off, and closing says it a second time as the window hides.
  page.activeElement = { focus: () => assert.fail('the page gave the focus to the wrong element') };
  shown(false);
  shown(true);
  assert.equal(page.documentElement.style.visibility, '');
  assert.equal(focusedAgain, 1);
});

// Last: it loads the module a second time, as a page the app built with no window to show does.
test('a page the desktop app built in a hidden window is away, and shows nothing, from its first moment (D-234)', async () => {
  const page = (globalThis as unknown as { document: { documentElement: { style: { visibility: string } } } }).document;
  Object.assign((globalThis as unknown as { webchatDesktop: object }).webchatDesktop, { shown: false });
  const { attention: built } = await import(`${clientAttention}?hidden`);
  input();
  assert.equal(built.isAttentive(), false, 'used, in a window nobody sees');
  assert.equal(page.documentElement.style.visibility, 'hidden');
  shown(true);
  input();
  assert.equal(built.isAttentive(), true, 'shown and used');
  assert.equal(page.documentElement.style.visibility, '');
});
