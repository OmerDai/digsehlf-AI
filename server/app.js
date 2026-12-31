// Builds the Express app: security headers, API routes, the frontend files,
// and one error handler that turns every error into friendly JSON.
import compression from 'compression';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSession } from './auth.js';
import { refreshIfOverdue } from './services/auto-refresh.js';
import { renderPage, robotsTxt, sitemapXml } from './services/seo.js';
import { HttpError } from './lib/errors.js';
import { config } from './config.js';
import { pool } from './db.js';
import { emailEnabled } from './services/mailer.js';
import { serveAsset } from './services/bundle.js';
import { countPublicFranchises } from './services/franchises.js';
import { accountRoutes } from './routes/account.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { catalogRoutes } from './routes/catalog.js';
import { trackingRoutes } from './routes/tracking.js';
import { socialRoutes } from './routes/social.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

function originHost(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

export function createApp() {
  const app = express();
  // Behind the host's HTTPS proxy: trust one hop of X-Forwarded-For so req.ip is the visitor's
  // real address (Admin shows "your address" so you can check). TRUST_PROXY changes the hop count.
  app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
  app.disable('x-powered-by');
  app.use(compression()); // gzip pages, API answers and files (the bundle comes pre-compressed)

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' https: data:; script-src 'self'; style-src 'self'; " +
        "connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
    });
    // HTTPS only from now on (a year), once the site is live; not on localhost.
    if (config.isProduction) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  // ── API ──
  const api = express.Router();
  const smallJson = express.json({ limit: '100kb' });
  const importJson = express.json({ limit: '4mb' }); // a member's whole watch history (POST /api/me/import)
  api.use((req, res, next) => (req.method === 'POST' && req.path === '/me/import' ? importJson : smallJson)(req, res, next));
  api.use((req, res, next) => {
    req.body ??= {}; // Express 5 leaves it undefined when there is no body
    next();
  });
  // Changes must come from our own pages: JSON body + same origin (on top of SameSite cookies).
  api.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin && originHost(origin) !== req.get('host')) {
      throw new HttpError(403, 'Requests must come from DigShelf itself.', 'BAD_ORIGIN');
    }
    // HTML forms always send a content type, so "none" or JSON is fine; anything else is refused.
    if (req.get('content-type') && !req.is('application/json')) {
      throw new HttpError(415, 'Send JSON, please.', 'BAD_CONTENT_TYPE');
    }
    next();
  });
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(loadSession);
  api.use((req, res, next) => {
    refreshIfOverdue(); // catches up after the server slept through its timer
    next();
  });
  // For uptime monitors: answers only when the database answers too.
  api.get('/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.set('Cache-Control', 'no-store').json({ ok: true });
    } catch {
      res.status(503).json({ ok: false, error: 'The database is not answering.' });
    }
  });
  // Public facts the pages need: who runs the site, and whether email features are on.
  api.get('/site', async (req, res) =>
    res.json({ operatorName: config.operatorName || null, contactEmail: config.contactEmail || null, emailEnabled: emailEnabled(), franchises: await countPublicFranchises() }),
  );
  api.use('/auth', authRoutes);
  api.use('/me/account', accountRoutes);
  api.use('/me', trackingRoutes);
  api.use('/admin', adminRoutes);
  api.use(catalogRoutes);
  api.use(socialRoutes);
  api.use((req, res) => {
    throw new HttpError(404, 'No such API endpoint.', 'NOT_FOUND');
  });
  app.use('/api', api);

  // ── Frontend ── (one HTML page; the browser-side router shows the right screen)
  // "no-cache" means: the browser may keep a copy but must check with us first
  // (a quick "not modified" answer), so a new deploy shows up on the next page load.
  app.get('/robots.txt', (req, res) => res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(robotsTxt(req)));
  app.get('/sitemap.xml', async (req, res) => res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(await sitemapXml(req)));
  app.use('/assets', serveAsset); // the bundled script and stylesheet (see services/bundle.js)
  app.use(express.static(publicDir, { index: false, cacheControl: false, setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
  // Every page gets its own title, description and preview picture (see services/seo.js).
  app.get(/^\/(?!api\/).*/, async (req, res) => {
    res.set('Cache-Control', 'no-cache');
    const { status, html } = await renderPage(req);
    res.status(status).type('html').send(html);
  });

  // ── Errors ──
  app.use((error, req, res, next) => {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message, code: error.code, ...error.extra });
    }
    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'That request was not valid JSON.', code: 'BAD_JSON' });
    }
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'That is too much data to send at once.', code: 'TOO_LARGE' });
    }
    if (error.code === '23505') {
      return res.status(409).json({ error: 'That already exists.', code: 'CONFLICT' });
    }
    // Values the database can't accept (an impossible date, a huge number, a stray NUL
    // character…) are the visitor's input, not our bug: answer 400 rather than 500.
    if (['22007', '22008', '22003', '22P02', '22021', '22001', '22P05', '54000'].includes(error.code)) {
      return res.status(400).json({ error: "Some of that isn't valid. Please check what you entered.", code: 'BAD_INPUT' });
    }
    if (error instanceof URIError) {
      return res.status(400).json({ error: 'That address is not valid.', code: 'BAD_INPUT' });
    }
    console.error(error);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.', code: 'SERVER_ERROR' });
  });

  return app;
}
