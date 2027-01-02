// Public reads for the social side: search, profiles, reviews, franchises,
// page shelves. Writes that need a session are guarded one by one.
import { Router } from 'express';
import { rateLimit } from '../lib/rate-limit.js';
import { requireUser } from '../auth.js';
import { badRequest } from '../lib/errors.js';
import { boolean, idParam, text } from '../lib/validate.js';
import { getFranchise, listFranchises } from '../services/franchises.js';
import { search } from '../services/search.js';
import { getPageShelves } from '../services/shelves.js';
import * as moderation from '../services/moderation.js';
import * as social from '../services/social.js';

export const socialRoutes = Router();
const viewer = (req) => req.user?.id ?? null;
const username = (value) => text(value, 'Username', { required: true, max: 40 });

socialRoutes.get('/search', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 8, 1), 40);
  res.json(await search(text(req.query.q, 'Search', { max: 100 }) ?? '', viewer(req), { limit, allFranchises: req.user?.role === 'admin' }));
});

socialRoutes.get('/shelves/:page', async (req, res) => {
  res.json({ shelves: await getPageShelves(req.params.page, viewer(req)) });
});

socialRoutes.get('/franchises', async (req, res) => {
  res.json({ franchises: await listFranchises({ all: req.user?.role === 'admin' }) });
});

socialRoutes.get('/franchises/:id', async (req, res) => {
  res.json(await getFranchise(idParam(req.params.id, 'Franchise'), viewer(req), { all: req.user?.role === 'admin' }));
});

socialRoutes.get('/items/:id/reviews', async (req, res) => {
  res.json({ reviews: await social.listReviews({ itemId: idParam(req.params.id), viewerId: viewer(req) }) });
});

socialRoutes.get('/users/:username', async (req, res) => {
  res.json(await social.getProfile(username(req.params.username), req.user ?? null));
});

socialRoutes.get('/users/:username/:tab', async (req, res) => {
  res.json(await social.getProfileList(username(req.params.username), req.params.tab, req.user ?? null));
});

socialRoutes.put('/users/:username/follow', requireUser, async (req, res) => {
  res.json(await social.setFollowing(req.user.id, username(req.params.username), boolean(req.body.following, 'Following')));
});

socialRoutes.put('/users/:username/block', requireUser, async (req, res) => {
  res.json(await moderation.setBlocked(req.user.id, username(req.params.username), boolean(req.body.blocked, 'Blocked')));
});

const reportLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 30, key: (req) => `u${req.user?.id}`, message: 'Too many reports in a short time. Please wait a little.' });

socialRoutes.get('/report-reasons', (req, res) => {
  res.json({ reasons: Object.entries(moderation.REPORT_REASONS).map(([id, label]) => ({ id, label })) });
});

socialRoutes.post('/reviews/:id/report', requireUser, reportLimiter, async (req, res) => {
  await moderation.reportReview(req.user.id, idParam(req.params.id, 'Review'), { reason: req.body.reason, note: req.body.note });
  res.status(201).json({ ok: true });
});

// Used by the review form: 2–4000 characters.
export function reviewBody(value) {
  const body = typeof value === 'string' ? value.trim() : '';
  if (body.length < 2) throw badRequest('Write a few words first.');
  if (body.length > 4000) throw badRequest('Reviews can be up to 4000 characters.');
  return body;
}
