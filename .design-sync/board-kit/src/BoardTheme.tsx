import { useEffect, type ReactNode } from 'react';

export function BoardTheme({ mode = 'light', children }: { mode?: 'light' | 'dark'; children: ReactNode }) {
  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);
  return children;
}
