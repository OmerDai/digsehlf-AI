// Personal tracking: status, likes, ratings, favorites, watchlist and episodes.
//
// Rules:
//  • Movies: Watched / Not watched (stored as completed / not_started)
//  • Games:  Not started / In progress / Completed
//  • Shows:  status is never stored — it is derived from watched episodes
//  • Like, rating and favorite need the title to be started
//  • Rating needs the title to be released
//  • Going back to "not started" removes the like, rating and favorite
//  • Episodes can be rated 1–10 once watched
//
// Every change function returns fresh tracking data read back from the
// database, so the page always shows the server's truth. Changes also write
// to the activity log (see activity.js) for the social feed.
import { many, one, transaction } from '../db.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { STARTED_KINDS, logActivity, logEpisodes, removeActivity } from './activity.js';

const AIRED = '(air_date IS NULL OR air_date <= current_date)';
export const MAX_FAVORITES_PER_TYPE = 5;
const TYPE_WORD = { movie: 'movies', show: 'shows', game: 'games' };

export function deriveShowStatus(watchedCount, airedCount) {
  if (!watchedCount) return 'not_started';
  if (airedCount > 0 && watchedCount >= airedCount) return 'completed';
  return 'in_progress';
}

async function getItem(itemId) {
  const item = await one(
    'SELECT id, type, release_date, (release_date IS NULL OR release_date <= current_date) AS released FROM items WHERE id = $1',
    [itemId],
  );
  if (!item) throw notFound('Item not found.');
  return item;
}

