import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api';
import { App } from './App';
import { keystore } from './e2ee/keystore';
import { registerServiceWorker } from './push';
import './layers.css';
// Sets `data-theme` on load, which the page's dark palette keys on.
import './colorMode';

// Both start ahead of the first draw. After a launch the draw takes 15 ms and the key database 30 ms
// to open, and the first check-in waited for one after the other (D-230).
api.bootstrapEarly();
keystore.open();
void registerServiceWorker();
// The desktop app on macOS hides its title bar, so the page keeps a strip that drags the window (D-186).
if (window.webchatDesktop?.titleBar) document.documentElement.dataset.titleBar = '';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
