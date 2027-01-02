// Franchises: named groups of titles in watch order, which can sit inside a
// parent (the MCU inside Marvel). A franchise page lists its own titles and
// every title of its child franchises; a parent never leaks into a child.
//
// Besides the watch order, a franchise has lists, managed by admins:
//   release — everything by release date (automatic)
//   rating  — everything rated, best DigShelf average first (automatic)
//   manual  — picked titles in any order, split into sections ("Phase One"…)
import { config } from '../config.js';
import { many, one, run, transaction } from '../db.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { listCards } from './catalog.js';

/** SQL for "all franchise ids in this franchise's subtree" ($param = root id). */
const subtreeSql = (param) => `
  WITH RECURSIVE tree AS (
    SELECT id, ARRAY[id] AS path FROM franchises WHERE id = ${param}::int
    UNION ALL
    SELECT f.id, tree.path || f.id FROM franchises f JOIN tree ON f.parent_id = tree.id WHERE NOT f.id = ANY(tree.path)
  ) SELECT id FROM tree`;

/** SQL for "all item ids in this franchise or any franchise under it". */
export const franchiseItemIdsSql = (param) => `SELECT fi.item_id FROM franchise_items fi WHERE fi.franchise_id IN (${subtreeSql(param)})`;

const toJson = (f) => ({
  id: f.id,
  name: f.name,
  description: f.description,
  tagline: f.tagline ?? '',
  backdropUrl: f.backdrop_url ?? null,
  tmdbCollectionId: f.tmdb_collection_id ?? null,
  parentId: f.parent_id,
  itemCount: f.item_count ?? undefined,
  posters: f.posters ?? undefined,
  isPublic: f.is_public ?? undefined,
});

export const LIST_KINDS = ['manual', 'release', 'rating'];
const DEFAULT_LISTS = [
  { name: 'Release order', kind: 'release' },
  { name: 'Top rated', kind: 'rating' },
];

// A franchise needs this many visible titles before members see it: a "franchise" with
// one or two titles looks unfinished. Admins always see every franchise.
const minTitles = () => config.minFranchiseTitles;
const publicCountSql = (param) =>
  `(SELECT count(DISTINCT fi.item_id) FROM franchise_items fi JOIN items i ON i.id = fi.item_id
     WHERE i.hidden_at IS NULL AND fi.franchise_id IN (${subtreeSql(param)}))`;

// Every franchise's title counts in one pass: walk all the trees at once (root -> each
// franchise under it), then count the distinct titles under each root. Join it as "fc".
const COUNTS_SQL = `
  WITH RECURSIVE tree AS (
    SELECT id AS root, id, ARRAY[id] AS path FROM franchises
    UNION ALL
    SELECT tree.root, f.id, tree.path || f.id FROM franchises f JOIN tree ON f.parent_id = tree.id WHERE NOT f.id = ANY(tree.path)
  )
  SELECT tree.root AS franchise_id,
         count(DISTINCT fi.item_id)::int AS item_count,
         count(DISTINCT fi.item_id) FILTER (WHERE i.hidden_at IS NULL)::int AS public_count
    FROM tree JOIN franchise_items fi ON fi.franchise_id = tree.id JOIN items i ON i.id = fi.item_id
   GROUP BY tree.root`;

/** The ids of franchises with enough titles to show the public. */
export async function publicFranchiseIds() {
  return (await many(`SELECT f.id FROM franchises f LEFT JOIN (${COUNTS_SQL}) fc ON fc.franchise_id = f.id WHERE coalesce(fc.public_count, 0) >= $1`, [minTitles()])).map((r) => r.id);
}

/** Franchises with enough titles to show the public. */
export async function countPublicFranchises() {
  return (await one(`SELECT count(*)::int AS n FROM franchises f LEFT JOIN (${COUNTS_SQL}) fc ON fc.franchise_id = f.id WHERE coalesce(fc.public_count, 0) >= $1`, [minTitles()])).n;
}

export async function listFranchises({ all = false } = {}) {
  const rows = await many(
    `SELECT f.*, coalesce(fc.public_count, 0) >= ${minTitles()} AS is_public, coalesce(fc.item_count, 0) AS item_count,
            (SELECT array_agg(poster_url) FROM (
               SELECT i.poster_url FROM items i
                WHERE i.id IN (${franchiseItemIdsSql('f.id')}) AND i.poster_url IS NOT NULL
                ORDER BY i.release_date NULLS LAST LIMIT 4) p) AS posters
       FROM franchises f LEFT JOIN (${COUNTS_SQL}) fc ON fc.franchise_id = f.id
      WHERE $1::boolean OR coalesce(fc.public_count, 0) >= ${minTitles()}
      ORDER BY lower(f.name)`,
    [all],
  );
  return rows.map(toJson);
}

