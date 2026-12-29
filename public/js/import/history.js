// Reading a watch/play history exported from any site, or a member's own spreadsheet.
//
// No format is hard-coded. Each CSV or JSON file is read by what its columns mean:
//   title · year (or a release date, or "Title (2010)") · type (movie / show / game)
//   your rating (5 stars, 10 or 100: worked out per file) · watched / finished date
//   liked · status (finished / in progress / want to) · IDs or links from movie and game databases
// and by what the file's name says ("watchlist.csv", "likes/…", "ratings.csv", "played-games.json"…).
// Rows about the same title are combined into one entry:
//   { title, year, type, tmdbId, imdbId, igdbId, watched, started, watchedAt, rating 0–100, liked, watchlist }
// (No DOM here, so the tests can run this in Node too.)
import { csvObjects } from './files.js';

export const MAX_TITLES = 5000;

// ── Columns ──────────────────────────────────────────────────────────────
// Header names are compared after tidying ("Your Rating" → "your rating", "watched_at" → "watched at").
// Exact names only, so "IMDb Rating" or "Average rating" (everyone's score) is never taken as yours.
const COLUMNS = {
  title: ['title', 'name', 'film', 'movie', 'film title', 'movie title', 'show', 'show title', 'series', 'series title', 'series name', 'game', 'game title', 'game name', 'primary title', 'original title'],
  year: ['year', 'release year', 'year released', 'start year', 'released year'],
  released: ['release date', 'released', 'released at', 'first air date', 'first release date', 'air date'],
  type: ['type', 'title type', 'media type', 'media', 'kind', 'category', 'content type', 'item type'],
  rating: ['rating', 'your rating', 'my rating', 'user rating', 'personal rating', 'rating 10', 'rating 100', 'score', 'my score', 'your score', 'stars', 'my stars'],
  watchedAt: ['watched date', 'date watched', 'watched at', 'watched on', 'first watched', 'last watched', 'date completed', 'completed at', 'completed on', 'finished at', 'finished on', 'date finished', 'played at', 'date played', 'date rated', 'rated at', 'date', 'created', 'added'],
  watched: ['watched', 'seen', 'played', 'finished', 'completed', 'beaten'],
  liked: ['liked', 'like', 'loved', 'love', 'favorite', 'favourite', 'heart', 'hearted'],
  status: ['status', 'state', 'watch status', 'my status', 'play status', 'progress', 'list', 'shelf', 'collection'],
  tmdbId: ['tmdb id', 'tmdb', 'tmdbid', 'themoviedb id'],
  imdbId: ['imdb id', 'imdb', 'imdbid', 'const', 'tconst'],
  igdbId: ['igdb id', 'igdb', 'igdbid'],
  url: ['url', 'uri', 'link', 'imdb url', 'tmdb url', 'page'],
};

const tidy = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Which column (original header) holds each field, for one file. */
function mapColumns(headers) {
  const byTidy = new Map(headers.map((h) => [tidy(h), h]));
  const found = {};
  for (const [field, names] of Object.entries(COLUMNS)) {
    const name = names.find((n) => byTidy.has(n));
    if (name) found[field] = byTidy.get(name);
  }
  // Any other column ending in "url"/"uri"/"link" can carry an ID too.
  found.links = headers.filter((h) => /(url|uri|link)$/.test(tidy(h)));
  return found;
}

// ── Values ───────────────────────────────────────────────────────────────
const YES = /^(y|yes|true|1|x|✓|✔|♥|❤|liked|loved|watched|seen|played|done)$/i;
const NO = /^(n|no|false|0|not yet)$/i;

function toType(value) {
  const v = tidy(value);
  if (!v) return null;
  if (/episode/.test(v)) return 'episode'; // one episode, not the whole show
  if (/game/.test(v)) return 'game';
  if (/tv movie|movie|film|feature|short|documentary|video|special/.test(v)) return 'movie';
  if (/series|show|tv|anime|season|miniseries/.test(v)) return 'show';
  return null;
}

