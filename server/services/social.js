// Profiles, follows, reviews and the activity feed.
import { many, one, run, transaction } from '../db.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { logActivity, removeActivity } from './activity.js';
import { listCards } from './catalog.js';
import { getTracking } from './tracking.js';

const userJson = (u) => ({ id: u.id, username: u.username, role: u.role });

/** viewer: { id, role } or null. Suspended members are "not found" for everyone but admins. */
export async function findUser(username, viewer = null) {
  const user = await one('SELECT id, username, role, created_at, suspended_at, profile_private FROM users WHERE lower(username) = lower($1)', [String(username)]);
  if (!user || (user.suspended_at && viewer?.role !== 'admin')) throw notFound('User not found.');
  return user;
}

/** A private profile shows its lists only to its owner (and admins). */
const canSeeLists = (user, viewer) => !user.profile_private || viewer?.id === user.id || viewer?.role === 'admin';

// ── Profiles ────────────────────────────────────────────────────────────
export async function getProfile(username, viewer = null) {
  const viewerId = viewer?.id ?? null;
  const user = await findUser(username, viewer);
  if (!canSeeLists(user, viewer)) {
    return {
      user: { ...userJson(user), joined: user.created_at.toISOString() },
      isMe: false,
      private: true,
      viewerFollows: Boolean(viewerId && (await one('SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2', [viewerId, user.id]))),
      viewerBlocks: Boolean(viewerId && (await one('SELECT 1 FROM blocks WHERE blocker_id = $1 AND blocked_id = $2', [viewerId, user.id]))),
    };
  }
  // The totals, the shows and the favorites don't depend on each other: ask for them together.
  const [s, shows, favoriteCards] = await Promise.all([
    one(
      `SELECT
         (SELECT count(*) FROM user_items ui JOIN items i ON i.id = ui.item_id
           WHERE ui.user_id = $1 AND i.type = 'movie' AND ui.status = 'completed') AS movies_watched,
         (SELECT coalesce(sum(i.runtime_minutes), 0) FROM user_items ui JOIN items i ON i.id = ui.item_id
           WHERE ui.user_id = $1 AND i.type = 'movie' AND ui.status = 'completed') AS movie_minutes,
         (SELECT count(*) FROM user_episodes WHERE user_id = $1) AS episodes_watched,
         (SELECT coalesce(sum(coalesce(e.runtime_minutes, i.runtime_minutes, 0)), 0) FROM user_episodes ue
            JOIN episodes e ON e.id = ue.episode_id JOIN items i ON i.id = e.item_id WHERE ue.user_id = $1) AS show_minutes,
         (SELECT count(*) FROM user_items ui JOIN items i ON i.id = ui.item_id
           WHERE ui.user_id = $1 AND i.type = 'game' AND ui.status = 'completed') AS games_completed,
         (SELECT count(*) FROM user_items ui JOIN items i ON i.id = ui.item_id
           WHERE ui.user_id = $1 AND i.type = 'game' AND ui.status = 'in_progress') AS games_playing,
         (SELECT coalesce(sum(i.runtime_minutes), 0) FROM user_items ui JOIN items i ON i.id = ui.item_id
           WHERE ui.user_id = $1 AND i.type = 'game' AND ui.status = 'completed') AS game_minutes,
         (SELECT count(*) FROM user_items WHERE user_id = $1 AND rating IS NOT NULL) AS ratings,
         (SELECT count(*) FROM user_items WHERE user_id = $1 AND liked) AS likes,
         (SELECT count(*) FROM reviews WHERE user_id = $1) AS reviews,
         (SELECT count(*) FROM follows f JOIN users fu ON fu.id = f.follower_id WHERE f.followee_id = $1 AND fu.suspended_at IS NULL) AS followers,
         (SELECT count(*) FROM follows f JOIN users fu ON fu.id = f.followee_id WHERE f.follower_id = $1 AND fu.suspended_at IS NULL) AS following,
         EXISTS (SELECT 1 FROM follows WHERE follower_id = $2::int AND followee_id = $1) AS viewer_follows,
         EXISTS (SELECT 1 FROM blocks WHERE blocker_id = $2::int AND blocked_id = $1) AS viewer_blocks`,
      [user.id, viewerId],
    ),
    showCounts(user.id),
    listCards({ userId: user.id, where: 'ui.favorite_at IS NOT NULL', orderBy: 'ui.favorite_at', limit: 30 }),
  ]);
  const favorites = { movie: [], show: [], game: [] };
  for (const card of favoriteCards) favorites[card.type].push(card);

  const isMe = viewerId === user.id;
  return {
    user: { ...userJson(user), joined: user.created_at.toISOString() },
    isMe,
    private: false,
    profilePrivate: user.profile_private, // so the owner sees "only you can see this"
    suspended: viewer?.role === 'admin' ? Boolean(user.suspended_at) : undefined,
    viewerFollows: s.viewer_follows,
    viewerBlocks: s.viewer_blocks,
    stats: {
      moviesWatched: s.movies_watched,
      episodesWatched: s.episodes_watched,
      showsStarted: shows.started,
      showsFinished: shows.finished,
      gamesCompleted: s.games_completed,
      gamesPlaying: s.games_playing,
      ratings: s.ratings,
      likes: s.likes,
      reviews: s.reviews,
      followers: s.followers,
      following: s.following,
      minutes: {
        movie: Number(s.movie_minutes),
        show: Number(s.show_minutes),
        game: Number(s.game_minutes),
        total: Number(s.movie_minutes) + Number(s.show_minutes) + Number(s.game_minutes),
      },
    },
    favorites,
  };
}