export async function getFranchise(id, userId, { all = true } = {}) {
  const f = await one(`SELECT * FROM franchises WHERE id = $1 AND ($2::boolean OR ${publicCountSql('$1')} >= ${minTitles()})`, [id, all]);
  if (!f) throw notFound('Franchise not found.');

  // Parents, nearest last: Marvel › MCU
  const ancestors = await many(
    `WITH RECURSIVE up AS (
       SELECT id, name, parent_id, 0 AS depth FROM franchises WHERE id = (SELECT parent_id FROM franchises WHERE id = $1)
       UNION ALL
       SELECT p.id, p.name, p.parent_id, up.depth + 1 FROM franchises p JOIN up ON p.id = up.parent_id WHERE up.depth < 20
     ) SELECT id, name FROM up ORDER BY depth DESC`,
    [id],
  );
  // Child franchises too small to show yet are left out for members (their page would be "not found").
  const children = await many(
    `SELECT c.*, coalesce(fc.item_count, 0) AS item_count
       FROM franchises c LEFT JOIN (${COUNTS_SQL}) fc ON fc.franchise_id = c.id
      WHERE c.parent_id = $1 AND ($2::boolean OR coalesce(fc.public_count, 0) >= ${minTitles()})
      ORDER BY lower(c.name)`,
    [id, all],
  );

  // Own titles in the admin's watch order, then titles from child franchises by release date.
  const own = await many('SELECT item_id, position FROM franchise_items WHERE franchise_id = $1', [id]);
  const position = new Map(own.map((r) => [r.item_id, r.position]));
  const cards = await listCards({
    userId,
    where: `i.id IN (${franchiseItemIdsSql('$2')})`,
    params: [id],
    orderBy: 'i.release_date NULLS LAST, i.title',
    limit: 200,
  });
  const fromChild = new Map(
    (await many(
      `SELECT DISTINCT ON (fi.item_id) fi.item_id, c.id, c.name FROM franchise_items fi JOIN franchises c ON c.id = fi.franchise_id
        WHERE fi.franchise_id IN (${subtreeSql('$1')}) AND fi.franchise_id <> $1`,
      [id],
    )).map((r) => [r.item_id, { id: r.id, name: r.name }]),
  );
  const items = cards
    .map((card) => ({ ...card, position: position.get(card.id) ?? null, viaFranchise: position.has(card.id) ? null : fromChild.get(card.id) ?? null }))
    .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity));
  // (sort is stable, so child titles keep their release order after the ordered own titles)

  // The lists: automatic ones are computed from the titles above, manual ones are stored.
  const average = new Map(
    (await many(
      `SELECT item_id, round(avg(rating))::int AS average, count(*)::int AS count
         FROM user_items WHERE item_id = ANY($1::int[]) AND rating IS NOT NULL GROUP BY item_id`,
      [items.map((i) => i.id)],
    )).map((r) => [r.item_id, r]),
  );
  for (const item of items) {
    const a = average.get(item.id);
    item.community = a ? { average: a.average, count: a.count } : null;
  }
  const listRows = await many('SELECT * FROM franchise_lists WHERE franchise_id = $1 ORDER BY position, id', [id]);
  const entries = await many(
    `SELECT li.* FROM franchise_list_items li JOIN franchise_lists l ON l.id = li.list_id
      WHERE l.franchise_id = $1 ORDER BY li.position`,
    [id],
  );
  const byRelease = [...items].sort((a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999') || a.title.localeCompare(b.title));
  const lists = listRows.map((l) => {
    let listEntries;
    if (l.kind === 'release') listEntries = byRelease.map((i) => ({ itemId: i.id, section: '' }));
    else if (l.kind === 'rating') {
      listEntries = items
        .filter((i) => i.community)
        .sort((a, b) => b.community.average - a.community.average || b.community.count - a.community.count)
        .map((i) => ({ itemId: i.id, section: '' }));
    } else listEntries = entries.filter((e) => e.list_id === l.id).map((e) => ({ itemId: e.item_id, section: e.section }));
    return { id: l.id, name: l.name, description: l.description, kind: l.kind, entries: listEntries };
  });

  // Manual lists may include titles outside the franchise (a tie-in, a crossover): send their cards too.
  const known = new Set(items.map((i) => i.id));
  const extraIds = [...new Set(entries.map((e) => e.item_id).filter((itemId) => !known.has(itemId)))];
  const extraItems = extraIds.length ? await listCards({ userId, where: 'i.id = ANY($2::int[])', params: [extraIds], limit: 200 }) : [];

  return { franchise: toJson(f), ancestors, children: children.map(toJson), items, extraItems, lists };
}

/** The franchises an item belongs to, with their parents, for chips on item pages. */
export async function franchisesOfItem(itemId) {
  return many(
    `SELECT f.id, f.name, p.id AS parent_id, p.name AS parent_name
       FROM franchise_items fi JOIN franchises f ON f.id = fi.franchise_id LEFT JOIN franchises p ON p.id = f.parent_id
      WHERE fi.item_id = $1 AND ${publicCountSql('f.id')} >= ${minTitles()} ORDER BY lower(f.name)`,
    [itemId],
  ).then((rows) => rows.map((r) => ({ id: r.id, name: r.name, parent: r.parent_id ? { id: r.parent_id, name: r.parent_name } : null })));
}

function readFields(body) {
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
  if (!name) throw badRequest('Give the franchise a name.');
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 2000) : '';
  const parentId = body.parentId ? Number(body.parentId) : null;
  if (parentId !== null && !Number.isInteger(parentId)) throw badRequest('Pick a valid parent.');
  const tagline = typeof body.tagline === 'string' ? body.tagline.trim().slice(0, 160) : '';
  const backdropUrl = imageUrl(body.backdropUrl);
  return { name, description, parentId, tagline, backdropUrl };
}

