// Tracks whether the user is looking at this tab right now: visible, focused, and active in the
// last two minutes. The server uses it to decide between an in-app alert and a push notification,
// so a user who walked away from the desk still gets the push on their phone.

const IDLE_AFTER_MS = 2 * 60_000;

let lastInputAt = Date.now();
// In the desktop app a hidden window's page still calls itself visible and focused (D-179). A page
// the app built at a ring starts hidden, and must know so before its first check-in (D-234).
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
// A hidden window's page shows nothing, so the app lets go of what it drew, 20 MB and more (D-233).
// That takes the focus off whatever had it, so it is given back.
let focused: Element | null = null;
if (windowHidden) document.documentElement.style.visibility = 'hidden';
window.webchatDesktop?.onShown?.((shown) => {
  // Closing says it twice: before the window hides, and as it does.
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
