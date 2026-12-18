/** Explorer API server assembly (PRD §8). */
import express from 'express';
import { config } from '../config.js';
import { logger } from '../log.js';
import { getDb, type Db } from '../db/index.js';
import { rateLimit } from './ratelimit.js';
import { LiveFeed } from './sse.js';
import { createApiRouter } from './routes.js';
import { openapi } from './openapi.js';
import { BleepRpcError } from '../clients/bleep.js';

const log = logger('api');

export function createApiApp(db: Db = getDb()): { app: express.Express; feed: LiveFeed } {
  const app = express();
  app.disable('x-powered-by');
  if (config.api.trustProxy) app.set('trust proxy', true);

  const feed = new LiveFeed(db);

  app.use((req, res, next) => {
    res.setHeader('X-BLEEPSCAN', 'explorer-api/1.0');
    next();
  });
  app.use('/api', rateLimit());
  app.use('/api', express.json({ limit: '64kb' }));

  // Docs
  app.get('/api/openapi.json', (_req, res) => res.json(openapi));
  app.get('/api/docs', (_req, res) => {
    res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>BLEEPScan API docs</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
 body{font-family:ui-sans-serif,system-ui,sans-serif;background:#0b0f14;color:#dbe4ee;margin:0;padding:2rem;}
 h1{font-size:1.4rem} code,path{color:#7dd3fc}
 table{border-collapse:collapse;width:100%;max-width:900px;margin-top:1rem}
 td,th{border-bottom:1px solid #1e293b;padding:.5rem;text-align:left;font-size:.9rem}
 a{color:#38bdf8}
</style></head><body>
<h1>BLEEPScan Explorer API</h1>
<p>Explore. Verify. Connect. — <a href="/api/openapi.json">openapi.json</a> · <a href="/">explorer</a></p>
<table><tr><th>Method</th><th>Path</th><th>Purpose</th></tr>
${Object.entries(openapi.paths)
  .map(
    ([path, ops]) =>
      `<tr><td>GET</td><td><code>/api${path}</code></td><td>${(ops as { get?: { summary?: string } }).get?.summary ?? ''}</td></tr>`,
  )
  .join('')}
</table>
<p>Errors: <code>{ "error": { "code", "message" } }</code> · Pagination: <code>limit</code> + <code>cursor</code> (keyset) ·
Rate limit: <code>429</code> with <code>Retry-After</code> · Live: <code>GET /api/stream</code> (SSE).</p>
</body></html>`);
  });

  app.use('/api', createApiRouter(db, feed));

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const msg = err instanceof Error ? err.message : String(err);
    // Upstream BLEEP node answered with an error — surface its status and
    // message instead of masking it as our own 500 (live-mode accuracy).
    if (err instanceof BleepRpcError) {
      log.error('upstream', { err: msg, status: err.status, url: err.url });
      res
        .status(err.status >= 400 && err.status < 600 ? err.status : 502)
        .json({ error: { code: 'upstream_error', message: err.message } });
      return;
    }
    log.error('unhandled', { err: msg });
    res.status(500).json({ error: { code: 'internal', message: 'Internal server error' } });
  });

  return { app, feed };
}

export function startApi(): Promise<{ close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const { app, feed } = createApiApp();
    const server = app.listen(config.api.port, config.api.host, () => {
      log.info('explorer api listening', {
        url: `http://${config.api.host}:${config.api.port}/api`,
        db: getDb().dialect,
        bleep_mode: config.bleep.mode,
        sepolia_mode: config.sepolia.mode,
      });
      resolve({
        close: () =>
          new Promise((done) => {
            feed.close();
            server.close(() => done());
          }),
      });
    });
  });
}