/** An https picture address, or null. Anything else is refused. */
function imageUrl(value) {
  if (value === undefined || value === null || value === '') return null;
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    throw badRequest('The background picture must be a full https:// address.');
  }
  if (url.protocol !== 'https:') throw badRequest('The background picture must be a full https:// address.');
  return url.href.slice(0, 1000);
}

async function checkParent(id, parentId) {
  if (!parentId) return;
  if (!(await one('SELECT 1 FROM franchises WHERE id = $1', [parentId]))) throw notFound('Parent franchise not found.');
  if (id && (await one(`SELECT 1 FROM (${subtreeSql('$1')}) t WHERE id = $2`, [id, parentId]))) {
    throw badRequest("A franchise can't sit inside itself or one of its own children.");
  }
}

export async function createFranchise(body) {
  const f = readFields(body);
  await checkParent(null, f.parentId);
  try {
    return await transaction(async (db) => {
      const row = await db.one(
        'INSERT INTO franchises (name, description, parent_id, tagline, backdrop_url) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [f.name, f.description, f.parentId, f.tagline, f.backdropUrl],
      );
      for (const [position, list] of DEFAULT_LISTS.entries()) {
        await db.run('INSERT INTO franchise_lists (franchise_id, name, kind, position) VALUES ($1, $2, $3, $4)', [row.id, list.name, list.kind, position + 1]);
      }
      return row.id;
    });
  } catch (error) {
    if (error.code === '23505') throw conflict('A franchise with that name already exists.');
    throw error;
  }
}

export async function updateFranchise(id, body) {
  const f = readFields(body);
  const existing = await one('SELECT tagline, backdrop_url FROM franchises WHERE id = $1', [id]);
  if (!existing) throw notFound('Franchise not found.');
  // Fields left out of the request keep their value.
  if (body.tagline === undefined) f.tagline = existing.tagline;
  if (body.backdropUrl === undefined) f.backdropUrl = existing.backdrop_url;
  await checkParent(id, f.parentId);
  try {
    const updated = await run(
      'UPDATE franchises SET name = $2, description = $3, parent_id = $4, tagline = $5, backdrop_url = $6 WHERE id = $1',
      [id, f.name, f.description, f.parentId, f.tagline, f.backdropUrl],
    );
    if (!updated) throw notFound('Franchise not found.');
  } catch (error) {
    if (error.code === '23505') throw conflict('A franchise with that name already exists.');
    throw error;
  }
}

export async function deleteFranchise(id) {
  if (!(await run('DELETE FROM franchises WHERE id = $1', [id]))) throw notFound('Franchise not found.');
}

