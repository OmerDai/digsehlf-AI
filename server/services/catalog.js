// Reading the catalog: poster cards, item pages and person pages.
// Everything here reads from DigShelf's own database — never from TMDB/IGDB.
import { many, one } from '../db.js';
import { notFound } from '../lib/errors.js';
import { enrichInBackground, needsEnrichment } from './people.js';
import { badgeSettings, currentBadgeSettings } from './settings.js';
import { deriveShowStatus } from './tracking.js';

// "Available" episodes are the ones that have aired (or have no date).
// Progress and "completed" are measured against these.
const AIRED = '(e.air_date IS NULL OR e.air_date <= current_date)';

// The viewer's row, and a show's episode totals and viewer progress. Filters and sort
// orders may use ui / ep / pr, so the page-picking query joins these too when needed.
const PROGRESS_JOINS = `
  LEFT JOIN LATERAL (
       SELECT count(DISTINCT e.season_number)::int AS season_count,
              count(*)::int AS episode_count,
              count(*) FILTER (WHERE ${AIRED})::int AS aired_count,
              coalesce(sum(coalesce(e.runtime_minutes, i.runtime_minutes, 0)) FILTER (WHERE ${AIRED}), 0)::int AS aired_minutes
         FROM episodes e WHERE e.item_id = i.id
  ) ep ON i.type = 'show'
  LEFT JOIN user_items ui ON ui.item_id = i.id AND ui.user_id = $1::int
  LEFT JOIN LATERAL (
       SELECT count(*)::int AS watched_count,
              coalesce(sum(coalesce(e.runtime_minutes, i.runtime_minutes, 0)), 0)::int AS watched_minutes,
              max(e.season_number * 10000 + e.episode_number) AS furthest,
              min(ue.watched_at) AS first_watched, max(ue.watched_at) AS last_watched
         FROM user_episodes ue JOIN episodes e ON e.id = ue.episode_id
        WHERE ue.user_id = $1::int AND e.item_id = i.id
  ) pr ON i.type = 'show' AND $1::int IS NOT NULL`;

// One query shape for every poster card on the site. $1 is the viewer's
// user id (or null when logged out); extra filters use $2, $3, …
// It runs in two steps: "page" picks the ids of one page (filter, sort, limit) with
// only the joins the filter needs; then the card details (tags, key people, episode
// counts, next episode) are worked out for those few titles, not the whole catalog.
const cardSql = (pageSql) => `
WITH page AS MATERIALIZED (${pageSql})
SELECT i.id, i.type, i.title, i.poster_url, i.release_date, i.runtime_minutes, i.studio, i.created_at,
       kp.names AS key_people,
       ep.season_count, ep.episode_count, ep.aired_count, ep.aired_minutes,
       ui.status AS stored_status, ui.liked, ui.rating, ui.in_watchlist, ui.watchlist_added_at,
       pr.watched_count, pr.watched_minutes,
       nx.id AS next_id, nx.season_number AS next_season, nx.episode_number AS next_episode,
       nx.title AS next_title, nx.air_date AS next_air_date,
       tg.names AS tags, tg.genres, ui.favorite_at, ui.created_at AS added_at, ui.updated_at AS my_updated_at,
       pr.first_watched, pr.last_watched
  FROM page JOIN items i ON i.id = page.id
  LEFT JOIN LATERAL (
       SELECT array_agg(t.name ORDER BY t.name) AS names,
              array_agg(t.name ORDER BY t.name) FILTER (WHERE t.is_genre) AS genres
         FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id
  ) tg ON true
  LEFT JOIN LATERAL (
       SELECT string_agg(p.name, ', ' ORDER BY c.sort_order, p.name) AS names
         FROM credits c JOIN people p ON p.id = c.person_id
        WHERE c.item_id = i.id AND c.kind = 'crew'
          AND c.role = CASE i.type WHEN 'movie' THEN 'Director' WHEN 'show' THEN 'Creator' ELSE 'Game Director' END
  ) kp ON true
  ${PROGRESS_JOINS}
  LEFT JOIN LATERAL (
       SELECT e.id, e.season_number, e.episode_number, e.title, e.air_date
         FROM episodes e
        WHERE e.item_id = i.id AND e.season_number * 10000 + e.episode_number > coalesce(pr.furthest, 0)
        ORDER BY e.season_number, e.episode_number
        LIMIT 1
  ) nx ON i.type = 'show' AND $1::int IS NOT NULL
 ORDER BY page.pos`;

export const SORTS = {
  release: 'i.release_date DESC NULLS LAST, i.title',
  title: 'lower(i.title), i.release_date',
  added: 'i.created_at DESC, i.id DESC',
};

