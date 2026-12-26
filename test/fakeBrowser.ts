import { registerHooks } from 'node:module';

const { setInterval } = globalThis;
const events = new EventTarget();
export const local = new Map<string, string>();
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events),
  dispatchEvent: events.dispatchEvent.bind(events),
  localStorage: { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => void local.set(key, value), removeItem: (key: string) => void local.delete(key) },
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => true, documentElement: { dataset: {}, style: { setProperty: () => {}, removeProperty: () => {} } } }),
  setInterval: (...args: Parameters<typeof setInterval>) => setInterval(...args).unref(),
});

registerHooks({
  load: (url, context, next) =>
    url.endsWith('.css')
      ? { format: 'module', source: 'export default new Proxy({}, { get: (_, name) => name });', shortCircuit: true }
      : next(url, context),
});
