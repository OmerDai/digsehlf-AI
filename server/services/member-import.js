// Members import their history from another site, or from their own spreadsheet.
//
// 1. The browser reads the export (any ZIP, CSV or JSON; see public/js/import/history.js)
//    and sends one entry per title:
//    { title, year, type?, tmdbId?, imdbId?, igdbId?, watched, started, watchedAt, rating 0–100, liked, watchlist }.
// 2. Matching runs in the background. An entry with a database ID is matched straight away;
//    the rest are looked up in the catalog, then searched on TMDB (movies, shows) or IGDB (games).
//    A clear match (same title, same year ±1) is "matched"; a near one is "unsure" with a few
//    options for the member to choose from; nothing found is "missing". Entries without a
//    type are tried as a movie first, then as a show.
// 3. The member reviews and applies. Titles not in DigShelf yet are imported from their source.
//    Applying only ever adds: it never lowers a status, replaces a rating, unlikes,
//    or removes anything the member already has. Running it twice changes nothing.
//
// Progress lives in the member_imports table, so a restart just picks the work up again.
import { many, one, run, transaction } from '../db.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { logImport } from './import-log.js';
import { importItem } from './importer.js';
import { mapLimit } from './sources/http.js';
import * as igdb from './sources/igdb.js';
import * as tmdb from './sources/tmdb.js';

const TYPES = ['movie', 'show', 'game'];
const SOURCE = { movie: 'tmdb', show: 'tmdb', game: 'igdb' };
export const MAX_ENTRIES = 5000;
const PARALLEL = 4;
const CHUNK = 24; // matches saved after every chunk, for the progress bar

/** "Mission: Impossible – Fallout" and "Mission Impossible - Fallout" compare equal. */
export function normalizeTitle(title) {
  return String(title)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/^the /, '');
}

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

const id = (v, re) => (typeof v === 'string' || typeof v === 'number') && re.test(String(v)) ? String(v) : null;

/** Check and tidy what the browser sent. */
function cleanEntries(list) {
  if (!Array.isArray(list) || !list.length) throw badRequest('That file has no titles in it.');
  if (list.length > MAX_ENTRIES) throw badRequest(`Up to ${MAX_ENTRIES.toLocaleString()} titles per import.`);
  return list.map((e, i) => {
    const title = typeof e?.title === 'string' ? e.title.trim().slice(0, 300) : '';
    if (!title) throw badRequest(`Row ${i + 1} has no title.`);
    const year = Number.isInteger(e.year) && e.year > 1870 && e.year < 2100 ? e.year : null;
    const rating = Number.isInteger(e.rating) && e.rating > 0 && e.rating <= 100 ? e.rating : null;
    const watched = Boolean(e.watched || ((rating !== null || e.liked) && !e.started));
    const started = Boolean(e.started) && !watched;
    return {
      title,
      year,
      type: TYPES.includes(e.type) ? e.type : null,
      tmdbId: id(e.tmdbId, /^\d{1,9}$/),
      imdbId: id(e.imdbId, /^tt\d{5,10}$/),
      igdbId: id(e.igdbId, /^\d{1,9}$/),
      watched,
      started,
      watchedAt: watched && isDate(e.watchedAt) ? e.watchedAt : null,
      rating,
      liked: Boolean(e.liked),
      watchlist: Boolean(e.watchlist) && !watched && !started,
      match: null,
    };
  });
}

function toJson(row, { withEntries = false } = {}) {
  const entries = row.entries || [];
  const count = (status) => entries.filter((e) => e.match?.status === status).length;
  return {
    id: row.id,
    source: row.source,
    status: row.status,
    total: entries.length,
    checked: entries.filter((e) => e.match).length,
    matched: count('matched'),
    unsure: count('unsure'),
    missing: count('missing'),
    summary: row.summary || {},
    error: row.error,
    createdAt: row.created_at,
    ...(withEntries ? { entries: entries.map((e, index) => ({ index, ...e })) } : {}),
  };
}

// ── Matching ──────────────────────────────────────────────────────────────
const running = new Set(); // import ids being worked on by this server

