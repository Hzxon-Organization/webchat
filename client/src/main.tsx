import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { api, loadChatCode } from './api';
import { App } from './App';
import { keystore } from './e2ee/keystore';
import { registerServiceWorker } from './push';
import './layers.css';
import './appearance';

api.bootstrapEarly();
keystore
  .getIdentity()
  .then((identity) => identity && loadChatCode())
  .catch(() => undefined);
void registerServiceWorker();
if (window.webchatDesktop?.titleBar) document.documentElement.dataset.titleBar = '';

const draw = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

const sheet = document.querySelector<HTMLLinkElement>('link[as="style"]');
if (sheet) {
  sheet.onload = sheet.onerror = draw;
  sheet.rel = 'stylesheet';
} else draw();
