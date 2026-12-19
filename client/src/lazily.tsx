import { useEffect, useState, type ComponentType, type ReactNode } from 'react';

export function lazily<P extends object>(get: () => Promise<ComponentType<P>>, fallback: ReactNode = null) {
  let Loaded: ComponentType<P> | undefined;
  const load = () => get().then((component) => (Loaded = component));
  function Lazily(props: P) {
    const [, redraw] = useState(Boolean(Loaded));
    useEffect(() => void load().then(() => redraw(true)), []);
    return Loaded ? <Loaded {...props} /> : fallback;
  }
  return Object.assign(Lazily, { load });
}