async function catalogIndex() {
  const rows = await many('SELECT id, type, title, release_date, source, source_id FROM items');
  const byTitle = new Map(); // "movie|matrix" → [{ id, year }]
  const bySource = new Map(); // "movie:tmdb:603" → item id
  for (const r of rows) {
    const key = `${r.type}|${normalizeTitle(r.title)}`;
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key).push({ id: r.id, year: r.release_date ? Number(r.release_date.slice(0, 4)) : null });
    if (r.source_id) bySource.set(`${r.type}:${r.source}:${r.source_id}`, r.id);
  }
  return { byTitle, bySource };
}

const yearGap = (a, b) => (a && b ? Math.abs(a - b) : 0);
const option = (type, r) => ({ type, sourceId: r.sourceId, title: r.title, year: r.year ? Number(r.year) : null, posterUrl: r.posterUrl ?? null });
const known = (index, type, sourceId) => index.bySource.get(`${type}:${SOURCE[type]}:${sourceId}`) ?? null;
const matched = (index, via, o) => ({ status: 'matched', via, type: o.type, sourceId: o.sourceId, itemId: known(index, o.type, o.sourceId), candidate: o });

/** Search the right source for one type. Year narrows movie searches; the rest are compared after. */
async function searchFor(type, title, year) {
  if (type === 'game') return igdb.isConfigured() ? igdb.search(title) : [];
  if (!tmdb.isConfigured()) return [];
  return type === 'movie' ? tmdb.searchMovies(title, year) : tmdb.search('show', title);
}

async function matchOne(entry, index) {
  const key = normalizeTitle(entry.title);
  const types = entry.type ? [entry.type] : ['movie', 'show'];

  // 1. The export named the title's database ID: no guessing needed.
  if (entry.igdbId && types.includes('game')) return matched(index, 'id', { type: 'game', sourceId: entry.igdbId, title: entry.title, year: entry.year });
  if (entry.tmdbId && entry.type !== 'game') return matched(index, 'id', { type: entry.type ?? 'movie', sourceId: entry.tmdbId, title: entry.title, year: entry.year });
  if (entry.imdbId && entry.type !== 'game' && tmdb.isConfigured()) {
    const found = await tmdb.findByImdb(entry.imdbId);
    if (found) return matched(index, 'id', option(found.type, found));
  }

  // 2. Already in DigShelf: same title, year within one (release years differ between sites now and then).
  for (const type of types) {
    const local = (index.byTitle.get(`${type}|${key}`) || []).filter((c) => yearGap(c.year, entry.year) <= 1).sort((a, b) => yearGap(a.year, entry.year) - yearGap(b.year, entry.year));
    if (local.length) return { status: 'matched', via: 'catalog', type, itemId: local[0].id };
  }

  // 3. On the sources, one type at a time (an untyped entry is usually a movie, so shows are only searched if that fails).
  const options = [];
  for (const type of types) {
    let results = await searchFor(type, entry.title, entry.year);
    if (!results.length && entry.year && type === 'movie') results = await searchFor(type, entry.title);
    const same = results.filter((r) => normalizeTitle(r.title) === key && yearGap(Number(r.year) || null, entry.year) <= 1);
    same.sort((a, b) => yearGap(Number(a.year), entry.year) - yearGap(Number(b.year), entry.year));
    // A clear match. Without a year, two titles with the same name are too close to call.
    if (same.length && (entry.year || same.length === 1)) return matched(index, 'search', option(type, same[0]));
    // Not clear: look wider (any year), so the member gets a real choice.
    if (entry.year && type === 'movie') {
      const seen = new Set(results.map((r) => r.sourceId));
      for (const r of await searchFor(type, entry.title)) if (!seen.has(r.sourceId)) results.push(r);
    }
    results.sort((a, b) => Number(normalizeTitle(b.title) === key) - Number(normalizeTitle(a.title) === key) || yearGap(Number(a.year), entry.year) - yearGap(Number(b.year), entry.year));
    options.push(...results.slice(0, types.length > 1 ? 3 : 4).map((r) => option(type, r)));
  }
  if (!options.length) return { status: 'missing' };
  return { status: 'unsure', options };
}

