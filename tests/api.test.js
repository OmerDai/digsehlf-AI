// End-to-end API tests against a real (test) Postgres database.
// Run with: TEST_DATABASE_URL=postgres://… npm test
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://digshelf:digshelf@localhost:5432/digshelf_test';
process.env.TMDB_READ_TOKEN = 'test-token';
process.env.IGDB_CLIENT_ID = 'test-id';
process.env.IGDB_CLIENT_SECRET = 'test-secret';
process.env.ADMIN_EMAILS = 'admin@example.com';
process.env.AUTO_REFRESH_HOURS = '0';

const { installFakeSources, airMoreEpisodes } = await import('./fixtures/fake-sources.js');
installFakeSources();
const { pool } = await import('../server/db.js');
const { migrate } = await import('../server/migrate.js');
const { createApp } = await import('../server/app.js');
const { refreshStaleItems } = await import('../server/services/auto-refresh.js');
const { waitForJob } = await import('../server/services/bulk-import.js');

let server;
let base;

/** A tiny client that keeps its own session cookie, like a browser would. */
function client() {
  let cookie = '';
  return async function call(method, path, body) {
    const res = await fetch(base + '/api' + path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data, setCookie: (v) => (cookie = v), cookie: () => cookie };
  };
}

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate({ log: () => {} });
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
});

after(async () => {
  server?.close();
  await pool.end();
});

const admin = client();
const alice = client();
const bob = client();
const guest = client();
const ids = {};

describe('accounts', () => {
  test('sign up, duplicate names, login, me', async () => {
    let r = await admin('POST', '/auth/register', { username: 'boss', email: 'admin@example.com', password: 'longpassword' });
    assert.equal(r.status, 201);
    assert.equal(r.data.user.role, 'admin');

    r = await alice('POST', '/auth/register', { username: 'alice', email: 'alice@example.com', password: 'alicepass1' });
    assert.equal(r.data.user.role, 'user');
    r = await bob('POST', '/auth/register', { username: 'ALICE', email: 'other@example.com', password: 'whatever12' });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /username is taken/);
    r = await bob('POST', '/auth/register', { username: 'bob', email: 'bob@example.com', password: 'short' });
    assert.equal(r.status, 400);
    r = await bob('POST', '/auth/register', { username: 'bob', email: 'bob@example.com', password: 'bobpassword' });
    assert.equal(r.status, 201);

    r = await guest('POST', '/auth/login', { login: 'alice', password: 'wrong-password' });
    assert.equal(r.status, 401);
    r = await alice('GET', '/auth/me');
    assert.equal(r.data.user.username, 'alice');
  });

  test('an expired session is reported as expired, not silently ignored', async () => {
    const temp = client();
    await temp('POST', '/auth/register', { username: 'temp', email: 'temp@example.com', password: 'temppassword' });
    await pool.query(`UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = (SELECT id FROM users WHERE username = 'temp')`);
    const r = await temp('PUT', '/me/items/1/watchlist', { inWatchlist: true });
    assert.equal(r.status, 401);
    assert.equal(r.data.code, 'SESSION_EXPIRED');
    const me = await temp('GET', '/auth/me');
    assert.equal(me.data.user, null);
  });

  test('admin tools are admin-only', async () => {
    assert.equal((await guest('GET', '/admin/overview')).status, 401);
    assert.equal((await alice('GET', '/admin/overview')).status, 403);
    assert.equal((await admin('GET', '/admin/overview')).status, 200);
  });

  test('cross-site writes are refused', async () => {
    const res = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 403);
  });
});

