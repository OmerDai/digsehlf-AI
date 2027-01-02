// Tags and the configurable shelves on the home page and the Movies / TV / Games pages.
import { many, one, run, transaction } from '../db.js';
import { badRequest, notFound } from '../lib/errors.js';
import { listCards } from './catalog.js';
import { badgeSettings } from './settings.js';
import { franchiseItemIdsSql } from './franchises.js';
import { MAX_FILTER_TAGS, hasAllTags, parseTagIds } from './filters.js';

export const PAGES = ['home', 'movie', 'show', 'game'];

// Per-title numbers, counted once for all titles and joined in (not asked title by title).
const STATS = {
  rated: 'LEFT JOIN (SELECT item_id, avg(rating) AS avg FROM user_items WHERE rating IS NOT NULL GROUP BY item_id) st ON st.item_id = i.id',
  liked: 'LEFT JOIN (SELECT item_id, count(*) AS likes FROM user_items WHERE liked GROUP BY item_id) st ON st.item_id = i.id',
  buzz: `LEFT JOIN (SELECT item_id, count(*) AS buzz FROM activities WHERE created_at > now() - interval '30 days' GROUP BY item_id) st ON st.item_id = i.id
         LEFT JOIN (SELECT DISTINCT it.item_id FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE lower(t.name) = 'popular') pt ON pt.item_id = i.id`,
};
const BUZZ = 'coalesce(st.buzz, 0)';
const POPULAR_TAG = '(pt.item_id IS NOT NULL)';
// Only titles the member has touched can be "in progress": check those few, not the catalog.
const TOUCHED = `i.id IN (SELECT item_id FROM user_items WHERE user_id = $1::int
                          UNION SELECT e.item_id FROM user_episodes ue JOIN episodes e ON e.id = ue.episode_id WHERE ue.user_id = $1::int)`;
const IN_PROGRESS = `${TOUCHED} AND (ui.status = 'in_progress'
    OR (i.type = 'show' AND pr.watched_count > 0 AND pr.watched_count < ep.aired_count))`;

/**
 * Every kind of shelf. `where`/`orderBy` are SQL from this file only; extra
 * values go through params ($2 = item type or NULL, $3 = tag/franchise id).
 */
export const SHELF_KINDS = {
  continue: { label: 'Continue watching / playing (personal)', personal: true, where: IN_PROGRESS, orderBy: 'ui.updated_at DESC NULLS LAST, i.title' },
  feed: { label: 'Activity from people you follow', personal: true, noItems: true },
  // $3 comes from the badge settings: how many days "New" lasts / how far ahead "Soon" reaches (0 = any).
  new: {
    label: 'New releases (as long as the "New" badge lasts)',
    param: (b) => b.newDays,
    where: 'i.release_date BETWEEN current_date - $3::int AND current_date',
    orderBy: 'i.release_date DESC, i.title',
  },
  upcoming: {
    label: 'Coming soon (not out yet)',
    param: (b) => b.soonDays,
    where: 'i.release_date > current_date AND ($3::int = 0 OR i.release_date <= current_date + $3::int)',
    orderBy: 'i.release_date, i.title',
  },
  popular: {
    label: 'Popular (most activity lately, then the "Popular" tag)',
    join: STATS.buzz,
    where: `(i.release_date IS NULL OR i.release_date <= current_date) AND (${BUZZ} > 0 OR ${POPULAR_TAG})`,
    orderBy: `${BUZZ} DESC, ${POPULAR_TAG} DESC, i.release_date DESC NULLS LAST`,
  },
  top_rated: { label: 'Top rated on DigShelf', join: STATS.rated, where: 'st.avg IS NOT NULL', orderBy: 'st.avg DESC, i.title' },
  most_liked: { label: 'Most liked on DigShelf', join: STATS.liked, where: 'st.likes > 0', orderBy: 'st.likes DESC, i.title' },
  recent: { label: 'Recently added', orderBy: 'i.created_at DESC, i.id DESC' },
  tag: { label: 'Items with a tag or genre', needs: 'tag', where: 'EXISTS (SELECT 1 FROM item_tags it WHERE it.item_id = i.id AND it.tag_id = $3)', orderBy: 'i.release_date DESC NULLS LAST, i.title' },
  franchise: { label: 'A franchise', needs: 'franchise', where: `i.id IN (${franchiseItemIdsSql('$3')})`, orderBy: 'i.release_date NULLS LAST, i.title' },
  all: { label: 'Everything (a full grid with sorting)', noItems: true },
};