async function runMatching(importId) {
  if (running.has(importId)) return;
  running.add(importId);
  try {
    const row = await one('SELECT entries FROM member_imports WHERE id = $1', [importId]);
    if (!row) return;
    const entries = row.entries;
    const index = await catalogIndex();
    const todo = entries.map((e, i) => (e.match ? null : i)).filter((i) => i !== null);
    for (let start = 0; start < todo.length; start += CHUNK) {
      await mapLimit(todo.slice(start, start + CHUNK), PARALLEL, async (i) => {
        try {
          entries[i].match = await matchOne(entries[i], index);
        } catch (error) {
          entries[i].match = { status: 'missing', error: error.status === 503 ? 'Source not set up' : 'Lookup failed' };
        }
      });
      await run('UPDATE member_imports SET entries = $2, updated_at = now() WHERE id = $1', [importId, JSON.stringify(entries)]);
    }
    await run(`UPDATE member_imports SET status = 'ready', updated_at = now() WHERE id = $1 AND status = 'matching'`, [importId]);
  } catch (error) {
    console.error(`Member import #${importId}: matching failed`, error);
    await run(`UPDATE member_imports SET status = 'failed', error = $2, updated_at = now() WHERE id = $1`, [importId, 'Matching stopped unexpectedly. Please try again.']);
  } finally {
    running.delete(importId);
  }
}

// ── Applying ──────────────────────────────────────────────────────────────
/** The catalog item for a source title: existing, or imported now. */
async function itemFor(type, sourceId) {
  const existing = await one('SELECT id FROM items WHERE source = $1 AND type = $2 AND source_id = $3', [SOURCE[type], type, sourceId]);
  if (existing) return { itemId: existing.id, added: false };
  try {
    return { itemId: (await importItem(type, sourceId)).itemId, added: true };
  } catch (error) {
    if (error.status === 409 && error.extra?.itemId) return { itemId: error.extra.itemId, added: false }; // imported meanwhile
    throw error;
  }
}

async function runApply(importId) {
  if (running.has(importId)) return;
  running.add(importId);
  try {
    const row = await one('SELECT user_id, source, entries, summary FROM member_imports WHERE id = $1', [importId]);
    if (!row) return;
    const chosen = row.entries.filter((e) => e.use);
    const summary = { ...row.summary, total: chosen.length, done: 0, added: 0, watched: 0, started: 0, ratings: 0, likes: 0, watchlist: 0, notOutYet: 0, failed: 0, movie: 0, show: 0, game: 0 };
    const save = () => run('UPDATE member_imports SET summary = $2, updated_at = now() WHERE id = $1', [importId, JSON.stringify(summary)]);

    // Several rows can point at one title (e.g. the same film picked twice): merge them.
    const perItem = new Map();
    await mapLimit(chosen, 3, async (e) => {
      try {
        let itemId = e.use.itemId ?? null;
        if (!itemId) {
          const r = await itemFor(e.use.type, e.use.sourceId);
          itemId = r.itemId;
          if (r.added) summary.added++;
        }
        const prev = perItem.get(itemId);
        perItem.set(itemId, prev ? mergeEntries(prev, e) : e);
      } catch (error) {
        summary.failed++;
        console.error(`Member import #${importId}: could not get ${e.use.type} #${e.use.sourceId}: ${error.message}`);
      }
      if (++summary.done % 20 === 0) await save();
    });

    const today = new Date().toISOString().slice(0, 10);
    const items = new Map((await many('SELECT id, type, release_date FROM items WHERE id = ANY($1::int[])', [[...perItem.keys()]])).map((r) => [r.id, r]));
    for (const [itemId, e] of perItem) {
      const item = items.get(itemId);
      if (!item) continue;
      // Titles that aren't out yet can't be marked watched or rated on DigShelf: they go on the watchlist.
      const out = !item.release_date || item.release_date <= today;
      if ((e.watched || e.started) && !out) summary.notOutYet++;
      const result = await setFromImport(row.user_id, item, { ...e, watched: e.watched && out, started: e.started && out, watchlist: e.watchlist || ((e.watched || e.started) && !out) });
      if (result === 'watched') summary.watched++, summary[item.type]++;
      if (result === 'started') summary.started++;
      if (result === 'watchlist') summary.watchlist++;
      if (result !== 'watchlist' && result && e.rating !== null) summary.ratings++;
      if (result !== 'watchlist' && result && e.liked) summary.likes++;
    }
    summary.done = chosen.length;
    await run(`UPDATE member_imports SET status = 'done', summary = $2, updated_at = now() WHERE id = $1`, [importId, JSON.stringify(summary)]);
    const user = await one('SELECT username FROM users WHERE id = $1', [row.user_id]);
    await logImport({ adminId: row.user_id, action: 'member_import', title: `${user?.username ?? 'A member'}’s imported history`, details: summary });
  } catch (error) {
    console.error(`Member import #${importId}: applying failed`, error);
    await run(`UPDATE member_imports SET status = 'failed', error = $2, updated_at = now() WHERE id = $1`, [importId, 'The import stopped unexpectedly. Starting it again is safe: nothing is added twice.']);
  } finally {
    running.delete(importId);
  }
}

