// Genres: tags marked is_genre, taken from TMDB (movies, shows) and IGDB (games).
//
// Names are tidied so the three types share one set where they can:
// TMDB TV's "Sci-Fi & Fantasy" becomes Science Fiction + Fantasy (as on movies),
// IGDB's "Role-playing (RPG)" becomes "RPG". IGDB themes (Horror, Comedy…) count too.
// A title gets its genres once, on import (or in the background for older titles);
// after that, admins own them — refreshes never add back a genre they removed.
import { many, transaction } from '../db.js';
import { ensureTag } from './shelves.js';
import * as tmdb from './sources/tmdb.js';
import * as igdb from './sources/igdb.js';

const RENAME = {
  'sci-fi & fantasy': ['Science Fiction', 'Fantasy'],
  'action & adventure': ['Action', 'Adventure'],
  'war & politics': ['War', 'Politics'],
  'science fiction': ['Science Fiction'],
  'tv movie': [],
  'role-playing (rpg)': ['RPG'],
  'hack and slash/beat \'em up': ['Hack and Slash'],
  'real time strategy (rts)': ['Real-Time Strategy'],
  'turn-based strategy (tbs)': ['Turn-Based Strategy'],
  'point-and-click': ['Point-and-Click'],
  "quiz/trivia": ['Quiz'],
  'card & board game': ['Card & Board Game'],
  erotic: [],
  'non-fiction': ['Non-Fiction'],
  '4x (explore, expand, exploit, and exterminate)': ['4X'],
};

const titleCase = (s) => s.replace(/\b([a-z])/g, (m) => m.toUpperCase());

/** Clean source genre names into DigShelf genre names (deduplicated, at most 8). */
export function normalizeGenres(names) {
  const out = new Map();
  for (const raw of names || []) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const key = raw.trim().toLowerCase();
    const mapped = RENAME[key] ?? [titleCase(raw.trim().replace(/\s*\([^)]*\)\s*/g, ' ').trim())];
    for (const name of mapped) if (name && !out.has(name.toLowerCase())) out.set(name.toLowerCase(), name);
  }
  return [...out.values()].slice(0, 8);
}

/** Give an item these genres (keeps its other tags) and mark its genres as checked. */
export async function applyGenres(db, itemId, names) {
  for (const name of normalizeGenres(names)) {
    const tagId = await ensureTag(name, db);
    await db.run('UPDATE tags SET is_genre = true WHERE id = $1 AND NOT is_genre', [tagId]);
    await db.run('INSERT INTO item_tags (tag_id, item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tagId, itemId]);
  }
  await db.run('UPDATE items SET genres_checked_at = now() WHERE id = $1', [itemId]);
}

let running = null;

/**
 * Fetch genres for imported titles that don't have them checked yet.
 * Runs in the background (on start-up and after automatic updates); one run at a time.
 */
export function backfillGenres({ max = 2000, log = console.log } = {}) {
  running ||= (async () => {
    try {
      const todo = await many(
        `SELECT id, type, source, source_id FROM items
          WHERE genres_checked_at IS NULL AND source IN ('tmdb', 'igdb') AND source_id IS NOT NULL
          ORDER BY id LIMIT $1`,
        [max],
      );
      if (!todo.length) return { checked: 0 };
      const found = new Map(); // item id → genre names

      // IGDB answers many games in one request.
      const games = todo.filter((t) => t.source === 'igdb');
      for (let i = 0; i < games.length; i += 400) {
        const batch = games.slice(i, i + 400);
        try {
          const byGameId = await igdb.fetchGenresMany(batch.map((g) => g.source_id));
          for (const g of batch) found.set(g.id, byGameId.get(String(g.source_id)) || []);
        } catch (error) {
          log(`Genres: IGDB batch failed (${error.message})`);
        }
      }
      // TMDB: one small request per title, a few at a time.
      const others = todo.filter((t) => t.source === 'tmdb');
      for (let i = 0; i < others.length; i += 4) {
        await Promise.all(
          others.slice(i, i + 4).map(async (t) => {
            try {
              found.set(t.id, await tmdb.fetchGenres(t.type, t.source_id));
            } catch (error) {
              if (error.status === 404) found.set(t.id, []); // gone from TMDB: nothing to wait for
            }
          }),
        );
      }

      for (const [itemId, names] of found) await transaction((db) => applyGenres(db, itemId, names));
      if (found.size) log(`Genres: filled in for ${found.size} title${found.size === 1 ? '' : 's'}.`);
      return { checked: found.size };
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Genres that have titles, with counts (optionally only one type's titles). */
export async function listGenres(type = null) {
  return many(
    `SELECT t.id, t.name, count(*)::int AS items
       FROM tags t JOIN item_tags it ON it.tag_id = t.id JOIN items i ON i.id = it.item_id
      WHERE t.is_genre AND ($1::text IS NULL OR i.type = $1)
      GROUP BY t.id ORDER BY count(*) DESC, lower(t.name)`,
    [type],
  );
}