/** Replace a franchise's own titles with this ordered list of item ids (watch order). */
export async function setFranchiseItems(id, itemIds) {
  if (!Array.isArray(itemIds) || itemIds.length > 500) throw badRequest('Send up to 500 titles.');
  const ids = [...new Set(itemIds.map(Number))];
  if (ids.some((n) => !Number.isInteger(n) || n < 1)) throw badRequest('Invalid title id.');
  if (!(await one('SELECT 1 FROM franchises WHERE id = $1', [id]))) throw notFound('Franchise not found.');
  const found = await many('SELECT id FROM items WHERE id = ANY($1::int[])', [ids]);
  if (found.length !== ids.length) throw notFound('One of those titles no longer exists.');
  await transaction(async (db) => {
    await db.run('DELETE FROM franchise_items WHERE franchise_id = $1', [id]);
    for (const [position, itemId] of ids.entries()) {
      await db.run('INSERT INTO franchise_items (franchise_id, item_id, position) VALUES ($1, $2, $3)', [id, itemId, position]);
    }
  });
}

/* ---------- Lists ---------- */

async function listOf(listId) {
  const list = await one('SELECT * FROM franchise_lists WHERE id = $1', [listId]);
  if (!list) throw notFound('List not found.');
  return list;
}

function readList(body, { partial = false } = {}) {
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
  if (!name && !partial) throw badRequest('Give the list a name.');
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '';
  return { name, description };
}

export async function createList(franchiseId, body) {
  if (!(await one('SELECT 1 FROM franchises WHERE id = $1', [franchiseId]))) throw notFound('Franchise not found.');
  const kind = LIST_KINDS.includes(body.kind) ? body.kind : 'manual';
  const { name, description } = readList(body);
  const row = await one(
    `INSERT INTO franchise_lists (franchise_id, name, description, kind, position)
     VALUES ($1, $2, $3, $4, (SELECT coalesce(max(position), 0) + 1 FROM franchise_lists WHERE franchise_id = $1)) RETURNING id`,
    [franchiseId, name, description, kind],
  );
  return row.id;
}

export async function updateList(listId, body) {
  await listOf(listId);
  const { name, description } = readList(body);
  await run('UPDATE franchise_lists SET name = $2, description = $3 WHERE id = $1', [listId, name, description]);
}

export async function deleteList(listId) {
  if (!(await run('DELETE FROM franchise_lists WHERE id = $1', [listId]))) throw notFound('List not found.');
}

/** Put a franchise's lists in this order (ids). */
export async function orderLists(franchiseId, listIds) {
  if (!Array.isArray(listIds)) throw badRequest('Send the list ids in order.');
  const own = await many('SELECT id FROM franchise_lists WHERE franchise_id = $1', [franchiseId]);
  const ids = listIds.map(Number);
  if (ids.length !== own.length || !own.every((l) => ids.includes(l.id))) throw badRequest('Send every list of this franchise exactly once.');
  await transaction(async (db) => {
    for (const [position, listId] of ids.entries()) await db.run('UPDATE franchise_lists SET position = $2 WHERE id = $1', [listId, position + 1]);
  });
}

/** Normalize [{ itemId, section }] from the client. */
async function readEntries(entries) {
  if (!Array.isArray(entries) || entries.length > 500) throw badRequest('Send up to 500 titles.');
  const seen = new Set();
  const clean = [];
  for (const e of entries) {
    const itemId = Number(e?.itemId);
    if (!Number.isInteger(itemId) || itemId < 1) throw badRequest('Invalid title id.');
    if (seen.has(itemId)) continue;
    seen.add(itemId);
    clean.push({ itemId, section: typeof e.section === 'string' ? e.section.trim().slice(0, 80) : '' });
  }
  const found = await many('SELECT id FROM items WHERE id = ANY($1::int[])', [[...seen]]);
  if (found.length !== seen.size) throw notFound('One of those titles no longer exists.');
  return clean;
}

async function writeEntries(db, listId, entries) {
  await db.run('DELETE FROM franchise_list_items WHERE list_id = $1', [listId]);
  for (const [position, e] of entries.entries()) {
    await db.run('INSERT INTO franchise_list_items (list_id, item_id, position, section) VALUES ($1, $2, $3, $4)', [listId, e.itemId, position, e.section]);
  }
}

/** Replace the titles of a manual list: [{ itemId, section }] in order. */
/** 404 for a missing list, 400 for an automatic one (their order isn't hand-picked). */
export async function checkManualList(listId) {
  const list = await listOf(listId);
  if (list.kind !== 'manual') throw badRequest('This list is automatic; its order comes from release dates or ratings.');
  return list;
}

export async function setListItems(listId, entries) {
  const list = await listOf(listId);
  if (list.kind !== 'manual') throw badRequest('This list is automatic; its order comes from release dates or ratings.');
  const clean = await readEntries(entries);
  await transaction((db) => writeEntries(db, listId, clean));
  return list.franchise_id;
}

