import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import App from './App';
import { applyPlatformDocumentAttributes } from './lib/platform';
import { recoverFromStaleChunk } from './lib/lazyWithRetry';
import './index.css';

applyPlatformDocumentAttributes();

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    recoverFromStaleChunk();
  });
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator && !Capacitor.isNativePlatform()) {
  window.addEventListener('load', () => {
    let reloaded = false;
    let lastCheck = 0;

    // Auto-reload once when a newly deployed service worker takes control
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      window.location.reload();
    });

    void navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        const checkUpdate = () => {
          const now = Date.now();
          if (now - lastCheck < 60_000) return;
          lastCheck = now;
          void reg.update().catch(() => {});
        };

        lastCheck = Date.now();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') checkUpdate();
        });
        window.addEventListener('online', checkUpdate);
        window.setInterval(checkUpdate, 30 * 60_000);
      })
      .catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
