import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from '../src/server/http';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const isProd = process.env.NODE_ENV === 'production' && existsSync(join(dist, 'index.html'));

const mime: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

const API_WINDOW_MS = 60_000;
const API_MAX_REQUESTS_PER_WINDOW = 200;
const STRICT_MAX_PER_WINDOW = 45;
const ipHits = new Map<string, { count: number; resetAt: number }>();
const strictHits = new Map<string, { count: number; resetAt: number }>();

function applySecurityHeaders(res: import('node:http').ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(self)');
  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; media-src 'self' blob: data:; frame-src https://www.youtube-nocookie.com https://www.youtube.com https://www.tiktok.com https://player.vimeo.com https://www.instagram.com https://www.facebook.com https://web.facebook.com https://www.linkedin.com; connect-src 'self' https://tiles.openfreemap.org https://*.openfreemap.org https://fonts.openmaptiles.org https://nominatim.openstreetmap.org https://fonts.googleapis.com https://fonts.gstatic.com; worker-src 'self' blob:; base-uri 'self'; form-action 'self';",
    );
  }
}

function hitBucket(
  store: Map<string, { count: number; resetAt: number }>,
  key: string,
  limit: number,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = store.get(key);
  if (!entry || entry.resetAt <= now) {
    if (store.size > 10_000) store.clear();
    store.set(key, { count: 1, resetAt: now + API_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  entry.count += 1;
  if (entry.count > limit) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function checkApiRateLimit(req: import('node:http').IncomingMessage, pathname: string): { allowed: boolean; retryAfterSec: number } {
  const forwarded = req.headers['x-forwarded-for'];
  const rawIp = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]?.trim();
  const ip = rawIp || req.socket.remoteAddress || 'unknown';
  const sensitive =
    pathname.includes('/bulk/send') ||
    pathname.includes('/auth/') ||
    pathname.includes('/media/validate') ||
    pathname.includes('/rooms/lookup') ||
    pathname.includes('/pings');
  if (sensitive) {
    const strict = hitBucket(strictHits, `${ip}:${pathname.split('/').slice(0, 5).join('/')}`, STRICT_MAX_PER_WINDOW);
    if (!strict.allowed) return strict;
  }
  return hitBucket(ipHits, ip, API_MAX_REQUESTS_PER_WINDOW);
}

async function start() {
  const vite = isProd
    ? null
    : await (await import('vite')).createServer({
        root,
        server: { middlewareMode: true, host: '0.0.0.0', allowedHosts: true, hmr: false, ws: false },
        appType: 'spa',
      });

  const server = createServer(async (req, res) => {
    try {
      applySecurityHeaders(res);
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname.startsWith('/api/')) {
        const limit = checkApiRateLimit(req, url.pathname);
        if (!limit.allowed) {
          res.statusCode = 429;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Retry-After', String(limit.retryAfterSec));
          res.end(JSON.stringify({ ok: false, error: { code: 'RATE_LIMITED', message: 'Trop de requêtes. Patientez quelques secondes.' } }));
          return;
        }
      }

      if (await handleApi(req, res, url.pathname, url)) return;

      if (url.pathname === '/sw.js') {
        res.setHeader('Cache-Control', 'no-store, max-age=0');
      }

      if (vite) {
        if (url.pathname === '/@vite/client') {
          const transformed = await vite.transformRequest('/@vite/client');
          if (transformed?.code) {
            const patched = transformed.code
              .replace('transport.connect(createHMRHandler(handleMessage));', '/* hmr disabled */')
              .replace('setupForwardConsoleHandler(transport, forwardConsole);', '/* hmr disabled */');
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(patched);
            return;
          }
        }
        vite.middlewares(req, res, () => {
          res.statusCode = 404;
          res.end('Not found');
        });
        return;
      }

      const requested = url.pathname === '/' ? '/index.html' : url.pathname;
      const safePath = normalize(join(dist, requested));
      const isFile = safePath.startsWith(dist) && existsSync(safePath) && statSync(safePath).isFile();
      const expectsStaticAsset =
        url.pathname.startsWith('/assets/') ||
        url.pathname.startsWith('/demo/') ||
        url.pathname.startsWith('/boundaries/') ||
        extname(requested) !== '';
      if (!isFile && expectsStaticAsset) {
        res.statusCode = 404;
        res.setHeader('Cache-Control', 'no-store, max-age=0');
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Not found');
        return;
      }
      const filePath = isFile ? safePath : join(dist, 'index.html');
      res.statusCode = 200;
      if (url.pathname === '/sw.js' || url.pathname === '/boot-guard.js' || extname(filePath) === '.html') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      } else if (url.pathname.startsWith('/assets/')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
      res.setHeader('Content-Type', mime[extname(filePath)] ?? 'application/octet-stream');
      createReadStream(filePath).pipe(res);
    } catch (error) {
      console.error('[omni] server request error', error);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end('Internal server error');
      }
    }
  });

  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`Omni V2.5 server listening on http://0.0.0.0:${port} (${isProd ? 'production' : 'vite-dev'})`);
  });
}

void start();
