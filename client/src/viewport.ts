import { useEffect, useState, type KeyboardEvent, type RefObject } from 'react';

// Safari on iPhone keeps the page at full height when the keyboard opens, and scrolls the page up
// until the focused field shows.

const TYPING_FIELDS = 'textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="time"])';
const LIFT_MS = 400;

export function fitToVisualViewport(): () => void {
  const viewport = window.visualViewport;
  if (!viewport) return () => undefined;
  const root = document.documentElement;
  // A banner of Safari's own makes the page shorter too, with no field in focus.
  const typing = () => !!document.activeElement?.matches(TYPING_FIELDS);
  const keyboardOpen = () => typing() && viewport.height < root.clientHeight - 100;

  // Safari animates its scroll to the focused field, and resetting the scroll midway made the page
  // drop and slide back up. So a field that takes the focus while the keyboard is closed is moved
  // far above the screen first, which leaves Safari nothing to scroll to. It comes back once the
  // layout has shrunk to fit above the keyboard.
  let lifted: HTMLElement | null = null;
  let liftTimer = 0;
  const putBack = () => {
    window.clearTimeout(liftTimer);
    lifted?.style.removeProperty('transform');
    lifted = null;
  };
  const lift = (event: FocusEvent) => {
    const field = event.target;
    if (!(field instanceof HTMLElement) || !field.matches(TYPING_FIELDS) || root.classList.contains('keyboard-open')) return;
    if (!window.matchMedia('(hover: none)').matches) return;
    putBack();
    lifted = field;
    field.style.transform = 'translateY(-99999px)';
    liftTimer = window.setTimeout(putBack, LIFT_MS);
  };

  const fit = () => {
    putBack();
    if (viewport.scale > 1.01) {
      root.style.removeProperty('--visible-height');
      root.classList.remove('keyboard-open');
      return;
    }
    root.style.setProperty('--visible-height', `${viewport.height}px`);
    root.classList.toggle('keyboard-open', keyboardOpen());
    if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
  };

  const refit = () => {
    fit();
    if (keyboardOpen()) document.activeElement?.scrollIntoView({ block: 'nearest' });
  };

  fit();
  document.addEventListener('focusin', lift);
  viewport.addEventListener('resize', refit);
  viewport.addEventListener('scroll', fit);
  window.addEventListener('scroll', fit);
  return () => {
    document.removeEventListener('focusin', lift);
    viewport.removeEventListener('resize', refit);
    viewport.removeEventListener('scroll', fit);
    window.removeEventListener('scroll', fit);
    putBack();
    root.style.removeProperty('--visible-height');
    root.classList.remove('keyboard-open');
  };
}

export const onComputer = () => !window.matchMedia('(pointer: coarse)').matches;

export const onMac = () => /Mac/.test(navigator.userAgent);

// Ctrl with a letter moves the cursor in a Mac's text box.
export const commandKey = (event: { metaKey: boolean; ctrlKey: boolean }) => (onMac() ? event.metaKey : event.ctrlKey);

// Safari ends a composition before the key that ends it, and gives that key the code 229.
export const isComposing = (event: KeyboardEvent) => event.nativeEvent.isComposing || event.keyCode === 229;

export const sendsOnKey = (event: KeyboardEvent) => event.key === 'Enter' && !event.shiftKey && !isComposing(event) && onComputer();

export function useSlashFocus(box: RefObject<HTMLTextAreaElement | null>, active = true) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.isComposing || !onComputer()) return;
      if ((event.target as HTMLElement).closest('textarea, input, [contenteditable]') || document.querySelector('dialog[open]')) return;
      if (!box.current) return;
      event.preventDefault();
      box.current.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [box, active]);
}

export function useDrawAt(at: number) {
  const [, draw] = useState(0);
  useEffect(() => {
    const left = at - Date.now();
    if (!(left >= 0)) return;
    const timer = setTimeout(() => draw(at), left + 1);
    return () => clearTimeout(timer);
  }, [at]);
}
