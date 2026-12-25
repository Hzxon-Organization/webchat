import './fakeBrowser.ts';

export class FakeContext {
  static made: FakeContext[] = [];
  static locked = false;
  tones: { frequency: number; at: number; until: number; volume: number }[] = [];
  state = 'suspended';
  destination = {};
  #waiting: (() => void)[] = [];
  #played = 0;
  #since = 0;
  constructor() {
    FakeContext.made.push(this);
  }
  get currentTime() {
    return this.state === 'running' ? this.#played + (Date.now() - this.#since) / 1000 : this.#played;
  }
  async resume() {
    if (FakeContext.locked) return new Promise<void>((resolve) => this.#waiting.push(resolve));
    if (this.state !== 'running') this.#since = Date.now();
    this.state = 'running';
    for (const resolve of this.#waiting.splice(0)) resolve();
  }
  async suspend() {
    this.#played = this.currentTime;
    this.state = 'suspended';
  }
  createOscillator() {
    const tone = { frequency: 0, at: 0, until: 0, volume: 0 };
    this.tones.push(tone);
    return {
      frequency: { set value(hertz: number) { tone.frequency = hertz; } },
      connect: (gain: { loudest: number }) => ((tone.volume = gain.loudest), gain),
      start: (at: number) => (tone.at = at),
      stop: (at: number) => (tone.until = at),
    };
  }
  createGain() {
    const ramp = (volume: number) => (node.loudest = Math.max(node.loudest, volume));
    const node = { loudest: 0, gain: { setValueAtTime() {}, exponentialRampToValueAtTime: ramp }, connect: (to: unknown) => to };
    return node;
  }
}
Object.assign(globalThis, { AudioContext: FakeContext });

export const settled = () => new Promise((resolve) => setImmediate(resolve));
export const press = (event: string) => (globalThis as unknown as EventTarget).dispatchEvent(new Event(event));
export const click = () => press('pointerdown');
