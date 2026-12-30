import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { localStorage } from './storage/local.js';
import { s3Storage } from './storage/s3.js';
import { mediaWorker } from './media.js';
import { model as makeModel } from './model.js';
import { ownerRoutes } from './routes/owner.js';
import { shareRoutes } from './routes/share.js';
import { maintenance } from './maintenance.js';
import { HttpError } from './lib.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function createApp(config, log = console.log) {
  const db = openDb(config.dataDir);
  const storage = config.storage === 's3' ? await s3Storage(config.s3) : localStorage(config.dataDir);
  const model = makeModel({ db, storage, ownerName: config.ownerName });
  const worker = mediaWorker({ db, storage, config, log });
  const ctx = { db, storage, model, worker, config, log };
  const upkeep = maintenance(ctx);

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);
  const bucket = storage.origin ? ` ${storage.origin}` : '';
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': `default-src 'self'; img-src 'self' data: blob:${bucket}; media-src 'self'${bucket}; connect-src 'self'${bucket}; frame-src 'self'${bucket}; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'`,
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    });
    if (config.appUrl.startsWith('https')) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  app.get('/healthz', (_req, res) => { res.json({ ok: true }); });
  app.use('/api', (req, _res, next) => {
    // Other websites can't add this header, so they can't act on a signed-in visitor's behalf.
    if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-green-vault'] !== '1') throw new HttpError(403, 'Request blocked.');
    next();
  }, express.json({ limit: '512kb' }), (req, res, next) => { req.body ??= {}; res.set('Cache-Control', 'no-store'); next(); });
  app.use('/api/s', shareRoutes(ctx));
  app.use('/api', ownerRoutes(ctx));
  app.use('/api', () => { throw new HttpError(404, 'Not found'); });

  const vendor = (url, file) => app.get(url, (_req, res) => res.sendFile(path.join(root, 'node_modules', file), { maxAge: '7d' }));
  vendor('/vendor/htm.js', 'htm/dist/htm.module.js');
  vendor('/vendor/preact.js', 'htm/preact/standalone.module.js');
  vendor('/vendor/archivo.woff2', '@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2');
  app.use(express.static(path.join(root, 'public'), { index: false, maxAge: 0 }));
  const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const page = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8').replaceAll('{{APP_NAME}}', esc(config.appName));
  app.get('/{*any}', (_req, res) => { res.set('Cache-Control', 'no-cache').type('html').send(page); });

  app.use((err, _req, res, _next) => {
    if (res.headersSent) return res.destroy();
    const status = err.status || err.statusCode || 500;
    if (status >= 500) log(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server. Try again.' : err.message, ...err.extra });
  });
  worker.kick();
  return { app, ...ctx, async close() { upkeep.stop(); await worker.stop(); db.raw.close(); } };
}
