import { FakeElement } from './fakeBrowser.ts';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import * as React from 'react';

const [preact, page, hook] = ['preact', '../client/src/preact.ts', '../client/src/ui/JumpToNewest.tsx'];
const { render } = await import(preact);

type Tell = (changes: Array<{ addedNodes: FakeElement[]; removedNodes: FakeElement[] }>) => void;
const observers = new Set<{ seen: Map<FakeElement, number>; tell: () => void }>();
let frames: Array<() => void> = [];
let chat: { away: boolean; jump: () => void };
let root: FakeElement;
let list: FakeElement;
let told = 0;

const heightOf = (el: FakeElement) => [el, ...el.all()].reduce((sum, part) => sum + ((part as { height?: number }).height ?? 0), 0);
const sizeOf = (el: FakeElement) => (el === list ? 0 : heightOf(el));

Object.assign(globalThis, {
  React,
  Element: FakeElement,
  requestAnimationFrame: (work: () => void) => frames.push(work),
  ResizeObserver: class {
    seen = new Map<FakeElement, number>();
    constructor(readonly tell: () => void) {
      observers.add(this);
    }
    observe(el: FakeElement) {
      this.seen.set(el, -1);
    }
    disconnect() {
      observers.delete(this);
    }
  },
  MutationObserver: class {
    constructor(readonly tell: Tell) {}
    observe(el: FakeElement) {
      const insert = el.insertBefore.bind(el);
      el.insertBefore = (child, next) => {
        insert(child, next);
        queueMicrotask(() => this.tell([{ addedNodes: [child], removedNodes: [] }]));
      };
    }
    disconnect() {}
  },
});
await import(page);
const { useFollow } = await import(hook);

// A browser tells of a scroll at the start of the next frame, and of new sizes at the end of it.
async function frame() {
  await wait();
  if (list.scrollTop !== told) list.dispatchEvent(new Event('scroll'));
  told = list.scrollTop;
  for (const work of frames.splice(0)) work();
  for (const { seen, tell } of observers) {
    const grown = [...seen].filter(([el, height]) => sizeOf(el) !== height);
    for (const [el] of grown) seen.set(el, sizeOf(el));
    if (grown.length) tell();
  }
  await wait();
}

function Chat({ rows }: { rows: number }) {
  const ref = React.useRef(null);
  chat = useFollow(ref, 1);
  return React.createElement('div', { ref }, ...Array.from({ length: rows }, (_, key) => React.createElement('p', { key, height: 300 })));
}
const draw = (rows: number) => render(React.createElement(Chat, { rows }), root);
const load = (row: number, height = 200) => list.childNodes[row]!.insertBefore(Object.assign(new FakeElement('a'), { height }), null);
const scroll = (top: number) => void (list.scrollTop = top);

describe('A chat stays at its newest message (client/src/ui/JumpToNewest.tsx)', () => {
  beforeEach(async () => {
    root = new FakeElement('main');
    told = 0;
    draw(3);
    list = root.firstChild!;
    Object.defineProperty(list, 'scrollHeight', { get: () => heightOf(list) });
    Object.assign(list, { clientHeight: 0, scrollTo: () => {} });
    await frame();
    scroll(900);
    await frame();
  });
  afterEach(() => render(null, root));

  test('when something in a message loads late, though nothing says so', async () => {
    load(1);
    await frame();
    assert.equal(list.scrollTop, 1_100);
    assert.equal(chat.away, false);
  });

  test('when something loads in a message that came later', async () => {
    draw(4);
    await frame();
    load(3);
    await frame();
    assert.equal(list.scrollTop, 1_400);
  });

  test('when more loads in each frame, before the browser tells of the last move', async () => {
    for (let n = 0; n < 5; n++) {
      load(n % 3);
      await frame();
    }
    assert.equal(list.scrollTop, 1_900);
    assert.equal(chat.away, false);
  });

  test('but not when the reader scrolled up', async () => {
    scroll(400);
    await frame();
    assert.equal(chat.away, true);
    load(2);
    await frame();
    assert.equal(list.scrollTop, 400);
    scroll(1_100);
    await frame();
    load(2);
    await frame();
    assert.equal(list.scrollTop, 1_300);
  });

  test('but not when the reader opens something in it, until they scroll back', async () => {
    list.dispatchEvent(new Event('click'));
    load(2);
    await frame();
    assert.equal(list.scrollTop, 900);
    await wait(150);
    assert.equal(chat.away, true);
    load(2);
    await frame();
    assert.equal(list.scrollTop, 900);
  });

  test('from the press of its button on, while the list still moves there', async () => {
    scroll(100);
    await frame();
    list.dispatchEvent(new Event('click'));
    chat.jump();
    scroll(300);
    await frame();
    await wait(150);
    assert.equal(chat.away, false);
    load(2);
    await frame();
    assert.equal(list.scrollTop, 1_100);
  });

  test('and still does after a click that opens nothing', async () => {
    list.dispatchEvent(new Event('click'));
    await frame();
    await wait(150);
    load(2);
    await frame();
    assert.equal(list.scrollTop, 1_100);
  });
});
