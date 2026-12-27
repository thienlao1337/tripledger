import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { serveStatic } from '@hono/node-server/serve-static';
import type { Hono } from 'hono';
import type { Env } from 'hono/types';

/**
 * Serves the exported web app next to the API, so one container is a complete installation.
 * SQLite in the browser needs a cross-origin-isolated page, hence the two headers.
 */
export function serveWebApp<E extends Env>(app: Hono<E>, directory: string): boolean {
  if (!existsSync(join(directory, 'index.html'))) return false;
  app.use('*', async (c, next) => {
    await next();
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    c.header('Cross-Origin-Embedder-Policy', 'credentialless');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer'); // trip ids are in the address bar
    // Expo puts a content hash into the names under /_expo and /assets.
    const immutable = /^\/(_expo|assets)\//.test(c.req.path) && c.res.ok;
    c.header('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
  });
  app.use('*', serveStatic({ root: directory }));
  // Client-side routes (/trips/<id>, /join?…) all open the app; a missing file stays a 404.
  app.get('*', (c, next) =>
    /\.\w+$/.test(c.req.path) ? next() : serveStatic({ path: join(directory, 'index.html') })(c, next),
  );
  return true;
}