describe('import', () => {
  test('search marks titles already added', async () => {
    let r = await admin('GET', '/admin/source-search?type=movie&q=long%20orbit');
    assert.equal(r.status, 200);
    assert.equal(r.data.results[0].title, 'The Long Orbit');
    assert.equal(r.data.results[0].existingItemId, null);

    r = await admin('POST', '/admin/import', { type: 'movie', sourceId: '9001' });
    assert.equal(r.status, 201);
    ids.movie = r.data.itemId;

    r = await admin('GET', '/admin/source-search?type=movie&q=long%20orbit');
    assert.equal(r.data.results[0].existingItemId, ids.movie);

    r = await admin('POST', '/admin/import', { type: 'movie', sourceId: '9001' });
    assert.equal(r.status, 409);
    assert.equal(r.data.itemId, ids.movie);
  });

  test('a movie arrives with details, cast, crew and people', async () => {
    const { data } = await guest('GET', `/items/${ids.movie}`);
    assert.equal(data.item.title, 'The Long Orbit');
    assert.equal(data.item.runtimeMinutes, 128);
    assert.match(data.item.posterUrl, /^https:\/\/image\.tmdb\.org\//);
    assert.deepEqual(data.cast.map((c) => c.character), ['Captain Ines Varo', 'Halden']);
    assert.deepEqual(data.crew.map((c) => c.role).sort(), ['Composer', 'Director', 'Writer']);
    assert.deepEqual(data.community, { average: null, count: 0 });
    assert.equal(data.me, null);

    const mara = data.cast[0];
    const person = await guest('GET', `/people/${mara.personId}`);
    assert.equal(person.data.person.country, 'Portugal');
    assert.equal(person.data.person.birthday, '1984-06-02');
  });

  test('a show arrives with every episode (no specials) and a game with its studio', async () => {
    let r = await admin('POST', '/admin/import', { type: 'show', sourceId: '7001' });
    ids.show = r.data.itemId;
    assert.equal(r.data.episodeCount, 7);
    r = await admin('POST', '/admin/import', { type: 'game', sourceId: '3301' });
    ids.game = r.data.itemId;

    const show = await guest('GET', `/items/${ids.show}`);
    assert.equal(show.data.episodes.length, 7);
    assert.equal(show.data.crew.find((c) => c.role === 'Creator').name, 'Ada Brightwater');
    assert.equal(show.data.cast[1].character, 'Keeper Tom / Young Tom');

    const game = await guest('GET', `/items/${ids.game}`);
    assert.equal(game.data.item.studio, 'Lanternfish Studio');
    assert.equal(game.data.item.runtimeMinutes, 1800);
    assert.equal(game.data.item.releaseDate, '2022-11-03');

    // The same person (Mara Quill) is shared between the movie and the show.
    const mara = show.data.cast[0].personId;
    const person = await guest('GET', `/people/${mara}`);
    assert.equal(person.data.works.length, 2);
  });

  test('home shelves and cards carry the hover info', async () => {
    const { data } = await guest('GET', '/home');
    assert.equal(data.shelves.movie[0].keyPeople, 'Sefa Lindqvist');
    assert.equal(data.shelves.show[0].keyPeople, 'Ada Brightwater');
    assert.equal(data.shelves.show[0].seasonCount, 2);
    assert.equal(data.shelves.show[0].episodeCount, 7);
    assert.equal(data.shelves.game[0].studio, 'Lanternfish Studio');
    assert.equal(data.shelves.movie[0].me, undefined);
  });

  test('bad links are "not found"', async () => {
    assert.equal((await guest('GET', '/items/99999')).status, 404);
    assert.equal((await guest('GET', '/items/abc')).status, 404);
    assert.equal((await guest('GET', '/people/99999')).status, 404);
  });
});

describe('tracking', () => {
  test('logged-out users cannot act', async () => {
    const r = await guest('PUT', `/me/items/${ids.movie}/status`, { status: 'completed' });
    assert.equal(r.status, 401);
    assert.equal(r.data.code, 'AUTH_REQUIRED');
  });

  test('movie: like and rating need it watched; un-watching removes them', async () => {
    let r = await alice('PUT', `/me/items/${ids.movie}/like`, { liked: true });
    assert.equal(r.status, 409);
    r = await alice('PUT', `/me/items/${ids.movie}/rating`, { rating: 82 });
    assert.equal(r.status, 409);
    r = await alice('PUT', `/me/items/${ids.movie}/status`, { status: 'in_progress' });
    assert.equal(r.status, 400);

    r = await alice('PUT', `/me/items/${ids.movie}/status`, { status: 'completed' });
    assert.equal(r.data.me.status, 'completed');
    r = await alice('PUT', `/me/items/${ids.movie}/like`, { liked: true });
    assert.equal(r.data.me.liked, true);
    r = await alice('PUT', `/me/items/${ids.movie}/rating`, { rating: 95 });
    assert.equal(r.data.me.rating, 95);
    assert.deepEqual(r.data.community, { average: 95, count: 1 });

    r = await bob('PUT', `/me/items/${ids.movie}/status`, { status: 'completed' });
    r = await bob('PUT', `/me/items/${ids.movie}/rating`, { rating: 68 });
    assert.deepEqual(r.data.community, { average: 82, count: 2 });
    assert.equal((await bob('PUT', `/me/items/${ids.movie}/rating`, { rating: 101 })).status, 400);

    r = await alice('PUT', `/me/items/${ids.movie}/status`, { status: 'not_started' });
    assert.equal(r.data.me.liked, false);
    assert.equal(r.data.me.rating, null);
    assert.equal(r.data.removedLikeAndRating, true);
    assert.deepEqual(r.data.community, { average: 68, count: 1 });

    r = await bob('DELETE', `/me/items/${ids.movie}/rating`);
    assert.equal(r.data.me.rating, null);
  });

  test('game: three statuses', async () => {
    let r = await alice('PUT', `/me/items/${ids.game}/status`, { status: 'in_progress' });
    assert.equal(r.data.me.status, 'in_progress');
    r = await alice('PUT', `/me/items/${ids.game}/rating`, { rating: 67 });
    assert.equal(r.data.me.rating, 67);
    r = await alice('PUT', `/me/items/${ids.game}/status`, { status: 'completed' });
    assert.equal(r.data.me.rating, 67);
  });

  test('show: status follows episodes; continue = next after the furthest watched', async () => {
    const detail = (await alice('GET', `/items/${ids.show}`)).data;
    const ep = (s, e) => detail.episodes.find((x) => x.season === s && x.episode === e).id;
    assert.equal(detail.me.status, 'not_started');
    assert.deepEqual([detail.me.nextEpisode.season, detail.me.nextEpisode.episode], [1, 1]);
    assert.equal((await alice('PUT', `/me/items/${ids.show}/status`, { status: 'completed' })).status, 400);

    let r = await alice('PUT', `/me/episodes/${ep(1, 1)}/watched`, { watched: true });
    assert.equal(r.data.me.status, 'in_progress');
    r = await alice('PUT', `/me/episodes/${ep(2, 1)}/watched`, { watched: true });
    assert.equal(r.data.me.nextEpisode.title, 'Storm 2');
    assert.equal(r.data.me.watchedCount, 2);

    r = await alice('PUT', `/me/items/${ids.show}/like`, { liked: true });
    r = await alice('PUT', `/me/items/${ids.show}/rating`, { rating: 82 });
    r = await alice('PUT', `/me/items/${ids.show}/episodes`, { watched: true });
    assert.equal(r.data.me.status, 'completed');
    assert.equal(r.data.me.nextEpisode, null);
    assert.equal(r.data.me.rating, 82);

    r = await alice('PUT', `/me/items/${ids.show}/episodes`, { watched: false });
    assert.equal(r.data.me.status, 'not_started');
    assert.equal(r.data.me.liked, false);
    assert.equal(r.data.me.rating, null);
    assert.equal(r.data.removedLikeAndRating, true);
  });

  test('unaired episodes cannot be marked and do not count', async () => {
    const detail = (await admin('GET', `/items/${ids.show}`)).data;
    const last = detail.episodes.at(-1);
    await admin('PATCH', `/admin/episodes/${last.id}`, { title: last.title, runtimeMinutes: 50, airDate: '2999-01-01' });
    let r = await alice('PUT', `/me/episodes/${last.id}/watched`, { watched: true });
    assert.equal(r.status, 400);
    r = await alice('PUT', `/me/items/${ids.show}/episodes`, { watched: true });
    assert.equal(r.data.me.status, 'completed');
    assert.equal(r.data.me.airedCount, 6);
    assert.equal(r.data.me.nextEpisode.id, last.id);
  });

  test('watchlist is private, with up next for started shows', async () => {
    await alice('PUT', `/me/items/${ids.movie}/watchlist`, { inWatchlist: true });
    await alice('PUT', `/me/items/${ids.show}/watchlist`, { inWatchlist: true });
    const detail = (await alice('GET', `/items/${ids.show}`)).data;
    await alice('PUT', `/me/episodes/${detail.episodes[5].id}/watched`, { watched: false });

    let r = await alice('GET', '/me/watchlist');
    assert.equal(r.data.items.length, 2);
    assert.equal(r.data.upNext.length, 1);
    assert.equal(r.data.upNext[0].me.nextEpisode.title, 'Storm 2');
    assert.ok(r.data.upNext[0].me.remainingMinutes > 0);

    r = await bob('GET', '/me/watchlist');
    assert.equal(r.data.items.length, 0);
    assert.equal((await guest('GET', '/me/watchlist')).status, 401);

    const cards = (await alice('GET', '/items?type=show')).data.items;
    assert.equal(cards[0].me.inWatchlist, true);
    assert.equal(cards[0].me.status, 'in_progress');
  });
});

describe('admin editing and refresh', () => {
  test('edit details, credits with duplicates, manual items and people', async () => {
    let r = await admin('PATCH', `/admin/items/${ids.game}`, {});
    assert.equal(r.status, 400);
    r = await admin('PATCH', `/admin/items/${ids.game}`, { description: 'Edited.', posterUrl: 'javascript:alert(1)' });
    assert.equal(r.status, 400);
    r = await admin('PATCH', `/admin/items/${ids.game}`, { description: 'Edited.' });
    assert.equal(r.data.item.description, 'Edited.');

    r = await admin('POST', '/admin/people', { name: 'Rin Calder', country: 'Japan', birthday: '1979-05-05' });
    const rin = r.data.personId;
    r = await admin('POST', '/admin/people', { name: 'rin calder', birthday: '1979-05-05' });
    assert.equal(r.status, 409);

    r = await admin('GET', '/admin/people?q=rin');
    assert.equal(r.data.people[0].name, 'Rin Calder');

    r = await admin('POST', `/admin/items/${ids.game}/credits`, { kind: 'crew', personId: rin, role: 'Game Director' });
    assert.equal(r.status, 201);
    r = await admin('POST', `/admin/items/${ids.game}/credits`, { kind: 'crew', personId: rin, role: 'Game Director' });
    assert.equal(r.status, 409);
    r = await admin('POST', `/admin/items/${ids.game}/credits`, { kind: 'crew', personId: rin, role: 'Best Boy' });
    assert.equal(r.status, 400);

    const card = (await guest('GET', '/items?type=game')).data.items[0];
    assert.equal(card.keyPeople, 'Rin Calder');

    r = await admin('POST', `/admin/items/${ids.movie}/credits`, { kind: 'cast', personId: rin, character: 'Cameo' });
    const creditId = r.data.cast.find((c) => c.personId === rin).creditId;
    r = await admin('DELETE', `/admin/credits/${creditId}`);
    assert.equal(r.data.cast.some((c) => c.personId === rin), false);

    r = await admin('POST', '/admin/items', { type: 'movie', title: 'Basement Tapes', releaseDate: '2019-01-01' });
    assert.equal(r.status, 201);
    r = await admin('POST', '/admin/items', { type: 'movie', title: 'basement tapes', releaseDate: '2019-01-01' });
    assert.equal(r.status, 409);
    r = await admin('POST', `/admin/items/${r.data.itemId}/refresh`);
    assert.equal(r.status, 400);
  });

  test('refresh adds new episodes and keeps everyone\'s progress, likes and manual credits', async () => {
    const before = (await alice('GET', `/items/${ids.show}`)).data;
    await alice('PUT', `/me/items/${ids.show}/rating`, { rating: 67 });
    await admin('POST', '/admin/people', { name: 'Guest Star' });
    const guestStar = (await admin('GET', '/admin/people?q=Guest%20Star')).data.people[0].id;
    await admin('POST', `/admin/items/${ids.show}/credits`, { kind: 'cast', personId: guestStar, character: 'Visitor' });

    airMoreEpisodes(5);
    const r = await admin('POST', `/admin/items/${ids.show}/refresh`);
    assert.equal(r.status, 200);
    assert.equal(r.data.episodesAdded, 2);

    const afterRefresh = (await alice('GET', `/items/${ids.show}`)).data;
    assert.equal(afterRefresh.episodes.length, 9);
    assert.deepEqual(afterRefresh.me.watchedEpisodeIds, before.me.watchedEpisodeIds);
    assert.equal(afterRefresh.me.rating, 67);
    assert.equal(afterRefresh.me.inWatchlist, true);
    assert.ok(afterRefresh.cast.some((c) => c.name === 'Guest Star'));
    // The episode an admin pushed into the future got its real date back from the source.
    assert.equal(afterRefresh.episodes[6].airDate, '2023-03-15');
  });

  test('automatic updates pick ongoing shows and skip fresh ones', async () => {
    await pool.query(`UPDATE items SET last_refreshed_at = now() - interval '2 days'`);
    const summary = await refreshStaleItems({ log: () => {} });
    // The show is "Returning Series"; the movie and game came out years ago.
    assert.equal(summary.checked, 1);
    assert.equal(summary.refreshed, 1);
    const again = await refreshStaleItems({ log: () => {} });
    assert.equal(again.checked, 0);
  });
});

describe('bulk import', () => {
  test('imports a whole list, skips what is there, reports failures and retries when told to slow down', async () => {
    assert.equal((await alice('POST', '/admin/bulk-import', { type: 'movie', list: 'popular', count: 10 })).status, 403);
    assert.equal((await admin('POST', '/admin/bulk-import', { type: 'movie', list: 'nope', count: 10 })).status, 400);
    assert.equal((await admin('POST', '/admin/bulk-import', { type: 'movie', list: 'popular', count: 5000 })).status, 400);

    let r = await admin('GET', '/admin/bulk-import');
    assert.ok(r.data.lists.movie.some((l) => l.id === 'top_rated'));
    assert.ok(r.data.lists.game.some((l) => l.id === 'popular'));

    r = await admin('POST', '/admin/bulk-import', { type: 'movie', list: 'popular', count: 10 });
    assert.equal(r.status, 202);
    assert.equal((await admin('POST', '/admin/bulk-import', { type: 'show', list: 'popular', count: 5 })).status, 409);

    const job = await waitForJob();
    assert.equal(job.status, 'done');
    assert.equal(job.total, 5);
    assert.equal(job.skipped, 1); // The Long Orbit was already imported
    assert.equal(job.imported, 3); // including Busy Signal, after one "429"
    assert.equal(job.failed, 1); // Ghost Film does not exist at the source
    assert.match(job.errors[0], /Ghost Film/);

    const titles = (await guest('GET', '/items?type=movie&limit=50')).data.items.map((i) => i.title);
    for (const t of ['Film 9004', 'Film 9005', 'Film 9006']) assert.ok(titles.includes(t), t);

    // Running it again adds nothing new.
    await admin('POST', '/admin/bulk-import', { type: 'movie', list: 'popular', count: 10 });
    const again = await waitForJob();
    assert.equal(again.imported, 0);
    assert.equal(again.skipped, 4);
  });

  test('games come from IGDB lists', async () => {
    await admin('POST', '/admin/bulk-import', { type: 'game', list: 'popular', count: 2 });
    const job = await waitForJob();
    assert.equal(job.imported, 1);
    assert.equal(job.skipped, 1);
  });
});