/**
 * Apply a reviewed draft (from the AI helper or anywhere else) in one go. Every part is optional:
 * { description, tagline, watchOrder: [itemId], lists: [{ name, description, entries: [{ itemId, section }] }] }
 * Lists with the same name as an existing manual list replace it; others are added.
 */
export async function applyDraft(franchiseId, draft) {
  const f = await one('SELECT * FROM franchises WHERE id = $1', [franchiseId]);
  if (!f) throw notFound('Franchise not found.');
  const lists = Array.isArray(draft.lists) ? draft.lists.slice(0, 12) : [];
  const prepared = [];
  for (const l of lists) prepared.push({ ...readList(l), entries: await readEntries(l.entries || []) });
  const watchOrder = Array.isArray(draft.watchOrder) ? await readEntries(draft.watchOrder.map((itemId) => ({ itemId }))) : null;

  await transaction(async (db) => {
    if (typeof draft.description === 'string') await db.run('UPDATE franchises SET description = $2 WHERE id = $1', [franchiseId, draft.description.trim().slice(0, 2000)]);
    if (typeof draft.tagline === 'string') await db.run('UPDATE franchises SET tagline = $2 WHERE id = $1', [franchiseId, draft.tagline.trim().slice(0, 160)]);
    if (watchOrder) {
      await db.run('DELETE FROM franchise_items WHERE franchise_id = $1', [franchiseId]);
      for (const [position, e] of watchOrder.entries()) {
        await db.run('INSERT INTO franchise_items (franchise_id, item_id, position) VALUES ($1, $2, $3)', [franchiseId, e.itemId, position]);
      }
    }
    for (const l of prepared) {
      let row = await db.one(`SELECT id FROM franchise_lists WHERE franchise_id = $1 AND kind = 'manual' AND lower(name) = lower($2)`, [franchiseId, l.name]);
      if (row) await db.run('UPDATE franchise_lists SET description = $2 WHERE id = $1', [row.id, l.description]);
      else {
        row = await db.one(
          `INSERT INTO franchise_lists (franchise_id, name, description, kind, position)
           VALUES ($1, $2, $3, 'manual', (SELECT coalesce(max(position), 0) + 1 FROM franchise_lists WHERE franchise_id = $1)) RETURNING id`,
          [franchiseId, l.name, l.description],
        );
      }
      await writeEntries(db, row.id, l.entries);
    }
  });
}

/* ---------- Filling from a TMDB collection ---------- */

/**
 * Link a franchise to a TMDB collection: take its overview (if the franchise has
 * none) and backdrop, import the movies DigShelf doesn't have yet, and add them
 * to the watch order (after the titles already there, in release order).
 * `importItem` is passed in to keep this file free of the importer.
 */
export async function fillFromCollection(franchiseId, collection, importItem) {
  const f = await one('SELECT * FROM franchises WHERE id = $1', [franchiseId]);
  if (!f) throw notFound('Franchise not found.');

  const imported = [];
  const failed = [];
  const itemIds = [];
  for (const part of collection.parts) {
    const existing = await one(`SELECT id FROM items WHERE source = 'tmdb' AND type = 'movie' AND source_id = $1`, [part.sourceId]);
    if (existing) {
      itemIds.push(existing.id);
      continue;
    }
    try {
      const result = await importItem('movie', part.sourceId);
      itemIds.push(result.itemId);
      imported.push({ itemId: result.itemId, title: part.title });
    } catch (error) {
      if (error.extra?.itemId) itemIds.push(error.extra.itemId);
      else failed.push({ title: part.title, error: error.message });
    }
  }

  const added = await transaction(async (db) => {
    await db.run(
      `UPDATE franchises SET tmdb_collection_id = $2, backdrop_url = coalesce($3, backdrop_url),
              description = CASE WHEN description = '' THEN $4 ELSE description END
        WHERE id = $1`,
      [franchiseId, collection.sourceId, collection.backdropUrl, collection.overview],
    );
    const current = await db.many('SELECT item_id FROM franchise_items WHERE franchise_id = $1 ORDER BY position', [franchiseId]);
    const have = new Set(current.map((r) => r.item_id));
    let position = current.length;
    let count = 0;
    for (const itemId of itemIds) {
      if (have.has(itemId)) continue;
      have.add(itemId);
      await db.run('INSERT INTO franchise_items (franchise_id, item_id, position) VALUES ($1, $2, $3)', [franchiseId, itemId, position++]);
      count += 1;
    }
    return count;
  });
  return { added, imported, failed, total: collection.parts.length };
}
