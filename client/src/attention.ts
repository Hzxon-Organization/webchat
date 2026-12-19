const IDLE_AFTER_MS = 2 * 60_000;

let lastInputAt = Date.now();
let windowHidden = window.webchatDesktop?.shown === false;
let attentive = compute();
const listeners = new Set<(attentive: boolean) => void>();

function compute(): boolean {
  return !windowHidden && document.visibilityState === 'visible' && document.hasFocus() && Date.now() - lastInputAt < IDLE_AFTER_MS;
}

function update() {
  const next = compute();
  if (next === attentive) return;
  attentive = next;
  for (const listener of listeners) listener(attentive);
}

function onInput() {
  lastInputAt = Date.now();
  update();
}

for (const event of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const) {
  window.addEventListener(event, onInput, { passive: true, capture: true });
}
window.addEventListener('focus', onInput);
window.addEventListener('blur', update);
document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? onInput() : update()));
setInterval(update, 10_000);
let focused: Element | null = null;
if (windowHidden) document.documentElement.style.visibility = 'hidden';
window.webchatDesktop?.onShown?.((shown) => {
  if (shown === !windowHidden) return;
  windowHidden = !shown;
  if (!shown) focused = document.activeElement;
  document.documentElement.style.visibility = shown ? '' : 'hidden';
  if (shown) (focused as HTMLElement | null)?.focus({ preventScroll: true });
  update();
});

export const attention = {
  isAttentive: () => attentive,
  subscribe(listener: (attentive: boolean) => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
