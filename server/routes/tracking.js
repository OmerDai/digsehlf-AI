// The logged-in user's own data. Every route here requires a session, and
// always uses req.user.id (mounted at /api/me) — users can only ever change their own data.
import { Router } from 'express';
import { requireUser } from '../auth.js';
import { STATUSES } from '../lib/constants.js';
import { boolean, idParam, integer, oneOf } from '../lib/validate.js';
import { one } from '../db.js';
import { listCards } from '../services/catalog.js';
import * as tracking from '../services/tracking.js';
import * as social from '../services/social.js';
import * as support from '../services/support.js';
import * as memberImport from '../services/member-import.js';
import { reviewBody } from './social.js';
import { HttpError } from '../lib/errors.js';
import { emailEnabled } from '../services/mailer.js';
import { rateLimit } from '../lib/rate-limit.js';

// Anti-spam: counted per member (not per IP), so new networks don't reset it.
const reviewLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 20, key: (req) => `u${req.user?.id}`, message: "You've saved a lot of reviews in the last hour. Take a break and try again later." });
const messageLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 20, key: (req) => `u${req.user?.id}`, message: "You've sent a lot of messages in the last hour. Please wait a little." });

/** Writing for others to read needs a confirmed email, so throwaway accounts can't spam. */
function requireConfirmedEmail(req, res, next) {
  // Only while email works: with email off, nobody could confirm (the per-member limit still applies).
  if (emailEnabled() && !req.user.emailVerified && req.user.role !== 'admin') {
    throw new HttpError(403, 'Please confirm your email first: click the link we sent you (Settings can send it again).', 'EMAIL_NOT_CONFIRMED');
  }
  next();
}

export const trackingRoutes = Router();
trackingRoutes.use(requireUser);

trackingRoutes.put('/items/:id/status', async (req, res) => {
  const status = oneOf(req.body.status, 'Status', STATUSES);
  res.json(await tracking.setStatus(req.user.id, idParam(req.params.id), status));
});

trackingRoutes.put('/items/:id/like', async (req, res) => {
  res.json(await tracking.setLiked(req.user.id, idParam(req.params.id), boolean(req.body.liked, 'Liked')));
});

trackingRoutes.put('/items/:id/rating', async (req, res) => {
  const rating = integer(req.body.rating, 'Rating', { required: true, min: 0, max: 100 });
  res.json(await tracking.setRating(req.user.id, idParam(req.params.id), rating));
});

trackingRoutes.delete('/items/:id/rating', async (req, res) => {
  res.json(await tracking.setRating(req.user.id, idParam(req.params.id), null));
});

trackingRoutes.put('/items/:id/favorite', async (req, res) => {
  res.json(await tracking.setFavorite(req.user.id, idParam(req.params.id), boolean(req.body.favorite, 'Favorite')));
});

trackingRoutes.put('/episodes/:id/rating', async (req, res) => {
  const rating = integer(req.body.rating, 'Episode rating', { min: 1, max: 10 });
  res.json(await tracking.setEpisodeRating(req.user.id, idParam(req.params.id, 'Episode'), rating));
});

trackingRoutes.put('/items/:id/watchlist', async (req, res) => {
  res.json(await tracking.setWatchlist(req.user.id, idParam(req.params.id), boolean(req.body.inWatchlist, 'In watchlist')));
});

trackingRoutes.put('/episodes/:id/watched', async (req, res) => {
  res.json(await tracking.setEpisodeWatched(req.user.id, idParam(req.params.id, 'Episode'), boolean(req.body.watched, 'Watched')));
});

trackingRoutes.put('/items/:id/episodes', async (req, res) => {
  const watched = boolean(req.body.watched, 'Watched');
  const season = integer(req.body.season, 'Season', { min: 1, max: 1000 });
  res.json(await tracking.setAllEpisodesWatched(req.user.id, idParam(req.params.id), watched, season));
});

// The private watchlist, plus "Up next": every show the user has started but not finished.
trackingRoutes.get('/watchlist', async (req, res) => {
  const userId = req.user.id;
  const [items, startedShows] = await Promise.all([
    listCards({ userId, where: 'ui.in_watchlist', sort: 'added', limit: 200 }),
    listCards({
      userId,
      where: `i.type = 'show' AND EXISTS (SELECT 1 FROM user_episodes ue JOIN episodes e ON e.id = ue.episode_id
                                           WHERE ue.user_id = $1 AND e.item_id = i.id)`,
      sort: 'added',
      limit: 50,
    }),
  ]);
  const upNext = startedShows
    .filter((s) => s.me.status === 'in_progress')
    .sort((a, b) => (a.me.nextEpisode ? 0 : 1) - (b.me.nextEpisode ? 0 : 1));
  res.json({ items, upNext });
});

