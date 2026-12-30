// Fills an EMPTY, throwaway database with the fictional catalog and demo members.
// Usage: DATABASE_URL=postgres://… node seed-demo.mjs   (run `npm run migrate` on it first)
import { createRequire } from 'node:module';
import { titles } from './titles.mjs';
if (!/digshelf_demo/.test(process.env.DATABASE_URL || '')) throw new Error('For safety the database name must contain "digshelf_demo".');
const require = createRequire(import.meta.url);
const pg = require('../../node_modules/pg');
const { hashPassword } = await import('../../server/auth.js');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const id = async (sql, p) => (await q(`${sql} RETURNING id`, p))[0].id;

if ((await q('SELECT 1 FROM users LIMIT 1')).length) throw new Error('This database already has members. Use a fresh one.');
const now = Date.now();
const ago = (hours) => new Date(now - hours * 3600e3);
let s = 42;
const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;

// ── Catalog ──
const items = {}, episodes = {}, tags = {}, people = {};
const person = async (name) => (people[name] ??= await id('INSERT INTO people (name, details_fetched_at, wikidata_fetched_at) VALUES ($1, now(), now())', [name]));
const actors = ['Noor Haddix', 'Callum Reyes-Ward', 'Ilse Brandt', 'Jonah Pike', 'Mirela Costa', 'Teddy Okafor', 'Sunniva Lake', 'Arlo Finch', 'Beatriz Amaro', 'Hugo Lindqvist', 'Wren Castellan', 'Priya Solace'];
const names = ['Mara', 'Silas', 'Dr. Voss', 'Junie', 'The Keeper', 'Oskar', 'Lena', 'Agent Pell', 'Rosalind', 'Kit'];
for (const [i, t] of [...titles].reverse().entries()) {
  const itemId = (items[t.key] = await id(
    `INSERT INTO items (type, title, release_date, runtime_minutes, description, poster_url, studio, genres_checked_at, last_refreshed_at, source_status, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,now(),now(),'Released',$8)`,
    [t.type, t.title, t.date, t.min, t.about, `/demo-posters/${t.key}.jpg`, t.studio ?? null, ago(900 - i * 20)]));
  for (const g of t.genres) {
    tags[g] ??= await id('INSERT INTO tags (name, is_genre) VALUES ($1, true)', [g]);
    await q('INSERT INTO item_tags VALUES ($1,$2)', [tags[g], itemId]);
  }
  if (t.by) await q(`INSERT INTO credits (item_id, person_id, kind, role) VALUES ($1,$2,'crew',$3)`, [itemId, await person(t.by), t.type === 'movie' ? 'Director' : 'Creator']);
  if (t.type !== 'game') for (let k = 0; k < 6; k++) {
    await q(`INSERT INTO credits (item_id, person_id, kind, character, sort_order) VALUES ($1,$2,'cast',$3,$4)`, [itemId, await person(actors[(i * 5 + k) % actors.length]), names[(i * 3 + k) % names.length], k]);
  }
  const epNames = ['Pilot Light', 'The Long Way In', 'Dead Reckoning', 'Salt and Paper', 'Nobody Signs for It', 'Half a Key', 'What the Tide Kept', 'Low Lamps', 'A Second Name', 'Paid in Full'];
  episodes[t.key] = [];
  for (const [si, n] of (t.seasons ?? []).entries()) for (let e = 0; e < n; e++) {
    const air = new Date(`${t.date}T00:00:00Z`); air.setUTCDate(air.getUTCDate() + si * 364 + e * 7);
    const ep = await id('INSERT INTO episodes (item_id, season_number, episode_number, title, runtime_minutes, air_date) VALUES ($1,$2,$3,$4,$5,$6)', [itemId, si + 1, e + 1, epNames[(e + si * 3) % 10], t.min + ((e * 7) % 9) - 4, air.toISOString().slice(0, 10)]);
    episodes[t.key].push({ id: ep, aired: air.getTime() <= now });
  }
}

// ── Members ── (first one is the account used for the screenshots)
const password = await hashPassword('demo-password');
const users = {};
for (const u of ['maya', 'theo_plays', 'junebug', 'kasimir', 'lou_reads_credits', 'ferngully9']) users[u] = await id('INSERT INTO users (username, email, password_hash, created_at) VALUES ($1,$2,$3,$4)', [u, `${u}@example.com`, password, ago(24 * 212)]);