function mergeEntries(a, b) {
  const dates = [a.watchedAt, b.watchedAt].filter(Boolean).sort();
  const watched = a.watched || b.watched;
  const started = !watched && (a.started || b.started);
  return {
    ...a,
    watched,
    started,
    watchedAt: dates[0] ?? null,
    rating: b.rating ?? a.rating,
    liked: a.liked || b.liked,
    watchlist: (a.watchlist || b.watchlist) && !watched && !started,
  };
}

const RANK = "CASE status WHEN 'completed' THEN 2 WHEN 'in_progress' THEN 1 ELSE 0 END";

/**
 * Add one imported title to a member's data, never taking anything away:
 * a higher status stays, an existing rating or like wins, the earliest "added" date is kept.
 *  • Movies: watched.   • Games: completed, or in progress.
 *  • Shows: finished → every aired episode watched. In progress → the watchlist,
 *    since the export doesn't say which episodes (the member ticks them off later).
 * Returns what it did: 'watched' | 'started' | 'watchlist' | null.
 */
async function setFromImport(userId, item, e) {
  const at = e.watchedAt ? `${e.watchedAt}T12:00:00Z` : new Date().toISOString();
  return transaction(async (db) => {
    let did = null;
    let status = 'not_started';
    if (item.type === 'show') {
      if (e.watched) {
        const added = await db.run(
          `INSERT INTO user_episodes (user_id, episode_id, watched_at)
           SELECT $1, id, $3::timestamptz FROM episodes WHERE item_id = $2 AND (air_date IS NULL OR air_date <= current_date)
           ON CONFLICT DO NOTHING`,
          [userId, item.id, at],
        );
        const any = added || (await db.one('SELECT 1 AS x FROM user_episodes ue JOIN episodes ep ON ep.id = ue.episode_id WHERE ue.user_id = $1 AND ep.item_id = $2 LIMIT 1', [userId, item.id]));
        if (any) did = 'watched';
      }
    } else if (e.watched) {
      status = 'completed';
      did = 'watched';
    } else if (e.started && item.type === 'game') {
      status = 'in_progress';
      did = 'started';
    }
    const watchlist = !did && (e.watchlist || e.started);
    if (watchlist) did = 'watchlist';
    if (!did) return null;
    const personal = did === 'watched' || did === 'started';
    await db.run(
      `INSERT INTO user_items (user_id, item_id, status, liked, rating, in_watchlist, watchlist_added_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4 AND $5, CASE WHEN $4 THEN $6::smallint END, $7, CASE WHEN $7 THEN $8::timestamptz END, $8::timestamptz, $8::timestamptz)
       ON CONFLICT (user_id, item_id) DO UPDATE SET
         status = CASE WHEN (CASE $3 WHEN 'completed' THEN 2 WHEN 'in_progress' THEN 1 ELSE 0 END) > (${RANK.replace(/status/g, 'user_items.status')}) THEN $3 ELSE user_items.status END,
         liked = user_items.liked OR ($4 AND $5),
         rating = coalesce(user_items.rating, CASE WHEN $4 THEN $6::smallint END),
         in_watchlist = user_items.in_watchlist OR ($7 AND user_items.status = 'not_started'),
         watchlist_added_at = coalesce(user_items.watchlist_added_at, CASE WHEN $7 THEN $8::timestamptz END),
         created_at = least(user_items.created_at, $8::timestamptz)`,
      [userId, item.id, status, personal, e.liked, e.rating, watchlist, at],
    );
    return did;
  });
}