// A small profile summary with a few totals.
trackingRoutes.get('/profile', async (req, res) => {
  const userId = req.user.id;
  const stats = await one(
    `SELECT u.username, u.role, u.created_at AS joined,
       (SELECT count(*) FROM user_items ui JOIN items i ON i.id = ui.item_id
         WHERE ui.user_id = $1 AND i.type = 'movie' AND ui.status = 'completed') AS movies_watched,
       (SELECT count(*) FROM user_items ui JOIN items i ON i.id = ui.item_id
         WHERE ui.user_id = $1 AND i.type = 'game' AND ui.status = 'completed') AS games_completed,
       (SELECT count(*) FROM user_episodes WHERE user_id = $1) AS episodes_watched,
       (SELECT count(*) FROM user_items WHERE user_id = $1 AND rating IS NOT NULL) AS ratings,
       (SELECT count(*) FROM user_items WHERE user_id = $1 AND liked) AS likes,
       (SELECT coalesce(sum(i.runtime_minutes), 0) FROM user_items ui JOIN items i ON i.id = ui.item_id
         WHERE ui.user_id = $1 AND i.type = 'movie' AND ui.status = 'completed')
       + (SELECT coalesce(sum(coalesce(e.runtime_minutes, i.runtime_minutes, 0)), 0) FROM user_episodes ue
           JOIN episodes e ON e.id = ue.episode_id JOIN items i ON i.id = e.item_id WHERE ue.user_id = $1) AS minutes_watched
     FROM users u WHERE u.id = $1`,
    [userId],
  );
  res.json({
    username: stats.username,
    role: stats.role,
    joined: stats.joined.toISOString(),
    moviesWatched: stats.movies_watched,
    gamesCompleted: stats.games_completed,
    episodesWatched: stats.episodes_watched,
    ratings: stats.ratings,
    likes: stats.likes,
    minutesWatched: Number(stats.minutes_watched),
  });
});

// ── Reviews ─────────────────────────────────────────────────────────────
trackingRoutes.put('/items/:id/review', requireConfirmedEmail, reviewLimiter, async (req, res) => {
  res.json({ reviews: await social.saveReview(req.user.id, idParam(req.params.id), reviewBody(req.body.body)) });
});

trackingRoutes.delete('/items/:id/review', async (req, res) => {
  res.json({ reviews: await social.deleteReview(req.user.id, idParam(req.params.id)) });
});

// ── Feed ────────────────────────────────────────────────────────────────
// ── Import history from another site (see services/member-import.js) ──
trackingRoutes.get('/import', async (req, res) => {
  res.json({ import: await memberImport.currentImport(req.user.id) });
});

trackingRoutes.post('/import', async (req, res) => {
  res.status(201).json({ import: await memberImport.startImport(req.user.id, req.body) });
});

trackingRoutes.post('/import/:id/apply', async (req, res) => {
  res.json({ import: await memberImport.applyImport(req.user.id, idParam(req.params.id, 'Import'), req.body) });
});

trackingRoutes.delete('/import', async (req, res) => {
  await memberImport.discardImport(req.user.id);
  res.json({ ok: true });
});

trackingRoutes.get('/feed', async (req, res) => {
  const before = req.query.before ? idParam(req.query.before, 'Cursor') : null;
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
  res.json(await social.getFeed(req.user.id, { before, limit }));
});

trackingRoutes.get('/suggestions', async (req, res) => {
  res.json({ users: await social.suggestedUsers(req.user.id) });
});

// ── Support messages to the team ────────────────────────────────────────
trackingRoutes.get('/badges', async (req, res) => {
  res.json(await support.unreadCounts(req.user));
});

trackingRoutes.get('/support', async (req, res) => {
  res.json({ threads: await support.listThreads({ userId: req.user.id }) });
});

trackingRoutes.post('/support', messageLimiter, async (req, res) => {
  const threadId = await support.createThread(req.user, req.body);
  res.status(201).json(await support.getThread(threadId, { ...req.user, role: 'user' }));
});

trackingRoutes.get('/support/:id', async (req, res) => {
  res.json(await support.getThread(idParam(req.params.id, 'Conversation'), { ...req.user, role: 'user' }));
});

trackingRoutes.post('/support/:id/messages', messageLimiter, async (req, res) => {
  res.json(await support.addMessage(idParam(req.params.id, 'Conversation'), { ...req.user, role: 'user' }, req.body.body));
});