/** Community averages + the viewer's own state for one item. */
export async function getTracking(itemId, userId) {
  const item = await getItem(itemId);
  const community = await one(
    `SELECT round(avg(rating))::int AS average, count(rating)::int AS count,
            count(*) FILTER (WHERE liked)::int AS likes
       FROM user_items WHERE item_id = $1`,
    [itemId],
  );
  community.released = item.released;

  if (item.type === 'show') {
    // Average 1–10 score per episode, for everyone.
    const rows = await many(
      `SELECT ue.episode_id, round(avg(ue.rating), 1)::float AS average, count(ue.rating)::int AS count
         FROM user_episodes ue JOIN episodes e ON e.id = ue.episode_id
        WHERE e.item_id = $1 AND ue.rating IS NOT NULL GROUP BY ue.episode_id`,
      [itemId],
    );
    community.episodeRatings = Object.fromEntries(rows.map((r) => [r.episode_id, { average: r.average, count: r.count }]));
  }
  if (!userId) return { community, me: null };

  const row = await one(
    'SELECT status, liked, rating, in_watchlist, favorite_at FROM user_items WHERE user_id = $1 AND item_id = $2',
    [userId, itemId],
  );
  const me = {
    status: row?.status ?? 'not_started',
    liked: row?.liked ?? false,
    rating: row?.rating ?? null,
    inWatchlist: row?.in_watchlist ?? false,
    favorite: Boolean(row?.favorite_at),
  };

  if (item.type === 'show') {
    const watched = await many(
      `SELECT e.id, e.season_number, e.episode_number, ue.rating FROM user_episodes ue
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
    me.episodeRatings = Object.fromEntries(watched.filter((e) => e.rating !== null).map((e) => [e.id, e.rating]));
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

/** Back to "not started": drop like, rating and favorite, and their feed entries. */
async function resetPersonal(db, userId, itemId) {
  const changed = await db.run(
    `UPDATE user_items SET liked = false, rating = NULL, favorite_at = NULL, updated_at = now()
      WHERE user_id = $1 AND item_id = $2 AND (liked OR rating IS NOT NULL OR favorite_at IS NOT NULL)`,
    [userId, itemId],
  );
  await removeActivity(db, { userId, itemId, kinds: STARTED_KINDS });
  return changed > 0;
}

export async function setStatus(userId, itemId, status) {
  const item = await getItem(itemId);
  if (item.type === 'show') throw badRequest("A show's status follows the episodes you've watched.");
  if (item.type === 'movie' && status === 'in_progress') throw badRequest('Movies are either watched or not watched.');

  const removed = await transaction(async (db) => {
    await ensureRow(db, userId, itemId);
    const before = await db.one('SELECT status FROM user_items WHERE user_id = $1 AND item_id = $2', [userId, itemId]);
    await db.run('UPDATE user_items SET status = $3, updated_at = now() WHERE user_id = $1 AND item_id = $2', [userId, itemId, status]);
    if (status === 'not_started') return resetPersonal(db, userId, itemId);
    if (before.status !== status) {
      const kind = item.type === 'movie' ? 'watched' : status === 'completed' ? 'completed' : 'started';
      await removeActivity(db, { userId, itemId, kinds: ['started', 'completed', 'watched'] });
      await logActivity(db, { userId, kind, itemId });
    }
    return false;
  });
  return { ...(await getTracking(itemId, userId)), removedLikeAndRating: removed };
}

/** Has the member started this title? (A show counts as started once an episode is watched.) */
async function requireStarted(userId, item, action) {
  const { started } = await one(
    item.type === 'show'
      ? `SELECT EXISTS (SELECT 1 FROM user_episodes ue JOIN episodes e ON e.id = ue.episode_id WHERE ue.user_id = $1 AND e.item_id = $2) AS started`
      : `SELECT EXISTS (SELECT 1 FROM user_items WHERE user_id = $1 AND item_id = $2 AND status <> 'not_started') AS started`,
    [userId, item.id],
  );
  if (!started) throw new HttpError(409, `Start it first, then you can ${action}.`, 'NOT_STARTED');
}

export async function setLiked(userId, itemId, liked) {
  const item = await getItem(itemId);
  if (liked) await requireStarted(userId, item, 'like it');
  await transaction(async (db) => {
    await ensureRow(db, userId, itemId);
    await db.run('UPDATE user_items SET liked = $3, updated_at = now() WHERE user_id = $1 AND item_id = $2', [userId, itemId, liked]);
    if (liked) await logActivity(db, { userId, kind: 'liked', itemId });
    else await removeActivity(db, { userId, itemId, kinds: ['liked'] });
  });
  return getTracking(itemId, userId);
}

export async function setRating(userId, itemId, rating) {
  const item = await getItem(itemId);
  if (rating !== null) {
    if (!item.released) throw new HttpError(409, "This isn't out yet. Rating opens on release day.", 'NOT_RELEASED');
    await requireStarted(userId, item, 'rate it');
  }
  await transaction(async (db) => {
    await ensureRow(db, userId, itemId);
    await db.run('UPDATE user_items SET rating = $3, updated_at = now() WHERE user_id = $1 AND item_id = $2', [userId, itemId, rating]);
    if (rating !== null) await logActivity(db, { userId, kind: 'rated', itemId, rating });
    else await removeActivity(db, { userId, itemId, kinds: ['rated'] });
  });
  return getTracking(itemId, userId);
}

export async function setFavorite(userId, itemId, favorite) {
  const item = await getItem(itemId);
  if (favorite) {
    await requireStarted(userId, item, 'make it a favorite');
    const { n } = await one(
      `SELECT count(*)::int AS n FROM user_items ui JOIN items i ON i.id = ui.item_id
        WHERE ui.user_id = $1 AND i.type = $2 AND ui.favorite_at IS NOT NULL AND ui.item_id <> $3`,
      [userId, item.type, itemId],
    );
    if (n >= MAX_FAVORITES_PER_TYPE) {
      throw new HttpError(409, `You can have up to ${MAX_FAVORITES_PER_TYPE} favorite ${TYPE_WORD[item.type]}. Remove one from your profile first.`, 'TOO_MANY_FAVORITES');
    }
  }
  await transaction(async (db) => {
    await ensureRow(db, userId, itemId);
    await db.run(
      `UPDATE user_items SET favorite_at = CASE WHEN $3 THEN coalesce(favorite_at, now()) END, updated_at = now()
        WHERE user_id = $1 AND item_id = $2`,
      [userId, itemId, favorite],
    );
    if (favorite) await logActivity(db, { userId, kind: 'favorited', itemId });
    else await removeActivity(db, { userId, itemId, kinds: ['favorited'] });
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

// ── Episodes ────────────────────────────────────────────────────────────
async function showCounts(db, userId, itemId) {
  return db.one(
    `SELECT (SELECT count(*)::int FROM user_episodes ue JOIN episodes e ON e.id = ue.episode_id
              WHERE ue.user_id = $1 AND e.item_id = $2) AS watched,
            (SELECT count(*)::int FROM episodes WHERE item_id = $2 AND ${AIRED}) AS aired`,
    [userId, itemId],
  );
}

/** After episodes change: keep the feed and the "not started" rule in step. */
async function afterEpisodesChanged(db, userId, itemId, before) {
  const after = await showCounts(db, userId, itemId);
  if (after.watched === 0) return resetPersonal(db, userId, itemId);
  const wasDone = deriveShowStatus(before.watched, before.aired) === 'completed';
  const isDone = deriveShowStatus(after.watched, after.aired) === 'completed';
  if (after.watched > before.watched) await logEpisodes(db, { userId, itemId, count: after.watched - before.watched });
  if (isDone && !wasDone) await logActivity(db, { userId, kind: 'completed', itemId });
  if (!isDone && wasDone) await removeActivity(db, { userId, itemId, kinds: ['completed'] });
  return false;
}

export async function setEpisodeWatched(userId, episodeId, watched) {
  const episode = await one(`SELECT id, item_id, ${AIRED} AS aired FROM episodes WHERE id = $1`, [episodeId]);
  if (!episode) throw notFound('Episode not found.');
  if (watched && !episode.aired) throw badRequest("That episode hasn't aired yet.");

  const removed = await transaction(async (db) => {
    const before = await showCounts(db, userId, episode.item_id);
    if (watched) {
      await db.run('INSERT INTO user_episodes (user_id, episode_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, episodeId]);
    } else {
      await db.run('DELETE FROM user_episodes WHERE user_id = $1 AND episode_id = $2', [userId, episodeId]);
    }
    return afterEpisodesChanged(db, userId, episode.item_id, before);
  });
  return { itemId: episode.item_id, ...(await getTracking(episode.item_id, userId)), removedLikeAndRating: removed };
}

/** Mark every aired episode of a show (or one season of it) watched, or unmark them. */
export async function setAllEpisodesWatched(userId, itemId, watched, season = null) {
  const item = await getItem(itemId);
  if (item.type !== 'show') throw badRequest('Only shows have episodes.');
  const removed = await transaction(async (db) => {
    const before = await showCounts(db, userId, itemId);
    if (watched) {
      await db.run(
        `INSERT INTO user_episodes (user_id, episode_id)
         SELECT $1, id FROM episodes WHERE item_id = $2 AND ${AIRED} AND ($3::int IS NULL OR season_number = $3)
         ON CONFLICT DO NOTHING`,
        [userId, itemId, season],
      );
    } else {
      await db.run(
        `DELETE FROM user_episodes WHERE user_id = $1
            AND episode_id IN (SELECT id FROM episodes WHERE item_id = $2 AND ($3::int IS NULL OR season_number = $3))`,
        [userId, itemId, season],
      );
    }
    return afterEpisodesChanged(db, userId, itemId, before);
  });
  return { ...(await getTracking(itemId, userId)), removedLikeAndRating: removed };
}

/** Rate a watched episode 1–10 (null clears it). */
export async function setEpisodeRating(userId, episodeId, rating) {
  const episode = await one('SELECT id, item_id FROM episodes WHERE id = $1', [episodeId]);
  if (!episode) throw notFound('Episode not found.');
  const updated = await transaction((db) =>
    db.run('UPDATE user_episodes SET rating = $3 WHERE user_id = $1 AND episode_id = $2', [userId, episodeId, rating]),
  );
  if (!updated) throw new HttpError(409, 'Mark the episode as watched first, then you can rate it.', 'NOT_WATCHED');
  return { itemId: episode.item_id, ...(await getTracking(episode.item_id, userId)) };
}
