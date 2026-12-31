// What search engines and link previews (WhatsApp, X, Discord, iMessage…) see.
//
// DigShelf is one HTML page drawn in the browser, but link previews don't run
// JavaScript. So the server fills the page's <head> for each address: its own
// title, description and picture (poster, photo or backdrop). Also the sitemap
// and robots.txt that help search engines find every page.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { many, one } from '../db.js';
import { publicBaseUrl as siteUrl } from './mailer.js';
import { useBundle } from './bundle.js';
import { publicFranchiseIds } from './franchises.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public');
const SITE = 'DigShelf';
const TAGLINE = "Track the movies, TV shows and video games you've watched or played, all in one place.";
const TYPE_WORD = { movie: 'Movie', show: 'TV show', game: 'Video game' };

// Pages that are personal or not useful in search results.
const PRIVATE = /^\/(admin|import|settings|support|feed|watchlist|profile|login|register|forgot-password|reset-password|verify-email|contact)(\/|$)/;

const STATIC = {
  '/': { title: `${SITE}: movies, shows and games, all in one place`, description: TAGLINE },
  '/movies': { title: `Movies · ${SITE}`, description: 'Browse movies: new releases, coming soon, top rated and every genre.' },
  '/shows': { title: `TV Shows · ${SITE}`, description: 'Browse TV shows, follow every episode and see what to watch next.' },
  '/games': { title: `Video Games · ${SITE}`, description: 'Browse video games: new, upcoming, top rated and how long they take to beat.' },
  '/franchises': { title: `Franchises · ${SITE}`, description: 'Every big franchise in watch order, with movies, shows and games together.' },
  '/search': { title: `Search · ${SITE}`, description: 'Find movies, TV shows, video games, people and members.' },
  '/privacy': { title: `Privacy policy · ${SITE}`, description: 'What DigShelf collects, why, and the choices you have.' },
  '/terms': { title: `Terms of use · ${SITE}`, description: 'The rules for using DigShelf.' },
};

const escape = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clip = (s, n = 200) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : t;
};
const year = (d) => (d ? ` (${String(d).slice(0, 4)})` : '');

// Every address the app has a screen for. Anything else is answered "404 Not found".
const KNOWN =
  /^\/(?:|movies|shows|games|franchises|search|privacy|terms|login|register|forgot-password|reset-password|verify-email|contact|feed|watchlist|profile|settings|import|support(?:\/\d+)?|admin(?:\/[a-z-]+(?:\/\d+)?)?|item\/\d+|person\/\d+|franchise\/\d+|u\/[A-Za-z0-9_]{1,40}(?:\/[a-z]+)?)\/?$/;
const NOT_FOUND = { title: `Not found · ${SITE}`, description: TAGLINE, image: null, type: 'website', noindex: true, notFound: true };

