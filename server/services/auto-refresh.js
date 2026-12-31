// Automatic updates: keeps ongoing shows and upcoming titles fresh so new
// episodes and release dates appear on their own.
//
// Runs inside the web server every AUTO_REFRESH_HOURS hours. It can also be
// run on a schedule by your host with `npm run refresh`.
import { logImport } from './import-log.js';
import { config } from '../config.js';
import { many, one, pool, run } from '../db.js';
import { refreshItem, sourceStatus } from './importer.js';

const BATCH = 25;

/** Titles worth re-checking: still-running shows, and anything recent or not out yet. */
export async function findStaleItems(limit = BATCH) {
  const sources = sourceStatus();
  const enabled = Object.keys(sources).filter((s) => sources[s]);
  if (!enabled.length) return [];
  return many(
    `SELECT id, title FROM items
      WHERE source = ANY($1::text[]) AND source_id IS NOT NULL
        AND (last_refreshed_at IS NULL OR last_refreshed_at < now() - interval '20 hours')
        AND (
              (type = 'show' AND coalesce(source_status, '') NOT IN ('Ended', 'Canceled'))
           OR release_date IS NULL
           OR release_date > current_date - 60
        )
      ORDER BY last_refreshed_at NULLS FIRST
      LIMIT $2`,
    [enabled, limit],
  );
}

export async function refreshStaleItems({ log = console.log, record = false } = {}) {
  // Several server instances? Only one of them does the work.
  const client = await pool.connect();
  try {
    const { locked } = (await client.query('SELECT pg_try_advisory_lock(777001) AS locked')).rows[0];
    if (!locked) return { skipped: true };
    try {
      const items = await findStaleItems();
      let refreshed = 0;
      let newEpisodes = 0;
      for (const item of items) {
        try {
          const result = await refreshItem(item.id);
          refreshed++;
          newEpisodes += result.episodesAdded;
        } catch (error) {
          log(`Auto-refresh: could not refresh "${item.title}" (#${item.id}): ${error.message}`);
        }
      }
      const summary = { checked: items.length, refreshed, newEpisodes, at: new Date().toISOString() };
      await run(
        `INSERT INTO app_meta (key, value) VALUES ('last_auto_refresh', $1)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify(summary)],
      );
      if (record && items.length) await logImport({ action: 'auto_refresh', details: summary });
      if (items.length) log(`Auto-refresh: refreshed ${refreshed}/${items.length} titles, ${newEpisodes} new episodes.`);
      return summary;
    } finally {
      await client.query('SELECT pg_advisory_unlock(777001)');
    }
  } finally {
    client.release();
  }
}

export async function lastAutoRefresh() {
  const row = await one(`SELECT value FROM app_meta WHERE key = 'last_auto_refresh'`);
  return row ? JSON.parse(row.value) : null;
}

let running = false;
let lastStart = 0;
function tick() {
  if (running) return;
  running = true;
  lastStart = Date.now();
  refreshStaleItems({ record: true })
    .catch((error) => console.error('Auto-refresh failed:', error))
    .finally(() => (running = false));
}

export function startAutoRefresh() {
  if (!config.autoRefreshHours) return;
  setTimeout(tick, 60_000).unref();
  setInterval(tick, config.autoRefreshHours * 60 * 60 * 1000).unref();
}

/**
 * Catch up when the timer was missed: hosts that put idle servers to sleep (free plans)
 * stop timers too. Called on visits; starts a refresh in the background when the last one
 * is overdue. Checks the database at most every 10 minutes.
 */
let lastCheck = 0;
export function refreshIfOverdue() {
  if (!config.autoRefreshHours || running || Date.now() - lastCheck < 10 * 60_000) return;
  lastCheck = Date.now();
  const due = config.autoRefreshHours * 60 * 60 * 1000;
  if (Date.now() - lastStart < due) return;
  lastAutoRefresh()
    .then((last) => {
      if (!last?.at || Date.now() - new Date(last.at).getTime() > due) tick();
      else lastStart = new Date(last.at).getTime();
    })
    .catch(() => {});
}