const today = () => new Date().toISOString().slice(0, 10);

/**
 * "new" shortly after release, "soon" before it, otherwise nothing.
 * How long each lasts is set by an admin (see settings.js).
 */
export function badgeFor(releaseDate, settings = currentBadgeSettings()) {
  if (!releaseDate) return null;
  const now = today();
  const days = (Date.parse(releaseDate) - Date.parse(now)) / 86_400_000; // > 0: in the future
  if (days > 0) return settings.soonEnabled && (!settings.soonDays || days <= settings.soonDays) ? 'soon' : null;
  return settings.newEnabled && -days <= settings.newDays ? 'new' : null;
}

/** The label shown on a card for a badge ("New", "Soon", or the admin's wording). */
export function badgeLabel(badge, settings = currentBadgeSettings()) {
  if (badge === 'new') return settings.newLabel;
  if (badge === 'soon') return settings.soonLabel;
  return null;
}

/** The earliest / latest of some dates that may be missing, as ISO strings (or null). */
function pickDate(pick, ...dates) {
  const times = dates.filter(Boolean).map((d) => new Date(d).getTime());
  return times.length ? new Date(pick(...times)).toISOString() : null;
}
const earliest = (...dates) => pickDate(Math.min, ...dates);
const latest = (...dates) => pickDate(Math.max, ...dates);

/** Turn a database row from CARD_SQL into the JSON a poster card needs. */
function toCard(row, userId) {
  const card = {
    id: row.id,
    type: row.type,
    title: row.title,
    posterUrl: row.poster_url,
    releaseDate: row.release_date,
    runtimeMinutes: row.runtime_minutes,
    keyPeople: row.key_people || null, // director / creator / game director
    studio: row.studio,
    tags: row.tags || [],
    genres: row.genres || [],
    badge: badgeFor(row.release_date),
  };
  card.badgeLabel = badgeLabel(card.badge);
  if (row.type === 'show') {
    card.seasonCount = row.season_count ?? 0;
    card.episodeCount = row.episode_count ?? 0;
  }
  if (userId) {
    const status =
      row.type === 'show'
        ? deriveShowStatus(row.watched_count ?? 0, row.aired_count ?? 0)
        : row.stored_status || 'not_started';
    card.me = {
      status,
      liked: Boolean(row.liked),
      rating: row.rating ?? null,
      inWatchlist: Boolean(row.in_watchlist),
      watchlistAddedAt: row.watchlist_added_at,
      favorite: Boolean(row.favorite_at),
      // For sorting a member's lists: when they first added it, and their latest change.
      addedAt: earliest(row.added_at, row.first_watched),
      updatedAt: latest(row.my_updated_at, row.last_watched),
    };
    if (row.type === 'show') {
      card.me.watchedCount = row.watched_count ?? 0;
      card.me.airedCount = row.aired_count ?? 0;
      card.me.remainingMinutes = Math.max(0, (row.aired_minutes ?? 0) - (row.watched_minutes ?? 0));
      card.me.nextEpisode = row.next_id
        ? { id: row.next_id, season: row.next_season, episode: row.next_episode, title: row.next_title, airDate: row.next_air_date }
        : null;
    }
  }
  return card;
}

/**
 * List poster cards.
 * @param where   extra SQL condition using $2, $3, … (never user text!)
 * @param params  values for those placeholders
 * @param join    extra joins the filter or sort order uses (SQL from our own code)
 */
export async function listCards({ userId = null, where = 'TRUE', params = [], sort = 'release', orderBy = null, join = '', limit = 60, offset = 0, includeHidden = false } = {}) {
  // Titles an admin hid are left out everywhere except the admin's own catalog list.
  if (!includeHidden) where = `i.hidden_at IS NULL AND (${where})`;
  // orderBy is raw SQL from our own code (never user text); sort is a key of SORTS.
  orderBy ||= SORTS[sort] || SORTS.release;
  const safeLimit = Math.min(Math.max(Number(limit) || 60, 1), 200);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  await badgeSettings(); // make sure the cached badge settings are fresh
  const sql = `${where} ${orderBy}`;
  // ep / pr (episode totals, the viewer's progress) are costly: join them only when used.
  const joins = /\b(ep|pr)\./.test(sql) ? PROGRESS_JOINS : /\bui\./.test(sql) ? 'LEFT JOIN user_items ui ON ui.item_id = i.id AND ui.user_id = $1::int' : '';
  const pageSql = `SELECT i.id, row_number() OVER (ORDER BY ${orderBy}) AS pos
      FROM items i ${joins} ${join}
     WHERE ${where} ORDER BY ${orderBy} LIMIT ${safeLimit} OFFSET ${safeOffset}`;
  const rows = await many(cardSql(pageSql), [userId, ...params]);
  return rows.map((row) => toCard(row, userId));
}

