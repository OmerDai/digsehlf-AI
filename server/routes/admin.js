// Admin-only catalog management (mounted at /api/admin).
import { Router } from 'express';
import { requireAdmin } from '../auth.js';
import { many, one, run } from '../db.js';
import { CREW_ROLES, ITEM_TYPES } from '../lib/constants.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { date, idParam, integer, oneOf, text, url } from '../lib/validate.js';
import { getItemDetail, listCards } from '../services/catalog.js';
import { lastAutoRefresh, refreshStaleItems } from '../services/auto-refresh.js';
import { MAX_COUNT, availableLists, cancelJob, getJob, startJob } from '../services/bulk-import.js';
import { importItem, refreshItem, searchSource, sourceFor, sourceStatus } from '../services/importer.js';

export const adminRoutes = Router();
adminRoutes.use(requireAdmin);

// ── Dashboard ───────────────────────────────────────────────────────────
adminRoutes.get('/overview', async (req, res) => {
  const counts = await one(`SELECT
      (SELECT count(*) FROM items WHERE type = 'movie') AS movies,
      (SELECT count(*) FROM items WHERE type = 'show') AS shows,
      (SELECT count(*) FROM items WHERE type = 'game') AS games,
      (SELECT count(*) FROM people) AS people,
      (SELECT count(*) FROM users) AS users`);
  res.json({ counts, sources: sourceStatus(), crewRoles: CREW_ROLES, lastAutoRefresh: await lastAutoRefresh() });
});

adminRoutes.post('/auto-refresh', async (req, res) => {
  res.json(await refreshStaleItems());
});

// ── Import from TMDB / IGDB ─────────────────────────────────────────────
adminRoutes.get('/source-search', async (req, res) => {
  const type = oneOf(req.query.type, 'Type', ITEM_TYPES);
  const q = text(req.query.q, 'Search', { required: true, max: 200 });
  res.json({ source: sourceFor(type), results: await searchSource(type, q) });
});

adminRoutes.post('/import', async (req, res) => {
  const type = oneOf(req.body.type, 'Type', ITEM_TYPES);
  const sourceId = text(String(req.body.sourceId ?? ''), 'Source id', { required: true, max: 40 });
  if (!/^\d+$/.test(sourceId)) throw badRequest('Source id must be a number.');
  res.status(201).json(await importItem(type, sourceId));
});

// ── Bulk import (a whole list at once, in the background) ───────────────
adminRoutes.get('/bulk-import', (req, res) => {
  res.json({ job: getJob(), lists: availableLists(), maxCount: MAX_COUNT, sources: sourceStatus() });
});

adminRoutes.post('/bulk-import', (req, res) => {
  const type = oneOf(req.body.type, 'Type', ITEM_TYPES);
  const list = text(req.body.list, 'List', { required: true, max: 40 });
  const count = integer(req.body.count, 'How many', { required: true, min: 1, max: MAX_COUNT });
  res.status(202).json({ job: startJob({ type, list, count }) });
});

adminRoutes.post('/bulk-import/cancel', (req, res) => {
  res.json({ job: cancelJob() });
});

// ── Items ───────────────────────────────────────────────────────────────
function readItemFields(body, { partial = false } = {}) {
  const fields = {};
  const has = (key) => !partial || key in body;
  if (has('title')) fields.title = text(body.title, 'Title', { required: true, max: 300 });
  if (has('releaseDate')) fields.release_date = date(body.releaseDate, 'Release date');
  if (has('runtimeMinutes')) fields.runtime_minutes = integer(body.runtimeMinutes, 'Runtime', { min: 0, max: 100000 });
  if (has('description')) fields.description = text(body.description, 'Description', { max: 5000 }) ?? '';
  if (has('posterUrl')) fields.poster_url = url(body.posterUrl, 'Poster URL');
  if (has('studio')) fields.studio = text(body.studio, 'Studio', { max: 300 });
  return fields;
}

adminRoutes.get('/items', async (req, res) => {
  const q = text(req.query.q, 'Search', { max: 200 }) ?? '';
  const type = req.query.type && ITEM_TYPES.includes(req.query.type) ? req.query.type : null;
  const items = await listCards({
    where: `($2::text IS NULL OR i.type = $2) AND ($3 = '' OR i.title ILIKE '%' || $3 || '%')`,
    params: [type, q.replace(/[\\%_]/g, (c) => `\\${c}`)],
    sort: q ? 'title' : 'added',
    limit: 60,
  });
  res.json({ items });
});

adminRoutes.post('/items', async (req, res) => {
  const type = oneOf(req.body.type, 'Type', ITEM_TYPES);
  const f = readItemFields(req.body);
  const duplicate = await one(
    `SELECT id FROM items WHERE type = $1 AND lower(title) = lower($2) AND release_date IS NOT DISTINCT FROM $3::date`,
    [type, f.title, f.release_date],
  );
  if (duplicate) throw conflict('A title with that name and release date already exists.', { itemId: duplicate.id });
  const item = await one(
    `INSERT INTO items (type, title, release_date, runtime_minutes, description, poster_url, studio, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'manual') RETURNING id`,
    [type, f.title, f.release_date, f.runtime_minutes, f.description, f.poster_url, type === 'game' ? f.studio : null],
  );
  res.status(201).json({ itemId: item.id });
});

adminRoutes.patch('/items/:id', async (req, res) => {
  const itemId = idParam(req.params.id);
  const fields = readItemFields(req.body, { partial: true });
  const keys = Object.keys(fields);
  if (!keys.length) throw badRequest('No changes to save.');
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
  const updated = await run(`UPDATE items SET ${sets}, updated_at = now() WHERE id = $1`, [itemId, ...keys.map((k) => fields[k])]);
  if (!updated) throw notFound('Item not found.');
  res.json(await getItemDetail(itemId));
});