const log = []; // written at the end, oldest first, because the feed pages by id
const act = (u, kind, key, hours, extra = {}) => log.push([users[u], kind, items[key], extra.review ?? null, extra.rating ?? null, extra.count ?? null, ago(hours)]);
async function track(u, key, { status = 'completed', rating = null, liked = false, fav = false, eps = 0, review, hours = 100, want = false }) {
  const t = titles.find((x) => x.key === key);
  await q(`INSERT INTO user_items (user_id, item_id, status, liked, rating, in_watchlist, watchlist_added_at, favorite_at, updated_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)`,
    [users[u], items[key], want || t.type === 'show' ? 'not_started' : status, liked, rating, want, want ? ago(hours) : null, fav ? ago(hours) : null, ago(hours)]);
  if (want) return;
  if (t.type === 'show') {
    const list = episodes[key].filter((e) => e.aired).slice(0, eps || Infinity);
    for (const [i, e] of list.entries()) await q('INSERT INTO user_episodes (user_id, episode_id, watched_at, rating) VALUES ($1,$2,$3,$4)', [users[u], e.id, ago(hours + (list.length - i) * 20), u === 'maya' ? 7 + (i * 5) % 4 : null]);
    await act(u, 'episodes', key, hours + 0.3, { count: Math.min(list.length, 3) });
  } else await act(u, status === 'in_progress' ? 'started' : t.type === 'game' ? 'completed' : 'watched', key, hours + 0.3);
  if (rating !== null) await act(u, 'rated', key, hours + 0.2, { rating });
  if (liked) await act(u, 'liked', key, hours + 0.1);
  if (review) await act(u, 'reviewed', key, hours, { review: await id('INSERT INTO reviews (user_id, item_id, body, created_at, updated_at) VALUES ($1,$2,$3,$4,$4)', [users[u], items[key], review, ago(hours)]) });
}
await track('maya', 'salt', { rating: 95, liked: true, fav: true, hours: 30, review: 'The lamp-room scene is ten minutes of one person listening. I did not breathe.' });
await track('maya', 'paper', { rating: 82, liked: true, fav: true, hours: 210 });
await track('maya', 'motel', { rating: 78, fav: true, hours: 420 });
await track('maya', 'orchard', { rating: 67, hours: 500 });
await track('maya', 'nine', { rating: 88, liked: true, fav: true, hours: 640 });
await track('maya', 'harbour', { eps: 18, rating: 90, liked: true, fav: true, hours: 5 });
await track('maya', 'night', { eps: 11, rating: 84, fav: true, hours: 52 });
await track('maya', 'kitchen', { rating: 86, liked: true, fav: true, hours: 300 });
await track('maya', 'crow', { eps: 4, rating: 74, hours: 130 });
await track('maya', 'route', { eps: 2, hours: 75 });
await track('maya', 'moss', { rating: 96, liked: true, fav: true, hours: 160 });
await track('maya', 'whale', { rating: 91, liked: true, fav: true, hours: 350 });
await track('maya', 'ember', { status: 'in_progress', rating: 80, hours: 12 });
await track('maya', 'tinker', { rating: 72, fav: true, hours: 700 });
for (const [k, h] of [['fires', 20], ['moons', 26], ['sundial', 60], ['goodnight', 90], ['frame', 140], ['hollow', 190], ['vanta', 240]]) await track('maya', k, { want: true, hours: h });

await track('theo_plays', 'ember', { rating: 93, liked: true, hours: 1.5, review: 'I drew a perfect coastline and then had to burn it to save a village. Ten out of ten, would grieve again.' });
await track('theo_plays', 'vanta', { rating: 81, hours: 40 });
await track('theo_plays', 'moss', { rating: 90, liked: true, hours: 260 });
await track('theo_plays', 'hollow', { rating: 87, hours: 380 });
await track('junebug', 'goodnight', { rating: 82, liked: true, hours: 3, review: 'Fell asleep at 9pm the next day out of pure respect.' });
await track('junebug', 'salt', { rating: 88, hours: 48 });
await track('junebug', 'kitchen', { rating: 95, liked: true, hours: 70, review: 'Mr. Adeyemi solving a robbery via a casserole dish is the peak of the genre.' });
await track('kasimir', 'harbour', { rating: 85, eps: 24, liked: true, hours: 8 });
await track('kasimir', 'nine', { rating: 50, hours: 28, review: 'Great knocking. Not enough answering.' });
await track('kasimir', 'route', { rating: 82, eps: 3, hours: 64 });
await track('kasimir', 'salt', { rating: 91, hours: 130 });
await track('lou_reads_credits', 'paper', { rating: 92, liked: true, hours: 18, review: 'Stayed for the credits. The weather balloons have their own cast list.' });
await track('lou_reads_credits', 'crow', { rating: 89, liked: true, hours: 34 });
await track('lou_reads_credits', 'motel', { rating: 70, hours: 170 });
await track('ferngully9', 'whale', { rating: 97, liked: true, hours: 11 });
await track('ferngully9', 'moss', { rating: 94, liked: true, hours: 58, review: 'Woke the first giant, said sorry out loud, kept going.' });
await track('ferngully9', 'night', { rating: 80, hours: 150 });
for (const u of ['theo_plays', 'junebug', 'kasimir', 'lou_reads_credits']) await q('INSERT INTO follows VALUES ($1,$2)', [users.maya, users[u]]);
for (const u of ['theo_plays', 'junebug', 'ferngully9']) await q('INSERT INTO follows VALUES ($1,$2)', [users[u], users.maya]);

// ── One franchise that spans a film, a show and a game ──
const fr = await id('INSERT INTO franchises (name, tagline, description) VALUES ($1,$2,$3)', ['The Lantern Coast', 'One shoreline. Three ways in.', 'A film, a series and a game set along the same stretch of haunted coast, each picking up a light the last one left on.']);
for (const [i, k] of ['crow', 'moss', 'salt', 'moons', 'sundial'].entries()) await q('INSERT INTO franchise_items VALUES ($1,$2,$3)', [fr, items[k], i]);
await q(`INSERT INTO franchise_lists (franchise_id, name, kind, position) VALUES ($1,'Release order','release',1),($1,'Top rated','rating',2)`, [fr]);
for (const a of log.sort((x, y) => x[6] - y[6])) await q('INSERT INTO activities (user_id, kind, item_id, review_id, rating, episode_count, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', a);
console.log('Demo data ready:', JSON.stringify(items));
await db.end();
process.exit(0);
