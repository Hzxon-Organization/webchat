import { click, FakeContext, press, settled } from './fakeAudio.ts';
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

const clientAlerts = '../client/src/alerts.ts';
const { sound } = await import(clientAlerts);
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
});

test('in a browser the first click unlocks the audio, which then runs only around a sound (K-150)', async () => {
  FakeContext.locked = true;
  sound.message();
  await settled();
  const [context] = FakeContext.made;
  assert.equal(context!.state, 'suspended', 'no sound before a click');

  FakeContext.locked = false;
  click();
  await settled();
  assert.equal(context!.state, 'running', 'the first click unlocks it');
  mock.timers.tick(5000);
  assert.equal(context!.state, 'suspended', 'and it rests five seconds later');
  click();
  await settled();
  assert.equal(context!.state, 'suspended', 'a later click leaves it at rest');

  sound.message();
  await settled();
  assert.equal(context!.state, 'running', 'a message starts it without a click');
  mock.timers.tick(5000);
  assert.equal(context!.state, 'suspended');

  sound.startRinging();
  for (let i = 0; i < 4; i++) {
    await settled();
    assert.equal(context!.state, 'running', 'an urgent message keeps it going while it rings');
    mock.timers.tick(2500);
  }
  sound.stopRinging();
  await settled();
  mock.timers.tick(5000);
  assert.equal(context!.state, 'suspended');
  assert.equal(FakeContext.made.length, 1);
});

test('a click starts the audio again after a call or another app broke it (K-150)', async () => {
  const [context] = FakeContext.made;
  FakeContext.locked = true;
  sound.message();
  await settled();
  FakeContext.locked = false;
  click();
  await settled();
  assert.equal(context!.state, 'running', 'when the start for a sound never settled');
  mock.timers.tick(5000);
  assert.equal(context!.state, 'suspended');

  context!.state = 'interrupted';
  click();
  await settled();
  assert.equal(context!.state, 'running', 'when the browser says interrupted');
  mock.timers.tick(5000);
  assert.equal(context!.state, 'suspended');
});

test('a tap unlocks the audio when the finger lifts, since Safari refuses it sooner (K-150)', async () => {
  const [context] = FakeContext.made;
  FakeContext.locked = true;
  sound.message();
  press('pointerdown');
  press('touchstart');
  await settled();
  assert.equal(context!.state, 'suspended');
  FakeContext.locked = false;
  press('touchend');
  await settled();
  assert.equal(context!.state, 'running');
  mock.timers.tick(5000);
  assert.equal(context!.state, 'suspended');
});
