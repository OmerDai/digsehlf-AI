// Admin-only catalog management (mounted at /api/admin).
import { Router } from 'express';
import { config } from '../config.js';
import { requireAdmin } from '../auth.js';
import { many, one, run, transaction } from '../db.js';
import { CREW_ROLES, ITEM_TYPES } from '../lib/constants.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { boolean, date, idParam, integer, oneOf, text, url } from '../lib/validate.js';
import { getItemDetail, listCards } from '../services/catalog.js';
import { lastAutoRefresh, refreshStaleItems } from '../services/auto-refresh.js';
import { MAX_COUNT, availableLists, cancelJob, getJob, startJob } from '../services/bulk-import.js';
import { importItem, refreshItem, searchSource, sourceFor, sourceStatus } from '../services/importer.js';
import { mapLimit } from '../services/sources/http.js';
import { hashPassword } from '../auth.js';
import { logImport, listImportLog } from '../services/import-log.js';
import * as franchises from '../services/franchises.js';
import * as checks from '../services/data-checks.js';
import * as ai from '../services/ai.js';
import * as tmdb from '../services/sources/tmdb.js';
import { badgeSettings, saveBadgeSettings } from '../services/settings.js';
import * as shelves from '../services/shelves.js';
import * as support from '../services/support.js';
import * as accounts from '../services/accounts.js';
import * as moderation from '../services/moderation.js';
import { mailStatus } from '../services/mailer.js';
import { listAdminLog, logAdmin } from '../services/admin-log.js';
import * as twoStep from '../services/two-step.js';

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
  res.json({
    counts,
    sources: { ...sourceStatus(), ai: ai.isConfigured() },
    crewRoles: CREW_ROLES,
    lastAutoRefresh: await lastAutoRefresh(),
    lengthFlags: await checks.lengthCheckCount(),
    unclaimedAdminEmails: await accounts.unclaimedAdminEmails(),
    mail: mailStatus(),
    yourIp: req.ip,
    operatorSet: Boolean(config.operatorName && config.contactEmail),
    minFranchiseTitles: config.minFranchiseTitles,
  });
});

adminRoutes.post('/auto-refresh', async (req, res) => {
  const summary = await refreshStaleItems();
  if (!summary.skipped) {
    await logImport({ adminId: req.user.id, action: 'auto_refresh', details: { ...summary, manual: true } });
  }
  res.json(summary);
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
  const result = await importItem(type, sourceId);
  const { title } = await one('SELECT title FROM items WHERE id = $1', [result.itemId]);
  await logImport({ adminId: req.user.id, action: 'import', itemId: result.itemId, itemType: type, title, details: { source: sourceFor(type), sourceId } });
  res.status(201).json(result);
});

// ── Bulk import (a whole list at once, in the background) ───────────────
adminRoutes.get('/bulk-import', (req, res) => {
  res.json({ job: getJob(), lists: availableLists(), maxCount: MAX_COUNT, sources: sourceStatus() });
});

adminRoutes.post('/bulk-import', (req, res) => {
  const type = oneOf(req.body.type, 'Type', ITEM_TYPES);
  const list = text(req.body.list, 'List', { required: true, max: 40 });
  const count = integer(req.body.count, 'How many', { required: true, min: 1, max: MAX_COUNT });
  res.status(202).json({ job: startJob({ type, list, count, adminId: req.user.id }) });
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
  if (partial && body.runtimeLocked === false) fields.runtime_locked = false; // "use the source's length again"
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
    includeHidden: true,
  });
  const hidden = new Set((await many('SELECT id FROM items WHERE id = ANY($1::int[]) AND hidden_at IS NOT NULL', [items.map((i) => i.id)])).map((r) => r.id));
  for (const item of items) item.hidden = hidden.has(item.id);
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
  await logImport({ adminId: req.user.id, action: 'manual', itemId: item.id, itemType: type, title: f.title });
  res.status(201).json({ itemId: item.id });
});

