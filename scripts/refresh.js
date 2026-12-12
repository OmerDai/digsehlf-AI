// Usage: npm run refresh
// Refreshes ongoing shows and upcoming titles once, then exits.
// Handy as a scheduled job (cron) on your host.
import { pool } from '../server/db.js';
import { migrate } from '../server/migrate.js';
import { refreshStaleItems } from '../server/services/auto-refresh.js';

await migrate();
const summary = await refreshStaleItems({ record: true });
console.log(summary);
await pool.end();
