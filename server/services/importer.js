// Importing and refreshing catalog items from the online sources.
//
// The golden rule: imports and refreshes only ever write to the catalog
// tables (items, people, credits, episodes). They never touch personal data
// (user_items, user_episodes). Episodes are updated in place, matched by
// season + episode number, so their ids — and everyone's progress — survive.
import { many, one, transaction } from '../db.js';
import { HttpError, conflict } from '../lib/errors.js';
import { mapLimit } from './sources/http.js';
import * as igdb from './sources/igdb.js';
import * as tmdb from './sources/tmdb.js';
import { applyGenres } from './genres.js';

export const sourceFor = (type) => (type === 'game' ? 'igdb' : 'tmdb');

export function sourceStatus() {
  return { tmdb: tmdb.isConfigured(), igdb: igdb.isConfigured() };
}

export async function searchSource(type, query) {
  const results = type === 'game' ? await igdb.search(query) : await tmdb.search(type, query);
  if (!results.length) return [];
  // Mark the ones that are already in DigShelf.
  const existing = await many('SELECT id, source_id FROM items WHERE source = $1 AND type = $2 AND source_id = ANY($3::text[])', [
    sourceFor(type),
    type,
    results.map((r) => r.sourceId),
  ]);
  const byId = new Map(existing.map((e) => [e.source_id, e.id]));
  return results.map((r) => ({ ...r, existingItemId: byId.get(r.sourceId) ?? null }));
}

function fetchFromSource(type, sourceId) {
  if (type === 'movie') return tmdb.fetchMovie(sourceId);
  if (type === 'show') return tmdb.fetchShow(sourceId);
  return igdb.fetchGame(sourceId);
}

/** Import a new title. Throws 409 (with the existing item id) if it is already here. */
export async function importItem(type, sourceId) {
  const source = sourceFor(type);
  const existing = await one('SELECT id FROM items WHERE source = $1 AND type = $2 AND source_id = $3', [source, type, sourceId]);
  if (existing) throw conflict('That title is already in DigShelf.', { itemId: existing.id });

  const data = await fetchFromSource(type, sourceId);
  await addPersonDetails(source, data);
  const result = await save({ source, sourceId, data });
  return result;
}

/** Pull fresh data for an imported title (new episodes, cast changes, dates…). */
export async function refreshItem(itemId) {
  const item = await one('SELECT id, type, source, source_id FROM items WHERE id = $1', [itemId]);
  if (!item) throw new HttpError(404, 'Item not found.', 'NOT_FOUND');
  if (item.source === 'manual' || !item.source_id) {
    throw new HttpError(400, 'This title was added by hand, so there is no source to refresh from.', 'BAD_REQUEST');
  }
  const data = await fetchFromSource(item.type, item.source_id);
  await addPersonDetails(item.source, data);
  return save({ source: item.source, sourceId: item.source_id, data });
}

/** Fetch birthday/country for people we have not looked up before (TMDB only). */
async function addPersonDetails(source, data) {
  if (source !== 'tmdb') return;
  const people = uniquePeople(data);
  if (!people.length) return;
  const known = await many(
    'SELECT source_id FROM people WHERE source = $1 AND source_id = ANY($2::text[]) AND details_fetched_at IS NOT NULL',
    [source, people.map((p) => p.sourceId)],
  );
  const knownIds = new Set(known.map((k) => k.source_id));
  await mapLimit(
    people.filter((p) => !knownIds.has(p.sourceId)),
    4,
    async (p) => {
      try {
        Object.assign(p, await tmdb.fetchPersonDetails(p.sourceId), { detailsFetched: true });
      } catch {
        // Missing details are not worth failing the whole import for.
      }
    },
  );
}

function uniquePeople(data) {
  const map = new Map();
  for (const credit of [...data.cast, ...data.crew]) {
    const existing = map.get(credit.person.sourceId);
    if (existing) credit.person = existing; // share one object so details land everywhere
    else map.set(credit.person.sourceId, credit.person);
  }
  return [...map.values()];
}

