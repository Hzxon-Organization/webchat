import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api';
import { App } from './App';
import { keystore } from './e2ee/keystore';
import { registerServiceWorker } from './push';
import './layers.css';
import './appearance';

api.bootstrapEarly();
keystore.open();
void registerServiceWorker();
if (window.webchatDesktop?.titleBar) document.documentElement.dataset.titleBar = '';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
