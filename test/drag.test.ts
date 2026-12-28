import assert from 'node:assert/strict';
import { test } from 'node:test';

const source = '../client/src/drag.ts';
const { dragSideways } = await import(source);

test('a drag follows one finger, and ends when the browser takes the gesture (K-516)', () => {
  const page = Object.assign(globalThis, { window: new EventTarget() }).window;
  const heard: number[] = [];
  const point = (type: string, clientX: number, pointerId = 1) => page.dispatchEvent(Object.assign(new Event(type), { clientX, pointerId }));
  for (const end of ['pointerup', 'pointercancel']) {
    dragSideways({ preventDefault: () => undefined, clientX: 300, pointerId: 1 }, (by: number) => heard.push(by));
    point('pointermove', 320);
    point('pointermove', 900, 2);
    point('pointerup', 900, 2);
    point('pointermove', 310);
    point(end, 310);
    point('pointermove', 800);
  }
  assert.deepEqual(heard, [20, 10, 20, 10]);
});
