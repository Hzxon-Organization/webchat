import { click, FakeContext, press, settled } from './fakeAudio.ts';
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

const clientAlerts = '../client/src/alerts.ts';
const { sound } = await import(clientAlerts);
const reload = async () => (await import(`${clientAlerts}?${FakeContext.made.length}`)).sound as typeof sound;
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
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

test('an urgent message that rang before the first click rings once at it, no louder than any other (K-215)', async () => {
  FakeContext.locked = true;
  const page = await reload();
  page.message();
  page.startRinging();
  await settled();
  const context = FakeContext.made.at(-1)!;
  mock.timers.tick(12_400);

  click();
  FakeContext.locked = false;
  page.message();
  await settled();
  const first = context.tones.splice(0);
  assert.equal(first.length, 12, 'the first click plays the tones of one ring');
  assert.ok(first.every((tone) => tone.frequency === 760 || tone.frequency === 960), 'and no message, not even one that came before the audio had started');

  const ringEnds = Math.max(...first.map((tone) => tone.until));
  for (let i = 0; i < 26; i++) {
    mock.timers.tick(100);
    await settled();
  }
  const second = context.tones.splice(0);
  assert.equal(second.length, 12, 'it goes on ringing');
  assert.ok(second.every((tone) => tone.at > ringEnds), 'and no ring starts over another');
  assert.equal(Math.max(...first.map((tone) => tone.volume)), Math.max(...second.map((tone) => tone.volume)));
  page.stopRinging();
});

test('an urgent message answered before the first click stays silent, and one answered by it rings once (K-215)', async () => {
  for (const [answer, tones] of [['before', 0], ['by', 12]] as const) {
    FakeContext.locked = true;
    const page = await reload();
    page.startRinging();
    await settled();
    if (answer === 'before') page.stopRinging();
    FakeContext.locked = false;
    click();
    page.stopRinging();
    await settled();
    mock.timers.tick(3000);
    await settled();
    assert.equal(FakeContext.made.at(-1)!.tones.length, tones, `answered ${answer} the first click`);
  }
});

test('a message while the audio rests sounds at once, even when the user types (K-215)', async () => {
  const page = await reload();
  click();
  await settled();
  mock.timers.tick(60_000);
  const context = FakeContext.made.at(-1)!;
  assert.equal(context.state, 'suspended');
  const now = context.currentTime;
  page.message();
  press('keydown');
  await settled();
  assert.deepEqual(context.tones.map((tone) => [tone.frequency, tone.at]), [[880, now], [1320, now + 0.1]]);
});
