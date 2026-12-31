// Starts DigShelf: migrate the database, then listen for requests.
import { createApp } from './app.js';
import { config } from './config.js';
import { migrate } from './migrate.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle } from './services/bundle.js';
import { startAutoRefresh } from './services/auto-refresh.js';
import { backfillGenres } from './services/genres.js';

await migrate();
// One minified script + stylesheet for visitors (BUNDLE=0 turns it off, BUNDLE=1 turns it on in development).
if (process.env.BUNDLE === '1' || (config.isProduction && process.env.BUNDLE !== '0')) {
  const names = await buildBundle(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public'));
  if (names) console.log(`Frontend bundled: ${names.js}, ${names.css}`);
}
createApp().listen(config.port, () => {
  console.log(`DigShelf is running on http://localhost:${config.port}`);
});
startAutoRefresh();
// Titles imported before genres existed get theirs in the background.
setTimeout(() => backfillGenres().catch((error) => console.error('Genre backfill failed:', error)), 5_000).unref();
