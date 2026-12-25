import { click, FakeContext, settled } from './fakeAudio.ts';
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

Object.assign(globalThis, { webchatDesktop: {} });
const clientAlerts = '../client/src/alerts.ts';
const { sound } = await import(clientAlerts);

test('in the desktop app the audio context runs only around a sound', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  click();
  assert.equal(FakeContext.made.length, 0, 'a click makes none: the app’s audio is never locked');

  sound.message();
  await settled();
  const [context] = FakeContext.made;
  assert.equal(context!.state, 'running');
  assert.equal(context!.tones.length, 2, 'the message sounds without a click');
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
