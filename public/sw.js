// Omni PWA — Shell installable + vrai mode hors-ligne.
// - Navigation : réseau d'abord, repli shell `/` en cache (pour ouvrir la vraie app
//   avec le globe local et les données mises en cache), sinon `/offline.html`.
// - `/assets/*` hashés : cache-first + peuplement.
// - `/api/*` : réseau seul, SANS repli — une API hors-ligne échoue honnêtement
//   (le client hydrate son cache local explicite), jamais du HTML 200 déguisé.
// - Ressources statiques same-origin (style local du globe, frontières, polices,
//   images) : stale-while-revalidate pour démarrer instantanément hors ligne.
const LEGACY_CACHE_NAMES = ['omni-shell-v4'];
const CACHE_NAME = 'omni-shell-v5';
const APP_SHELL = [
  '/',
  '/offline.html',
  '/manifest.webmanifest',
  '/omni-local-style.json',
  '/boundaries/africa.geojson',
  '/boundaries/lome-quartiers.geojson',
  '/omni-logo-compact.png',
  '/pwa-badge-96.png',
  '/pwa-icon-192.png',
  '/pwa-icon-512.png',
  '/pwa-maskable-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        APP_SHELL.map((url) =>
          cache.add(url).catch(() => {
            // Best-effort : une ressource optionnelle ne doit jamais bloquer l'installation du SW.
          }),
        ),
      ),
    ),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key !== CACHE_NAME &&
                (key.startsWith('omni-shell-') || LEGACY_CACHE_NAMES.includes(key)),
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const pathname = url.pathname;
  if (pathname.startsWith('/api/')) return;
  if (pathname === '/boot-guard.js' || pathname === '/sw.js') return;
  if (pathname.startsWith('/src/') || pathname.startsWith('/@') || pathname.startsWith('/node_modules/')) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', copy)).catch(() => {});
          }
          return response;
        })
        .catch(() =>
          caches.match('/').then((shell) => shell || caches.match('/offline.html')),
        ),
    );
    return;
  }

  if (pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(event.request).then(
        (cached) =>
          cached ||
          fetch(event.request).then((response) => {
            const contentType = (response.headers.get('content-type') || '').toLowerCase();
            if (response && response.ok && !contentType.includes('text/html')) {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
            }
            return response;
          }),
      ),
    );
    return;
  }

  // Style local du globe, frontières GeoJSON, icônes et fichiers statiques : stale-while-revalidate.
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((response) => {
          const contentType = (response.headers.get('content-type') || '').toLowerCase();
          if (response && response.ok && !contentType.includes('text/html')) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => cached);
      return cached || networkFetch;
    }),
  );
});

self.addEventListener('push', (event) => {
  let payload = { title: 'Omni', body: 'Une mise à jour est disponible.', url: '/' };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    if (event.data) payload.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/omni-logo-compact.png',
      badge: '/pwa-badge-96.png',
      data: { url: payload.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => 'focus' in client);
      if (existing) {
        existing.navigate(url);
        return existing.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
