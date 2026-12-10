import { useEffect, useState, type ComponentType, type ReactNode } from 'react';

/**
 * A component whose code loads when it first shows, or when `load` is called. Not React's `lazy`:
 * that shows a Suspense fallback first, and React holds back what replaces a fallback until it has
 * shown for 300 ms, so the chats and each pane’s first opening waited that long (D-225).
 */
export function lazily<P extends object>(get: () => Promise<ComponentType<P>>, fallback: ReactNode = null) {
  let Loaded: ComponentType<P> | undefined;
  const load = () => get().then((component) => (Loaded = component));
  function Lazily(props: P) {
    const [, redraw] = useState(Boolean(Loaded));
    // Even with the code here by now: another `load` may have brought it after this was drawn.
    useEffect(() => void load().then(() => redraw(true)), []);
    return Loaded ? <Loaded {...props} /> : fallback;
  }
  return Object.assign(Lazily, { load });
}