adminRoutes.patch('/items/:id', async (req, res) => {
  const itemId = idParam(req.params.id);
  const fields = readItemFields(req.body, { partial: true });
  const keys = Object.keys(fields);
  if (!keys.length) throw badRequest('No changes to save.');
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  // Changing the length by hand locks it, so refreshes from the source don't undo the fix.
  if ('runtime_minutes' in fields && !('runtime_locked' in fields)) {
    sets.push(`runtime_locked = runtime_locked OR runtime_minutes IS DISTINCT FROM $${keys.indexOf('runtime_minutes') + 2}::int`);
  }
  const updated = await run(`UPDATE items SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, [itemId, ...keys.map((k) => fields[k])]);
  if (!updated) throw notFound('Item not found.');
  const detail = await getItemDetail(itemId);
  await logAdmin(req.user, 'item_edit', { targetType: 'item', targetId: itemId, targetLabel: detail.item.title, details: { fields: keys } });
  res.json(detail);
});

/** Hide a title from everyone but admins (members keep their history), or show it again. */
adminRoutes.put('/items/:id/hidden', async (req, res) => {
  const itemId = idParam(req.params.id);
  const hidden = boolean(req.body.hidden, 'Hidden');
  const item = await one('UPDATE items SET hidden_at = $2 WHERE id = $1 RETURNING title', [itemId, hidden ? new Date() : null]);
  if (!item) throw notFound('Item not found.');
  await logAdmin(req.user, hidden ? 'item_hide' : 'item_unhide', { targetType: 'item', targetId: itemId, targetLabel: item.title });
  res.json(await getItemDetail(itemId));
});

/** Delete a title for good, with everyone's ratings, reviews and episodes of it. */
adminRoutes.delete('/items/:id', async (req, res) => {
  const itemId = idParam(req.params.id);
  if (req.body?.confirm !== true) throw badRequest('Deleting a title removes everyone’s ratings and reviews of it. Send confirm: true to go ahead.');
  const item = await one('SELECT title, type, (SELECT count(*)::int FROM user_items WHERE item_id = $1) AS members FROM items WHERE id = $1', [itemId]);
  if (!item) throw notFound('That title was already deleted.');
  await transaction(async (db) => {
    await db.run('DELETE FROM activities WHERE item_id = $1', [itemId]);
    await db.run('DELETE FROM items WHERE id = $1', [itemId]);
  });
  await logAdmin(req.user, 'item_delete', { targetType: 'item', targetId: itemId, targetLabel: item.title, details: { type: item.type, members: item.members } });
  res.json({ ok: true });
});

adminRoutes.post('/items/:id/refresh', async (req, res) => {
  const result = await refreshItem(idParam(req.params.id));
  const item = await one('SELECT type, title FROM items WHERE id = $1', [result.itemId]);
  await logImport({
    adminId: req.user.id,
    action: 'refresh',
    itemId: result.itemId,
    itemType: item.type,
    title: item.title,
    details: { episodesAdded: result.episodesAdded, castCount: result.castCount, crewCount: result.crewCount },
  });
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

adminRoutes.patch('/people/:id', async (req, res) => {
  const id = idParam(req.params.id, 'Person');
  const biography = text(req.body.biography, 'Biography', { max: 10000 });
  const country = text(req.body.nationality, 'Nationality', { max: 200 });
  const updated = await run('UPDATE people SET biography = $2, country = $3 WHERE id = $1', [id, biography, country]);
  if (!updated) throw notFound('Person not found.');
  res.json({ ok: true });
});

// ── Import history ──────────────────────────────────────────────────────
adminRoutes.get('/import-log', async (req, res) => {
  const action = ['import', 'bulk', 'refresh', 'auto_refresh', 'manual', 'member_import'].includes(req.query.action) ? req.query.action : null;
  res.json(await listImportLog({ action, limit: req.query.limit, offset: req.query.offset }));
});

// ── Shelves & tags ──────────────────────────────────────────────────────
adminRoutes.get('/shelves', async (req, res) => {
  res.json(await shelves.adminShelves());
});

adminRoutes.put('/shelves/:page', async (req, res) => {
  res.json({ shelves: await shelves.saveShelves(req.params.page, req.body.shelves) });
});

adminRoutes.get('/tags', async (req, res) => {
  res.json({ tags: await shelves.listTags() });
});

adminRoutes.patch('/tags/:id', async (req, res) => {
  await shelves.renameTag(idParam(req.params.id, 'Tag'), req.body.name);
  res.json({ tags: await shelves.listTags() });
});

adminRoutes.delete('/tags/:id', async (req, res) => {
  await shelves.deleteTag(idParam(req.params.id, 'Tag'));
  res.json({ tags: await shelves.listTags() });
});

adminRoutes.put('/items/:id/tags', async (req, res) => {
  res.json({ tags: await shelves.setItemTags(idParam(req.params.id), req.body.tags) });
});

// ── Franchises ──────────────────────────────────────────────────────────
adminRoutes.post('/franchises', async (req, res) => {
  const id = await franchises.createFranchise(req.body);
  res.status(201).json({ franchiseId: id });
});

adminRoutes.patch('/franchises/:id', async (req, res) => {
  const id = idParam(req.params.id, 'Franchise');
  await franchises.updateFranchise(id, req.body);
  res.json(await franchises.getFranchise(id, null));
});

adminRoutes.delete('/franchises/:id', async (req, res) => {
  await franchises.deleteFranchise(idParam(req.params.id, 'Franchise'));
  res.json({ ok: true });
});

adminRoutes.put('/franchises/:id/items', async (req, res) => {
  const id = idParam(req.params.id, 'Franchise');
  await franchises.setFranchiseItems(id, req.body.itemIds);
  res.json(await franchises.getFranchise(id, null));
});

// Lists: release order, top rated, phases…
adminRoutes.post('/franchises/:id/lists', async (req, res) => {
  const id = idParam(req.params.id, 'Franchise');
  const listId = await franchises.createList(id, req.body);
  res.status(201).json({ listId, ...(await franchises.getFranchise(id, null)) });
});

adminRoutes.put('/franchises/:id/lists/order', async (req, res) => {
  const id = idParam(req.params.id, 'Franchise');
  await franchises.orderLists(id, req.body.listIds);
  res.json(await franchises.getFranchise(id, null));
});

adminRoutes.patch('/franchise-lists/:listId', async (req, res) => {
  await franchises.updateList(idParam(req.params.listId, 'List'), req.body);
  res.json({ ok: true });
});

// Entries are { itemId, section }, or { type, sourceId, section } for a title to import first
// (suggested by the AI helper).
adminRoutes.put('/franchise-lists/:listId/items', async (req, res) => {
  const listId = idParam(req.params.listId, 'List');
  let entries = req.body.entries;
  let imported = [];
  let failed = [];
  if (Array.isArray(entries) && entries.some((e) => e && typeof e === 'object' && !e.itemId)) {
    await franchises.checkManualList(listId); // before importing anything
    ({ draft: { lists: [{ entries }] }, imported, failed } = await importDraftTitles({ lists: [{ entries }] }));
    await logDraftImports(req, imported);
  }
  const franchiseId = await franchises.setListItems(listId, entries);
  res.json({ ...(await franchises.getFranchise(franchiseId, null)), imported, failed });
});

// The AI helper changes one hand-picked list; the admin sees the result in the editor before saving.
adminRoutes.post('/franchise-lists/:listId/ai-draft', async (req, res) => {
  const listId = idParam(req.params.listId, 'List');
  await franchises.checkManualList(listId);
  const instructions = text(req.body.instructions, 'Instructions', { max: 1000 }) ?? '';
  res.json(await ai.draftList(listId, instructions));
});

adminRoutes.delete('/franchise-lists/:listId', async (req, res) => {
  await franchises.deleteList(idParam(req.params.listId, 'List'));
  res.json({ ok: true });
});

// Which helpers are available (the editor greys out the ones that aren't).
adminRoutes.get('/franchise-tools', (req, res) => {
  res.json({ tmdb: tmdb.isConfigured(), ai: ai.isConfigured() });
});

// Fill from a TMDB collection: overview, backdrop and every movie in it.
adminRoutes.get('/tmdb/collections', async (req, res) => {
  const q = text(req.query.q, 'Search', { required: true, max: 200 });
  res.json({ results: await tmdb.searchCollections(q) });
});

adminRoutes.post('/franchises/:id/collection', async (req, res) => {
  const id = idParam(req.params.id, 'Franchise');
  const collectionId = String(req.body.collectionId ?? '');
  if (!/^\d{1,10}$/.test(collectionId)) throw badRequest('Pick a TMDB collection.');
  const collection = await tmdb.fetchCollection(collectionId);
  const summary = await franchises.fillFromCollection(id, collection, importItem);
  for (const added of summary.imported) {
    await logImport({ adminId: req.user.id, action: 'import', itemId: added.itemId, itemType: 'movie', title: added.title, details: { source: 'tmdb', via: 'collection', collection: collection.name } });
  }
  res.json({ summary, ...(await franchises.getFranchise(id, null)) });
});

// The AI helper: a draft to review, then apply the parts you want.
adminRoutes.post('/franchises/:id/ai-draft', async (req, res) => {
  const id = idParam(req.params.id, 'Franchise');
  const instructions = text(req.body.instructions, 'Instructions', { max: 1000 }) ?? '';
  res.json(await ai.draftFranchise(id, instructions));
});

/**
 * Titles of a draft that aren't in DigShelf yet come as { type, sourceId } (found on TMDB or
 * IGDB when the draft was made): import them now, keeping their place. Returns the draft with
 * item ids only, and what was imported or failed.
 */
async function importDraftTitles(body) {
  const imported = [];
  const failed = [];
  const cache = new Map(); // one import per title, however many lists it's in
  const itemOf = (ref) => {
    if (!ref || typeof ref !== 'object' || ref.itemId) return Promise.resolve(ref?.itemId ?? ref);
    const type = oneOf(ref.type, 'Type', ITEM_TYPES);
    const sourceId = text(String(ref.sourceId ?? ''), 'Source id', { required: true, max: 20 });
    const key = `${type}:${sourceId}`;
    if (!cache.has(key)) {
      cache.set(
        key,
        importItem(type, sourceId).then(
          (r) => (imported.push({ itemId: r.itemId, type, title: ref.title ?? sourceId }), r.itemId),
          (error) => {
            if (error.extra?.itemId) return error.extra.itemId; // already there
            failed.push({ title: ref.title ?? sourceId, error: error.message });
            return null;
          },
        ),
      );
    }
    return cache.get(key);
  };
  const refs = [...(Array.isArray(body.watchOrder) ? body.watchOrder : []), ...(Array.isArray(body.lists) ? body.lists.flatMap((l) => (Array.isArray(l?.entries) ? l.entries : [])) : [])];
  if (refs.filter((r) => r && typeof r === 'object' && !r.itemId).length > 150) throw badRequest('Up to 150 new titles at a time.');
  // A few at a time: each import asks the source for the title, its cast and (shows) every season.
  const pending = refs.filter((r) => r && typeof r === 'object' && !r.itemId);
  await mapLimit(pending, 3, itemOf);
  const out = { ...body };
  if (Array.isArray(body.watchOrder)) out.watchOrder = (await Promise.all(body.watchOrder.map(itemOf))).filter(Boolean);
  if (Array.isArray(body.lists)) {
    out.lists = await Promise.all(
      body.lists.map(async (l) => ({
        ...l,
        entries: (await Promise.all((Array.isArray(l?.entries) ? l.entries : []).map(async (e) => ({ itemId: await itemOf(e), section: e?.section })))).filter((e) => e.itemId),
      })),
    );
  }
  return { draft: out, imported, failed };
}

async function logDraftImports(req, imported) {
  for (const t of imported) await logImport({ adminId: req.user.id, action: 'import', itemId: t.itemId, itemType: t.type, title: t.title, details: { source: sourceFor(t.type), via: 'franchise AI helper' } });
}

// New titles since the page was made, and where each goes. Nothing is saved: the admin
// picks what to add, and the editor sends the updated order and lists to /apply.
adminRoutes.post('/franchises/:id/ai-update', async (req, res) => {
  const id = idParam(req.params.id, 'Franchise');
  const instructions = text(req.body.instructions, 'Instructions', { max: 1000 }) ?? '';
  res.json(await ai.draftUpdate(id, instructions));
});

adminRoutes.post('/franchises/:id/apply', async (req, res) => {
  const id = idParam(req.params.id, 'Franchise');
  await franchises.getFranchise(id, null); // 404 before importing anything
  const { draft, imported, failed } = await importDraftTitles(req.body);
  await franchises.applyDraft(id, draft);
  await logDraftImports(req, imported);
  res.json({ ...(await franchises.getFranchise(id, null)), imported, failed });
});

// ── Data checks ─────────────────────────────────────────────────────────
adminRoutes.get('/checks/length', async (req, res) => {
  res.json(await checks.lengthCheck(req.query.factor ?? checks.DEFAULT_FACTOR));
});

adminRoutes.post('/checks/length/:id/ok', async (req, res) => {
  await checks.markLengthOk(idParam(req.params.id), req.user.id);
  res.json({ ok: true });
});

adminRoutes.post('/checks/length/reset', async (req, res) => {
  await checks.resetLengthOks();
  res.json({ ok: true });
});

// ── Site settings ───────────────────────────────────────────────────────
adminRoutes.get('/settings/badges', async (req, res) => {
  res.json({ badges: await badgeSettings() });
});

adminRoutes.put('/settings/badges', async (req, res) => {
  res.json({ badges: await saveBadgeSettings(req.body) });
});

// ── Reported reviews ─────────────────────────────────────────────────────
adminRoutes.get('/reports', async (req, res) => {
  res.json({ reports: await moderation.openReports() });
});

adminRoutes.post('/reports/:reviewId/dismiss', async (req, res) => {
  const reviewId = idParam(req.params.reviewId, 'Review');
  await moderation.dismissReports(reviewId);
  await logAdmin(req.user, 'reports_dismiss', { targetType: 'review', targetId: reviewId });
  res.json({ reports: await moderation.openReports() });
});

/** Remove any member's review (from the reports page or straight from a title page). */
adminRoutes.delete('/reviews/:id', async (req, res) => {
  const reviewId = idParam(req.params.id, 'Review');
  const { itemId, author, title } = await moderation.removeReview(req.user, reviewId, { reason: req.body.reason });
  await logAdmin(req.user, 'review_remove', { targetType: 'review', targetId: reviewId, targetLabel: `${author} on ${title}`, details: { reason: req.body.reason ?? null } });
  res.json({ ok: true, itemId });
});

// ── Users ───────────────────────────────────────────────────────────────
adminRoutes.get('/users', async (req, res) => {
  const q = (text(req.query.q, 'Search', { max: 200 }) ?? '').replace(/[\\%_]/g, (c) => `\\${c}`);
  const users = await many(
    `SELECT u.id, u.username, u.email, u.role, u.created_at, u.email_verified_at, u.suspended_at, u.suspended_reason, u.totp_enabled_at,
            (SELECT max(created_at) FROM sessions s WHERE s.user_id = u.id) AS last_login,
            (SELECT count(*)::int FROM user_items ui WHERE ui.user_id = u.id AND (ui.status <> 'not_started' OR ui.liked OR ui.rating IS NOT NULL)) AS tracked,
            (SELECT count(*)::int FROM user_episodes ue WHERE ue.user_id = u.id) AS episodes,
            (SELECT count(*)::int FROM reviews r WHERE r.user_id = u.id) AS reviews
       FROM users u
      WHERE $1 = '' OR u.username ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%'
      ORDER BY u.created_at DESC LIMIT 200`,
    [q],
  );
  const { total } = await one('SELECT count(*)::int AS total FROM users');
  res.json({
    total,
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      email: u.email,
      emailVerified: Boolean(u.email_verified_at),
      suspended: u.suspended_at ? { at: u.suspended_at, reason: u.suspended_reason } : null,
      twoStep: Boolean(u.totp_enabled_at),
      role: u.role,
      joined: u.created_at,
      lastLogin: u.last_login,
      tracked: u.tracked,
      episodes: u.episodes,
      reviews: u.reviews,
      isMe: u.id === req.user.id,
    })),
  });
});

adminRoutes.post('/users', async (req, res) => {
  const username = text(req.body.username, 'Username', { required: true, max: 24 });
  const email = text(req.body.email, 'Email', { required: true, max: 200 });
  const role = oneOf(req.body.role ?? 'user', 'Role', ['user', 'admin']);
  const password = req.body.password;
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) throw badRequest('Usernames are 3–24 characters: letters, numbers and underscores.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('Please enter a valid email address.');
  accounts.checkNewPassword(password, { username, email });
  const taken = await one('SELECT lower(username) = lower($1) AS name_taken FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($2) LIMIT 1', [username, email]);
  if (taken) throw conflict(taken.name_taken ? 'That username is taken.' : 'An account with that email already exists.');
  const user = await one('INSERT INTO users (username, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id, username, email', [
    username,
    email,
    await hashPassword(password),
    role,
  ]);
  await accounts.sendVerification(user, req); // so they can reset the password themselves later
  await logAdmin(req.user, 'user_add', { targetType: 'user', targetId: user.id, targetLabel: user.username, details: { role } });
  res.status(201).json({ userId: user.id });
});

/**
 * A one-time link (24 hours) for a member who is locked out (e.g. their email address is gone).
 * The admin passes it on; using it sets a new password and logs the member out everywhere.
 */
adminRoutes.post('/users/:id/reset-link', async (req, res) => {
  const id = idParam(req.params.id, 'User');
  const target = await findUserOr404(id);
  if (target.role === 'admin' && id !== req.user.id) await twoStep.confirmAdminAction(req.user.id, req.body);
  const link = await accounts.adminResetLink(id, req);
  await logAdmin(req.user, 'reset_link', { targetType: 'user', targetId: id, targetLabel: target.username });
  res.json({ link });
});

async function findUserOr404(id) {
  const user = await one('SELECT id, username, role, suspended_at FROM users WHERE id = $1', [id]);
  if (!user) throw notFound('User not found.');
  return user;
}

adminRoutes.patch('/users/:id', async (req, res) => {
  const id = idParam(req.params.id, 'User');
  const role = oneOf(req.body.role, 'Role', ['user', 'admin']);
  if (id === req.user.id && role !== 'admin') throw badRequest("You can't remove your own admin role.");
  const target = await findUserOr404(id);
  if (target.role === role) return res.json({ ok: true });
  // Demoting another admin needs the acting admin's password (and code): a stolen session alone can't do it.
  if (target.role === 'admin') await twoStep.confirmAdminAction(req.user.id, req.body);
  await run('UPDATE users SET role = $2 WHERE id = $1', [id, role]);
  await logAdmin(req.user, 'user_role', { targetType: 'user', targetId: id, targetLabel: target.username, details: { from: target.role, to: role } });
  // Their open sessions keep working; the new role applies on their next request.
  res.json({ ok: true });
});

/** Suspend a member (they can't log in; their reviews are hidden) or lift it. */
adminRoutes.put('/users/:id/suspension', async (req, res) => {
  const id = idParam(req.params.id, 'User');
  const suspend = boolean(req.body.suspended, 'Suspended');
  if (id === req.user.id) throw badRequest("You can't suspend yourself.");
  const target = await findUserOr404(id);
  if (target.role === 'admin' && suspend) await twoStep.confirmAdminAction(req.user.id, req.body);
  const reason = suspend ? text(req.body.reason, 'Reason', { max: 500 }) : null;
  await transaction(async (db) => {
    await db.run('UPDATE users SET suspended_at = $2, suspended_reason = $3 WHERE id = $1', [id, suspend ? new Date() : null, reason]);
    if (suspend) await db.run('DELETE FROM sessions WHERE user_id = $1', [id]);
  });
  await logAdmin(req.user, suspend ? 'user_suspend' : 'user_unsuspend', { targetType: 'user', targetId: id, targetLabel: target.username, details: reason ? { reason } : {} });
  res.json({ ok: true });
});

adminRoutes.delete('/users/:id', async (req, res) => {
  const id = idParam(req.params.id, 'User');
  if (id === req.user.id) throw badRequest("You can't delete your own account here.");
  const target = await one('SELECT id, username, role FROM users WHERE id = $1', [id]);
  if (!target) throw notFound('That user was already removed.');
  if (target.role === 'admin') await twoStep.confirmAdminAction(req.user.id, req.body);
  await run('DELETE FROM users WHERE id = $1', [id]);
  await logAdmin(req.user, 'user_delete', { targetType: 'user', targetId: id, targetLabel: target.username });
  res.json({ ok: true });
});

// ── Admin log ─────────────────────────────────────────────────────────────
adminRoutes.get('/log', async (req, res) => {
  res.json(await listAdminLog({ limit: req.query.limit, offset: req.query.offset }));
});

// ── Support inbox ───────────────────────────────────────────────────────
adminRoutes.get('/support', async (req, res) => {
  const status = ['open', 'closed'].includes(req.query.status) ? req.query.status : null;
  res.json({ threads: await support.listThreads({ status }) });
});

adminRoutes.get('/support/:id', async (req, res) => {
  res.json(await support.getThread(idParam(req.params.id, 'Conversation'), req.user));
});

adminRoutes.post('/support/:id/messages', async (req, res) => {
  res.json(await support.addMessage(idParam(req.params.id, 'Conversation'), req.user, req.body.body));
});

adminRoutes.patch('/support/:id', async (req, res) => {
  const id = idParam(req.params.id, 'Conversation');
  await support.setThreadStatus(id, req.body.status);
  res.json(await support.getThread(id, req.user));
});
