import './polyfills';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppErrorBoundary } from './trunk/AppErrorBoundary';
import { I18nProvider } from './trunk/i18n';
import { TrunkAppV13 } from './trunk/TrunkAppV13';
import './styles.css';
import './trunk/v3.css';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    if (import.meta.env.DEV) {
      // Unregister service workers in dev preview so Vite updates never hit stale cached shells.
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
        .catch(() => {});
      if ('caches' in window) {
        void caches
          .keys()
          .then((keys) => Promise.all(keys.filter((k) => k.startsWith('omni-shell-')).map((k) => caches.delete(k))))
          .catch(() => {});
      }
      return;
    }
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloadedForSw = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloadedForSw) return;
      try {
        if (window.sessionStorage?.getItem('omni-sw-reloaded') === 'v4') return;
        window.sessionStorage?.setItem('omni-sw-reloaded', 'v4');
      } catch {
        // Ignore restricted storage
      }
      reloadedForSw = true;
      window.location.reload();
    });
    void navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch((error) => {
        console.warn('[omni] PWA service worker unavailable', error);
      });
  }, { once: true });
}

window.addEventListener('unhandledrejection', (event) => {
  console.error('[omni] unhandled promise rejection', event.reason);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <I18nProvider>
        <TrunkAppV13 />
      </I18nProvider>
    </AppErrorBoundary>
  </StrictMode>,
);