const SHELF_SIZE = 18;

function shelfJson(s) {
  return {
    id: s.id,
    page: s.page,
    position: s.position,
    title: s.title,
    kind: s.kind,
    itemType: s.item_type,
    tagId: s.tag_id,
    tagName: s.tag_name ?? null,
    franchiseId: s.franchise_id,
    franchiseName: s.franchise_name ?? null,
    // Extra filters: the shelf only shows items with all of these tags/genres.
    filterTags: s.filter_tags ?? [],
  };
}

async function shelvesFor(page) {
  const rows = await many(
    `SELECT s.*, t.name AS tag_name, f.name AS franchise_name,
            coalesce((SELECT json_agg(json_build_object('id', ft.id, 'name', ft.name, 'isGenre', ft.is_genre) ORDER BY lower(ft.name))
                        FROM tags ft WHERE ft.id = ANY(s.filter_tag_ids)), '[]') AS filter_tags
       FROM shelves s LEFT JOIN tags t ON t.id = s.tag_id LEFT JOIN franchises f ON f.id = s.franchise_id
      WHERE s.page = $1 ORDER BY s.position, s.id`,
    [page],
  );
  return rows.map(shelfJson);
}

/** The shelves of one page, filled with cards for this viewer. */
export async function getPageShelves(page, userId) {
  if (!PAGES.includes(page)) throw notFound('Unknown page.');
  const shelves = await shelvesFor(page);
  const badges = await badgeSettings();
  return Promise.all(
    shelves
      .filter((s) => SHELF_KINDS[s.kind] && (!SHELF_KINDS[s.kind].personal || userId))
      .map(async (s) => {
        const kind = SHELF_KINDS[s.kind];
        const itemType = page === 'home' ? s.itemType : page;
        if (kind.noItems) return { ...s, itemType };
        const params = kind.needs ? [itemType, s.tagId ?? s.franchiseId] : kind.param ? [itemType, kind.param(badges)] : [itemType];
        const extra = hasAllTags(s.filterTags.map((t) => t.id), params.length + 2);
        const items = await listCards({
          userId,
          where: `($2::text IS NULL OR i.type = $2) AND (${kind.where || 'TRUE'}) AND ${extra.where}`,
          params: [...params, ...extra.params],
          orderBy: kind.orderBy,
          join: kind.join,
          limit: SHELF_SIZE,
        });
        return { ...s, itemType, items };
      }),
  );
}

export async function adminShelves() {
  const pages = {};
  for (const page of PAGES) pages[page] = await shelvesFor(page);
  const kinds = Object.entries(SHELF_KINDS).map(([id, k]) => ({ id, label: k.label, needs: k.needs ?? null, filterable: !k.noItems }));
  return { pages, kinds, tags: await listTags(), franchises: await many('SELECT id, name FROM franchises ORDER BY lower(name)') };
}

