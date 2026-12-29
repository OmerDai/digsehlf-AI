// Data checks: catch imported data that is probably wrong, so an admin can look.
//
// Length check: a title is flagged when its length is much bigger than usual
// for its type — `factor` times the median (the middle value, which a few
// broken titles can't drag up the way they drag up the average).
// For shows the length is the typical episode; for games it's time to beat.
import { many, one, run } from '../db.js';
import { badRequest, notFound } from '../lib/errors.js';

export const LENGTH_CHECK = 'length';
export const FACTORS = [2, 3, 5, 10];
export const DEFAULT_FACTOR = 3;

/** Per type: how many titles have a length, their average and median (minutes). */
export async function lengthStats() {
  const rows = await many(
    `SELECT type, count(*)::int AS count, round(avg(runtime_minutes))::int AS average,
            round(percentile_cont(0.5) WITHIN GROUP (ORDER BY runtime_minutes))::int AS median
       FROM items WHERE runtime_minutes > 0 GROUP BY type`,
  );
  return Object.fromEntries(rows.map((r) => [r.type, { count: r.count, average: r.average, median: r.median }]));
}

/**
 * Titles that are suspiciously long for their type, longest-for-their-type first.
 * Titles an admin marked as correct (at their current length) are left out.
 */
export async function lengthCheck(factor = DEFAULT_FACTOR) {
  const f = Number(factor);
  if (!FACTORS.includes(f)) throw badRequest(`Pick one of: ${FACTORS.join(', ')} times the usual length.`);
  const stats = await lengthStats();
  const rows = await many(
    `WITH med AS (
       SELECT type, percentile_cont(0.5) WITHIN GROUP (ORDER BY runtime_minutes) AS median
         FROM items WHERE runtime_minutes > 0 GROUP BY type
     )
     SELECT i.id, i.type, i.title, i.poster_url, i.release_date, i.runtime_minutes, i.runtime_locked, i.source, i.source_url,
            round((i.runtime_minutes / med.median)::numeric, 1)::float AS ratio
       FROM items i JOIN med ON med.type = i.type
      WHERE med.median > 0 AND i.runtime_minutes > med.median * $1
        AND NOT EXISTS (SELECT 1 FROM data_check_ok ok
                         WHERE ok.item_id = i.id AND ok.check_name = $2 AND ok.runtime_minutes IS NOT DISTINCT FROM i.runtime_minutes)
      ORDER BY ratio DESC, i.title
      LIMIT 300`,
    [f, LENGTH_CHECK],
  );
  const okCount = (await one('SELECT count(*)::int AS n FROM data_check_ok WHERE check_name = $1', [LENGTH_CHECK])).n;
  return {
    factor: f,
    factors: FACTORS,
    stats,
    okCount,
    flagged: rows.map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      posterUrl: r.poster_url,
      releaseDate: r.release_date,
      runtimeMinutes: r.runtime_minutes,
      runtimeLocked: r.runtime_locked,
      source: r.source,
      sourceUrl: r.source_url,
      ratio: r.ratio,
    })),
  };
}

/** How many titles the length check flags at the default setting (for the admin dashboard). */
export async function lengthCheckCount() {
  return (await lengthCheck(DEFAULT_FACTOR)).flagged.length;
}

/** "I checked this, the length is right." */
export async function markLengthOk(itemId, adminId) {
  const item = await one('SELECT runtime_minutes FROM items WHERE id = $1', [itemId]);
  if (!item) throw notFound('Item not found.');
  await run(
    `INSERT INTO data_check_ok (item_id, check_name, runtime_minutes, checked_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (item_id, check_name) DO UPDATE SET runtime_minutes = EXCLUDED.runtime_minutes,
            checked_by = EXCLUDED.checked_by, checked_at = now()`,
    [itemId, LENGTH_CHECK, item.runtime_minutes, adminId],
  );
}

/** Forget every "this is right" mark, so all suspicious titles show again. */
export async function resetLengthOks() {
  await run('DELETE FROM data_check_ok WHERE check_name = $1', [LENGTH_CHECK]);
}