/** "finished", "playing", "plan to watch"… → done / started / want. */
function toStatus(value) {
  const v = tidy(value);
  if (!v) return null;
  if (/plan|want|wish|backlog|watchlist|to (watch|play)|queue|shelved|interested/.test(v)) return 'want';
  if (/watching|playing|progress|started|current|hold|paused|drop|abandon|rewatching/.test(v)) return 'started';
  if (/complet|finish|watched|seen|played|beaten|done|mastered|100/.test(v)) return 'done';
  return null;
}

/** Dates in the common shapes → "YYYY-MM-DD". */
export function toDay(value) {
  const v = String(value ?? '').trim();
  if (!v) return null;
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = v.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})/);
  if (m) {
    // 16/11/2021 is day-first; 11/16/2021 is month-first; when both could be, month-first.
    const [a, b] = [Number(m[1]), Number(m[2])];
    const [month, day] = a > 12 ? [b, a] : [a, b];
    if (month > 12 || day > 31) return null;
    return `${m[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  if (/^\d{10}(\d{3})?$/.test(v)) return new Date(Number(v) * (v.length === 10 ? 1000 : 1)).toISOString().slice(0, 10);
  if (/[a-z]/i.test(v) && /\d{4}/.test(v)) {
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return new Date(t).toISOString().slice(0, 10);
  }
  return null;
}

/** A rating as written ("4.5", "8/10", "★★★★½") → a number and the scale it says, if any. */
function readRating(value) {
  const v = String(value ?? '').trim();
  if (!v) return null;
  const stars = v.match(/^(★+)(½)?$/);
  if (stars) return { n: stars[1].length + (stars[2] ? 0.5 : 0), scale: 5 };
  const frac = v.match(/^(\d+(?:[.,]\d+)?)\s*\/\s*(\d+)$/);
  if (frac) return { n: Number(frac[1].replace(',', '.')), scale: Number(frac[2]) };
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? { n, scale: null } : null;
}

/** The scale of a rating column, from the biggest value in it: 5, 10 or 100. */
function ratingScale(values) {
  const max = Math.max(0, ...values.filter((r) => r && !r.scale).map((r) => r.n));
  return max <= 5 ? 5 : max <= 10 ? 10 : 100;
}

/** IDs and the type from database links (…/movie/603, …/title/tt0133093, …/games/portal). */
function fromLink(value) {
  const v = String(value ?? '');
  const out = {};
  let m = v.match(/themoviedb\.org\/(movie|tv)\/(\d+)/);
  if (m) Object.assign(out, { tmdbId: m[2], type: m[1] === 'tv' ? 'show' : 'movie' });
  m = v.match(/\b(tt\d{5,10})\b/);
  if (m) out.imdbId = m[1];
  if (/\/(film|films|movie|movies)\//.test(v) || /boxd\.it\//.test(v)) out.type ??= 'movie';
  else if (/\/(tv|show|shows|series)\//.test(v)) out.type ??= 'show';
  else if (/\/(game|games)\//.test(v)) out.type ??= 'game';
  return out;
}

// ── Files ────────────────────────────────────────────────────────────────
/**
 * What a file is about, from its path. Returns null for files that are not history:
 * removed titles, other people's things, custom lists, account details.
 */
export function fileRole(path) {
  const parts = path.toLowerCase().replace(/\\/g, '/').split('/');
  const base = parts.pop().replace(/\.(csv|json)$/, '');
  const folders = parts;
  if (!/\.(csv|json)$/i.test(path)) return null;
  if (folders.some((f) => /^(deleted|orphaned|removed|lists?|custom lists)$/.test(f))) return null;
  if (/comment|profile|account|settings|follow|friend|message|notification|password|email|review likes|list likes/.test(base)) return null;
  const inLikes = folders.some((f) => /like|favou?rite|loved/.test(f));
  if (inLikes && !/film|movie|show|series|game|title|item/.test(base)) return null; // liked reviews or lists
  const role = {
    want: /watchlist|want|wish|plan|backlog|to.?watch|to.?play|queue/.test(base),
    liked: inLikes || /like|favou?rite|loved/.test(base),
    type: toType(/(^|[^a-z])(game|games|played)([^a-z]|$)/.test(base) ? 'game' : /(^|[^a-z])(show|shows|series|tv)([^a-z]|$)/.test(base) ? 'show' : /film|movie/.test(base) ? 'movie' : ''),
    name: path.split('/').pop(),
  };
  return role;
}

/** JSON exports: an array of records, or an object of arrays; nested { movie: {…} } records too. */
function jsonRecords(text, role) {
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return [];
  }
  const groups = Array.isArray(data) ? [[role, data]] : Object.entries(data ?? {}).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [{ ...role, ...fileRole(`${k}.json`) }, v]);
  const out = [];
  for (const [groupRole, list] of groups) {
    for (const record of list) {
      if (!record || typeof record !== 'object') continue;
      const flat = {};
      for (const [k, v] of Object.entries(record)) if (v === null || typeof v !== 'object') flat[k] = v;
      // A nested title: { movie: {title, year, ids} }, { show: … }, { game: … }.
      for (const key of ['movie', 'film', 'show', 'series', 'game', 'item', 'media', 'title']) {
        const inner = record[key];
        if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
          for (const [k, v] of Object.entries(inner)) if (v === null || typeof v !== 'object') flat[k] ??= v;
          if (inner.ids && typeof inner.ids === 'object') for (const [k, v] of Object.entries(inner.ids)) flat[`${k} id`] ??= v;
          flat.type ??= key === 'film' ? 'movie' : key === 'series' ? 'show' : record.episode ? 'episode of show' : ['item', 'media', 'title'].includes(key) ? undefined : key;
          if (record.episode) flat.status ??= 'watching';
        }
      }
      if (record.ids && typeof record.ids === 'object') for (const [k, v] of Object.entries(record.ids)) flat[`${k} id`] ??= v;
      out.push([groupRole, flat]);
    }
  }
  return out;
}

/** The entries in one file. Returns { rows: [entry…], skipped: reason|null }. */
function readFile(path, text, role) {
  const records = /\.json$/i.test(path) ? jsonRecords(text, role) : csvObjects(text).map((r) => [role, r]);
  if (!records.length) return { rows: [], skipped: 'empty' };
  const headers = [...new Set(records.flatMap(([, r]) => Object.keys(r)))];
  const col = mapColumns(headers);
  if (!col.title) return { rows: [], skipped: 'no titles' };
  const ratings = col.rating ? records.map(([, r]) => readRating(r[col.rating])) : [];
  const scale = ratingScale(ratings);

  const rows = [];
  records.forEach(([rowRole, r], i) => {
    let title = String(r[col.title] ?? '').trim();
    if (!title) return;
    let year = Number.parseInt(r[col.year], 10) || Number.parseInt(String(r[col.released] ?? '').slice(0, 4), 10) || null;
    const inTitle = title.match(/^(.*\S)\s*\((\d{4})\)$/);
    if (inTitle) {
      title = inTitle[1];
      year ??= Number(inTitle[2]);
    }
    const ids = {};
    for (const c of [col.url, ...col.links]) if (c) Object.assign(ids, fromLink(r[c]), ids);
    let type = toType(r[col.type]) ?? ids.type ?? rowRole.type;
    if (type === 'episode') {
      // An episode row: count it towards its show, in progress (we don't know which episodes).
      type = 'show';
      r = { ...r, [col.status ?? '__status']: 'watching' };
      col.status ??= '__status';
    }
    const raw = ratings[i];
    const rating = raw ? Math.round(Math.min(1, raw.n / (raw.scale || scale)) * 100) : null;
    const watchedValue = col.watched ? String(r[col.watched] ?? '').trim() : '';
    const watchedAt = toDay(r[col.watchedAt]) ?? toDay(watchedValue);
    const said = YES.test(watchedValue) || toDay(watchedValue) ? 'done' : NO.test(watchedValue) ? 'want' : null;
    const status = toStatus(r[col.status]) ?? said ?? (rowRole.want ? 'want' : 'done');
    const tmdbId = /^\d+$/.test(String(r[col.tmdbId] ?? '')) ? String(r[col.tmdbId]) : ids.tmdbId;
    const imdbId = /^tt\d+$/.test(String(r[col.imdbId] ?? '')) ? String(r[col.imdbId]) : ids.imdbId;
    const igdbId = /^\d+$/.test(String(r[col.igdbId] ?? '')) ? String(r[col.igdbId]) : undefined;
    rows.push({
      title: title.slice(0, 300),
      year: year && year > 1870 && year < 2100 ? year : null,
      type: type ?? null,
      tmdbId: tmdbId ?? null,
      imdbId: imdbId ?? null,
      igdbId: igdbId ?? null,
      watched: status === 'done',
      started: status === 'started',
      watchlist: status === 'want',
      watchedAt: status === 'done' ? watchedAt : null,
      rating: rating && rating > 0 ? rating : null,
      liked: rowRole.liked || (col.liked ? YES.test(String(r[col.liked] ?? '').trim()) : false),
    });
  });
  return { rows, skipped: rows.length ? null : 'no titles' };
}

/** Two rows about the same title → one entry. Finished beats in progress beats want-to. */
function merge(a, b) {
  const dates = [a.watchedAt, b.watchedAt].filter(Boolean).sort();
  const watched = a.watched || b.watched || ((a.liked || b.liked || a.rating || b.rating) && !(a.started || b.started));
  const started = !watched && (a.started || b.started);
  return {
    ...a,
    year: a.year ?? b.year,
    type: a.type ?? b.type,
    tmdbId: a.tmdbId ?? b.tmdbId,
    imdbId: a.imdbId ?? b.imdbId,
    igdbId: a.igdbId ?? b.igdbId,
    watched: Boolean(watched),
    started: Boolean(started),
    watchlist: !watched && !started && (a.watchlist || b.watchlist),
    watchedAt: dates[0] ?? null,
    rating: b.rating ?? a.rating,
    liked: a.liked || b.liked,
  };
}

/**
 * Read history files (Map of path → text) into import entries.
 * Returns { entries, counts, files: [{ name, titles }], skipped: [{ name, reason }] }.
 */
export function parseHistory(files) {
  const byKey = new Map();
  const used = [];
  const skipped = [];
  // Lists first, so ratings and likes read later add to the same entries.
  const ordered = [...files].map(([path, text]) => [path, text, fileRole(path)]);
  ordered.sort((a, b) => Number(Boolean(b[2]?.want)) - Number(Boolean(a[2]?.want)));
  for (const [path, text, role] of ordered) {
    const name = path.split('/').pop();
    if (!role) {
      skipped.push({ name: path, reason: 'not history' });
      continue;
    }
    const { rows, skipped: why } = readFile(path, text, role);
    if (why) {
      skipped.push({ name: path, reason: why });
      continue;
    }
    used.push({ name: path.includes('/') ? path : name, titles: rows.length });
    for (const row of rows) {
      // Same title and year (and type, when both say) = the same entry.
      const key = `${row.title.toLowerCase()}|${row.year ?? ''}`;
      const list = byKey.get(key) ?? [];
      const same = list.findIndex((e) => !e.type || !row.type || e.type === row.type);
      if (same >= 0) list[same] = merge(list[same], row);
      else list.push(merge(row, row));
      byKey.set(key, list);
    }
  }
  const entries = [...byKey.values()].flat();
  const count = (f) => entries.filter(f).length;
  return {
    entries,
    files: used,
    skipped,
    counts: {
      movie: count((e) => e.type === 'movie'),
      show: count((e) => e.type === 'show'),
      game: count((e) => e.type === 'game'),
      unknown: count((e) => !e.type),
      watched: count((e) => e.watched),
      started: count((e) => e.started),
      rated: count((e) => e.rating !== null),
      liked: count((e) => e.liked),
      watchlist: count((e) => e.watchlist),
    },
  };
}
