// Personal tracking: status, likes, ratings, watchlist and watched episodes.
//
// Rules (from the product spec):
//  • Movies: Watched / Not watched (stored as completed / not_started)
//  • Games:  Not started / In progress / Completed
//  • Shows:  status is never stored — it is derived from watched episodes
//  • Like and rating need the title to be started
//  • Going back to "not started" removes the like and the rating
//
// Every change function returns fresh tracking data read back from the
// database, so the page always shows the server's truth.
import { many, one, transaction } from '../db.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';

const AIRED = '(air_date IS NULL OR air_date <= current_date)';

export function deriveShowStatus(watchedCount, airedCount) {
  if (!watchedCount) return 'not_started';
  if (airedCount > 0 && watchedCount >= airedCount) return 'completed';
  return 'in_progress';
}

async function getItem(itemId) {
  const item = await one('SELECT id, type FROM items WHERE id = $1', [itemId]);
  if (!item) throw notFound('Item not found.');
  return item;
}

/** Community average + the viewer's own state for one item. */
export async function getTracking(itemId, userId) {
  const item = await getItem(itemId);
  const community = await one(
    'SELECT round(avg(rating))::int AS average, count(rating)::int AS count FROM user_items WHERE item_id = $1 AND rating IS NOT NULL',
    [itemId],
  );
  if (!userId) return { community, me: null };

  const row = await one('SELECT status, liked, rating, in_watchlist FROM user_items WHERE user_id = $1 AND item_id = $2', [
    userId,
    itemId,
  ]);
  const me = {
    status: row?.status ?? 'not_started',
    liked: row?.liked ?? false,
    rating: row?.rating ?? null,
    inWatchlist: row?.in_watchlist ?? false,
  };

  if (item.type === 'show') {
    const watched = await many(
      `SELECT e.id, e.season_number, e.episode_number FROM user_episodes ue
         JOIN episodes e ON e.id = ue.episode_id
        WHERE ue.user_id = $1 AND e.item_id = $2
        ORDER BY e.season_number, e.episode_number`,
      [userId, itemId],
    );
    const { aired } = await one(`SELECT count(*) FILTER (WHERE ${AIRED})::int AS aired FROM episodes WHERE item_id = $1`, [itemId]);
    const furthest = watched.at(-1);
    // "Continue": the episode right after the furthest one watched (or the very first one).
    const next = await one(
      `SELECT id, season_number, episode_number, title, air_date FROM episodes
        WHERE item_id = $1 AND (season_number, episode_number) > ($2::int, $3::int)
        ORDER BY season_number, episode_number LIMIT 1`,
      [itemId, furthest?.season_number ?? 0, furthest?.episode_number ?? 0],
    );
    me.status = deriveShowStatus(watched.length, aired);
    me.watchedEpisodeIds = watched.map((e) => e.id);
    me.watchedCount = watched.length;
    me.airedCount = aired;
    me.nextEpisode = next
      ? { id: next.id, season: next.season_number, episode: next.episode_number, title: next.title, airDate: next.air_date }
      : null;
  }
  me.started = me.status !== 'not_started';
  return { community, me };
}

