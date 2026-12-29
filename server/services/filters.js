// Filters shared by the browse grids and the shelves: "has all these tags/genres"
// and "new" / "coming soon" (using the admin's badge settings).
//
// Every function returns SQL that only uses numbered placeholders, starting at
// `next`; the values go in `params`. Nothing from the request goes into the SQL text.

export const WHENS = ['new', 'soon'];
export const MAX_FILTER_TAGS = 5;

/** "1,2,3" or [1, 2, 3] → distinct positive ints (at most MAX_FILTER_TAGS). */
export function parseTagIds(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(',');
  const ids = [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  return ids.slice(0, MAX_FILTER_TAGS);
}

/** Items that have every one of these tags. */
export function hasAllTags(tagIds, next) {
  if (!tagIds.length) return { where: 'TRUE', params: [] };
  return {
    where: `(SELECT count(*) FROM item_tags ft WHERE ft.item_id = i.id AND ft.tag_id = ANY($${next}::int[])) = ${tagIds.length}`,
    params: [tagIds],
  };
}

/** Out in the last `newDays` days, or not out yet (within `soonDays`, 0 = any). */
export function releaseWindow(when, badges, next) {
  if (when === 'new') return { where: `i.release_date BETWEEN current_date - $${next}::int AND current_date`, params: [badges.newDays] };
  if (when === 'soon') return { where: `i.release_date > current_date AND ($${next}::int = 0 OR i.release_date <= current_date + $${next}::int)`, params: [badges.soonDays] };
  return { where: 'TRUE', params: [] };
}

/** Join several filters; `next` is the first free placeholder number. */
export function combine(next, ...makers) {
  const where = [];
  const params = [];
  for (const make of makers) {
    const part = make(next + params.length);
    where.push(part.where);
    params.push(...part.params);
  }
  return { where: where.join(' AND '), params };
}
