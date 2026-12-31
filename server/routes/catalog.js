// Public catalog: home shelves, browse grids, item pages, person pages.
import { Router } from 'express';
import { ITEM_TYPES } from '../lib/constants.js';
import { idParam, oneOf } from '../lib/validate.js';
import { SORTS, countCards, getItemDetail, getPerson, listCards } from '../services/catalog.js';
import { WHENS, combine, hasAllTags, parseTagIds, releaseWindow } from '../services/filters.js';
import { listGenres } from '../services/genres.js';
import { badgeSettings } from '../services/settings.js';
import { getTracking } from '../services/tracking.js';
import { franchisesOfItem } from '../services/franchises.js';
import { itemTags, listTags } from '../services/shelves.js';
import { enrichCreditsOf } from '../services/people.js';

export const catalogRoutes = Router();

catalogRoutes.get('/home', async (req, res) => {
  const userId = req.user?.id ?? null;
  const shelf = (type) => listCards({ userId, where: 'i.type = $2', params: [type], sort: 'release', limit: 18 });
  const [movie, show, game] = await Promise.all(ITEM_TYPES.map(shelf));
  res.json({ shelves: { movie, show, game } });
});

// The full grid of one type. Filters combine: ?tags=3,8 (must have all) & ?when=new|soon.
catalogRoutes.get('/items', async (req, res) => {
  const type = oneOf(req.query.type, 'Type', ITEM_TYPES);
  const sort = SORTS[req.query.sort] ? req.query.sort : 'release';
  const limit = Math.min(Number(req.query.limit) || 48, 96);
  const offset = Number(req.query.offset) || 0;
  const tagIds = parseTagIds(req.query.tags);
  const when = WHENS.includes(req.query.when) ? req.query.when : null;
  const badges = await badgeSettings();
  const filter = combine(3, (n) => hasAllTags(tagIds, n), (n) => releaseWindow(when, badges, n));
  const where = `i.type = $2 AND ${filter.where}`;
  const params = [type, ...filter.params];
  const [items, total] = await Promise.all([
    listCards({ userId: req.user?.id ?? null, where, params, sort, limit, offset }),
    countCards({ where, params }),
  ]);
  res.json({ items, total });
});

/** Every tag with its count (public: tags show on item pages and in filters). */
catalogRoutes.get('/tags', async (req, res) => {
  res.json({ tags: await listTags() });
});

/** Genres with titles (of one type, if given), most used first — for filter chips. */
catalogRoutes.get('/genres', async (req, res) => {
  const type = req.query.type ? oneOf(req.query.type, 'Type', ITEM_TYPES) : null;
  res.json({ genres: await listGenres(type) });
});

catalogRoutes.get('/items/:id', async (req, res) => {
  const itemId = idParam(req.params.id);
  // A hidden title is "not found" for everyone but admins.
  const detail = await getItemDetail(itemId, { includeHidden: req.user?.role === 'admin' });
  const [tracking, franchises, tags] = await Promise.all([getTracking(itemId, req.user?.id ?? null), franchisesOfItem(itemId), itemTags(itemId)]);
  res.json({ ...detail, ...tracking, franchises, tags });
  // Fetch the cast's awards and nationality now, so their pages open complete.
  enrichCreditsOf(itemId).catch((error) => console.error(`Could not queue people of item #${itemId}: ${error.message}`));
});

catalogRoutes.get('/people/:id', async (req, res) => {
  res.json(await getPerson(idParam(req.params.id, 'Person'), req.user?.id ?? null));
});