adminRoutes.post('/items/:id/refresh', async (req, res) => {
  const result = await refreshItem(idParam(req.params.id));
  res.json({ ...result, detail: await getItemDetail(result.itemId) });
});

// ── Cast & crew ─────────────────────────────────────────────────────────
adminRoutes.post('/items/:id/credits', async (req, res) => {
  const itemId = idParam(req.params.id);
  const kind = oneOf(req.body.kind, 'Kind', ['cast', 'crew']);
  const personId = integer(req.body.personId, 'Person', { required: true, min: 1 });
  const character = kind === 'cast' ? (text(req.body.character, 'Character', { max: 300 }) ?? '') : '';
  const role = kind === 'crew' ? oneOf(req.body.role, 'Role', CREW_ROLES) : '';

  if (!(await one('SELECT 1 FROM items WHERE id = $1', [itemId]))) throw notFound('Item not found.');
  const person = await one('SELECT name FROM people WHERE id = $1', [personId]);
  if (!person) throw notFound('Person not found.');

  const { next } = await one('SELECT coalesce(max(sort_order), -1) + 1 AS next FROM credits WHERE item_id = $1', [itemId]);
  const inserted = await run(
    `INSERT INTO credits (item_id, person_id, kind, character, role, sort_order, source)
     VALUES ($1, $2, $3, $4, $5, $6, 'manual') ON CONFLICT DO NOTHING`,
    [itemId, personId, kind, character, role, next],
  );
  if (!inserted) {
    throw conflict(kind === 'cast' ? `${person.name} is already in the cast.` : `${person.name} is already listed as ${role}.`);
  }
  res.status(201).json(await getItemDetail(itemId));
});

adminRoutes.delete('/credits/:id', async (req, res) => {
  const row = await one('DELETE FROM credits WHERE id = $1 RETURNING item_id', [idParam(req.params.id, 'Credit')]);
  if (!row) throw notFound('That credit was already removed.');
  res.json(await getItemDetail(row.item_id));
});

// ── Episodes ────────────────────────────────────────────────────────────
function readEpisodeFields(body) {
  return {
    title: text(body.title, 'Episode title', { max: 300 }) ?? '',
    runtime_minutes: integer(body.runtimeMinutes, 'Episode length', { min: 0, max: 10000 }),
    air_date: date(body.airDate, 'Air date'),
  };
}

adminRoutes.patch('/episodes/:id', async (req, res) => {
  const f = readEpisodeFields(req.body);
  const row = await one(
    'UPDATE episodes SET title = $2, runtime_minutes = $3, air_date = $4 WHERE id = $1 RETURNING item_id',
    [idParam(req.params.id, 'Episode'), f.title, f.runtime_minutes, f.air_date],
  );
  if (!row) throw notFound('Episode not found.');
  res.json(await getItemDetail(row.item_id));
});

adminRoutes.post('/items/:id/episodes', async (req, res) => {
  const itemId = idParam(req.params.id);
  const item = await one('SELECT type FROM items WHERE id = $1', [itemId]);
  if (!item) throw notFound('Item not found.');
  if (item.type !== 'show') throw badRequest('Only shows have episodes.');
  const season = integer(req.body.season, 'Season', { required: true, min: 1, max: 1000 });
  const episode = integer(req.body.episode, 'Episode number', { required: true, min: 1, max: 10000 });
  const f = readEpisodeFields(req.body);
  const inserted = await run(
    `INSERT INTO episodes (item_id, season_number, episode_number, title, runtime_minutes, air_date)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [itemId, season, episode, f.title, f.runtime_minutes, f.air_date],
  );
  if (!inserted) throw conflict(`Season ${season} already has an episode ${episode}.`);
  res.status(201).json(await getItemDetail(itemId));
});

// ── People ──────────────────────────────────────────────────────────────
adminRoutes.get('/people', async (req, res) => {
  const q = text(req.query.q, 'Search', { required: true, max: 200 });
  const people = await many(
    `SELECT id, name, photo_url, birthday, country FROM people
      WHERE name ILIKE '%' || $1 || '%'
      ORDER BY (lower(name) = lower($2)) DESC, (lower(name) LIKE lower($2) || '%') DESC, name
      LIMIT 12`,
    [q.replace(/[\\%_]/g, (c) => `\\${c}`), q],
  );
  res.json({
    people: people.map((p) => ({ id: p.id, name: p.name, photoUrl: p.photo_url, birthday: p.birthday, country: p.country })),
  });
});

adminRoutes.post('/people', async (req, res) => {
  const name = text(req.body.name, 'Name', { required: true, max: 200 });
  const photoUrl = url(req.body.photoUrl, 'Photo URL');
  const birthday = date(req.body.birthday, 'Birthday');
  const country = text(req.body.country, 'Country', { max: 100 });
  const duplicate = await one(
    'SELECT id FROM people WHERE lower(name) = lower($1) AND birthday IS NOT DISTINCT FROM $2::date',
    [name, birthday],
  );
  if (duplicate) {
    throw conflict(
      birthday ? 'Someone with that name and birthday already exists.' : 'Someone with that name already exists. Add a birthday to tell them apart.',
      { personId: duplicate.id },
    );
  }
  const person = await one(
    `INSERT INTO people (name, photo_url, birthday, country, source) VALUES ($1, $2, $3, $4, 'manual') RETURNING id`,
    [name, photoUrl, birthday, country],
  );
  res.status(201).json({ personId: person.id });
});
