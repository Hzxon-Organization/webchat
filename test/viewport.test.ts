import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

const clientViewport = '../client/src/viewport.ts';
const { fitToVisualViewport } = (await import(clientViewport)) as { fitToVisualViewport: () => () => void };

const PAGE = 800;
const KEYBOARD = 340;
const BANNER = 106;

class Field {
  style = { transform: '', removeProperty: () => void (this.style.transform = '') };
  scrolled = 0;
  tag: string;
  constructor(tag: string) {
    this.tag = tag;
  }
  matches(selector: string) {
    if (this.tag === 'button') return false;
    return this.tag === 'textarea' || !selector.includes(`:not([type="${this.tag}"])`);
  }
  scrollIntoView() {
    this.scrolled++;
  }
}

describe('the fit to an iPhone screen (D-053)', () => {
  const kept = new Map(['window', 'document', 'HTMLElement'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  let viewport: EventTarget & { height: number; scale: number };
  let page: EventTarget & { activeElement: Field | null };
  let classes: Set<string>;
  let stop: () => void;

  const resize = (taken: number) => {
    viewport.height = PAGE - taken;
    viewport.dispatchEvent(new Event('resize'));
  };
  const focus = (field: Field) => {
    page.activeElement = field;
    page.dispatchEvent(Object.defineProperty(new Event('focusin'), 'target', { value: field }));
  };

  before(() => put('HTMLElement', Field));
  after(() => {
    stop();
    for (const [name, was] of kept) {
      if (was) Object.defineProperty(globalThis, name, was);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  beforeEach(() => {
    stop?.();
    classes = new Set();
    viewport = Object.assign(new EventTarget(), { height: PAGE, scale: 1 });
    const root = {
      clientHeight: PAGE,
      style: { setProperty: () => undefined, removeProperty: () => undefined },
      classList: {
        contains: (name: string) => classes.has(name),
        remove: (name: string) => void classes.delete(name),
        toggle: (name: string, on: boolean) => void (on ? classes.add(name) : classes.delete(name)),
      },
    };
    page = Object.assign(new EventTarget(), { activeElement: null, documentElement: root });
    put('document', page);
    put(
      'window',
      Object.assign(new EventTarget(), { visualViewport: viewport, scrollX: 0, scrollY: 0, scrollTo: () => undefined, matchMedia: () => ({ matches: true }), setTimeout, clearTimeout }),
    );
    stop = fitToVisualViewport();
  });

  test('takes a banner of Safari for no keyboard, so the bar of places stays (K-524)', () => {
    resize(BANNER);
    assert.equal(classes.has('keyboard-open'), false);
    page.activeElement = new Field('button');
    resize(BANNER + 1);
    assert.equal(classes.has('keyboard-open'), false);
    focus(new Field('textarea'));
    resize(BANNER + KEYBOARD);
    assert.equal(classes.has('keyboard-open'), true);
    page.activeElement = null;
    resize(BANNER);
    assert.equal(classes.has('keyboard-open'), false);
  });

  test('puts the field back and scrolls to it once the keyboard is open (K-524)', () => {
    const field = new Field('text');
    focus(field);
    assert.equal(field.style.transform, 'translateY(-99999px)');
    assert.equal(field.scrolled, 0);
    resize(KEYBOARD);
    assert.equal(field.style.transform, '');
    assert.equal(field.scrolled, 1);
    const next = new Field('text');
    focus(next);
    assert.equal(next.style.transform, '', 'with the keyboard open, a field stays where it is');
  });

  test('leaves a time field in place, since Safari opens its picker there (K-522)', () => {
    const field = new Field('time');
    focus(field);
    assert.equal(field.style.transform, '');
  });
});