// ── The member's side ─────────────────────────────────────────────────────
/** Start a new import (replacing the member's previous one, unless it is being applied). */
export async function startImport(userId, { source, entries }) {
  source = typeof source === 'string' && source.trim() ? source.trim().slice(0, 60) : 'file';
  const clean = cleanEntries(entries);
  const busy = await one(`SELECT id FROM member_imports WHERE user_id = $1 AND status = 'applying'`, [userId]);
  if (busy) throw new HttpError(409, 'Your previous import is still being added. Try again in a minute.', 'IMPORT_BUSY');
  await run('DELETE FROM member_imports WHERE user_id = $1', [userId]);
  const row = await one(`INSERT INTO member_imports (user_id, source, entries) VALUES ($1, $2, $3) RETURNING *`, [userId, source, JSON.stringify(clean)]);
  runMatching(row.id); // background
  return toJson(row);
}

/** The member's latest import. Work that stopped (e.g. a restart) is picked up again. */
export async function currentImport(userId) {
  const row = await one('SELECT * FROM member_imports WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [userId]);
  if (!row) return null;
  if (row.status === 'matching' && !running.has(row.id)) runMatching(row.id);
  if (row.status === 'applying' && !running.has(row.id)) runApply(row.id);
  return toJson(row, { withEntries: row.status === 'ready' });
}

/**
 * Apply the member's choices. Matched titles are used unless skipped; unsure ones only
 * when the member picked an option: { skip: [index…], choose: { index: "type:sourceId" } }.
 */
export async function applyImport(userId, importId, { skip = [], choose = {} } = {}) {
  const row = await one('SELECT * FROM member_imports WHERE id = $1 AND user_id = $2', [importId, userId]);
  if (!row) throw notFound('Import not found.');
  if (row.status !== 'ready') throw badRequest(row.status === 'matching' ? 'Still looking up your titles.' : 'This import was already added.');
  const skipped = new Set(Array.isArray(skip) ? skip.map(Number) : []);
  const entries = row.entries.map((e, i) => {
    const picked = choose && typeof choose === 'object' ? choose[i] ?? choose[String(i)] : null;
    let use = null;
    if (!skipped.has(i)) {
      const o = e.match?.status === 'unsure' && picked ? e.match.options.find((x) => `${x.type}:${x.sourceId}` === String(picked)) : null;
      if (e.match?.status === 'matched') use = { itemId: e.match.itemId ?? null, type: e.match.type, sourceId: e.match.sourceId ?? null };
      else if (o) use = { itemId: null, type: o.type, sourceId: o.sourceId };
    }
    return { ...e, use };
  });
  const count = entries.filter((e) => e.use).length;
  if (!count) throw badRequest('Nothing to add: every title is skipped or unmatched.');
  await run(`UPDATE member_imports SET status = 'applying', entries = $2, summary = $3, updated_at = now() WHERE id = $1`, [
    importId,
    JSON.stringify(entries),
    JSON.stringify({ total: count, done: 0 }),
  ]);
  runApply(importId); // background
  return toJson({ ...row, status: 'applying', entries, summary: { total: count, done: 0 } });
}

/** Forget the latest import (e.g. to start over). Data already added stays. */
export async function discardImport(userId) {
  await run(`DELETE FROM member_imports WHERE user_id = $1 AND status <> 'applying'`, [userId]);
}

/** For tests: wait until an import is no longer being worked on. */
export async function waitForImport(importId, timeout = 10_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const row = await one('SELECT status FROM member_imports WHERE id = $1', [importId]);
    if (!running.has(importId) && row && !['matching', 'applying'].includes(row.status)) return row.status;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Import did not finish in time.');
}
