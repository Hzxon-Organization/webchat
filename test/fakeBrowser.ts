import { registerHooks } from 'node:module';

const { setInterval } = globalThis;
const events = new EventTarget();
export const local = new Map<string, string>();
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;

export class FakeElement extends EventTarget {
  childNodes: FakeElement[] = [];
  scrollTop = 0;
  parentNode: FakeElement | null = null;
  innerHTML = '';
  data = '';
  style = { setProperty: () => {} };
  #webkitdirectory = false;
  constructor(readonly localName: string) {
    super();
  }
  // A browser turns whatever a script sets here into true or false, and empty text is false.
  get webkitdirectory() {
    return this.#webkitdirectory;
  }
  set webkitdirectory(value: unknown) {
    this.#webkitdirectory = Boolean(value);
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get nextSibling(): FakeElement | null {
    return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null;
  }
  insertBefore(child: FakeElement, next: FakeElement | null) {
    child.remove();
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, child);
    child.parentNode = this;
  }
  removeChild(child: FakeElement) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  setAttribute(name: string, value: string) {
    Object.assign(this, { [name]: value });
  }
  removeAttribute() {}
  querySelector() {}
  contains(other: FakeElement): boolean {
    return other === this || this.all().includes(other);
  }
  closest(selector: string): FakeElement | null {
    const { class: name } = this as { class?: string };
    return selector.split(', ').includes(`.${name}`) ? this : (this.parentNode?.closest(selector) ?? null);
  }
  showModal() {}
  close() {}
  click() {
    this.dispatchEvent(new Event('click'));
  }
  get scrollHeight() {
    return this.all().filter((el) => el.innerHTML).length;
  }
  all(): FakeElement[] {
    return this.childNodes.flatMap((child) => [child, ...child.all()]);
  }
}

Object.assign(globalThis, {
  window: globalThis,
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events),
  dispatchEvent: events.dispatchEvent.bind(events),
  localStorage: { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => void local.set(key, value), removeItem: (key: string) => void local.delete(key) },
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  document: Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    hasFocus: () => true,
    documentElement: { dataset: {}, style: { setProperty: () => {}, removeProperty: () => {} } },
    createElementNS: (_: string, name: string) => new FakeElement(name),
    createTextNode: (data: string) => Object.assign(new FakeElement('#text'), { data }),
  }),
  setInterval: (...args: Parameters<typeof setInterval>) => setInterval(...args).unref(),
});

registerHooks({
  load: (url, context, next) =>
    url.endsWith('.css')
      ? { format: 'module', source: 'export default new Proxy({}, { get: (_, name) => name });', shortCircuit: true }
      : next(url, context),
});
