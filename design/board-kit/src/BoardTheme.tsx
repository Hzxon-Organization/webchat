import { useEffect, type ReactNode } from 'react';

/** WebChat's warm neutrals and orange accent around the board's parts, in light or dark. */
export function BoardTheme({ mode = 'light', children }: { mode?: 'light' | 'dark'; children: ReactNode }) {
  // The app's stylesheet keys its dark palette on the page's data-theme, as client/src/colorMode.ts sets it.
  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);
  return children;
}
