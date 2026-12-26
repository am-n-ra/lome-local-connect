import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppErrorBoundary } from './trunk/AppErrorBoundary';
import { I18nProvider } from './trunk/i18n';
import { TrunkAppV13 } from './trunk/TrunkAppV13';
import './styles.css';
import './trunk/v3.css';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch((error) => {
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