/**
 * Shows a member started, and how many of those are finished (every aired episode watched).
 * Counted in the database, so a member with hundreds of shows gets the right number.
 */
async function showCounts(userId) {
  return one(
    `SELECT count(*)::int AS started,
            count(*) FILTER (WHERE a.aired > 0 AND w.watched >= a.aired)::int AS finished
       FROM (SELECT e.item_id, count(*) AS watched FROM user_episodes ue JOIN episodes e ON e.id = ue.episode_id
              WHERE ue.user_id = $1 GROUP BY e.item_id) w
       JOIN items i ON i.id = w.item_id AND i.type = 'show' AND i.hidden_at IS NULL
       CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE air_date IS NULL OR air_date <= current_date) AS aired
                             FROM episodes WHERE item_id = w.item_id) a`,
    [userId],
  );
}

function listShowCards(userId) {
  return listCards({
    userId,
    where: `i.type = 'show' AND EXISTS (SELECT 1 FROM user_episodes ue JOIN episodes e ON e.id = ue.episode_id
                                         WHERE ue.user_id = $1 AND e.item_id = i.id)`,
    orderBy: 'ui.updated_at DESC NULLS LAST, i.title',
    limit: 200,
  });
}

/** One tab of a profile. Cards carry the *profile owner's* status and rating in `me`. */
export async function getProfileList(username, tab, viewer = null) {
  const viewerId = viewer?.id ?? null;
  const user = await findUser(username, viewer);
  if (!canSeeLists(user, viewer)) throw new HttpError(403, `${user.username} keeps their profile private.`, 'PRIVATE_PROFILE');
  const cards = (where, orderBy = 'ui.updated_at DESC NULLS LAST, i.title') => listCards({ userId: user.id, where, orderBy, limit: 200 });
  switch (tab) {
    case 'movies':
      return { items: await cards(`i.type = 'movie' AND ui.status = 'completed'`) };
    case 'shows':
      return { items: await listShowCards(user.id) };
    case 'games':
      return { items: await cards(`i.type = 'game' AND ui.status IN ('in_progress', 'completed')`) };
    case 'ratings':
      return { items: await cards('ui.rating IS NOT NULL', 'ui.rating DESC, i.title') };
    case 'likes':
      return { items: await cards('ui.liked') };
    case 'reviews':
      return { reviews: await listReviews({ userId: user.id, viewerId }) };
    case 'followers':
    case 'following': {
      // Suspended members are left out: their profiles can't be opened.
      const users = await many(
        tab === 'followers'
          ? `SELECT u.id, u.username, u.role FROM follows f JOIN users u ON u.id = f.follower_id WHERE f.followee_id = $1 AND u.suspended_at IS NULL ORDER BY f.created_at DESC`
          : `SELECT u.id, u.username, u.role FROM follows f JOIN users u ON u.id = f.followee_id WHERE f.follower_id = $1 AND u.suspended_at IS NULL ORDER BY f.created_at DESC`,
        [user.id],
      );
      return { users: users.map(userJson) };
    }
    case 'watchlist':
      if (viewerId !== user.id) throw new HttpError(403, 'Watchlists are private.', 'FORBIDDEN');
      return { items: await cards('ui.in_watchlist', 'ui.watchlist_added_at DESC') };
    default:
      throw badRequest('Unknown tab.');
  }
}

