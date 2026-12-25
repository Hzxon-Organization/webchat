import './fakeBrowser.ts';

export class FakeContext {
  static made: FakeContext[] = [];
  static locked = false;
  state = 'suspended';
  currentTime = 0;
  destination = {};
  constructor() {
    FakeContext.made.push(this);
  }
  async resume() {
    if (FakeContext.locked) await new Promise(() => {});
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
Object.assign(globalThis, { AudioContext: FakeContext });

export const settled = () => new Promise((resolve) => setImmediate(resolve));
export const press = (event: string) => (globalThis as unknown as EventTarget).dispatchEvent(new Event(event));
export const click = () => press('pointerdown');
