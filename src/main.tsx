import './polyfills';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppErrorBoundary } from './trunk/AppErrorBoundary';
import { I18nProvider } from './trunk/i18n';
import { TrunkAppV13 } from './trunk/TrunkAppV13';
import './styles.css';
import './trunk/v3.css';

declare global {
  interface Window {
    __omniMounted?: boolean;
  }
}

function purgeDevServiceWorkers(): void {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
      .catch(() => {});
  }
  if ('caches' in window) {
    void caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('omni-shell-')).map((k) => caches.delete(k))))
      .catch(() => {});
  }
}

if (import.meta.env.DEV) {
  purgeDevServiceWorkers();
} else if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloadedForSw = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloadedForSw) return;
      try {
        if (window.sessionStorage?.getItem('omni-sw-reloaded') === 'v5') return;
        window.sessionStorage?.setItem('omni-sw-reloaded', 'v5');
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

// Recover once if a lazy chunk fails after a new build deployment.
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    if (window.sessionStorage?.getItem('omni-preload-reloaded') === '1') return;
    window.sessionStorage?.setItem('omni-preload-reloaded', '1');
  } catch {
    // Continue to reload once when storage is unavailable.
  }
  purgeDevServiceWorkers();
  window.location.reload();
});

window.addEventListener('unhandledrejection', (event) => {
  console.error('[omni] unhandled promise rejection', event.reason);
});

const rootElement = document.getElementById('root');
if (rootElement) {
  const params = new URLSearchParams(window.location.search);
  const isCapture3d = params.get('capture3d') === '1';
  const captureEn = params.get('locale') === 'en';
  if (isCapture3d) {
    void import('./trunk/OmniStoryboard3D').then(({ OmniStoryboard3D }) => {
      createRoot(rootElement).render(
        <StrictMode>
          <OmniStoryboard3D captureMode english={captureEn} />
        </StrictMode>,
      );
      window.__omniMounted = true;
    });
  } else try {
    createRoot(rootElement).render(
      <StrictMode>
        <AppErrorBoundary>
          <I18nProvider>
            <TrunkAppV13 />
          </I18nProvider>
        </AppErrorBoundary>
      </StrictMode>,
    );
    window.__omniMounted = true;
    try {
      window.sessionStorage?.removeItem('omni-boot-heal-v1');
      if (window.location.search.includes('__omni_heal=')) {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('__omni_heal');
        cleanUrl.searchParams.delete('v');
        window.history.replaceState(null, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
      }
    } catch {
      // Ignore history/storage cleanup failures.
    }
  } catch (error) {
    console.error('[omni] failed to mount application', error);
  }
}