// ── Follows ─────────────────────────────────────────────────────────────
export async function setFollowing(followerId, username, following) {
  const target = await findUser(username);
  if (target.id === followerId) throw badRequest("You can't follow yourself.");
  if (following) {
    const blocked = await one('SELECT 1 AS x FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)', [followerId, target.id]);
    if (blocked) throw new HttpError(409, "You can't follow this member.", 'BLOCKED');
    await run('INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [followerId, target.id]);
  } else {
    await run('DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2', [followerId, target.id]);
  }
  const { followers } = await one('SELECT count(*)::int AS followers FROM follows WHERE followee_id = $1', [target.id]);
  return { following, followers };
}

// ── Reviews ─────────────────────────────────────────────────────────────
export async function listReviews({ itemId = null, userId = null, viewerId = null, limit = 50 }) {
  const rows = await many(
    `SELECT r.id, r.body, r.created_at, r.updated_at, r.item_id, u.id AS user_id, u.username, u.role, ui.rating
       FROM reviews r JOIN users u ON u.id = r.user_id
       LEFT JOIN user_items ui ON ui.user_id = r.user_id AND ui.item_id = r.item_id
      WHERE ($1::int IS NULL OR r.item_id = $1) AND ($2::int IS NULL OR r.user_id = $2)
        AND u.suspended_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM items hi WHERE hi.id = r.item_id AND hi.hidden_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = $3::int AND b.blocked_id = r.user_id)
      ORDER BY (r.user_id = $3::int) DESC, r.updated_at DESC
      LIMIT $4`,
    [itemId, userId, viewerId, limit],
  );
  const itemCards = userId
    ? new Map((await listCards({ userId: viewerId, where: 'i.id = ANY($2::int[])', params: [rows.map((r) => r.item_id)], limit: 200 })).map((c) => [c.id, c]))
    : null;
  return rows.map((r) => ({
    id: r.id,
    body: r.body,
    rating: r.rating,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    edited: r.updated_at - r.created_at > 60_000,
    mine: viewerId === r.user_id,
    user: { id: r.user_id, username: r.username, role: r.role },
    item: itemCards?.get(r.item_id),
  }));
}

export async function saveReview(userId, itemId, body) {
  const { me, community } = await getTracking(itemId, userId);
  if (!community.released) throw new HttpError(409, "This isn't out yet. Reviews open on release day.", 'NOT_RELEASED');
  if (!me.started) throw new HttpError(409, 'Start it first, then you can review it.', 'NOT_STARTED');
  await transaction(async (db) => {
    const review = await db.one(
      `INSERT INTO reviews (user_id, item_id, body) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, item_id) DO UPDATE SET body = EXCLUDED.body, updated_at = now()
       RETURNING id`,
      [userId, itemId, body],
    );
    await logActivity(db, { userId, kind: 'reviewed', itemId, reviewId: review.id, rating: me.rating });
  });
  return listReviews({ itemId, viewerId: userId });
}

export async function deleteReview(userId, itemId) {
  await transaction(async (db) => {
    await db.run('DELETE FROM reviews WHERE user_id = $1 AND item_id = $2', [userId, itemId]);
    await removeActivity(db, { userId, itemId, kinds: ['reviewed'] });
  });
  return listReviews({ itemId, viewerId: userId });
}

// ── Feed ────────────────────────────────────────────────────────────────
/** What the people you follow (and you) did lately, newest first. */
export async function getFeed(viewerId, { before = null, limit = 20 } = {}) {
  const rows = await many(
    `SELECT a.id, a.kind, a.item_id, a.rating, a.episode_count, a.created_at, u.id AS user_id, u.username, u.role, r.body AS review
       FROM activities a JOIN users u ON u.id = a.user_id
       LEFT JOIN reviews r ON r.id = a.review_id
      WHERE (a.user_id = $1 OR a.user_id IN (SELECT followee_id FROM follows WHERE follower_id = $1))
        AND ($2::int IS NULL OR a.id < $2)
        AND u.suspended_at IS NULL
        AND (a.user_id = $1 OR NOT u.profile_private)
        AND NOT EXISTS (SELECT 1 FROM items hi WHERE hi.id = a.item_id AND hi.hidden_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = $1 AND b.blocked_id = a.user_id)
      ORDER BY a.id DESC
      LIMIT $3`,
    [viewerId, before, limit],
  );
  const cards = rows.length
    ? new Map((await listCards({ userId: viewerId, where: 'i.id = ANY($2::int[])', params: [rows.map((r) => r.item_id)], limit: 200 })).map((c) => [c.id, c]))
    : new Map();
  const { following } = await one('SELECT count(*)::int AS following FROM follows WHERE follower_id = $1', [viewerId]);
  return {
    following,
    entries: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      rating: r.rating,
      episodeCount: r.episode_count,
      review: r.review,
      createdAt: r.created_at,
      mine: r.user_id === viewerId,
      user: { id: r.user_id, username: r.username, role: r.role },
      item: cards.get(r.item_id),
    })),
    nextBefore: rows.length === limit ? rows.at(-1).id : null,
  };
}

/** People to follow: the most active members you don't follow yet. */
export async function suggestedUsers(viewerId, limit = 6) {
  const rows = await many(
    `SELECT u.id, u.username, u.role, count(a.id)::int AS activity
       FROM users u LEFT JOIN activities a ON a.user_id = u.id AND a.created_at > now() - interval '60 days'
      WHERE u.id <> $1 AND u.id NOT IN (SELECT followee_id FROM follows WHERE follower_id = $1)
        AND u.suspended_at IS NULL AND NOT u.profile_private
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = $1))
      GROUP BY u.id ORDER BY activity DESC, u.created_at DESC LIMIT $2`,
    [viewerId, limit],
  );
  return rows.map((r) => ({ ...userJson(r), activity: r.activity }));
}