/** How many items match a listCards-style condition ($1 is unused here, so start at $2). */
export async function countCards({ where = 'TRUE', params = [] } = {}) {
  const row = await one(`SELECT count(*)::int AS n FROM items i WHERE $1::int IS NULL AND i.hidden_at IS NULL AND (${where})`, [null, ...params]);
  return row.n;
}

/** Everything an item page needs (except the viewer's tracking, see tracking.js). */
export async function getItemDetail(itemId, { includeHidden = true } = {}) {
  const item = await one('SELECT * FROM items WHERE id = $1', [itemId]);
  if (!item || (item.hidden_at && !includeHidden)) throw notFound('Item not found.');

  const credits = await many(
    `SELECT c.id AS credit_id, c.kind, c.character, c.role, c.source, p.id AS person_id, p.name, p.photo_url
       FROM credits c JOIN people p ON p.id = c.person_id
      WHERE c.item_id = $1
      ORDER BY c.sort_order, c.id`,
    [itemId],
  );
  const toCredit = (c) => ({
    creditId: c.credit_id,
    personId: c.person_id,
    name: c.name,
    photoUrl: c.photo_url,
    character: c.character || null,
    role: c.role || null,
    source: c.source,
  });

  const episodes =
    item.type === 'show'
      ? (
          await many(
            `SELECT id, season_number, episode_number, title, runtime_minutes, air_date
               FROM episodes WHERE item_id = $1 ORDER BY season_number, episode_number`,
            [itemId],
          )
        ).map((e) => ({
          id: e.id,
          season: e.season_number,
          episode: e.episode_number,
          title: e.title,
          runtimeMinutes: e.runtime_minutes ?? item.runtime_minutes,
          airDate: e.air_date,
        }))
      : undefined;

  return {
    item: {
      id: item.id,
      type: item.type,
      title: item.title,
      releaseDate: item.release_date,
      runtimeMinutes: item.runtime_minutes,
      runtimeLocked: item.runtime_locked,
      hidden: Boolean(item.hidden_at),
      description: item.description,
      posterUrl: item.poster_url,
      studio: item.studio,
      source: item.source,
      sourceId: item.source_id,
      sourceUrl: item.source_url,
      sourceStatus: item.source_status,
      lastRefreshedAt: item.last_refreshed_at,
      updatedAt: item.updated_at,
    },
    cast: credits.filter((c) => c.kind === 'cast').map(toCredit),
    crew: credits.filter((c) => c.kind === 'crew').map(toCredit),
    episodes,
  };
}

export async function getPerson(personId, userId) {
  const person = await one('SELECT * FROM people WHERE id = $1', [personId]);
  if (!person) throw notFound('Person not found.');
  // Missing bio / nationality / awards? Fetch them now, but don't keep the page waiting
  // long: after a moment the page shows what we have and asks again shortly.
  let updating = needsEnrichment(person);
  if (updating) {
    const done = enrichInBackground(person.id, { urgent: true }).then(() => true);
    if (await Promise.race([done, new Promise((r) => setTimeout(() => r(false), 2500).unref())])) {
      Object.assign(person, await one('SELECT * FROM people WHERE id = $1', [personId]));
      updating = needsEnrichment(person);
    }
  }

  const credits = await many('SELECT item_id, kind, character, role FROM credits WHERE person_id = $1', [personId]);
  const itemIds = [...new Set(credits.map((c) => c.item_id))];
  const cards = itemIds.length
    ? await listCards({ userId, where: 'i.id = ANY($2::int[])', params: [itemIds], limit: 200 })
    : [];

  // One card per title, with every role this person had on it.
  const works = cards.map((card) => {
    const mine = credits.filter((c) => c.item_id === card.id);
    return {
      ...card,
      characters: mine.filter((c) => c.kind === 'cast' && c.character).map((c) => c.character),
      roles: mine.filter((c) => c.kind === 'crew').map((c) => c.role),
      inCast: mine.some((c) => c.kind === 'cast'),
    };
  });

  return {
    person: {
      id: person.id,
      name: person.name,
      photoUrl: person.photo_url,
      birthday: person.birthday,
      deathday: person.deathday,
      placeOfBirth: person.place_of_birth,
      nationality: person.country,
      biography: person.biography,
      knownFor: person.known_for,
      awardsWon: person.awards_won,
      awardNominations: person.award_nominations,
      awardList: person.award_list || null,
      source: person.source,
      wikidataId: person.wikidata_id,
    },
    works,
    updating,
  };
}
