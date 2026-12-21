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
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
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
