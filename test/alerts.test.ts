// The page's sounds, in client/src/alerts.ts, as the desktop app plays them. A running audio context
// keeps its audio thread and the system's output going for as long as the page lives, so there it
// runs only around a sound (D-226). A browser's is left alone until Safari is tried (K-150).
import './fakeBrowser.ts';
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

class FakeContext {
  static made: FakeContext[] = [];
  state = 'suspended';
  currentTime = 0;
  destination = {};
  constructor() {
    FakeContext.made.push(this);
  }
  async resume() {
    this.state = 'running';
  }
  async suspend() {
    this.state = 'suspended';
  }
  createOscillator() {
    return { frequency: {}, connect: (node: unknown) => node, start() {}, stop() {} };
  }
  createGain() {
    return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (node: unknown) => node };
  }
}
Object.assign(globalThis, { AudioContext: FakeContext, webchatDesktop: {} });
// A path in a variable, so the tools' typecheck, which has no DOM, does not follow it.
const clientAlerts = '../client/src/alerts.ts';
const { sound } = await import(clientAlerts);
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('in the desktop app the audio context runs only around a sound', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  (globalThis as unknown as EventTarget).dispatchEvent(new Event('pointerdown'));
  assert.equal(FakeContext.made.length, 0, 'a click makes none: the app’s audio is never locked');

  sound.message();
  await settled();
  const [context] = FakeContext.made;
  assert.equal(context!.state, 'running');
  mock.timers.tick(4000);
  sound.message();
  await settled();
  mock.timers.tick(4000);
  assert.equal(context!.state, 'running', 'a second sound keeps it going');
  mock.timers.tick(1000);
  assert.equal(context!.state, 'suspended', 'until five seconds after the last one');
  sound.message();
  await settled();
  assert.equal(context!.state, 'running', 'and the next sound starts it again');
  assert.equal(FakeContext.made.length, 1);
  mock.timers.reset();
});
