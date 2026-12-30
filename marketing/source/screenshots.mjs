// Real screenshots of the running app, using the demo catalog from seed-demo.mjs.
// Usage: APP=http://localhost:3999 node screenshots.mjs
import { join } from 'node:path';
import { launch, out, SRC } from './browser.mjs';
const APP = process.env.APP || 'http://localhost:3999';
// Pick a time zone where it is about 7 pm, so the greeting always reads "Good evening".
const ahead = (19 - new Date().getUTCHours() + 36) % 24 - 12;
const EVENING = `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;
const browser = await launch();
const lists = await Promise.all(['movie', 'show', 'game'].map(async (type) => (await (await fetch(`${APP}/api/items?type=${type}&limit=90`)).json()).items));
const items = Object.fromEntries(lists.flat().map((i) => [i.title, i.id]));
const HISTORY = `Title,Year,Type,Rating,Watched date,Status
The Salt Lantern,2026,movie,4.5,2026-11-29,finished
Paper Satellites,2025,movie,4,2025-07-02,finished
Mossbound,2025,game,5,2025-05-11,finished
Harbour Nine,2023,show,4.5,,in progress
A Map of Small Fires,2027,movie,,,want to watch
`;
const toGrid = (p) => p.evaluate(() => { const all = [...document.querySelectorAll('.section-head, h2')].findLast((e) => /^All /.test(e.textContent.trim())); window.scrollTo(0, all.getBoundingClientRect().top + scrollY - (innerWidth < 600 ? 180 : 100)); });
async function session(device, viewport, login) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, locale: 'en-US', timezoneId: EVENING, reducedMotion: 'reduce', isMobile: device === 'mobile', hasTouch: device === 'mobile' });
  await context.route('**/demo-posters/*', (r) => r.fulfill({ path: join(SRC, 'posters', r.request().url().split('/').pop()) }));
  const page = await context.newPage();
  if (login) {
    const r = await context.request.post(`${APP}/api/auth/login`, { data: { login: 'maya', password: 'demo-password' } });
    if (!r.ok()) throw new Error('Log-in failed: seed the demo database first.');
  }
  const shot = async (path, name, prepare) => {
    await page.goto(APP + path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const tip = page.getByRole('button', { name: 'Got it' }); // the one-time rating explainer
    if (await tip.isVisible()) { await tip.click(); await page.waitForTimeout(500); }
    if (prepare) { await prepare(page); await page.waitForTimeout(600); }
    await page.screenshot({ path: out(`screenshots/${device}/${name}.jpg`), type: 'jpeg', quality: 92 });
  };
  return { shot, close: () => context.close() };
}
for (const [device, viewport] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
  const visitor = await session(device, viewport, false);
  await visitor.shot('/', 'home-visitor');
  await visitor.shot('/register', 'sign-up');
  await visitor.close();
  const m = await session(device, viewport, true);
  await m.shot('/', 'home');
  await m.shot('/movies', 'movies', toGrid);
  await m.shot('/games', 'games', toGrid);
  await m.shot(`/item/${items['The Salt Lantern']}`, 'movie-page');
  await m.shot(`/item/${items['The Salt Lantern']}`, 'rating', (p) => p.evaluate(() => { const b = [...document.querySelectorAll('*')].find((e) => /^your rating$/i.test(e.textContent.trim())); window.scrollTo(0, b.getBoundingClientRect().top + scrollY - (innerWidth < 600 ? 330 : 420)); }));
  await m.shot(`/item/${items['Mossbound']}`, 'game-page');
  await m.shot(`/item/${items['Harbour Nine']}`, 'show-page');
  await m.shot(`/item/${items['Harbour Nine']}`, 'episodes', (p) => p.locator('.episodes, .episodes-section, #episodes').first().scrollIntoViewIfNeeded().catch(() => {}));
  await m.shot(`/item/${items['Harbour Nine']}`, 'show-progress', (p) => p.evaluate((up) => { const b = document.querySelector('.show-progress'); window.scrollTo(0, b.getBoundingClientRect().top + scrollY - up); }, device === 'mobile' ? 480 : 400));
  await m.shot('/u/maya', 'profile');
  await m.shot('/u/maya', 'profile-stats', (p) => p.evaluate((up) => { const b = document.querySelector('.stat-tile'); window.scrollTo(0, b.getBoundingClientRect().top + scrollY - up); }, device === 'mobile' ? 185 : 90));
  await m.shot('/feed', 'feed');
  await m.shot('/u/maya/watchlist', 'watchlist', (p) => p.evaluate(() => window.scrollTo(0, document.querySelector('.tabs, [class*=tab]')?.getBoundingClientRect().top + scrollY - (innerWidth < 600 ? 170 : 90))));
  await m.shot('/franchise/1', 'franchise');
  await m.shot('/import', 'import');
  await m.shot('/import', 'import-review', (p) => p.setInputFiles('#import-files', { name: 'my-history.csv', mimeType: 'text/csv', buffer: Buffer.from(HISTORY) }));
  await m.close();
}
await browser.close();
