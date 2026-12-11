import { registerHooks } from 'node:module';

// Client modules touch the browser when they load, so a test file imports this before them and these
// stand in for it. attention.ts checks every 10 seconds whether the user looks, which would keep Node
// running.
const { setInterval } = globalThis;
const events = new EventTarget();
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events),
  dispatchEvent: events.dispatchEvent.bind(events),
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => true, documentElement: { dataset: {}, style: {} } }),
  setInterval: (...args: Parameters<typeof setInterval>) => setInterval(...args).unref(),
});

// Vite turns a CSS Module into its class names; Node cannot load CSS, so each class name stands for
// itself here (D-181).
registerHooks({
  load: (url, context, next) =>
    url.endsWith('.css')
      ? { format: 'module', source: 'export default new Proxy({}, { get: (_, name) => name });', shortCircuit: true }
      : next(url, context),
});
