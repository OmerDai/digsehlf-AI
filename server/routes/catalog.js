// Public catalog: home shelves, browse grids, item pages, person pages.
import { Router } from 'express';
import { ITEM_TYPES } from '../lib/constants.js';
import { idParam, oneOf } from '../lib/validate.js';
import { SORTS, countItems, getItemDetail, getPerson, listCards } from '../services/catalog.js';
import { getTracking } from '../services/tracking.js';
import { franchisesOfItem } from '../services/franchises.js';
import { itemTags } from '../services/shelves.js';
import { enrichCreditsOf } from '../services/people.js';

export const catalogRoutes = Router();

catalogRoutes.get('/home', async (req, res) => {
  const userId = req.user?.id ?? null;
  const shelf = (type) => listCards({ userId, where: 'i.type = $2', params: [type], sort: 'release', limit: 18 });
  const [movie, show, game] = await Promise.all(ITEM_TYPES.map(shelf));
  res.json({ shelves: { movie, show, game } });
});

catalogRoutes.get('/items', async (req, res) => {
  const type = oneOf(req.query.type, 'Type', ITEM_TYPES);
  const sort = SORTS[req.query.sort] ? req.query.sort : 'release';
  const limit = Math.min(Number(req.query.limit) || 48, 96);
  const offset = Number(req.query.offset) || 0;
  const [items, total] = await Promise.all([
    listCards({ userId: req.user?.id ?? null, where: 'i.type = $2', params: [type], sort, limit, offset }),
    countItems(type),
  ]);
  res.json({ items, total });
});

catalogRoutes.get('/items/:id', async (req, res) => {
  const itemId = idParam(req.params.id);
  const detail = await getItemDetail(itemId);
  const [tracking, franchises, tags] = await Promise.all([getTracking(itemId, req.user?.id ?? null), franchisesOfItem(itemId), itemTags(itemId)]);
  res.json({ ...detail, ...tracking, franchises, tags });
  // Fetch the cast's awards and nationality now, so their pages open complete.
  enrichCreditsOf(itemId).catch((error) => console.error(`Could not queue people of item #${itemId}: ${error.message}`));
});

catalogRoutes.get('/people/:id', async (req, res) => {
  res.json(await getPerson(idParam(req.params.id, 'Person'), req.user?.id ?? null));
});
