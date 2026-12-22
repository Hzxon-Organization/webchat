import { options, type VNode } from 'preact';

const before = options.vnode;
// A browser puts the caret after a value that a script sets, so a filled textarea would open at its end.
const takeFocus = (field: HTMLElement | null) => {
  if (field instanceof HTMLTextAreaElement) field.setSelectionRange(0, 0);
  field?.focus();
};

// A browser obeys the autofocus attribute only once per page, so a field that appears later needs a focus() call.
options.vnode = (vnode: VNode<{ autoFocus?: boolean }>) => {
  if (typeof vnode.type === 'string' && vnode.props.autoFocus) vnode.ref ??= takeFocus;
  before?.(vnode);
};

// Preact runs effects after the next frame. React runs those of a tap or a store change before it, and Safari on
// iPhone opens the keyboard only for a focus that belongs to the tap.
options.requestAnimationFrame = queueMicrotask;