/** Create the user's row for an item if it does not exist yet. */
async function ensureRow(db, userId, itemId) {
  await db.run('INSERT INTO user_items (user_id, item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, itemId]);
}

export async function setStatus(userId, itemId, status) {
  const item = await getItem(itemId);
  if (item.type === 'show') throw badRequest("A show's status follows the episodes you've watched.");
  if (item.type === 'movie' && status === 'in_progress') throw badRequest('Movies are either watched or not watched.');

  let removed = false;
  await transaction(async (db) => {
    await ensureRow(db, userId, itemId);
    const before = await db.one('SELECT liked, rating FROM user_items WHERE user_id = $1 AND item_id = $2', [userId, itemId]);
    if (status === 'not_started') {
      removed = before.liked || before.rating !== null;
      await db.run(
        `UPDATE user_items SET status = 'not_started', liked = false, rating = NULL, updated_at = now()
          WHERE user_id = $1 AND item_id = $2`,
        [userId, itemId],
      );
    } else {
      await db.run('UPDATE user_items SET status = $3, updated_at = now() WHERE user_id = $1 AND item_id = $2', [
        userId,
        itemId,
        status,
      ]);
    }
  });
  return { ...(await getTracking(itemId, userId)), removedLikeAndRating: removed };
}

async function requireStarted(userId, itemId, action) {
  const { me } = await getTracking(itemId, userId);
  if (!me.started) {
    throw new HttpError(409, `Start it first, then you can ${action}.`, 'NOT_STARTED');
  }
}

export async function setLiked(userId, itemId, liked) {
  if (liked) await requireStarted(userId, itemId, 'like it');
  else await getItem(itemId);
  await transaction(async (db) => {
    await ensureRow(db, userId, itemId);
    await db.run('UPDATE user_items SET liked = $3, updated_at = now() WHERE user_id = $1 AND item_id = $2', [userId, itemId, liked]);
  });
  return getTracking(itemId, userId);
}

export async function setRating(userId, itemId, rating) {
  if (rating !== null) await requireStarted(userId, itemId, 'rate it');
  else await getItem(itemId);
  await transaction(async (db) => {
    await ensureRow(db, userId, itemId);
    await db.run('UPDATE user_items SET rating = $3, updated_at = now() WHERE user_id = $1 AND item_id = $2', [userId, itemId, rating]);
  });
  return getTracking(itemId, userId);
}

export async function setWatchlist(userId, itemId, inWatchlist) {
  await getItem(itemId);
  await transaction(async (db) => {
    await ensureRow(db, userId, itemId);
    await db.run(
      `UPDATE user_items
          SET in_watchlist = $3,
              watchlist_added_at = CASE WHEN $3 THEN coalesce(watchlist_added_at, now()) ELSE NULL END,
              updated_at = now()
        WHERE user_id = $1 AND item_id = $2`,
      [userId, itemId, inWatchlist],
    );
  });
  return getTracking(itemId, userId);
}

/** After episodes are unmarked: if nothing is watched any more, drop like + rating. */
async function clearIfNotStarted(db, userId, itemId) {
  const { n } = await db.one(
    'SELECT count(*)::int AS n FROM user_episodes ue JOIN episodes e ON e.id = ue.episode_id WHERE ue.user_id = $1 AND e.item_id = $2',
    [userId, itemId],
  );
  if (n > 0) return false;
  const changed = await db.run(
    `UPDATE user_items SET liked = false, rating = NULL, updated_at = now()
      WHERE user_id = $1 AND item_id = $2 AND (liked OR rating IS NOT NULL)`,
    [userId, itemId],
  );
  return changed > 0;
}

export async function setEpisodeWatched(userId, episodeId, watched) {
  const episode = await one(`SELECT id, item_id, ${AIRED} AS aired FROM episodes WHERE id = $1`, [episodeId]);
  if (!episode) throw notFound('Episode not found.');
  if (watched && !episode.aired) throw badRequest("That episode hasn't aired yet.");

  const removed = await transaction(async (db) => {
    if (watched) {
      await db.run('INSERT INTO user_episodes (user_id, episode_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, episodeId]);
      return false;
    }
    await db.run('DELETE FROM user_episodes WHERE user_id = $1 AND episode_id = $2', [userId, episodeId]);
    return clearIfNotStarted(db, userId, episode.item_id);
  });
  return { itemId: episode.item_id, ...(await getTracking(episode.item_id, userId)), removedLikeAndRating: removed };
}

/** Mark every aired episode of a show (or one season of it) watched, or unmark them. */
export async function setAllEpisodesWatched(userId, itemId, watched, season = null) {
  const item = await getItem(itemId);
  if (item.type !== 'show') throw badRequest('Only shows have episodes.');
  const removed = await transaction(async (db) => {
    if (watched) {
      await db.run(
        `INSERT INTO user_episodes (user_id, episode_id)
         SELECT $1, id FROM episodes WHERE item_id = $2 AND ${AIRED} AND ($3::int IS NULL OR season_number = $3)
         ON CONFLICT DO NOTHING`,
        [userId, itemId, season],
      );
      return false;
    }
    await db.run(
      `DELETE FROM user_episodes WHERE user_id = $1
          AND episode_id IN (SELECT id FROM episodes WHERE item_id = $2 AND ($3::int IS NULL OR season_number = $3))`,
      [userId, itemId, season],
    );
    return clearIfNotStarted(db, userId, itemId);
  });
  return { ...(await getTracking(itemId, userId)), removedLikeAndRating: removed };
}

