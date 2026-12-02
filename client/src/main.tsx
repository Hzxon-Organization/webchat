import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerServiceWorker } from './push';
import './layers.css';
// Sets `data-theme` on load, which the sign-in screen's colors key on before any Astryx loads.
import './colorMode';

void registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