/** Replace a page's shelves with this ordered list. */
export async function saveShelves(page, list) {
  if (!PAGES.includes(page)) throw notFound('Unknown page.');
  if (!Array.isArray(list) || list.length > 30) throw badRequest('Send up to 30 shelves.');
  const clean = list.map((s, i) => {
    const kind = SHELF_KINDS[s?.kind];
    if (!kind) throw badRequest(`Shelf ${i + 1}: unknown kind.`);
    const title = typeof s.title === 'string' ? s.title.trim().slice(0, 80) : '';
    if (!title) throw badRequest(`Shelf ${i + 1} needs a title.`);
    const itemType = page === 'home' && ['movie', 'show', 'game'].includes(s.itemType) ? s.itemType : null;
    const tagId = kind.needs === 'tag' ? Number(s.tagId) || null : null;
    const franchiseId = kind.needs === 'franchise' ? Number(s.franchiseId) || null : null;
    if (kind.needs === 'tag' && !tagId) throw badRequest(`"${title}": pick a tag.`);
    if (kind.needs === 'franchise' && !franchiseId) throw badRequest(`"${title}": pick a franchise.`);
    const filterTagIds = kind.noItems ? [] : parseTagIds(s.filterTagIds);
    if (Array.isArray(s.filterTagIds) && s.filterTagIds.length > MAX_FILTER_TAGS) throw badRequest(`"${title}": up to ${MAX_FILTER_TAGS} filters.`);
    return { title, kind: s.kind, itemType, tagId, franchiseId, filterTagIds };
  });
  await transaction(async (db) => {
    await db.run('DELETE FROM shelves WHERE page = $1', [page]);
    for (const [position, s] of clean.entries()) {
      await db.run(
        `INSERT INTO shelves (page, position, title, kind, item_type, tag_id, franchise_id, filter_tag_ids)
         SELECT $1, $2, $3, $4, $5, $6, $7, coalesce(array_agg(t.id ORDER BY t.id), '{}') FROM tags t WHERE t.id = ANY($8::int[])`,
        [page, position, s.title, s.kind, s.itemType, s.tagId, s.franchiseId, s.filterTagIds],
      );
    }
  });
  return shelvesFor(page);
}

// ── Tags ────────────────────────────────────────────────────────────────
export async function listTags() {
  return many(
    `SELECT t.id, t.name, t.is_genre AS "isGenre", count(it.item_id)::int AS items
       FROM tags t LEFT JOIN item_tags it ON it.tag_id = t.id
      GROUP BY t.id ORDER BY t.is_genre DESC, lower(t.name)`,
  );
}

const cleanTagName = (name) => (typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, 40) : '');

/** Find a tag by name (any case) or create it. `db` may be a transaction client. */
export async function ensureTag(name, db = { one }) {
  const clean = cleanTagName(name);
  if (!clean) throw badRequest('Tag names cannot be empty.');
  const found = await db.one('SELECT id FROM tags WHERE lower(name) = lower($1)', [clean]);
  if (found) return found.id;
  return (await db.one('INSERT INTO tags (name) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id', [clean]))?.id
    ?? (await db.one('SELECT id FROM tags WHERE lower(name) = lower($1)', [clean])).id;
}

/** Set exactly these tags on an item. */
export async function setItemTags(itemId, names) {
  if (!Array.isArray(names) || names.length > 20) throw badRequest('Send up to 20 tags.');
  if (!(await one('SELECT 1 FROM items WHERE id = $1', [itemId]))) throw notFound('Item not found.');
  await transaction(async (db) => {
    const ids = [];
    for (const name of names) ids.push(await ensureTag(name, db));
    await db.run('DELETE FROM item_tags WHERE item_id = $1', [itemId]);
    for (const id of new Set(ids)) await db.run('INSERT INTO item_tags (tag_id, item_id) VALUES ($1, $2)', [id, itemId]);
  });
  return itemTags(itemId);
}

export async function itemTags(itemId) {
  return many(
    `SELECT t.id, t.name, t.is_genre AS "isGenre" FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE it.item_id = $1 ORDER BY t.is_genre DESC, lower(t.name)`,
    [itemId],
  );
}

/** Tag a set of items by source id (used by bulk import: "Popular", "Top rated"…). */
export async function tagBySource(tagName, source, type, sourceIds) {
  if (!sourceIds.length) return;
  const tagId = await ensureTag(tagName);
  await run(
    `INSERT INTO item_tags (tag_id, item_id)
     SELECT $1, id FROM items WHERE source = $2 AND type = $3 AND source_id = ANY($4::text[])
     ON CONFLICT DO NOTHING`,
    [tagId, source, type, sourceIds],
  );
}

export async function renameTag(id, name) {
  const clean = cleanTagName(name);
  if (!clean) throw badRequest('Tag names cannot be empty.');
  if (!(await run('UPDATE tags SET name = $2 WHERE id = $1', [id, clean]))) throw notFound('Tag not found.');
}

export async function deleteTag(id) {
  if (!(await run('DELETE FROM tags WHERE id = $1', [id]))) throw notFound('Tag not found.');
}
