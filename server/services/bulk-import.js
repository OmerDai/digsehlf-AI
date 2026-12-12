// Bulk import: fill the catalog from a ready-made list (e.g. TMDB "Popular movies").
//
// One job runs at a time, in the background, inside the web server. Its progress
// lives in memory: the admin page asks for it every couple of seconds. If the
// server restarts mid-job, just start it again — titles already added are skipped.
import { many } from '../db.js';
import { HttpError, badRequest } from '../lib/errors.js';
import { importItem, sourceFor, sourceStatus } from './importer.js';
import { mapLimit } from './sources/http.js';
import * as igdb from './sources/igdb.js';
import * as tmdb from './sources/tmdb.js';

export const MAX_COUNT = 1000;
// Shows make many requests each (one per season), so fewer run side by side.
const PARALLEL = { movie: 3, show: 2, game: 1 };

let job = null;

/** The lists an admin can pick from, per type. */
export function availableLists() {
  const pick = (lists) => Object.entries(lists).map(([id, l]) => ({ id, label: l.label }));
  return { movie: pick(tmdb.LISTS.movie), show: pick(tmdb.LISTS.show), game: pick(igdb.LISTS) };
}

function listLabel(type, list) {
  return (type === 'game' ? igdb.LISTS[list] : tmdb.LISTS[type][list])?.label;
}

/** A copy of the current job's progress (safe to send to the browser). */
export function getJob() {
  if (!job) return null;
  const { cancelRequested, ...visible } = job;
  return { ...visible, errors: job.errors.slice(-10) };
}

export function cancelJob() {
  if (job?.status === 'running') job.cancelRequested = true;
  return getJob();
}

export function startJob({ type, list, count }) {
  if (job?.status === 'running') throw new HttpError(409, 'A bulk import is already running.', 'CONFLICT');
  if (!listLabel(type, list)) throw badRequest('Unknown list.');
  if (!sourceStatus()[sourceFor(type)]) {
    throw new HttpError(503, `${sourceFor(type).toUpperCase()} is not set up on this server.`, 'SOURCE_NOT_CONFIGURED');
  }

  job = {
    type,
    list,
    listLabel: listLabel(type, list),
    requested: count,
    status: 'running', // running → done | cancelled | failed
    phase: 'Finding titles…',
    total: 0, // titles on the list
    processed: 0,
    imported: 0,
    skipped: 0, // already in DigShelf
    failed: 0,
    current: null,
    errors: [],
    startedAt: new Date().toISOString(),
    finishedAt: null,
    cancelRequested: false,
  };
  run(job).catch((error) => {
    job.status = 'failed';
    job.phase = error.message;
    job.finishedAt = new Date().toISOString();
  });
  return getJob();
}

async function run(current) {
  const { type, list, requested } = current;
  const entries = type === 'game' ? await igdb.listIds(list, requested) : await tmdb.listIds(type, list, requested);

  // Skip what is already here without asking the source again.
  const existing = await many('SELECT source_id FROM items WHERE source = $1 AND type = $2 AND source_id = ANY($3::text[])', [
    sourceFor(type),
    type,
    entries.map((e) => e.sourceId),
  ]);
  const have = new Set(existing.map((e) => e.source_id));
  current.total = entries.length;
  current.skipped = entries.filter((e) => have.has(e.sourceId)).length;
  current.processed = current.skipped;
  current.phase = 'Importing…';

  await mapLimit(
    entries.filter((e) => !have.has(e.sourceId)),
    PARALLEL[type],
    async (entry) => {
      if (current.cancelRequested) return;
      current.current = entry.title;
      try {
        await importItem(type, entry.sourceId);
        current.imported++;
      } catch (error) {
        if (error.status === 409) current.skipped++;
        else {
          current.failed++;
          current.errors.push(`${entry.title}: ${error.message}`);
        }
      }
      current.processed++;
    },
  );

  current.current = null;
  current.status = current.cancelRequested ? 'cancelled' : 'done';
  current.phase = current.cancelRequested ? 'Stopped' : 'Finished';
  current.finishedAt = new Date().toISOString();
}

/** For tests: wait until the running job ends. */
export async function waitForJob() {
  while (job?.status === 'running') await new Promise((resolve) => setTimeout(resolve, 20));
  return getJob();
}
