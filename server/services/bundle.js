// Faster first load: in production the browser gets ONE minified script and ONE
// minified stylesheet instead of ~50 separate files. They're built in memory when the
// server starts (esbuild takes well under a second) and named after their content, so
// browsers may cache them for a year: a new deploy changes the name.
//
// In development the separate files are served as they are, so debugging stays easy.
import crypto from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import { build } from 'esbuild';

const assets = new Map(); // "/assets/app-<hash>.js" -> { body, gzip, brotli, type }
let names = null; // { js, css }

function add(file, contents, type) {
  const body = Buffer.from(contents);
  const hash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 12);
  const name = `/assets/${file.replace(/\.(\w+)$/, `-${hash}.$1`)}`;
  assets.set(name, {
    body,
    type,
    gzip: zlib.gzipSync(body, { level: 9 }),
    brotli: zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }),
  });
  return name;
}

/** Build the bundle (once). Returns { js, css } paths, or null if bundling failed. */
export async function buildBundle(publicDir) {
  if (names) return names;
  try {
    const common = { bundle: true, minify: true, write: false, target: ['es2022'], legalComments: 'none', logLevel: 'silent' };
    const [js, css] = await Promise.all([
      build({ ...common, entryPoints: [path.join(publicDir, 'js', 'app.js')], format: 'esm' }),
      build({ ...common, entryPoints: [path.join(publicDir, 'css', 'app.css')], loader: { '.css': 'css' }, external: ['*.svg', '*.png', '*.woff2'] }),
    ]);
    names = {
      js: add('app.js', js.outputFiles[0].contents, 'application/javascript; charset=utf-8'),
      css: add('app.css', css.outputFiles[0].contents, 'text/css; charset=utf-8'),
    };
    return names;
  } catch (error) {
    console.error('Bundling the frontend failed; serving the separate files instead.', error.message);
    return null;
  }
}

export const bundleNames = () => names;

/** Express handler for /assets/*: the bundled files, compressed, cached for a year. */
export function serveAsset(req, res, next) {
  const asset = assets.get(req.path.startsWith('/assets/') ? req.path : `/assets${req.path}`);
  if (!asset) return next();
  const accepts = req.get('accept-encoding') || '';
  res.set({ 'Content-Type': asset.type, 'Cache-Control': 'public, max-age=31536000, immutable', Vary: 'Accept-Encoding' });
  if (/\bbr\b/.test(accepts)) return res.set('Content-Encoding', 'br').send(asset.brotli);
  if (/\bgzip\b/.test(accepts)) return res.set('Content-Encoding', 'gzip').send(asset.gzip);
  res.send(asset.body);
}

/** Point index.html at the bundle instead of the separate files. */
export function useBundle(html) {
  if (!names) return html;
  return html
    .replace('<link rel="stylesheet" href="/css/app.css">', `<link rel="stylesheet" href="${names.css}">`)
    .replace('<script type="module" src="/js/app.js"></script>', `<script type="module" src="${names.js}"></script>`);
}
