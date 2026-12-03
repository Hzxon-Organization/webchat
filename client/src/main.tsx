import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerServiceWorker } from './push';
import './layers.css';
// Sets `data-theme` on load, which the page's dark palette keys on.
import './colorMode';

void registerServiceWorker();
// The desktop app on macOS hides its title bar, so the page keeps a strip that drags the window (D-186).
if (window.webchatDesktop?.titleBar) document.documentElement.dataset.titleBar = '';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
