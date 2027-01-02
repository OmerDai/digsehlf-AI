// Starts DigShelf: migrate the database, then listen for requests.
import { createApp } from './app.js';
import { config } from './config.js';
import { migrate } from './migrate.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle } from './services/bundle.js';
import { startAutoRefresh } from './services/auto-refresh.js';
import { backfillGenres } from './services/genres.js';
import { pool } from './db.js';

await migrate();
// One minified script + stylesheet for visitors (BUNDLE=0 turns it off, BUNDLE=1 turns it on in development).
if (process.env.BUNDLE === '1' || (config.isProduction && process.env.BUNDLE !== '0')) {
  const names = await buildBundle(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public'));
  if (names) console.log(`Frontend bundled: ${names.js}, ${names.css}`);
}
const server = createApp().listen(config.port, () => {
  console.log(`DigShelf is running on http://localhost:${config.port}`);
});

// On a new deploy the host asks the old server to stop (SIGTERM). Finish the requests that
// are already running instead of cutting them off, then close the database connections.
let stopping = false;
function stop(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received: finishing open requests, then stopping.`);
  setTimeout(() => process.exit(0), 10_000).unref(); // never wait longer than 10 seconds
  server.close(() => pool.end().finally(() => process.exit(0)));
  server.closeIdleConnections();
}
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
startAutoRefresh();
// Titles imported before genres existed get theirs in the background.
setTimeout(() => backfillGenres().catch((error) => console.error('Genre backfill failed:', error)), 5_000).unref();
