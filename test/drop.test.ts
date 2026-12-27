import { FakeElement } from './fakeBrowser.ts';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { LIMITS } from '../shared/types.ts';

Object.assign(globalThis, { React, CSS: { supports: () => true } });
const agentThread = '../client/src/components/AgentThread.tsx';
const dropModule = '../client/src/drop.ts';
const preactModule = '../client/src/preact.ts';
const { Box } = await import(agentThread);
const { catchFiles } = await import(dropModule);
await import(preactModule);

const { document, window } = globalThis as unknown as Record<'document' | 'window', EventTarget>;
const text = (name: string) => new File([name], `${name}.txt`);
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

let letGo: () => void;
let close: () => void;
beforeEach(() => (letGo = catchFiles()));
afterEach(() => (letGo(), close()));

/** Panes side by side, each with a message box that takes files or does not. */
async function panes(...takes: boolean[]) {
  const main = new FakeElement('main');
  const root = createRoot(main as unknown as Element);
  const pane = (attach: boolean, i: number) =>
    React.createElement('section', { key: i, className: 'pane' }, React.createElement('header'), React.createElement(Box, { name: `box-${i}`, placeholder: '', canSend: true, onSend: async () => undefined, attach }));
  root.render(React.createElement(React.Fragment, null, takes.map(pane)));
  close = () => root.unmount();
  await settle();
  const words = (el: FakeElement) => el.all().map((e) => e.data).filter(Boolean);
  return {
    main,
    header: (i: number) => main.childNodes[i]!.childNodes[0]!,
    files: (i: number) => words(main.childNodes[i]!).filter((w) => w.endsWith('.txt')),
    says: (i: number, sentence: string) => words(main.childNodes[i]!).includes(sentence),
  };
}

/** One event on its way up from `target`; it returns whether the page kept the browser from its own action. */
async function drag(type: 'dragover' | 'dragleave' | 'drop', target: FakeElement, files: File[], types = ['Files']) {
  const dataTransfer = { types, files, dropEffect: 'copy' };
  const event = Object.defineProperties(new Event(type, { cancelable: true }), { target: { value: target }, relatedTarget: { value: null }, dataTransfer: { value: dataTransfer } });
  document.dispatchEvent(event);
  window.dispatchEvent(event);
  await settle();
  return { kept: event.defaultPrevented, effect: dataTransfer.dropEffect };
}

const HINT = 'Drop files to attach them';

test('three files dropped at once attach in order, beside one that was there (R-29)', async () => {
  const { header, files } = await panes(true);
  await drag('drop', header(0), [text('first')]);
  assert.deepEqual(await drag('drop', header(0), ['b', 'a', 'c'].map(text)), { kept: true, effect: 'copy' });
  assert.deepEqual(files(0), ['first.txt', 'b.txt', 'a.txt', 'c.txt']);
});

test('an eleventh dropped file is refused in the words for a picked one (R-29)', async () => {
  const { header, files, says } = await panes(true);
  await drag('drop', header(0), Array.from({ length: LIMITS.promptFiles + 1 }, (_, i) => text(`${i}`)));
  assert.equal(files(0).length, LIMITS.promptFiles);
  assert.ok(says(0, `A message carries at most ${LIMITS.promptFiles} files.`));
});

test('files go to the pane they land on, and every pane that takes files says so while they are over the page (R-29)', async () => {
  const { main, header, files, says } = await panes(true, true, false);
  const hints = () => [0, 1, 2].map((i) => says(i, HINT));
  assert.deepEqual(await drag('dragover', header(1), []), { kept: true, effect: 'copy' });
  assert.deepEqual(hints(), [true, true, false]);
  await drag('dragleave', main, []);
  assert.deepEqual(hints(), [false, false, false], 'the files left the page');
  await drag('dragover', main, []);
  await drag('drop', header(1), [text('a')]);
  assert.deepEqual([files(0), files(1), files(2)], [[], ['a.txt'], []]);
  assert.deepEqual(hints(), [false, false, false], 'the files were dropped');
});

test('where nothing takes files a drop attaches none, and the browser opens none (R-29)', async () => {
  const { main, header, files } = await panes(true, false);
  for (const target of [main, header(1)]) {
    assert.deepEqual(await drag('dragover', target, []), { kept: true, effect: 'none' });
    assert.equal((await drag('drop', target, [text('a')])).kept, true);
  }
  assert.deepEqual([files(0), files(1)], [[], []]);
});

test('dragged text keeps its way into a message box (R-29)', async () => {
  const { header, says } = await panes(true);
  for (const type of ['dragover', 'drop'] as const) assert.equal((await drag(type, header(0), [], ['text/plain'])).kept, false);
  assert.equal(says(0, HINT), false);
});
