// Franchises: named groups of titles in watch order, which can sit inside a
// parent (the MCU inside Marvel). A franchise page lists its own titles and
// every title of its child franchises; a parent never leaks into a child.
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

const toJson = (f) => ({ id: f.id, name: f.name, description: f.description, parentId: f.parent_id, itemCount: f.item_count ?? undefined });

export async function listFranchises() {
  const rows = await many(
    `SELECT f.*, (SELECT count(DISTINCT item_id)::int FROM franchise_items WHERE franchise_id IN (${subtreeSql('f.id')})) AS item_count
       FROM franchises f ORDER BY lower(f.name)`,
  );
  return rows.map(toJson);
}

export async function getFranchise(id, userId) {
  const f = await one('SELECT * FROM franchises WHERE id = $1', [id]);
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
  const children = await many(
    `SELECT c.*, (SELECT count(DISTINCT item_id)::int FROM franchise_items WHERE franchise_id IN (${subtreeSql('c.id')})) AS item_count
       FROM franchises c WHERE c.parent_id = $1 ORDER BY lower(c.name)`,
    [id],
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

  return { franchise: toJson(f), ancestors, children: children.map(toJson), items };
}

/** The franchises an item belongs to, with their parents, for chips on item pages. */
export async function franchisesOfItem(itemId) {
  return many(
    `SELECT f.id, f.name, p.id AS parent_id, p.name AS parent_name
       FROM franchise_items fi JOIN franchises f ON f.id = fi.franchise_id LEFT JOIN franchises p ON p.id = f.parent_id
      WHERE fi.item_id = $1 ORDER BY lower(f.name)`,
    [itemId],
  ).then((rows) => rows.map((r) => ({ id: r.id, name: r.name, parent: r.parent_id ? { id: r.parent_id, name: r.parent_name } : null })));
}

function readFields(body) {
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
  if (!name) throw badRequest('Give the franchise a name.');
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 2000) : '';
  const parentId = body.parentId ? Number(body.parentId) : null;
  if (parentId !== null && !Number.isInteger(parentId)) throw badRequest('Pick a valid parent.');
  return { name, description, parentId };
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
    const row = await one('INSERT INTO franchises (name, description, parent_id) VALUES ($1, $2, $3) RETURNING id', [f.name, f.description, f.parentId]);
    return row.id;
  } catch (error) {
    if (error.code === '23505') throw conflict('A franchise with that name already exists.');
    throw error;
  }
}

export async function updateFranchise(id, body) {
  const f = readFields(body);
  await checkParent(id, f.parentId);
  try {
    const updated = await run('UPDATE franchises SET name = $2, description = $3, parent_id = $4 WHERE id = $1', [id, f.name, f.description, f.parentId]);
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
