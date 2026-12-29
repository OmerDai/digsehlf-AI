// Starts DigShelf: migrate the database, then listen for requests.
import { createApp } from './app.js';
import { config } from './config.js';
import { migrate } from './migrate.js';
import { startAutoRefresh } from './services/auto-refresh.js';
import { backfillGenres } from './services/genres.js';

await migrate();
createApp().listen(config.port, () => {
  console.log(`DigShelf is running on http://localhost:${config.port}`);
});
startAutoRefresh();
// Titles imported before genres existed get theirs in the background.
setTimeout(() => backfillGenres().catch((error) => console.error('Genre backfill failed:', error)), 5_000).unref();
