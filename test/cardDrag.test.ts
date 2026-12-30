import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

const source = '../client/src/cardDrag.ts';
const { dragCard, holdPage } = await import(source);

class Fake {
  classes = new Set<string>();
  classList = { add: (c: string) => this.classes.add(c), remove: (c: string) => this.classes.delete(c) };
  style: Record<string, string> = {};
  dataset: { lane?: string } = {};
  inert = false;
  gone = false;
  private lane: Fake | null;
  constructor(lane: Fake | null = null) {
    this.lane = lane;
  }
  closest(selector: string): Fake | null {
    return selector === '[data-lane]' ? (this.dataset.lane === undefined ? this.lane : this) : null;
  }
  getBoundingClientRect = () => ({ left: 10, top: 10, right: 210, bottom: 90, width: 200, height: 80 });
  cloneNode = () => new Fake();
  remove = () => (this.gone = true);
}

const lane = (name: string) => Object.assign(new Fake(), { dataset: { lane: name } });
const [inbox, running] = [lane('open'), lane('running')];
let page: EventTarget;
let ghosts: Fake[];
let card: Fake;
let drops: string[];
const root = new Fake();

const point = (type: string, x: number, pointerId = 1) => page.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: 20, pointerId }));
const press = (pointerType: string, more: object = {}) =>
  dragCard({ pointerId: 1, pointerType, button: 0, clientX: 20, clientY: 20, target: card, ...more }, card, (to: string) => drops.push(to));
const shown = () => ghosts.filter((g) => !g.gone).length;

beforeEach((t) => {
  page = new EventTarget();
  ghosts = [];
  drops = [];
  card = new Fake(inbox);
  const document = { documentElement: root, body: { append: (g: Fake) => ghosts.push(g) }, elementFromPoint: (x: number) => (x < 300 ? inbox : x < 600 ? running : null) };
  Object.assign(globalThis, { window: page, document, requestAnimationFrame: () => 0 });
  (t as { mock: { timers: { enable: (o: object) => void } } }).mock.timers.enable({ apis: ['setTimeout'] });
});
afterEach(() => assert.deepEqual([shown(), card.classes.size, root.classes.size, inbox.classes.size, running.classes.size], [0, 0, 0, 0, 0], 'a drag leaves nothing behind'));

test('a mouse lifts a card once it moves, and drops it in the lane under it', () => {
  press('mouse');
  point('pointermove', 23);
  assert.equal(shown(), 0, 'a click that shakes is a click');
  point('pointermove', 200);
  assert.deepEqual([shown(), inbox.classes.has('is-target')], [1, false], 'its own lane is no target');
  point('pointermove', 400);
  assert.equal(running.classes.has('is-target'), true);
  point('pointerup', 400, 2);
  assert.deepEqual(drops, [], 'another pointer drops nothing');
  point('pointerup', 400);
  assert.deepEqual(drops, ['running']);
  point('pointermove', 100);
  assert.equal(shown(), 0, 'it is over');
});

test('a card let go in its own lane or outside every lane goes nowhere', () => {
  for (const x of [250, 900]) {
    press('mouse');
    point('pointermove', 400);
    point('pointermove', x);
    point('pointerup', x);
  }
  assert.deepEqual(drops, []);
});

test('a finger scrolls the board, and lifts a card only when it holds still first', (t) => {
  let held = 0;
  const touch = () => holdPage({ preventDefault: () => held++ });
  press('touch');
  point('pointermove', 60);
  t.mock.timers.tick(400);
  touch();
  assert.deepEqual([shown(), held], [0, 0], 'that was a scroll');
  press('touch');
  point('pointermove', 22);
  t.mock.timers.tick(400);
  touch();
  assert.deepEqual([shown(), held], [1, 1], 'now the page stays put');
  point('pointermove', 400);
  point('pointerup', 400);
  assert.deepEqual(drops, ['running']);
});

test('Escape and a gesture that the browser takes put the card back', () => {
  press('mouse');
  point('pointermove', 400);
  const escape = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
  page.dispatchEvent(escape);
  assert.equal(escape.defaultPrevented, true, 'so no dialog under it closes');
  point('pointerup', 400);
  press('mouse');
  point('pointermove', 400);
  point('pointercancel', 400);
  assert.deepEqual(drops, []);
});

test('the click that a browser sends after a drag opens no card, and the next one does', (t) => {
  const click = () => {
    const event = new Event('click', { cancelable: true });
    page.dispatchEvent(event);
    return event.defaultPrevented;
  };
  press('mouse');
  point('pointermove', 400);
  point('pointerup', 400);
  t.mock.timers.tick(1);
  assert.equal(click(), false, 'when none came, the next click is a real one');
  press('mouse');
  point('pointermove', 400);
  point('pointerup', 400);
  assert.deepEqual([click(), click()], [true, false]);
});

test('a second finger, another button and a link in the card lift nothing', (t) => {
  press('mouse', { button: 2 });
  point('pointermove', 400);
  press('mouse', { target: { closest: () => ({}) } });
  point('pointermove', 400);
  assert.equal(shown(), 0);
  press('touch');
  press('touch', { pointerId: 2 });
  t.mock.timers.tick(400);
  assert.equal(shown(), 1);
  point('pointerup', 20);
});
