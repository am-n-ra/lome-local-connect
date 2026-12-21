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
const API_MAX_REQUESTS_PER_WINDOW = 180;
const ipHits = new Map<string, { count: number; resetAt: number }>();

function applySecurityHeaders(res: import('node:http').ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(self)');
  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function checkApiRateLimit(req: import('node:http').IncomingMessage): { allowed: boolean; retryAfterSec: number } {
  const forwarded = req.headers['x-forwarded-for'];
  const rawIp = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]?.trim();
  const key = rawIp || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = ipHits.get(key);
  if (!entry || entry.resetAt <= now) {
    // Keep memory bounded under Distributed flood pressure.
    if (ipHits.size > 10_000) ipHits.clear();
    ipHits.set(key, { count: 1, resetAt: now + API_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  entry.count += 1;
  if (entry.count > API_MAX_REQUESTS_PER_WINDOW) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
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
        const limit = checkApiRateLimit(req);
        if (!limit.allowed) {
          res.statusCode = 429;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Retry-After', String(limit.retryAfterSec));
          res.end(JSON.stringify({ ok: false, error: { code: 'RATE_LIMITED', message: 'Trop de requêtes. Patientez quelques secondes.' } }));
          return;
        }
      }
      if (await handleApi(req, res, url.pathname, url)) return;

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
      const filePath = isFile ? safePath : join(dist, 'index.html');
      res.statusCode = 200;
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
    console.log(`Omni V2 server listening on http://0.0.0.0:${port} (${isProd ? 'production' : 'vite-dev'})`);
  });
}

void start();