/** Write normalized source data into the catalog, in one transaction. */
async function save({ source, sourceId, data }) {
  const { item } = data;
  return transaction(async (db) => {
    const saved = await db.one(
      `INSERT INTO items (type, title, release_date, runtime_minutes, description, poster_url, studio,
                          source, source_id, source_url, source_status, last_refreshed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
       ON CONFLICT (source, type, source_id) WHERE source_id IS NOT NULL DO UPDATE SET
         title = EXCLUDED.title, release_date = EXCLUDED.release_date,
         -- A length an admin fixed by hand stays (see runtime_locked).
         runtime_minutes = CASE WHEN items.runtime_locked THEN items.runtime_minutes
                                ELSE coalesce(EXCLUDED.runtime_minutes, items.runtime_minutes) END,
         description = EXCLUDED.description,
         poster_url = coalesce(EXCLUDED.poster_url, items.poster_url),
         studio = coalesce(EXCLUDED.studio, items.studio),
         source_url = EXCLUDED.source_url, source_status = EXCLUDED.source_status,
         last_refreshed_at = now(), updated_at = now()
       RETURNING id, (xmax = 0) AS created, genres_checked_at`,
      [item.type, item.title, item.releaseDate, item.runtimeMinutes, item.description, item.posterUrl, item.studio,
        source, sourceId, item.sourceUrl, item.sourceStatus],
    );
    const itemId = saved.id;
    if (data.genres && !saved.genres_checked_at) await applyGenres(db, itemId, data.genres);

    // People: insert new ones, keep existing rows (and their ids) up to date.
    const personIds = new Map();
    for (const p of uniquePeople(data)) {
      const row = await db.one(
        `INSERT INTO people (name, photo_url, birthday, deathday, place_of_birth, biography, known_for, wikidata_id,
                             source, source_id, details_fetched_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $11 THEN now() END)
         ON CONFLICT (source, source_id) WHERE source_id IS NOT NULL DO UPDATE SET
           name = EXCLUDED.name,
           photo_url = coalesce(EXCLUDED.photo_url, people.photo_url),
           birthday = coalesce(EXCLUDED.birthday, people.birthday),
           deathday = coalesce(EXCLUDED.deathday, people.deathday),
           place_of_birth = coalesce(EXCLUDED.place_of_birth, people.place_of_birth),
           biography = coalesce(EXCLUDED.biography, people.biography),
           known_for = coalesce(EXCLUDED.known_for, people.known_for),
           wikidata_id = coalesce(EXCLUDED.wikidata_id, people.wikidata_id),
           details_fetched_at = coalesce(EXCLUDED.details_fetched_at, people.details_fetched_at)
         RETURNING id`,
        [p.name, p.photoUrl, p.birthday ?? null, p.deathday ?? null, p.placeOfBirth ?? null, p.biography ?? null,
          p.knownFor ?? null, p.wikidataId ?? null, source, p.sourceId, Boolean(p.detailsFetched)],
      );
      personIds.set(p.sourceId, row.id);
    }

    // Credits from the source are replaced; ones an admin added by hand stay.
    await db.run('DELETE FROM credits WHERE item_id = $1 AND source = $2', [itemId, source]);
    let order = 0;
    for (const c of data.cast) {
      await db.run(
        `INSERT INTO credits (item_id, person_id, kind, character, sort_order, source)
         VALUES ($1, $2, 'cast', $3, $4, $5) ON CONFLICT DO NOTHING`,
        [itemId, personIds.get(c.person.sourceId), c.character || '', order++, source],
      );
    }
    for (const c of data.crew) {
      await db.run(
        `INSERT INTO credits (item_id, person_id, kind, role, sort_order, source)
         VALUES ($1, $2, 'crew', $3, $4, $5) ON CONFLICT DO NOTHING`,
        [itemId, personIds.get(c.person.sourceId), c.role, order++, source],
      );
    }

    // Episodes: update in place by (season, episode); never delete (progress may point at them).
    let episodesAdded = 0;
    for (const e of data.episodes) {
      const row = await db.one(
        `INSERT INTO episodes (item_id, season_number, episode_number, title, runtime_minutes, air_date)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (item_id, season_number, episode_number) DO UPDATE SET
           title = EXCLUDED.title,
           runtime_minutes = coalesce(EXCLUDED.runtime_minutes, episodes.runtime_minutes),
           air_date = EXCLUDED.air_date
         RETURNING (xmax = 0) AS created`,
        [itemId, e.season, e.episode, e.title, e.runtimeMinutes, e.airDate],
      );
      if (row.created) episodesAdded++;
    }

    return {
      itemId,
      created: saved.created,
      episodesAdded,
      episodeCount: data.episodes.length,
      castCount: data.cast.length,
      crewCount: data.crew.length,
    };
  });
}