/** Title, description and picture for one address (notFound: true when there's nothing there). */
export async function pageMeta(pathname) {
  if (!KNOWN.test(pathname)) return NOT_FOUND;
  const meta = { title: `${SITE}`, description: TAGLINE, image: null, type: 'website', noindex: PRIVATE.test(pathname) };
  if (STATIC[pathname]) return { ...meta, ...STATIC[pathname] };

  let m = pathname.match(/^\/item\/(\d+)/);
  if (m) {
    const i = await one('SELECT title, type, release_date, description, poster_url, studio FROM items WHERE id = $1 AND hidden_at IS NULL', [Number(m[1])]);
    if (i) {
      return {
        ...meta,
        title: `${i.title}${year(i.release_date)} · ${SITE}`,
        description: clip(i.description) || `${TYPE_WORD[i.type]}${i.studio ? ` by ${i.studio}` : ''}. Track it, rate it and see what others think on ${SITE}.`,
        image: i.poster_url,
        type: i.type === 'movie' ? 'video.movie' : i.type === 'show' ? 'video.tv_show' : 'website',
        imageAlt: `Poster for ${i.title}`,
      };
    }
  }
  m = pathname.match(/^\/person\/(\d+)/);
  if (m) {
    const p = await one('SELECT name, photo_url, biography, known_for FROM people WHERE id = $1', [Number(m[1])]);
    if (p) return { ...meta, title: `${p.name} · ${SITE}`, description: clip(p.biography) || `${p.name}${p.known_for ? `, ${p.known_for}` : ''}: every movie, show and game on ${SITE}.`, image: p.photo_url, type: 'profile', imageAlt: p.name };
  }
  m = pathname.match(/^\/franchise\/(\d+)/);
  if (m) {
    const f = (await publicFranchiseIds()).includes(Number(m[1]))
      ? await one('SELECT name, tagline, description, backdrop_url FROM franchises WHERE id = $1', [Number(m[1])])
      : null;
    if (f) return { ...meta, title: `${f.name} in order · ${SITE}`, description: clip(f.tagline || f.description) || `The ${f.name} franchise in watch order.`, image: f.backdrop_url, imageAlt: f.name };
  }
  m = pathname.match(/^\/u\/([A-Za-z0-9_]{1,40})/);
  if (m) {
    const u = await one(
      `SELECT u.username, u.profile_private,
              (SELECT count(*)::int FROM user_items ui WHERE ui.user_id = u.id AND ui.status = 'completed') AS done,
              (SELECT count(*)::int FROM reviews r WHERE r.user_id = u.id) AS reviews
         FROM users u WHERE lower(u.username) = lower($1) AND u.suspended_at IS NULL`,
      [m[1]],
    );
    if (u?.profile_private) return { ...meta, title: `${u.username} on ${SITE}`, description: `${u.username} is a member of ${SITE}.`, type: 'profile', noindex: true };
    if (u) return { ...meta, title: `${u.username} on ${SITE}`, description: `${u.username} has finished ${u.done} titles and written ${u.reviews} reviews on ${SITE}.`, type: 'profile' };
  }
  // An id or username that doesn't exist.
  if (/^\/(item|person|franchise|u)\//.test(pathname)) return NOT_FOUND;
  return meta;
}

let template = null;
async function indexHtml() {
  if (template && config.isProduction) return template;
  template = await readFile(path.join(publicDir, 'index.html'), 'utf8');
  return template;
}

/** index.html with the right <head> for this address, and the HTTP status to send it with. */
export async function renderPage(req) {
  const html = await indexHtml();
  let meta;
  try {
    meta = await pageMeta(req.path);
  } catch {
    meta = { title: SITE, description: TAGLINE, type: 'website' }; // never let previews break the page
  }
  const base = siteUrl(req);
  const url = `${base}${req.path === '/' ? '/' : req.path.replace(/\/+$/, '')}`;
  const image = meta.image || `${base}/og-image.jpg`;
  const tags = [
    `<title>${escape(meta.title)}</title>`,
    `<meta name="description" content="${escape(meta.description)}">`,
    meta.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${escape(url)}">`,
    `<meta property="og:site_name" content="${SITE}">`,
    `<meta property="og:type" content="${escape(meta.type)}">`,
    `<meta property="og:title" content="${escape(meta.title)}">`,
    `<meta property="og:description" content="${escape(meta.description)}">`,
    `<meta property="og:url" content="${escape(url)}">`,
    `<meta property="og:image" content="${escape(image)}">`,
    meta.imageAlt ? `<meta property="og:image:alt" content="${escape(meta.imageAlt)}">` : '',
    `<meta name="twitter:card" content="${meta.image ? 'summary' : 'summary_large_image'}">`,
  ]
    .filter(Boolean)
    .join('\n  ');
  return { status: meta.notFound ? 404 : 200, html: useBundle(html).replace(/<title>[\s\S]*?<\/title>\s*<meta name="description"[^>]*>/, tags) };
}

// ── Search engines ──────────────────────────────────────────────────────
export function robotsTxt(req) {
  return [
    'User-agent: *',
    'Disallow: /api/',
    'Disallow: /admin',
    'Disallow: /import',
    'Disallow: /settings',
    'Disallow: /support',
    '',
    `Sitemap: ${siteUrl(req)}/sitemap.xml`,
    '',
  ].join('\n');
}

/** Every public page: the main pages, all titles, franchises and people who have credits. Up to 50,000 addresses. */
export async function sitemapXml(req) {
  const base = siteUrl(req);
  const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
  const [items, franchises, people] = await Promise.all([
    many('SELECT id, updated_at FROM items WHERE hidden_at IS NULL ORDER BY id LIMIT 40000'),
    publicFranchiseIds().then((ids) => many('SELECT id, created_at FROM franchises WHERE id = ANY($1::int[]) ORDER BY id', [ids])),
    many('SELECT p.id, p.created_at FROM people p WHERE EXISTS (SELECT 1 FROM credits c WHERE c.person_id = p.id) ORDER BY p.id LIMIT 9000'),
  ]);
  const urls = [
    ...['/', '/movies', '/shows', '/games', ...(franchises.length ? ['/franchises'] : []), '/privacy', '/terms'].map((p) => ({ loc: `${base}${p}`, priority: p === '/' ? '1.0' : '0.8' })),
    ...items.map((i) => ({ loc: `${base}/item/${i.id}`, lastmod: day(i.updated_at), priority: '0.7' })),
    ...franchises.map((f) => ({ loc: `${base}/franchise/${f.id}`, lastmod: day(f.created_at), priority: '0.6' })),
    ...people.map((p) => ({ loc: `${base}/person/${p.id}`, priority: '0.4' })),
  ];
  const body = urls
    .map((u) => `  <url><loc>${escape(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<priority>${u.priority}</priority></url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}
