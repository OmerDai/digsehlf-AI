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
process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';
process.env.NODE_ENV = 'test';
process.env.RESEND_API_KEY = 'test-resend-key';
process.env.MAIL_FROM = 'DigShelf <hello@digshelf.test>'; // our own domain, so email features are on
process.env.MIN_FRANCHISE_TITLES = '1'; // the fictional test franchises are small (a test below checks the real minimum)

const { installFakeSources, airMoreEpisodes, aiRequests } = await import('./fixtures/fake-sources.js');
installFakeSources();
const { pool } = await import('../server/db.js');
const { migrate } = await import('../server/migrate.js');
const { createApp } = await import('../server/app.js');
const { refreshStaleItems } = await import('../server/services/auto-refresh.js');
const { waitForJob } = await import('../server/services/bulk-import.js');
const { sentMail } = await import('../server/services/mailer.js');

/** The newest email sent to an address, and the token in its link. */
const lastMail = (to) => sentMail().filter((m) => m.to === to).at(-1);
const tokenOf = (mail) => new URL(mail.url).searchParams.get('token');

let server;
let base;
const pick = (c) => ({ average: c.average, count: c.count });

/** A tiny client that keeps its own session cookie, like a browser would. */
function client() {
  let cookie = '';
  return async function call(method, path, body) {
    const res = await fetch(base + '/api' + path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.getSetCookie().at(-1); // the last one wins, like in a browser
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
    assert.equal(r.status, 400, 'the terms must be accepted');
    r = await admin('POST', '/auth/register', { username: 'boss', email: 'admin@example.com', password: 'longpassword', acceptTerms: true });
    assert.equal(r.status, 201);
    // An email on ADMIN_EMAILS only becomes admin once its owner proves it's theirs.
    assert.equal(r.data.user.role, 'user');
    assert.equal(r.data.user.emailVerified, false);
    assert.equal((await admin('GET', '/admin/overview')).status, 403);
    const mail = lastMail('admin@example.com');
    const { unclaimedAdminEmails } = await import('../server/services/accounts.js');
    assert.deepEqual(await unclaimedAdminEmails(), ['admin@example.com']);
    assert.match(mail.subject, /confirm/i);
    r = await guest('POST', '/auth/verify-email', { token: tokenOf(mail) });
    assert.equal(r.status, 200);
    r = await admin('GET', '/auth/me');
    assert.equal(r.data.user.role, 'admin');
    assert.equal(r.data.user.emailVerified, true);
    assert.deepEqual((await admin('GET', '/admin/overview')).data.unclaimedAdminEmails, []);
    r = await guest('POST', '/auth/verify-email', { token: tokenOf(mail) });
    assert.equal(r.status, 400, 'a link works once');

    r = await alice('POST', '/auth/register', { username: 'alice', email: 'alice@example.com', password: 'alicepass1', acceptTerms: true });
    assert.equal(r.data.user.role, 'user');
    r = await bob('POST', '/auth/register', { username: 'ALICE', email: 'other@example.com', password: 'whatever12', acceptTerms: true });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /username is taken/);
    r = await bob('POST', '/auth/register', { username: 'bob', email: 'bob@example.com', password: 'short', acceptTerms: true });
    assert.equal(r.status, 400);
    r = await bob('POST', '/auth/register', { username: 'bob', email: 'bob@example.com', password: 'bobpassword', acceptTerms: true });
    assert.equal(r.status, 201);
    assert.equal(r.data.verificationSent, true);

    // Unconfirmed members can't write reviews yet (anti-spam); alice and bob confirm.
    r = await alice('PUT', '/me/items/1/review', { body: 'Spam spam spam spam.' });
    assert.equal(r.data.code, 'EMAIL_NOT_CONFIRMED');
    for (const to of ['alice@example.com', 'bob@example.com']) {
      assert.equal((await guest('POST', '/auth/verify-email', { token: tokenOf(lastMail(to)) })).status, 200);
    }

    r = await guest('POST', '/auth/login', { login: 'alice', password: 'wrong-password' });
    assert.equal(r.status, 401);
    r = await alice('GET', '/auth/me');
    assert.equal(r.data.user.username, 'alice');
  });

  test('an expired session is reported as expired, not silently ignored', async () => {
    const temp = client();
    await temp('POST', '/auth/register', { username: 'temp', email: 'temp@example.com', password: 'temppassword', acceptTerms: true });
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
    assert.deepEqual(pick(data.community), { average: null, count: 0 });
    assert.equal(data.me, null);

    const mara = data.cast[0];
    const person = await guest('GET', `/people/${mara.personId}`);
    assert.equal(person.data.person.placeOfBirth, 'Porto, Portugal');
    assert.equal(person.data.person.biography, 'Mara Quill is an actor.');
    // Nationality and awards come from Wikidata: fetched as soon as the movie page
    // was opened (or while the person page waits briefly), so they're here on the first visit.
    const again = person;
    assert.equal(again.data.updating, false);
    assert.equal(again.data.person.nationality, 'Brazil');
    assert.equal(again.data.person.awardsWon, 3);
    assert.equal(again.data.person.awardNominations, 5);
    // Award names with years (newest first) and the work they were for, for the hover list.
    assert.deepEqual(again.data.person.awardList.won, [
      { name: 'Harbor Prize', year: 2022, work: null },
      { name: 'Silver Lens Award', year: 2019, work: 'Glass Harbor' },
      { name: 'Golden Reel', year: null, work: null },
    ]);
    assert.equal(again.data.person.awardList.nominated.length, 5);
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
    assert.deepEqual(pick(r.data.community), { average: 95, count: 1 });

    r = await bob('PUT', `/me/items/${ids.movie}/status`, { status: 'completed' });
    r = await bob('PUT', `/me/items/${ids.movie}/rating`, { rating: 68 });
    assert.deepEqual(pick(r.data.community), { average: 82, count: 2 });
    assert.equal((await bob('PUT', `/me/items/${ids.movie}/rating`, { rating: 101 })).status, 400);

    r = await alice('PUT', `/me/items/${ids.movie}/status`, { status: 'not_started' });
    assert.equal(r.data.me.liked, false);
    assert.equal(r.data.me.rating, null);
    assert.equal(r.data.removedLikeAndRating, true);
    assert.deepEqual(pick(r.data.community), { average: 68, count: 1 });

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

const isoDay = (offsetDays) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

describe('release dates, favorites and episode ratings', () => {
  test('unreleased titles cannot be rated or reviewed until they are out', async () => {
    let r = await admin('POST', '/admin/items', { type: 'movie', title: 'Tomorrow Film', releaseDate: isoDay(30), runtimeMinutes: 100 });
    ids.future = r.data.itemId;
    r = await admin('POST', '/admin/items', { type: 'movie', title: 'Fresh Film', releaseDate: isoDay(-5), runtimeMinutes: 95 });
    ids.fresh = r.data.itemId;

    r = await alice('GET', `/items/${ids.future}`);
    assert.equal(r.data.community.released, false);
    await alice('PUT', `/me/items/${ids.future}/status`, { status: 'completed' });
    r = await alice('PUT', `/me/items/${ids.future}/rating`, { rating: 50 });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'NOT_RELEASED');
    r = await alice('PUT', `/me/items/${ids.future}/review`, { body: 'Seen it early!' });
    assert.equal(r.data.code, 'NOT_RELEASED');

    const cards = (await guest('GET', '/items?type=movie&limit=60')).data.items;
    assert.equal(cards.find((c) => c.id === ids.future).badge, 'soon');
    assert.equal(cards.find((c) => c.id === ids.fresh).badge, 'new');
    assert.equal(cards.find((c) => c.id === ids.movie).badge, null);
  });

  test('favorites need the title started, up to five per type', async () => {
    let r = await bob('PUT', `/me/items/${ids.game}/favorite`, { favorite: true });
    assert.equal(r.status, 409);
    await bob('PUT', `/me/items/${ids.movie}/status`, { status: 'completed' });
    r = await bob('PUT', `/me/items/${ids.movie}/favorite`, { favorite: true });
    assert.equal(r.data.me.favorite, true);
    const profile = (await guest('GET', '/users/bob')).data;
    assert.deepEqual(profile.favorites.movie.map((c) => c.id), [ids.movie]);
    // Back to "not started" clears the favorite too.
    r = await bob('PUT', `/me/items/${ids.movie}/status`, { status: 'not_started' });
    assert.equal(r.data.me.favorite, false);
    await bob('PUT', `/me/items/${ids.movie}/status`, { status: 'completed' });
    await bob('PUT', `/me/items/${ids.movie}/favorite`, { favorite: true });
  });

  test('episodes get 1–10 ratings once watched, with an average', async () => {
    const detail = (await alice('GET', `/items/${ids.show}`)).data;
    const [first, , , , , sixth] = detail.episodes;
    let r = await bob('PUT', `/me/episodes/${first.id}/rating`, { rating: 8 });
    assert.equal(r.status, 409);
    await bob('PUT', `/me/episodes/${first.id}/watched`, { watched: true });
    r = await bob('PUT', `/me/episodes/${first.id}/rating`, { rating: 11 });
    assert.equal(r.status, 400);
    r = await bob('PUT', `/me/episodes/${first.id}/rating`, { rating: 8 });
    assert.equal(r.data.me.episodeRatings[first.id], 8);
    await alice('PUT', `/me/episodes/${first.id}/rating`, { rating: 5 });
    r = await guest('GET', `/items/${ids.show}`);
    assert.deepEqual(r.data.community.episodeRatings[first.id], { average: 6.5, count: 2 });
    r = await bob('PUT', `/me/episodes/${first.id}/rating`, { rating: null });
    assert.equal(r.data.me.episodeRatings[first.id], undefined);
    assert.ok(sixth);
  });
});

describe('social', () => {
  test('profiles show stats, lists and time per type; the watchlist stays private', async () => {
    const r = await guest('GET', '/users/alice');
    assert.equal(r.data.user.username, 'alice');
    assert.equal(r.data.isMe, false);
    const s = r.data.stats;
    assert.equal(s.showsStarted, 1);
    assert.ok(s.episodesWatched >= 5);
    assert.equal(s.minutes.total, s.minutes.movie + s.minutes.show + s.minutes.game);
    assert.equal(s.minutes.game, 1800);

    const games = await guest('GET', '/users/alice/games');
    assert.deepEqual(games.data.items.map((c) => c.id), [ids.game]);
    assert.equal(games.data.items[0].me.status, 'completed'); // the profile owner's status
    assert.equal((await guest('GET', '/users/alice/watchlist')).status, 403);
    assert.equal((await alice('GET', '/users/alice/watchlist')).data.items.length, 2);
    assert.equal((await guest('GET', '/users/alice/nope')).status, 400);
    assert.equal((await guest('GET', '/users/nobody')).status, 404);
  });

  test('follow, reviews and the feed', async () => {
    assert.equal((await guest('PUT', '/users/alice/follow', { following: true })).status, 401);
    assert.equal((await bob('PUT', '/users/bob/follow', { following: true })).status, 400);
    let r = await bob('PUT', '/users/alice/follow', { following: true });
    assert.deepEqual(r.data, { following: true, followers: 1 });
    assert.equal((await bob('GET', '/users/alice')).data.viewerFollows, true);

    r = await alice('PUT', `/me/items/${ids.movie}/review`, { body: 'Not started, should fail' });
    assert.equal(r.data.code, 'NOT_STARTED');
    await alice('PUT', `/me/items/${ids.movie}/status`, { status: 'completed' });
    await alice('PUT', `/me/items/${ids.movie}/rating`, { rating: 82 });
    r = await alice('PUT', `/me/items/${ids.movie}/review`, { body: 'A quiet, gorgeous space film.' });
    assert.equal(r.data.reviews[0].body, 'A quiet, gorgeous space film.');
    assert.equal(r.data.reviews[0].rating, 82);
    r = await alice('PUT', `/me/items/${ids.movie}/review`, { body: 'Edited: a quiet, gorgeous space film.' });
    assert.equal(r.data.reviews.length, 1);
    assert.equal((await alice('PUT', `/me/items/${ids.movie}/review`, { body: ' ' })).status, 400);

    const reviews = (await guest('GET', `/items/${ids.movie}/reviews`)).data.reviews;
    assert.equal(reviews[0].user.username, 'alice');

    const feed = (await bob('GET', '/me/feed')).data;
    assert.equal(feed.following, 1);
    const kinds = feed.entries.filter((e) => e.user.username === 'alice').map((e) => e.kind);
    assert.ok(kinds.includes('reviewed'));
    assert.ok(kinds.includes('rated'));
    const reviewEntry = feed.entries.find((e) => e.kind === 'reviewed');
    assert.equal(reviewEntry.item.title, 'The Long Orbit');
    assert.match(reviewEntry.review, /gorgeous/);
    // One "reviewed" entry, even after editing.
    assert.equal(kinds.filter((k) => k === 'reviewed').length, 1);
    // Bob's own activity is in his feed; the admin's is not (not followed).
    assert.ok(feed.entries.some((e) => e.mine));

    // Undoing removes it from the feed.
    await alice('DELETE', `/me/items/${ids.movie}/review`);
    const after = (await bob('GET', '/me/feed')).data.entries;
    assert.ok(!after.some((e) => e.kind === 'reviewed'));

    r = await bob('GET', '/users/alice/followers');
    assert.deepEqual(r.data.users.map((u) => u.username), ['bob']);
    r = await bob('PUT', '/users/alice/follow', { following: false });
    assert.equal(r.data.followers, 0);
  });

  test('search finds titles first, then people and users', async () => {
    let r = await guest('GET', '/search?q=orbit');
    assert.equal(r.data.items[0].title, 'The Long Orbit');
    r = await guest('GET', '/search?q=mara');
    assert.equal(r.data.people[0].name, 'Mara Quill');
    r = await guest('GET', '/search?q=ali');
    assert.deepEqual(r.data.users.map((u) => u.username), ['alice']);
    r = await guest('GET', `/search?q=${encodeURIComponent("100%_")}`);
    assert.equal(r.data.items.length, 0);
  });
});

describe('franchises, tags and shelves', () => {
  test('a child franchise sits inside its parent', async () => {
    assert.equal((await alice('POST', '/admin/franchises', { name: 'Orbitverse' })).status, 403);
    let r = await admin('POST', '/admin/franchises', { name: 'Orbitverse', description: 'Everything orbit.' });
    const parent = r.data.franchiseId;
    r = await admin('POST', '/admin/franchises', { name: 'Long Orbit Saga', parentId: parent });
    const child = r.data.franchiseId;
    assert.equal((await admin('POST', '/admin/franchises', { name: 'orbitverse' })).status, 409);
    // No loops.
    assert.equal((await admin('PATCH', `/admin/franchises/${parent}`, { name: 'Orbitverse', parentId: child })).status, 400);

    await admin('PUT', `/admin/franchises/${child}/items`, { itemIds: [ids.fresh, ids.movie] });
    await admin('PUT', `/admin/franchises/${parent}/items`, { itemIds: [ids.show] });

    r = await guest('GET', `/franchises/${child}`);
    assert.deepEqual(r.data.items.map((i) => i.id), [ids.fresh, ids.movie]); // watch order
    assert.deepEqual(r.data.ancestors.map((a) => a.name), ['Orbitverse']);

    r = await guest('GET', `/franchises/${parent}`);
    assert.deepEqual(new Set(r.data.items.map((i) => i.id)), new Set([ids.show, ids.movie, ids.fresh]));
    assert.equal(r.data.items[0].id, ids.show);
    assert.equal(r.data.items.find((i) => i.id === ids.movie).viaFranchise.name, 'Long Orbit Saga');
    assert.equal(r.data.children[0].itemCount, 2);

    r = await guest('GET', `/items/${ids.movie}`);
    assert.deepEqual(r.data.franchises.map((f) => [f.name, f.parent.name]), [['Long Orbit Saga', 'Orbitverse']]);
    r = await guest('GET', '/franchises');
    assert.equal(r.data.franchises.find((f) => f.id === parent).itemCount, 3);
    ids.franchise = parent;
  });

  test('bulk-imported titles are tagged; admins tag by hand too', async () => {
    let r = await admin('GET', '/admin/tags');
    const popular = r.data.tags.find((t) => t.name === 'Popular');
    assert.ok(popular.items >= 4);
    r = await admin('PUT', `/admin/items/${ids.game}/tags`, { tags: ['Cozy', 'cozy', 'Indie'] });
    assert.deepEqual(r.data.tags.map((t) => t.name), ['Cozy', 'Indie']);
    r = await guest('GET', `/items/${ids.game}`);
    assert.deepEqual(r.data.tags.map((t) => t.name), ['Cozy', 'Indie']);
  });

  test('admins choose the shelves of each page', async () => {
    let r = await guest('GET', '/shelves/home');
    // Personal shelves are hidden from guests.
    assert.ok(!r.data.shelves.some((s) => s.kind === 'continue' || s.kind === 'feed'));
    const upcoming = r.data.shelves.find((s) => s.kind === 'upcoming');
    assert.deepEqual(upcoming.items.map((i) => i.id), [ids.future]);
    assert.ok(r.data.shelves.find((s) => s.kind === 'new').items.some((i) => i.id === ids.fresh));

    r = await alice('GET', '/shelves/home');
    assert.ok(r.data.shelves.some((s) => s.kind === 'feed'));

    const { data } = await admin('GET', '/admin/shelves');
    const cozy = data.tags.find((t) => t.name === 'Cozy');
    assert.equal((await admin('PUT', '/admin/shelves/game', { shelves: [{ title: 'Cozy', kind: 'tag' }] })).status, 400);
    r = await admin('PUT', '/admin/shelves/game', {
      shelves: [
        { title: 'Cozy picks', kind: 'tag', tagId: cozy.id },
        { title: 'Orbitverse', kind: 'franchise', franchiseId: ids.franchise },
        { title: 'All games', kind: 'all' },
      ],
    });
    assert.deepEqual(r.data.shelves.map((s) => s.kind), ['tag', 'franchise', 'all']);
    r = await guest('GET', '/shelves/game');
    assert.deepEqual(r.data.shelves[0].items.map((i) => i.id), [ids.game]);
    assert.equal(r.data.shelves[1].items.length, 0); // the franchise has no games
    assert.equal(r.data.shelves[2].items, undefined);
    assert.equal((await guest('GET', '/shelves/nope')).status, 404);
  });

  test('admins set how long the New and Soon badges last', async () => {
    let r = await guest('GET', `/franchises/${ids.franchise}`);
    const fresh = () => r.data.items.find((i) => i.id === ids.fresh);
    assert.equal(fresh().badge, 'new');
    assert.equal(fresh().badgeLabel, 'New');

    assert.equal((await alice('PUT', '/admin/settings/badges', { newDays: 3 })).status, 403);
    assert.equal((await admin('PUT', '/admin/settings/badges', { newEnabled: true, newDays: 0, soonEnabled: true, soonDays: 0 })).status, 400);
    r = await admin('PUT', '/admin/settings/badges', { newEnabled: true, newDays: 3, newLabel: 'Just out', soonEnabled: true, soonDays: 10, soonLabel: 'Soon' });
    assert.deepEqual(r.data.badges, { newEnabled: true, newDays: 3, newLabel: 'Just out', soonEnabled: true, soonDays: 10, soonLabel: 'Soon' });

    // Fresh Film came out 5 days ago: no longer new. Tomorrow Film is 30 days away: beyond the 10-day "Soon" window.
    r = await guest('GET', `/franchises/${ids.franchise}`);
    assert.equal(fresh().badge, null);
    r = await guest('GET', '/shelves/home');
    assert.equal(r.data.shelves.find((s) => s.kind === 'upcoming').items.length, 0);
    assert.ok(!r.data.shelves.find((s) => s.kind === 'new').items.some((i) => i.id === ids.fresh));

    await admin('PUT', '/admin/settings/badges', { newEnabled: true, newDays: 30, newLabel: 'Just out', soonEnabled: true, soonDays: 0, soonLabel: 'Soon' });
    r = await guest('GET', `/franchises/${ids.franchise}`);
    assert.equal(fresh().badgeLabel, 'Just out');
    r = await guest('GET', '/shelves/home');
    assert.deepEqual(r.data.shelves.find((s) => s.kind === 'upcoming').items.map((i) => i.id), [ids.future]);
    assert.equal((await admin('GET', '/admin/settings/badges')).data.badges.newDays, 30);
  });

  test('franchise lists: automatic release and rating orders, manual lists with sections', async () => {
    const id = ids.franchise;
    let r = await guest('GET', `/franchises/${id}`);
    assert.deepEqual(r.data.lists.map((l) => [l.name, l.kind]), [['Release order', 'release'], ['Top rated', 'rating']]);
    const byRelease = r.data.lists[0].entries.map((e) => e.itemId);
    const dates = byRelease.map((itemId) => r.data.items.find((i) => i.id === itemId).releaseDate);
    assert.deepEqual(dates, [...dates].sort());
    // Only rated titles are in "Top rated", best first.
    const rated = r.data.items.filter((i) => i.community);
    assert.deepEqual(r.data.lists[1].entries.map((e) => e.itemId), rated.sort((a, b) => b.community.average - a.community.average).map((i) => i.id));

    assert.equal((await alice('POST', `/admin/franchises/${id}/lists`, { name: 'Phases' })).status, 403);
    r = await admin('POST', `/admin/franchises/${id}/lists`, { name: 'Phases', kind: 'manual', description: 'Story arcs.' });
    assert.equal(r.status, 201);
    const phases = r.data.listId;
    // A title from outside the franchise (the game) is allowed in a manual list.
    r = await admin('PUT', `/admin/franchise-lists/${phases}/items`, {
      entries: [
        { itemId: ids.movie, section: 'Phase One' },
        { itemId: ids.fresh, section: 'Phase One' },
        { itemId: ids.game, section: 'Phase Two' },
        { itemId: ids.movie, section: 'dupe' },
      ],
    });
    const list = r.data.lists.find((l) => l.id === phases);
    assert.deepEqual(list.entries, [
      { itemId: ids.movie, section: 'Phase One' },
      { itemId: ids.fresh, section: 'Phase One' },
      { itemId: ids.game, section: 'Phase Two' },
    ]);
    assert.deepEqual(r.data.extraItems.map((i) => i.id), [ids.game]);
    // Automatic lists can't be hand-ordered.
    const releaseList = r.data.lists[0].id;
    assert.equal((await admin('PUT', `/admin/franchise-lists/${releaseList}/items`, { entries: [] })).status, 400);

    // Reorder: Phases first.
    const order = [phases, ...r.data.lists.filter((l) => l.id !== phases).map((l) => l.id)];
    r = await admin('PUT', `/admin/franchises/${id}/lists/order`, { listIds: order });
    assert.equal(r.data.lists[0].name, 'Phases');
    assert.equal((await admin('PUT', `/admin/franchises/${id}/lists/order`, { listIds: [phases] })).status, 400);
    await admin('PATCH', `/admin/franchise-lists/${phases}`, { name: 'Sagas', description: '' });
    assert.equal((await admin('DELETE', `/admin/franchise-lists/${releaseList}`)).status, 200);
    r = await guest('GET', `/franchises/${id}`);
    assert.deepEqual(r.data.lists.map((l) => l.name), ['Sagas', 'Top rated']);
  });

  test('a franchise gets a tagline and background, and fills itself from a TMDB collection', async () => {
    let r = await admin('POST', '/admin/franchises', { name: 'Long Orbit Films', tagline: 'Up there.' });
    const id = r.data.franchiseId;
    assert.equal((await admin('PATCH', `/admin/franchises/${id}`, { name: 'Long Orbit Films', backdropUrl: 'javascript:alert(1)' })).status, 400);
    r = await admin('PATCH', `/admin/franchises/${id}`, { name: 'Long Orbit Films', description: '' });
    assert.equal(r.data.franchise.tagline, 'Up there.'); // left out → kept

    r = await admin('GET', '/admin/tmdb/collections?q=long%20orbit');
    assert.equal(r.data.results[0].sourceId, '880');
    r = await admin('POST', `/admin/franchises/${id}/collection`, { collectionId: '880' });
    assert.equal(r.status, 200);
    assert.equal(r.data.summary.total, 2);
    assert.equal(r.data.summary.imported.length, 1); // 9007 was new; 9001 was already here
    assert.equal(r.data.franchise.description, 'Every orbit, in one place.');
    assert.match(r.data.franchise.backdropUrl, /col-wide\.jpg$/);
    assert.equal(r.data.franchise.tmdbCollectionId, '880');
    assert.deepEqual(r.data.items.map((i) => i.title), ['The Long Orbit', 'Film 9007']); // release order
    // Running it again adds nothing twice.
    r = await admin('POST', `/admin/franchises/${id}/collection`, { collectionId: '880' });
    assert.equal(r.data.summary.added, 0);
    r = await admin('GET', '/admin/import-log?action=import');
    assert.ok(r.data.entries.some((e) => e.title === 'Film 9007'));
  });

  test('the AI helper drafts a franchise; the admin applies the parts they want', async () => {
    let r = await admin('POST', '/admin/franchises', { name: 'Orbit Saga' });
    const id = r.data.franchiseId;
    assert.equal((await alice('POST', `/admin/franchises/${id}/ai-draft`, {})).status, 403);
    r = await admin('POST', `/admin/franchises/${id}/ai-draft`, { instructions: 'Only the films.' });
    assert.equal(r.status, 200);
    const request = aiRequests.at(-1);
    assert.equal(request.model, 'claude-opus-5-5');
    assert.equal(request.output_config.format.type, 'json_schema');
    assert.match(request.messages[0].content, /Orbit Saga/);
    assert.match(request.messages[0].content, /Only the films\./);

    const { draft } = r.data;
    assert.equal(draft.tagline, 'Around and around we go.');
    // Titles are matched to the catalog (case and punctuation don't matter); unknown ones stay unmatched.
    assert.deepEqual(draft.watchOrder.map((t) => t.itemId), [ids.movie, ids.fresh, null, ids.show, null]);
    // Titles not in DigShelf are looked up on the source: a clear match will be imported on apply.
    assert.equal(draft.watchOrder[2].source, null, 'no exact match on TMDB: skipped');
    assert.deepEqual(draft.watchOrder[4].source, { type: 'show', sourceId: '7303', title: 'Quiet Relay', year: 2018 });
    assert.deepEqual(draft.lists[0].sections.map((s) => s.titles.map((t) => t.itemId)), [[ids.movie], [ids.fresh, ids.show]]);

    // Nothing is saved until the admin applies it (an empty franchise isn't public yet).
    assert.equal((await guest('GET', `/franchises/${id}`)).status, 404);
    r = await admin('GET', `/franchises/${id}`);
    assert.equal(r.data.items.length, 0);
    r = await admin('POST', `/admin/franchises/${id}/apply`, {
      tagline: draft.tagline,
      watchOrder: draft.watchOrder.filter((t) => t.itemId).map((t) => t.itemId),
      lists: [{ name: 'Phases', description: 'The saga in phases.', entries: [{ itemId: ids.movie, section: 'Phase One' }, { itemId: ids.fresh, section: 'Phase Two' }] }],
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.franchise.tagline, 'Around and around we go.');
    assert.equal(r.data.franchise.description, ''); // not applied
    assert.deepEqual(r.data.items.map((i) => i.id), [ids.movie, ids.fresh, ids.show]);
    assert.deepEqual(r.data.lists.map((l) => l.name), ['Release order', 'Top rated', 'Phases']);
    // Applying a list with the same name again replaces it instead of adding another.
    r = await admin('POST', `/admin/franchises/${id}/apply`, { lists: [{ name: 'phases', description: '', entries: [{ itemId: ids.fresh, section: '' }] }] });
    assert.equal(r.data.lists.length, 3);
    assert.deepEqual(r.data.lists[2].entries, [{ itemId: ids.fresh, section: '' }]);

    // Applying the whole watch order imports the missing show and keeps its place.
    const ref = (t) => (t.itemId ? { itemId: t.itemId } : t.source ? { ...t.source } : null);
    r = await admin('POST', `/admin/franchises/${id}/apply`, {
      watchOrder: draft.watchOrder.map(ref).filter(Boolean),
      lists: [{ name: 'Shows', description: '', entries: [{ ...draft.watchOrder[4].source, section: 'TV' }] }],
    });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.failed, []);
    assert.deepEqual(r.data.imported.map((t) => t.title), ['Quiet Relay']);
    const quietRelay = r.data.imported[0].itemId;
    assert.deepEqual(r.data.items.map((i) => i.id), [ids.movie, ids.fresh, ids.show, quietRelay]);
    assert.equal(r.data.items.at(-1).type, 'show');
    assert.deepEqual(r.data.lists.find((l) => l.name === 'Shows').entries, [{ itemId: quietRelay, section: 'TV' }]);
    // Once it's in DigShelf, applying again doesn't import it twice.
    r = await admin('POST', `/admin/franchises/${id}/apply`, { watchOrder: [{ ...draft.watchOrder[4].source }] });
    assert.deepEqual(r.data.imported, []);
    assert.deepEqual(r.data.items.map((i) => i.id), [quietRelay]);
  });

  test('the AI helper finds titles a franchise is missing and where each one goes', async () => {
    let r = await admin('POST', '/admin/franchises', { name: 'Orbit Update' });
    const id = r.data.franchiseId;
    await admin('PUT', `/admin/franchises/${id}/items`, { itemIds: [ids.movie, ids.fresh] });
    r = await admin('POST', `/admin/franchises/${id}/lists`, { name: 'Phases', kind: 'manual' });
    const listId = r.data.listId;
    await admin('PUT', `/admin/franchise-lists/${listId}/items`, { entries: [{ itemId: ids.movie, section: 'Phase One' }, { itemId: ids.fresh, section: 'Phase Two' }] });
    assert.equal((await alice('POST', `/admin/franchises/${id}/ai-update`, {})).status, 403);
    assert.equal((await admin('POST', '/admin/franchises/99999/ai-update', {})).status, 404);

    r = await admin('POST', `/admin/franchises/${id}/ai-update`, { instructions: 'Only 2025.' });
    assert.equal(r.status, 200);
    const prompt = aiRequests.at(-1).messages[0].content;
    assert.match(prompt, /Today is \d{4}-\d\d-\d\d/);
    assert.match(prompt, /1\. The Long Orbit \(2021, movie\)/, 'the watch order, numbered');
    assert.match(prompt, /List 1: Phases\n  \[Section: Phase One\]\n  1\. The Long Orbit/, 'each list, numbered');
    assert.match(prompt, /Only 2025\./);
    assert.equal(r.data.note, 'Found two new titles.');
    const [echo, nowhere, harbor, ...rest] = r.data.additions;
    assert.equal(rest.length, 0, 'titles already in the franchise are left out');
    assert.deepEqual(echo.source, { type: 'show', sourceId: '7505', title: 'Echo Harbor', year: 2025 });
    assert.equal(echo.watchOrderAfter, ids.movie);
    assert.deepEqual(echo.lists, [{ listId, list: 'Phases', section: 'Phase One', after: ids.movie }]);
    assert.equal(nowhere.source, null);
    assert.equal(harbor.itemId, ids.show);
    assert.equal(harbor.watchOrderAfter, ids.fresh);
    assert.deepEqual(harbor.lists, [{ listId, list: 'Phases', section: 'Phase Three', after: 0 }], 'unknown list numbers are dropped');
    // Nothing changed yet.
    assert.deepEqual((await admin('GET', `/franchises/${id}`)).data.items.map((i) => i.id), [ids.movie, ids.fresh]);
  });

  test('the AI helper fixes one hand-picked list; new titles are imported when it is saved', async () => {
    let r = await admin('POST', '/admin/franchises', { name: 'Signal Saga' });
    const id = r.data.franchiseId;
    r = await admin('POST', `/admin/franchises/${id}/lists`, { name: 'Phases and Sagas', kind: 'manual' });
    const listId = r.data.listId;
    await admin('PUT', `/admin/franchise-lists/${listId}/items`, { entries: [{ itemId: ids.movie, section: '' }] });
    assert.equal((await alice('POST', `/admin/franchise-lists/${listId}/ai-draft`, {})).status, 403);
    const release = r.data.lists.find((l) => l.kind === 'release');
    assert.equal((await admin('POST', `/admin/franchise-lists/${release.id}/ai-draft`, {})).status, 400, 'automatic lists have no hand-picked order');

    r = await admin('POST', `/admin/franchise-lists/${listId}/ai-draft`, { instructions: 'Split it into phases.' });
    assert.equal(r.status, 200);
    const prompt = aiRequests.at(-1).messages[0].content;
    assert.match(prompt, /Phases and Sagas/);
    assert.match(prompt, /The Long Orbit \(2021, movie\)/, 'the AI sees the list as it is');
    assert.match(prompt, /Split it into phases\./);
    assert.equal(r.data.note, 'Split it into phases and added the missing show.');
    const [one, two] = r.data.sections;
    assert.deepEqual([one.name, two.name], ['Phase One', 'Phase Two']);
    assert.deepEqual(one.titles.map((t) => t.itemId), [ids.movie, ids.show], 'a show named by season is the one show');
    assert.equal(one.titles[1].item.title, 'Harbor Lights', 'the editor shows the title as DigShelf has it');
    assert.deepEqual(two.titles[0].source, { type: 'show', sourceId: '7404', title: 'Signal Lost', year: 2019 });
    assert.equal(two.titles[1].source, null, 'not found anywhere');
    // Nothing changed yet.
    assert.equal((await admin('GET', `/franchises/${id}`)).data.lists.find((l) => l.id === listId).entries.length, 1);

    // Saving what the editor shows imports the new title in its place.
    r = await admin('PUT', `/admin/franchise-lists/${listId}/items`, {
      entries: [
        { itemId: ids.movie, section: 'Phase One' },
        { itemId: ids.show, section: 'Phase One' },
        { ...two.titles[0].source, section: 'Phase Two' },
      ],
    });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.imported.map((t) => t.title), ['Signal Lost']);
    const signalLost = r.data.imported[0].itemId;
    assert.deepEqual(r.data.lists.find((l) => l.id === listId).entries, [
      { itemId: ids.movie, section: 'Phase One' },
      { itemId: ids.show, section: 'Phase One' },
      { itemId: signalLost, section: 'Phase Two' },
    ]);
    assert.ok(r.data.extraItems.some((i) => i.id === signalLost), 'its card comes along');
    assert.equal((await admin('PUT', `/admin/franchise-lists/${listId}/items`, { entries: 'nope' })).status, 400);
  });
});

describe('admin: users, support and history', () => {
  test('admins list, add, promote and remove users', async () => {
    assert.equal((await alice('GET', '/admin/users')).status, 403);
    let r = await admin('GET', '/admin/users?q=ali');
    assert.deepEqual(r.data.users.map((u) => u.username), ['alice']);
    r = await admin('POST', '/admin/users', { username: 'carol', email: 'carol@example.com', password: 'carolpass1', role: 'user' });
    assert.equal(r.status, 201);
    const carolId = r.data.userId;
    const carol = client();
    assert.equal((await carol('POST', '/auth/login', { login: 'carol', password: 'carolpass1' })).status, 200);
    await admin('PATCH', `/admin/users/${carolId}`, { role: 'admin' });
    assert.equal((await carol('GET', '/admin/users')).status, 200);
    const me = (await admin('GET', '/admin/users?q=boss')).data.users[0];
    assert.equal((await admin('PATCH', `/admin/users/${me.id}`, { role: 'user' })).status, 400);
    assert.equal((await admin('DELETE', `/admin/users/${me.id}`)).status, 400);
    // Acting on another admin needs the acting admin's own password (a stolen session isn't enough).
    r = await admin('DELETE', `/admin/users/${carolId}`);
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'CONFIRM_REQUIRED');
    assert.equal((await admin('DELETE', `/admin/users/${carolId}`, { password: 'wrong' })).status, 403);
    assert.equal((await admin('DELETE', `/admin/users/${carolId}`, { password: 'longpassword' })).status, 200);
    const log = (await admin('GET', '/admin/log')).data.entries.map((e) => e.action);
    assert.ok(log.includes('user_delete') && log.includes('user_role') && log.includes('user_add'));
    // Deleted users are logged out at once.
    assert.equal((await carol('GET', '/admin/users')).status, 401);
  });

  test('members message the team and admins answer', async () => {
    let r = await alice('POST', '/me/support', { subject: 'Missing poster', body: 'Tin Garden has no poster.' });
    assert.equal(r.status, 201);
    const threadId = r.data.thread.id;
    assert.equal((await admin('GET', '/me/badges')).data.adminInbox, 1);
    assert.equal((await bob('GET', `/me/support/${threadId}`)).status, 404);

    r = await admin('GET', `/admin/support/${threadId}`);
    assert.equal(r.data.messages[0].author, 'alice');
    assert.equal((await admin('GET', '/me/badges')).data.adminInbox, 0);
    await admin('POST', `/admin/support/${threadId}/messages`, { body: 'Fixed, thanks!' });
    await admin('PATCH', `/admin/support/${threadId}`, { status: 'closed' });

    assert.equal((await alice('GET', '/me/badges')).data.support, 1);
    r = await alice('GET', `/me/support/${threadId}`);
    assert.equal(r.data.messages[1].author, 'DigShelf team');
    assert.equal(r.data.thread.status, 'closed');
    assert.equal((await alice('GET', '/me/badges')).data.support, 0);
    // Writing again reopens it.
    r = await alice('POST', `/me/support/${threadId}/messages`, { body: 'One more thing…' });
    assert.equal(r.data.thread.status, 'open');
    assert.equal((await alice('POST', '/me/support', { subject: '', body: 'x' })).status, 400);
  });

  test('the import history says who imported what', async () => {
    const r = await admin('GET', '/admin/import-log');
    const actions = r.data.entries.map((e) => e.action);
    for (const a of ['import', 'bulk', 'refresh', 'manual']) assert.ok(actions.includes(a), a);
    const bulk = r.data.entries.find((e) => e.action === 'bulk' && e.itemType === 'movie');
    assert.equal(bulk.admin.username, 'boss');
    assert.equal(bulk.details.listLabel, 'Popular');
    assert.equal(typeof bulk.details.imported, 'number');
    const imp = r.data.entries.find((e) => e.action === 'import' && e.itemType === 'show' && e.title === 'Harbor Lights');
    assert.equal(imp.admin.username, 'boss');
    assert.equal((await admin('GET', '/admin/import-log?action=refresh')).data.entries.every((e) => e.action === 'refresh'), true);
  });
});

describe('admin: data checks', () => {
  test('the length check flags titles much longer than usual, and remembers fixes', async () => {
    assert.equal((await alice('GET', '/admin/checks/length')).status, 403);
    assert.equal((await admin('GET', '/admin/checks/length?factor=7')).status, 400);

    // Six ordinary games and one whose time to beat is clearly wrong (1,000 hours).
    const add = async (title, runtimeMinutes) => (await admin('POST', '/admin/items', { type: 'game', title, runtimeMinutes })).data.itemId;
    for (let n = 1; n <= 6; n++) await add(`Ordinary Game ${n}`, 600 + n * 30);
    const broken = await add('Broken Game', 60000);

    let r = await admin('GET', '/admin/checks/length');
    assert.equal(r.status, 200);
    assert.equal(r.data.factor, 3);
    const { median, average, count } = r.data.stats.game;
    assert.ok(median <= 1800 && average > median, 'the median ignores the outlier, the average does not');
    assert.ok(count >= 7);
    const flag = r.data.flagged.find((f) => f.id === broken);
    assert.equal(flag.title, 'Broken Game');
    assert.equal(flag.runtimeMinutes, 60000);
    assert.ok(flag.ratio >= 30);
    assert.equal(r.data.flagged[0].id, broken, 'the worst one comes first');
    assert.ok(!r.data.flagged.some((f) => f.title.startsWith('Ordinary Game')));
    assert.ok((await admin('GET', '/admin/overview')).data.lengthFlags >= 1);

    // "It's correct" hides it, until its length changes.
    assert.equal((await admin('POST', `/admin/checks/length/${broken}/ok`)).status, 200);
    r = await admin('GET', '/admin/checks/length');
    assert.ok(!r.data.flagged.some((f) => f.id === broken));
    assert.equal(r.data.okCount, 1);
    await admin('PATCH', `/admin/items/${broken}`, { runtimeMinutes: 59000 });
    assert.ok((await admin('GET', '/admin/checks/length')).data.flagged.some((f) => f.id === broken));
    await admin('POST', `/admin/checks/length/${broken}/ok`);
    await admin('POST', '/admin/checks/length/reset');
    r = await admin('GET', '/admin/checks/length');
    assert.equal(r.data.okCount, 0);
    assert.ok(r.data.flagged.some((f) => f.id === broken));

    // Fixing the length takes the title off the list.
    await admin('PATCH', `/admin/items/${broken}`, { runtimeMinutes: 700 });
    assert.ok(!(await admin('GET', '/admin/checks/length')).data.flagged.some((f) => f.id === broken));
  });

  test('a length fixed by hand survives a refresh from the source', async () => {
    // The fake IGDB says 30 hours. Set it by hand, then refresh.
    let r = await admin('PATCH', `/admin/items/${ids.game}`, { runtimeMinutes: 900 });
    assert.equal(r.data.item.runtimeMinutes, 900);
    assert.equal(r.data.item.runtimeLocked, true);
    r = await admin('POST', `/admin/items/${ids.game}/refresh`);
    assert.equal(r.data.detail.item.runtimeMinutes, 900);

    // Saving other details doesn't lock or unlock anything.
    r = await admin('PATCH', `/admin/items/${ids.game}`, { description: 'Edited again.' });
    assert.equal(r.data.item.runtimeLocked, true);

    // "Use IGDB's length again": the next refresh takes the source's value.
    r = await admin('PATCH', `/admin/items/${ids.game}`, { runtimeLocked: false });
    assert.equal(r.data.item.runtimeLocked, false);
    r = await admin('POST', `/admin/items/${ids.game}/refresh`);
    assert.equal(r.data.detail.item.runtimeMinutes, 1800);

    // Re-saving the same number (as the editor's form can) doesn't lock it.
    r = await admin('PATCH', `/admin/items/${ids.game}`, { runtimeMinutes: 1800 });
    assert.equal(r.data.item.runtimeLocked, false);
  });
});

describe('genres, filters and profile sorting', () => {
  const genreId = async (name, type) => (await guest('GET', `/genres${type ? `?type=${type}` : ''}`)).data.genres.find((g) => g.name === name)?.id;

  test('imports bring genres, tidied so types share them', async () => {
    const tagNames = async (id) => (await guest('GET', `/items/${id}`)).data.tags.filter((t) => t.isGenre).map((t) => t.name);
    assert.deepEqual(await tagNames(ids.movie), ['Drama', 'Science Fiction']);
    // TMDB TV says "Sci-Fi & Fantasy": split, and the same "Science Fiction" as movies.
    assert.deepEqual(await tagNames(ids.show), ['Comedy', 'Fantasy', 'Science Fiction']);
    // The game's tags were replaced by an admin in an earlier test ("Cozy", "Indie"); its refreshes since
    // didn't bring the genres back: once a title has its genres, admins own them.
    assert.deepEqual(await tagNames(ids.game), []);

    const all = (await guest('GET', '/genres')).data.genres;
    assert.equal(all.find((g) => g.name === 'Science Fiction').items, 2);
    assert.ok(!(await guest('GET', '/genres?type=game')).data.genres.some((g) => g.name === 'Drama'));
    const card = (await guest('GET', '/items?type=movie')).data.items.find((i) => i.id === ids.movie);
    assert.deepEqual(card.genres, ['Drama', 'Science Fiction']);
  });

  test('older titles get genres in the background; genres an admin removes stay removed', async () => {
    // Titles imported before genres existed: nothing checked yet.
    await pool.query('DELETE FROM item_tags WHERE item_id = ANY($1)', [[ids.game, ids.movie]]);
    await pool.query('UPDATE items SET genres_checked_at = NULL WHERE id = ANY($1)', [[ids.game, ids.movie]]);
    const { backfillGenres } = await import('../server/services/genres.js');
    const r = await backfillGenres({ log: () => {} });
    assert.ok(r.checked >= 2);
    const names = async (id) => (await guest('GET', `/items/${id}`)).data.tags.map((t) => t.name).sort();
    // IGDB genres + themes, "Role-playing (RPG)" → "RPG".
    assert.deepEqual(await names(ids.game), ['Fantasy', 'Horror', 'RPG']);
    assert.deepEqual(await names(ids.movie), ['Drama', 'Science Fiction']);
    assert.equal((await backfillGenres({ log: () => {} })).checked, 0, 'nothing left to do');

    await admin('PUT', `/admin/items/${ids.game}/tags`, { tags: ['Fantasy', 'RPG', 'Cozy'] });
    await admin('POST', `/admin/items/${ids.game}/refresh`);
    assert.deepEqual(await names(ids.game), ['Cozy', 'Fantasy', 'RPG']);
  });

  test('browse grids combine filters: genres (all of them) and new / coming soon', async () => {
    const scifi = await genreId('Science Fiction');
    const drama = await genreId('Drama');
    const comedy = await genreId('Comedy');
    const ofGrid = async (q) => (await guest('GET', `/items?type=movie${q}`)).data;

    let r = await ofGrid(`&tags=${scifi}`);
    assert.deepEqual(r.items.map((i) => i.title), ['The Long Orbit']);
    assert.equal(r.total, 1);
    r = await ofGrid(`&tags=${scifi},${drama}`);
    assert.equal(r.total, 1);
    r = await ofGrid(`&tags=${scifi},${comedy}`);
    assert.equal(r.total, 0, 'a movie needs every chosen genre');
    r = await ofGrid('&tags=nonsense,-4');
    assert.ok(r.total > 1, 'bad ids are ignored');

    // "New" uses the admin's badge setting (30 days at this point): The Long Orbit is from 2021.
    await admin('PUT', `/admin/items/${ids.fresh}/tags`, { tags: ['Drama'] });
    r = await ofGrid(`&when=new&tags=${drama}`);
    assert.deepEqual(r.items.map((i) => i.id), [ids.fresh]);
    r = await ofGrid(`&when=soon`);
    assert.ok(r.items.every((i) => i.releaseDate > new Date().toISOString().slice(0, 10)));
    assert.ok(r.items.some((i) => i.id === ids.future));
  });

  test('shelves can be narrowed by genres: New releases + Drama', async () => {
    const drama = await genreId('Drama');
    const before = (await admin('GET', '/admin/shelves')).data.pages.movie;
    const shelves = [
      { title: 'New dramas', kind: 'new', filterTagIds: [drama] },
      { title: 'Sci-fi', kind: 'tag', tagId: await genreId('Science Fiction'), filterTagIds: [drama] },
      { title: 'Everything', kind: 'all', filterTagIds: [drama] },
    ];
    assert.equal((await admin('PUT', '/admin/shelves/movie', { shelves: [{ title: 'x', kind: 'new', filterTagIds: [1, 2, 3, 4, 5, 6] }] })).status, 400);
    let r = await admin('PUT', '/admin/shelves/movie', { shelves });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.shelves[0].filterTags.map((t) => t.name), ['Drama']);
    assert.deepEqual(r.data.shelves[2].filterTags, [], 'the full grid has its own filters');

    r = await guest('GET', '/shelves/movie');
    assert.deepEqual(r.data.shelves[0].items.map((i) => i.id), [ids.fresh]);
    assert.deepEqual(r.data.shelves[1].items.map((i) => i.title), ['The Long Orbit']);

    await admin('PUT', '/admin/shelves/movie', { shelves: before.map((s) => ({ ...s, filterTagIds: s.filterTags.map((t) => t.id) })) });
  });

  test('profile lists say when each title was added and last changed (for sorting)', async () => {
    const { items } = (await guest('GET', '/users/alice/shows')).data;
    assert.ok(items.length);
    for (const i of items) {
      assert.ok(i.me.addedAt && i.me.updatedAt, i.title);
      assert.ok(i.me.addedAt <= i.me.updatedAt);
    }
    const movies = (await guest('GET', '/users/alice/movies')).data.items;
    assert.ok(movies.every((i) => i.me.addedAt));
  });
});

describe('members import their history from other sites', () => {
  test('exports are read by what their columns mean, from a ZIP, CSV or JSON', async () => {
    const { deflateRawSync } = await import('node:zlib');
    const { readZip } = await import('../public/js/import/files.js');
    const { parseHistory, fileRole, toDay } = await import('../public/js/import/history.js');

    // A small ZIP, built by hand: deflated and stored entries, like real exports.
    const zip = (files) => {
      const locals = [];
      const centrals = [];
      let offset = 0;
      for (const [name, text, store] of files) {
        const raw = Buffer.from(text);
        const data = store ? raw : deflateRawSync(raw);
        const nameBuf = Buffer.from(name);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(store ? 0 : 8, 8);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        locals.push(local, nameBuf, data);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(store ? 0 : 8, 10);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, nameBuf);
        offset += 30 + nameBuf.length + data.length;
      }
      const dir = Buffer.concat(centrals);
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(files.length, 8);
      end.writeUInt16LE(files.length, 10);
      end.writeUInt32LE(dir.length, 12);
      end.writeUInt32LE(offset, 16);
      return Buffer.concat([...locals, dir, end]);
    };

    // One site's shape: films only, 5-star ratings, a diary, likes in a folder, a watchlist.
    const files = await readZip(
      zip([
        ['watched.csv', '\uFEFFDate,Name,Year,URI\n2021-11-16,Inception,2010,https://site.example/film/x1\n2022-04-27,"Monsters, Inc.",2001,https://site.example/film/x2\n2022-05-01,Ghostbusters,1984,u3\n2022-05-01,Ghostbusters,2016,u4\n'],
        ['diary.csv', 'Date,Name,Year,Rating,Rewatch,Tags,Watched Date\r\n2021-11-17,Inception,2010,4.5,,,2021-11-15\r\n'],
        ['ratings.csv', 'Date,Name,Year,Rating\n2022-05-02,Ghostbusters,1984,3\n', true],
        ['likes/films.csv', 'Date,Name,Year\n2022-05-02,"Monsters, Inc.",2001\n'],
        ['likes/reviews.csv', 'Date,Name,Year\n2022-05-02,Ghostbusters,2016\n'],
        ['watchlist.csv', 'Date,Name,Year\n2023-01-01,"Oh, Ramona!",2019\n2023-01-01,Inception,2010\n'],
        ['deleted/watched.csv', 'Date,Name,Year\n2020-01-01,Removed Film,2000\n'],
        ['profile.csv', 'Username,Email\nsomeone,x@example.com\n'],
        ['notes.txt', 'not a table'],
      ]),
      (path) => /\.(csv|json)$/.test(path),
    );
    let { entries, counts, skipped } = parseHistory(files);
    const find = (t, y) => entries.find((e) => e.title === t && (y === undefined || e.year === y));
    assert.equal(entries.length, 5, 'one entry per title; the same name in two years stays two');
    assert.deepEqual(find('Inception', 2010), { title: 'Inception', year: 2010, type: 'movie', tmdbId: null, imdbId: null, igdbId: null, watched: true, started: false, watchlist: false, watchedAt: '2021-11-15', rating: 90, liked: false });
    assert.equal(find('Monsters, Inc.').liked, true);
    assert.equal(find('Ghostbusters', 1984).rating, 60);
    assert.equal(find('Ghostbusters', 2016).liked, false, 'liked reviews are not liked films');
    assert.equal(find('Oh, Ramona!').watchlist, true);
    assert.deepEqual(skipped.map((f) => f.name).sort(), ['deleted/watched.csv', 'likes/reviews.csv', 'profile.csv']);
    assert.equal(counts.watched, 4);

    // Another shape: one ratings file for every type, ratings out of 10, database IDs.
    ({ entries } = parseHistory(
      new Map([
        [
          'my_ratings.csv',
          'Const,Your Rating,Date Rated,Title,URL,Title Type,Site Rating,Year,Release Date\ntt0000921,8,2020-01-05,Paper Moons,https://db.example/title/tt0000921/,Movie,7.1,2019,2019-05-01\ntt0000777,10,2021-03-03,Harbor Lights,u,TV Series,8.0,2022,\ntt0000555,7,2021-03-04,Pilot,u,TV Episode,8.0,2022,\nx,4,2021-03-04,Ember Vale,u,Video Game,9.0,2022,\n',
        ],
      ]),
    ));
    assert.deepEqual(
      entries.map((e) => [e.title, e.type, e.rating, e.imdbId, e.watched, e.started]),
      [
        ['Paper Moons', 'movie', 80, 'tt0000921', true, false],
        ['Harbor Lights', 'show', 100, 'tt0000777', true, false],
        ['Pilot', 'show', 70, 'tt0000555', false, true],
        ['Ember Vale', 'game', 40, null, true, false],
      ],
      'the site’s own score column is ignored; an episode means the show is in progress',
    );

    // JSON: nested titles with IDs, grouped by list.
    ({ entries } = parseHistory(
      new Map([
        [
          'export.json',
          JSON.stringify({
            history: [{ watched_at: '2023-02-03T20:00:00Z', movie: { title: 'Quiet Comet', year: 2020, ids: { tmdb: 9004 } } }],
            watchlist: [{ show: { title: 'Night Signal', year: 2018 } }],
            ratings: [{ rating: 9, movie: { title: 'Quiet Comet', year: 2020, ids: { tmdb: 9004 } } }],
          }),
        ],
      ]),
    ));
    assert.deepEqual(
      entries.map((e) => [e.title, e.type, e.tmdbId, e.watched, e.watchlist, e.watchedAt, e.rating]),
      [
        ['Quiet Comet', 'movie', '9004', true, false, '2023-02-03', 90],
        ['Night Signal', 'show', null, false, true, null, null],
      ],
    );

    // Someone's own spreadsheet.
    ({ entries } = parseHistory(new Map([['Backlog sheet.csv', 'Game,Status,Score\nTin Garden,Playing,8/10\nEmber Vale,Completed,\nNew Thing (2031),Want to play,\n']])));
    assert.deepEqual(
      entries.map((e) => [e.title, e.year, e.type, e.watched, e.started, e.watchlist, e.rating]),
      [
        ['Tin Garden', null, null, false, true, false, 80],
        ['Ember Vale', null, null, true, false, false, null],
        ['New Thing', 2031, null, false, false, true, null],
      ],
    );
    ({ entries } = parseHistory(new Map([['games.csv', 'Title,Finished\nTin Garden,yes\nEmber Vale,no\n']])));
    assert.deepEqual(entries.map((e) => [e.type, e.watched, e.watchlist]), [['game', true, false], ['game', false, true]], 'a file called games holds games');

    assert.equal(fileRole('lists/favourite-films.csv'), null, 'custom lists are not history');
    assert.equal(fileRole('to-watch.csv').want, true);
    assert.equal(toDay('16/11/2021'), '2021-11-16');
    assert.equal(toDay('Nov 16, 2021'), '2021-11-16');
  });

  test('match, review and add movies, shows and games: only adds, never overwrites, and is safe to repeat', async () => {
    const { waitForImport } = await import('../server/services/member-import.js');
    const carol = client();
    await carol('POST', '/auth/register', { username: 'carol', email: 'carol@example.com', password: 'carolpass1', acceptTerms: true });
    assert.equal((await guest('POST', '/me/import', { entries: [{ title: 'X', watched: true }] })).status, 401);
    assert.equal((await carol('POST', '/me/import', { entries: [] })).status, 400);
    const tooMany = Array.from({ length: 5001 }, (_, i) => ({ title: `Film ${i}`, watched: true }));
    assert.equal((await carol('POST', '/me/import', { entries: tooMany })).status, 400);

    // carol already rated The Long Orbit herself: her rating must stay.
    await carol('PUT', `/me/items/${ids.movie}/status`, { status: 'completed' });
    await carol('PUT', `/me/items/${ids.movie}/rating`, { rating: 55 });
    const showTitle = (await guest('GET', `/items/${ids.show}`)).data.item.title;
    const gameTitle = (await guest('GET', `/items/${ids.game}`)).data.item.title;

    const entries = [
      { title: 'The Long Orbit', year: 2021, watched: true, rating: 20, liked: true }, // in DigShelf, no type given
      { title: 'Film 9004', year: 2020, type: 'movie', watched: true, watchedAt: '2022-02-02', rating: 70 }, // in DigShelf
      { title: 'A Paper Moon typo', imdbId: 'tt0000921', watched: true, watchedAt: '2020-01-05', rating: 80, liked: true }, // by ID, new to DigShelf
      { title: 'Glass Harbour Story', year: 2015, type: 'movie', watched: true, rating: 60 }, // unsure
      { title: 'Nowhere Film', year: 2010, watched: true }, // not found
      { title: 'Future Thing', year: 2031, type: 'movie', watched: true, rating: 100 }, // not out yet → watchlist
      { title: 'Film 9006', year: 2020, watchlist: true }, // skipped by the member
      { title: showTitle, watched: true, rating: 90 }, // untyped, found as a show: every aired episode
      { title: 'Night Signal', year: 2018, watched: true }, // untyped, no such movie: found as a show (skipped below)
      { title: gameTitle, type: 'game', started: true, liked: true }, // a game in progress
    ];
    let r = await carol('POST', '/me/import', { entries });
    assert.equal(r.status, 201);
    const id = r.data.import.id;
    assert.equal(await waitForImport(id), 'ready');

    const imp = (await carol('GET', '/me/import')).data.import;
    assert.deepEqual([imp.total, imp.matched, imp.unsure, imp.missing], [10, 8, 1, 1]);
    const entry = (title) => imp.entries.find((e) => e.title === title);
    assert.deepEqual([entry('The Long Orbit').match.via, entry('The Long Orbit').match.type], ['catalog', 'movie']);
    assert.deepEqual([entry('A Paper Moon typo').match.via, entry('A Paper Moon typo').match.sourceId, entry('A Paper Moon typo').match.itemId], ['id', '9201', null]);
    assert.deepEqual([entry(showTitle).match.type, entry(showTitle).match.via], ['show', 'catalog']);
    assert.deepEqual([entry('Night Signal').match.type, entry('Night Signal').match.via], ['show', 'search']);
    assert.deepEqual([entry(gameTitle).match.type, entry(gameTitle).match.itemId], ['game', ids.game]);
    const glass = entry('Glass Harbour Story');
    assert.deepEqual(glass.match.options.map((o) => o.title), ['Glass Harbor Stories', 'The Glass Harbor']);
    assert.equal(entry('Nowhere Film').match.status, 'missing');
    assert.equal((await bob('POST', `/me/import/${id}/apply`, {})).status, 404, 'members only see their own imports');
    const pick = `movie:${glass.match.options[0].sourceId}`;

    r = await carol('POST', `/me/import/${id}/apply`, { skip: [entry('Film 9006').index, entry('Night Signal').index], choose: { [glass.index]: pick } });
    assert.equal(r.status, 200);
    assert.equal(await waitForImport(id), 'done');
    const s = (await carol('GET', '/me/import')).data.import.summary;
    assert.deepEqual(
      { added: s.added, watched: s.watched, started: s.started, notOutYet: s.notOutYet, watchlist: s.watchlist, failed: s.failed, movie: s.movie, show: s.show },
      { added: 3, watched: 5, started: 1, notOutYet: 1, watchlist: 1, failed: 0, movie: 4, show: 1 },
    );

    // What landed on carol's profile.
    const ratings = (await guest('GET', '/users/carol/ratings')).data.items;
    const rated = (t) => ratings.find((i) => i.title === t);
    assert.equal(rated('Paper Moons').me.rating, 80);
    assert.equal(rated('Paper Moons').me.addedAt.slice(0, 10), '2020-01-05', 'date added = the day it was watched');
    assert.equal(rated('Film 9004').me.rating, 70);
    assert.equal(rated('Glass Harbor Stories').me.rating, 60);
    assert.equal(rated('The Long Orbit').me.rating, 55, "carol's own rating wins");
    assert.equal(rated(showTitle).me.rating, 90);
    const showNow = (await carol('GET', `/items/${ids.show}`)).data;
    assert.equal(showNow.me.status, 'completed', 'every aired episode is watched');
    const gameNow = (await carol('GET', `/items/${ids.game}`)).data;
    assert.deepEqual([gameNow.me.status, gameNow.me.liked], ['in_progress', true]);
    const watchlist = (await carol('GET', '/users/carol/watchlist')).data.items.map((i) => i.title);
    assert.ok(watchlist.includes('Future Thing'));
    assert.ok(!watchlist.includes('Film 9006'), 'skipped');

    // Admins see it in the import history.
    const log = (await admin('GET', '/admin/import-log?action=member_import')).data.entries;
    assert.equal(log[0].admin.username, 'carol');
    assert.equal(log[0].details.added, 3);

    // The same file again: nothing new, nothing doubled, nothing lowered.
    const countRows = async () => Number((await pool.query("SELECT count(*) FROM user_items WHERE user_id = (SELECT id FROM users WHERE username = 'carol')")).rows[0].count);
    const before = await countRows();
    r = await carol('POST', '/me/import', { entries: entries.map((e) => (e.title === gameTitle ? { ...e, started: false, liked: false, watchlist: true } : e)) });
    await waitForImport(r.data.import.id);
    await carol('POST', `/me/import/${r.data.import.id}/apply`, { skip: [entry('Night Signal').index], choose: { [glass.index]: pick } });
    assert.equal(await waitForImport(r.data.import.id), 'done');
    assert.equal((await carol('GET', '/me/import')).data.import.summary.added, 0);
    assert.equal(await countRows(), before + 1, 'only the title skipped last time (now included) is new');
    assert.equal((await carol('GET', `/items/${ids.game}`)).data.me.status, 'in_progress', 'a want-to row never lowers a status');
  });
});

describe('getting back in, account settings and privacy', () => {
  const dave = client();

  test('forgot password: an emailed link that works once and logs out everywhere', async () => {
    let r = await dave('POST', '/auth/register', { username: 'dave', email: 'dave@example.com', password: 'davepass11', acceptTerms: true });
    assert.equal(r.status, 201);
    const otherDevice = client();
    await otherDevice('POST', '/auth/login', { login: 'dave', password: 'davepass11' });

    // Unknown addresses get the same answer, and no email.
    const before = sentMail().length;
    r = await guest('POST', '/auth/forgot-password', { email: 'nobody@example.com' });
    assert.equal(r.status, 200);
    assert.equal(sentMail().length, before);

    r = await guest('POST', '/auth/forgot-password', { email: 'DAVE@example.com' });
    assert.equal(r.status, 200);
    const token = tokenOf(lastMail('dave@example.com'));
    r = await guest('POST', '/auth/reset-password', { token, password: 'short' });
    assert.equal(r.status, 400);
    const fresh = client();
    r = await fresh('POST', '/auth/reset-password', { token, password: 'brandnewpass' });
    assert.equal(r.status, 200);
    assert.equal(r.data.user.username, 'dave');
    assert.equal(r.data.user.emailVerified, true, 'the link proves the email is theirs');
    assert.equal((await fresh('POST', '/auth/reset-password', { token, password: 'again-again' })).status, 400, 'works once');
    assert.equal((await otherDevice('GET', '/auth/me')).data.user, null, 'other sessions end');
    assert.equal((await guest('POST', '/auth/login', { login: 'dave', password: 'davepass11' })).status, 401);
    r = await dave('POST', '/auth/login', { login: 'dave', password: 'brandnewpass' });
    assert.equal(r.status, 200);

    // Expired links are refused.
    await guest('POST', '/auth/forgot-password', { email: 'dave@example.com' });
    await pool.query("UPDATE account_tokens SET expires_at = now() - interval '1 minute'");
    r = await guest('POST', '/auth/reset-password', { token: tokenOf(lastMail('dave@example.com')), password: 'whatever123' });
    assert.equal(r.status, 400);
    assert.equal(r.data.code, 'TOKEN_EXPIRED');
  });

  test('admins make a reset link for a locked-out member', async () => {
    const daveId = (await admin('GET', '/admin/users')).data.users.find((u) => u.username === 'dave').id;
    assert.equal((await alice('POST', `/admin/users/${daveId}/reset-link`)).status, 403);
    const { link } = (await admin('POST', `/admin/users/${daveId}/reset-link`)).data;
    assert.match(link, /\/reset-password\?token=/);
    const r = await client()('POST', '/auth/reset-password', { token: new URL(link).searchParams.get('token'), password: 'fromtheadmin' });
    assert.equal(r.status, 200);
    assert.equal((await dave('POST', '/auth/login', { login: 'dave', password: 'fromtheadmin' })).status, 200);
  });

  test('visitors without an account can contact the team, and replies are emailed', async () => {
    let r = await guest('POST', '/auth/contact', { email: 'not-an-email', subject: 'Help', body: 'I am locked out' });
    assert.equal(r.status, 400);
    r = await guest('POST', '/auth/contact', { email: 'locked@example.com', name: 'Lou', subject: 'Locked out', body: 'I forgot my password and my email changed.' });
    assert.equal(r.status, 201);
    // A bot filling the hidden field is quietly ignored.
    await guest('POST', '/auth/contact', { email: 'bot@example.com', subject: 'Buy', body: 'Cheap stuff', website: 'http://spam.example' });

    const { threads } = (await admin('GET', '/admin/support')).data;
    const thread = threads.find((t) => t.subject === 'Locked out');
    assert.equal(thread.guest.email, 'locked@example.com');
    assert.ok(!threads.some((t) => t.subject === 'Buy'));
    r = await admin('GET', `/admin/support/${thread.id}`);
    assert.equal(r.data.messages[0].author, 'Lou');
    r = await admin('POST', `/admin/support/${thread.id}/messages`, { body: 'Here is how to get back in.' });
    assert.equal(r.status, 200);
    assert.equal(r.data.emailed, true);
    const mail = lastMail('locked@example.com');
    assert.match(mail.text, /Here is how to get back in/);
  });

  test('changing the password cancels a pending email change and old reset links', async () => {
    const erin = client();
    await erin('POST', '/auth/register', { username: 'erin', email: 'erin@example.com', password: 'erinpass11', acceptTerms: true });
    // Someone who got into erin's account asks to move it to their own address...
    let r = await erin('PUT', '/me/account/email', { password: 'erinpass11', email: 'thief@example.com' });
    assert.equal(r.data.pendingEmail, 'thief@example.com');
    const thiefLink = tokenOf(lastMail('thief@example.com'));
    await guest('POST', '/auth/forgot-password', { email: 'erin@example.com' });
    const oldReset = tokenOf(lastMail('erin@example.com'));
    // ...erin changes the password, as the warning email says.
    r = await erin('PUT', '/me/account/password', { current: 'erinpass11', password: 'erinpass22' });
    assert.equal(r.status, 200);
    assert.equal((await guest('POST', '/auth/verify-email', { token: thiefLink })).status, 400);
    assert.equal((await client()('POST', '/auth/reset-password', { token: oldReset, password: 'thiefpass1' })).status, 400);
    assert.equal((await erin('GET', '/me/account')).data.email, 'erin@example.com');

    // A reset link also cancels a pending change.
    await erin('PUT', '/me/account/email', { password: 'erinpass22', email: 'thief2@example.com' });
    const thief2 = tokenOf(lastMail('thief2@example.com'));
    await guest('POST', '/auth/forgot-password', { email: 'erin@example.com' });
    await client()('POST', '/auth/reset-password', { token: tokenOf(lastMail('erin@example.com')), password: 'erinpass33' });
    assert.equal((await guest('POST', '/auth/verify-email', { token: thief2 })).status, 400);

    // And it can be cancelled from Settings.
    await erin('POST', '/auth/login', { login: 'erin', password: 'erinpass33' });
    await erin('PUT', '/me/account/email', { password: 'erinpass33', email: 'erin.new@example.com' });
    r = await erin('DELETE', '/me/account/email');
    assert.equal(r.data.pendingEmail, null);
  });

  test("failed emails are reported, not shown as sent", async () => {
    const fay = client();
    let r = await fay('POST', '/auth/register', { username: 'fay', email: 'fay@bounce.example', password: 'faypass111', acceptTerms: true });
    assert.equal(r.status, 201);
    assert.equal(r.data.verificationSent, false);
    assert.equal((await fay('POST', '/auth/resend-verification')).status, 503);
    r = await guest('POST', '/auth/forgot-password', { email: 'fay@bounce.example' });
    assert.equal(r.status, 503);
    assert.equal(r.data.code, 'MAIL_FAILED');
    r = await alice('PUT', '/me/account/email', { password: 'alicepass1', email: 'alice@bounce.example' });
    assert.equal(r.status, 503);
    assert.equal((await alice('GET', '/me/account')).data.pendingEmail, null, 'nothing pending when the link never went out');
    // Unknown addresses still get the same quiet answer.
    assert.equal((await guest('POST', '/auth/forgot-password', { email: 'ghost@bounce.example' })).status, 200);
    const { mail } = (await admin('GET', '/admin/overview')).data;
    assert.equal(mail.configured, true);
    assert.equal(mail.testSender, false);
    assert.equal(mail.enabled, true);
  });

  test('with email turned off, nobody is asked to confirm and password resets go through the team', async () => {
    const { config } = await import('../server/config.js');
    config.emailFeatures = 'off';
    try {
      assert.equal((await guest('GET', '/auth/me')).data.emailEnabled, false);
      assert.equal((await guest('GET', '/site')).data.emailEnabled, false);
      const gil = client();
      let r = await gil('POST', '/auth/register', { username: 'gil', email: 'gil@example.com', password: 'gilpassword9', acceptTerms: true });
      assert.equal(r.status, 201);
      assert.equal(r.data.verificationSent, null, 'nothing sent, nothing to warn about');
      assert.equal(lastMail('gil@example.com'), undefined);
      // Unconfirmed members can still review.
      await gil('PUT', `/me/items/${ids.movie}/status`, { status: 'completed' });
      assert.equal((await gil('PUT', `/me/items/${ids.movie}/review`, { body: 'Loved it.' })).status, 200);
      r = await guest('POST', '/auth/forgot-password', { email: 'gil@example.com' });
      assert.equal(r.status, 503);
      assert.equal(r.data.code, 'EMAIL_OFF');
      assert.equal((await gil('POST', '/auth/resend-verification')).data.code, 'EMAIL_OFF');
      // Changing the email applies at once (after the password), unconfirmed.
      r = await gil('PUT', '/me/account/email', { password: 'gilpassword9', email: 'gil2@example.com' });
      assert.equal(r.status, 200);
      assert.equal(r.data.email, 'gil2@example.com');
      assert.equal(r.data.emailVerified, false);
      // The admin still sees who hasn't confirmed, and can still make a reset link.
      const row = (await admin('GET', '/admin/users?q=gil')).data.users[0];
      assert.equal(row.emailVerified, false);
      assert.equal((await admin('POST', `/admin/users/${row.id}/reset-link`)).status, 200);
    } finally {
      config.emailFeatures = 'auto';
    }
  });

  test('adult titles never enter the catalog', async () => {
    const r = await admin('POST', '/admin/import', { type: 'movie', sourceId: '9666' });
    assert.equal(r.status, 422);
    assert.equal(r.data.code, 'ADULT_TITLE');
  });

  test('members change their username, email and password', async () => {
    let r = await dave('PUT', '/me/account/username', { username: 'alice' });
    assert.equal(r.status, 409);
    r = await dave('PUT', '/me/account/username', { username: 'davey' });
    assert.equal(r.data.username, 'davey');
    assert.equal((await guest('GET', '/users/davey')).status, 200);

    r = await dave('PUT', '/me/account/password', { current: 'wrong-one', password: 'anotherpass1' });
    assert.equal(r.status, 403);
    const otherDevice = client();
    await otherDevice('POST', '/auth/login', { login: 'davey', password: 'fromtheadmin' });
    r = await dave('PUT', '/me/account/password', { current: 'fromtheadmin', password: 'anotherpass1' });
    assert.equal(r.status, 200);
    assert.equal((await dave('GET', '/auth/me')).data.user.username, 'davey', 'this session stays');
    assert.equal((await otherDevice('GET', '/auth/me')).data.user, null, 'other sessions end');

    // A new email changes only once its owner clicks the link sent to it.
    r = await dave('PUT', '/me/account/email', { password: 'anotherpass1', email: 'bob@example.com' });
    assert.equal(r.status, 409);
    r = await dave('PUT', '/me/account/email', { password: 'anotherpass1', email: 'dave.new@example.com' });
    assert.equal(r.status, 200);
    assert.equal(r.data.email, 'dave@example.com');
    assert.equal(r.data.pendingEmail, 'dave.new@example.com');
    assert.match(lastMail('dave@example.com').subject, /email/i, 'the old address hears about it');
    r = await guest('POST', '/auth/verify-email', { token: tokenOf(lastMail('dave.new@example.com')) });
    assert.equal(r.data.changed, true);
    r = await dave('GET', '/me/account');
    assert.equal(r.data.email, 'dave.new@example.com');
    assert.equal(r.data.pendingEmail, null);
  });

  test('confirming an ADMIN_EMAILS address you do not own is impossible', async () => {
    // Someone signs up with an address on the admin list: no admin role, and the
    // confirmation link goes to the real owner's inbox, not to them.
    await pool.query("DELETE FROM users WHERE email = 'admin@example.com' AND username <> 'boss'");
    const r = await dave('PUT', '/me/account/email', { password: 'anotherpass1', email: 'admin@example.com' });
    assert.equal(r.status, 409, 'taken by the real admin');
    assert.equal((await dave('GET', '/auth/me')).data.user.role, 'user');
  });

  test('reports, removing a review and blocking', async () => {
    let r = await bob('PUT', `/me/items/${ids.movie}/review`, { body: 'Spoiler: everyone was a ghost the whole time.' });
    assert.equal(r.status, 200);
    const review = r.data.reviews.find((x) => x.user.username === 'bob');

    assert.equal((await guest('POST', `/reviews/${review.id}/report`, { reason: 'spoilers' })).status, 401);
    assert.equal((await bob('POST', `/reviews/${review.id}/report`, { reason: 'spoilers' })).status, 400, 'not your own');
    assert.equal((await alice('POST', `/reviews/${review.id}/report`, { reason: 'nonsense' })).status, 400);
    r = await alice('POST', `/reviews/${review.id}/report`, { reason: 'spoilers', note: 'Ruined it for me' });
    assert.equal(r.status, 201);
    await dave('POST', `/reviews/${review.id}/report`, { reason: 'other' });
    await dave('POST', `/reviews/${review.id}/report`, { reason: 'spoilers' });

    assert.equal((await alice('GET', '/admin/reports')).status, 403);
    r = await admin('GET', '/admin/reports');
    const report = r.data.reports.find((x) => x.reviewId === review.id);
    assert.equal(report.reports.length, 2, 'one report per member');
    assert.equal(report.reports[0].reasonLabel, 'Spoilers without warning');
    assert.equal((await admin('GET', '/me/badges')).data.reports, 1);

    // Dismiss, then a new report brings it back; then remove it.
    r = await admin('POST', `/admin/reports/${review.id}/dismiss`);
    assert.ok(!r.data.reports.some((x) => x.reviewId === review.id));
    await alice('POST', `/reviews/${review.id}/report`, { reason: 'spoilers' });
    assert.equal((await alice('DELETE', `/admin/reviews/${review.id}`, { reason: 'x' })).status, 403);
    r = await admin('DELETE', `/admin/reviews/${review.id}`, { reason: 'Big spoiler without a warning' });
    assert.equal(r.status, 200);
    r = await guest('GET', `/items/${ids.movie}/reviews`);
    assert.ok(!r.data.reviews.some((x) => x.id === review.id));
    assert.equal((await admin('GET', '/admin/reports')).data.reports.length, 0);
    // Bob is told why.
    assert.equal((await bob('GET', '/me/badges')).data.support, 1);
    const { threads } = (await bob('GET', '/me/support')).data;
    const notice = (await bob('GET', `/me/support/${threads[0].id}`)).data;
    assert.match(notice.thread.subject, /removed/);
    assert.match(notice.messages[0].body, /Big spoiler without a warning/);

    // Blocking: follows end both ways, reviews disappear for the blocker, no re-follow.
    await bob('PUT', '/users/alice/follow', { following: true });
    await alice('PUT', '/users/bob/follow', { following: true });
    await bob('PUT', `/me/items/${ids.movie}/review`, { body: 'A calmer second take, no spoilers.' });
    assert.equal((await alice('PUT', '/users/boss/block', { blocked: true })).status, 409, "admins can't be blocked");
    assert.equal((await alice('PUT', '/users/alice/block', { blocked: true })).status, 400);
    r = await alice('PUT', '/users/bob/block', { blocked: true });
    assert.equal(r.status, 200);
    assert.equal((await alice('GET', '/users/bob')).data.viewerBlocks, true);
    assert.equal((await alice('GET', '/users/bob')).data.viewerFollows, false);
    assert.ok(!(await bob('GET', '/users/bob/following')).data.users.some((u) => u.username === 'alice'));
    assert.equal((await bob('PUT', '/users/alice/follow', { following: true })).status, 409);
    assert.ok(!(await alice('GET', `/items/${ids.movie}/reviews`)).data.reviews.some((x) => x.user.username === 'bob'));
    assert.ok((await guest('GET', `/items/${ids.movie}/reviews`)).data.reviews.some((x) => x.user.username === 'bob'));
    assert.deepEqual((await alice('GET', '/me/account')).data.blocked.map((u) => u.username), ['bob']);
    await alice('PUT', '/users/bob/block', { blocked: false });
    assert.ok((await alice('GET', `/items/${ids.movie}/reviews`)).data.reviews.some((x) => x.user.username === 'bob'));
  });

  test('members download their data and delete their account', async () => {
    const res = await fetch(base + '/api/me/account/export');
    assert.equal(res.status, 401);
    let r = await dave('GET', '/me/account/export');
    assert.equal(r.status, 200);
    assert.equal(r.data.account.username, 'davey');
    assert.equal(r.data.account.email, 'dave.new@example.com');
    assert.ok(Array.isArray(r.data.titles));
    assert.ok(Array.isArray(r.data.reportsYouMade));
    assert.ok(!JSON.stringify(r.data).includes('password_hash'));

    assert.equal((await dave('DELETE', '/me/account', { password: 'wrong' })).status, 403);
    r = await dave('DELETE', '/me/account', { password: 'anotherpass1' });
    assert.equal(r.status, 200);
    assert.equal((await dave('GET', '/auth/me')).data.user, null);
    assert.equal((await guest('GET', '/users/davey')).status, 404);
    assert.equal((await guest('POST', '/auth/login', { login: 'davey', password: 'anotherpass1' })).status, 401);
    // The only admin can't leave the site without an admin.
    r = await admin('DELETE', '/me/account', { password: 'longpassword' });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'LAST_ADMIN');
  });

  test('shared links get their own title, description and picture; sitemap and robots', async () => {
    const { item } = (await guest('GET', `/items/${ids.movie}`)).data;
    let html = await (await fetch(`${base}/item/${ids.movie}`)).text();
    assert.match(html, new RegExp(`<title>${item.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^<]*</title>`));
    assert.match(html, /<meta property="og:image" content="https?:\/\/[^"]+"/);
    assert.match(html, /<meta property="og:title"/);
    assert.match(html, /<link rel="canonical" href="[^"]*\/item\//);
    html = await (await fetch(`${base}/settings`)).text();
    assert.match(html, /noindex/);
    html = await (await fetch(`${base}/`)).text();
    assert.match(html, /og-image\.jpg/);
    assert.match(html, /manifest\.webmanifest/);

    const robots = await (await fetch(`${base}/robots.txt`)).text();
    assert.match(robots, /Disallow: \/admin/);
    assert.match(robots, /Sitemap: http/);
    const sitemap = await (await fetch(`${base}/sitemap.xml`)).text();
    assert.match(sitemap, /<urlset/);
    assert.ok(sitemap.includes(`/item/${ids.movie}</loc>`));
    for (const file of ['/og-image.jpg', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest']) {
      assert.equal((await fetch(base + file)).status, 200, file);
    }
  });
  test('admins suspend members; suspended members are logged out and hidden', async () => {
    const helen = client();
    let r = await helen('POST', '/auth/register', { username: 'helen', email: 'helen@example.com', password: 'helens-secret-9', acceptTerms: true });
    const helenId = r.data.user.id;
    await helen('PUT', `/me/items/${ids.movie}/status`, { status: 'completed' });
    await helen('PUT', '/users/alice/follow', { following: true });
    const aliceFollowers = (await guest('GET', '/users/alice')).data.stats.followers;
    assert.ok((await guest('GET', '/users/alice/followers')).data.users.some((u) => u.username === 'helen'));
    // (helen confirms her email so she may review)
    await helen('POST', '/auth/verify-email', { token: tokenOf(lastMail('helen@example.com')) });
    assert.equal((await helen('PUT', `/me/items/${ids.movie}/review`, { body: 'Helen was here.' })).status, 200);

    assert.equal((await alice('PUT', `/admin/users/${helenId}/suspension`, { suspended: true })).status, 403, 'members cannot suspend');
    r = await admin('PUT', `/admin/users/${helenId}/suspension`, { suspended: true, reason: 'Spam' });
    assert.equal(r.status, 200);
    assert.equal((await helen('GET', '/auth/me')).data.user, null, 'logged out at once');
    r = await helen('POST', '/auth/login', { login: 'helen', password: 'helens-secret-9' });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'SUSPENDED');
    assert.equal((await guest('GET', '/users/helen')).status, 404);
    assert.equal((await admin('GET', '/users/helen')).status, 200, 'admins still see them');
    const reviews = (await guest('GET', `/items/${ids.movie}/reviews`)).data.reviews;
    assert.ok(!reviews.some((x) => x.user.username === 'helen'), 'their reviews are hidden');
    assert.equal((await admin('GET', '/admin/users?q=helen')).data.users[0].suspended.reason, 'Spam');
    // A suspended member drops out of follower lists and counts (their profile can't be opened).
    const followers = async () => (await guest('GET', '/users/alice/followers')).data.users.map((u) => u.username);
    assert.ok(!(await followers()).includes('helen'));
    assert.equal((await guest('GET', '/users/alice')).data.stats.followers, aliceFollowers - 1);

    assert.equal((await admin('PUT', `/admin/users/${helenId}/suspension`, { suspended: false })).status, 200);
    assert.equal((await helen('POST', '/auth/login', { login: 'helen', password: 'helens-secret-9' })).status, 200);
    assert.ok((await guest('GET', `/items/${ids.movie}/reviews`)).data.reviews.some((x) => x.user.username === 'helen'));
  });

  test('admins hide titles (reversible) or delete them for good', async () => {
    let r = await admin('PUT', `/admin/items/${ids.game}/hidden`, { hidden: true });
    assert.equal(r.status, 200);
    assert.equal(r.data.item.hidden, true);
    assert.equal((await guest('GET', `/items/${ids.game}`)).status, 404);
    assert.equal((await alice('GET', `/items/${ids.game}`)).status, 404);
    assert.equal((await admin('GET', `/items/${ids.game}`)).status, 200);
    const title = r.data.item.title;
    assert.ok(!(await guest('GET', `/search?q=${encodeURIComponent(title)}`)).data.items.some((i) => i.id === ids.game));
    assert.ok(!(await (await fetch(`${base}/sitemap.xml`)).text()).includes(`/item/${ids.game}<`));
    assert.equal((await fetch(`${base}/item/${ids.game}`)).status, 404);
    assert.ok((await admin('GET', `/admin/items?q=${encodeURIComponent(title)}`)).data.items.find((i) => i.id === ids.game).hidden);
    r = await admin('PUT', `/admin/items/${ids.game}/hidden`, { hidden: false });
    assert.equal(r.data.item.hidden, false);
    assert.equal((await guest('GET', `/items/${ids.game}`)).status, 200);

    r = await admin('POST', '/admin/items', { type: 'movie', title: 'Delete Me Please', releaseDate: '2001-01-01' });
    const doomed = r.data.itemId;
    assert.equal((await admin('DELETE', `/admin/items/${doomed}`)).status, 400, 'needs confirm: true');
    assert.equal((await alice('DELETE', `/admin/items/${doomed}`, { confirm: true })).status, 403);
    assert.equal((await admin('DELETE', `/admin/items/${doomed}`, { confirm: true })).status, 200);
    assert.equal((await admin('GET', `/items/${doomed}`)).status, 404);

    const log = (await admin('GET', '/admin/log')).data;
    const actions = log.entries.map((e) => e.action);
    for (const a of ['item_delete', 'item_hide', 'item_unhide', 'user_suspend', 'user_unsuspend']) assert.ok(actions.includes(a), a);
    assert.equal(log.entries.find((e) => e.action === 'item_delete').target.label, 'Delete Me Please');
    assert.equal((await alice('GET', '/admin/log')).status, 403);
  });

  test('a private profile shows its lists only to its owner', async () => {
    let r = await alice('PUT', '/me/account/privacy', { profilePrivate: true });
    assert.equal(r.data.profilePrivate, true);
    r = await guest('GET', '/users/alice');
    assert.equal(r.status, 200);
    assert.equal(r.data.private, true);
    assert.equal(r.data.stats, undefined);
    assert.equal((await bob('GET', '/users/alice/movies')).data.code, 'PRIVATE_PROFILE');
    r = await alice('GET', '/users/alice');
    assert.equal(r.data.private, false);
    assert.equal(r.data.profilePrivate, true);
    assert.ok(r.data.stats);
    assert.equal((await admin('GET', '/users/alice/movies')).status, 200);
    const feed = (await bob('GET', '/me/feed')).data;
    assert.ok(!feed.entries.some((e) => e.user.username === 'alice'), 'not in other people’s feeds');
    const html = await (await fetch(`${base}/u/alice`)).text();
    assert.match(html, /noindex/);
    await alice('PUT', '/me/account/privacy', { profilePrivate: false });
    assert.equal((await guest('GET', '/users/alice')).data.private, false);
  });

  test('two-step login with an authenticator app, and backup codes', async () => {
    const { codeAt, currentStep } = await import('../server/lib/totp.js');
    const ivy = client();
    await ivy('POST', '/auth/register', { username: 'ivy', email: 'ivy@example.com', password: 'ivy-password-77', acceptTerms: true });
    let r = await ivy('POST', '/me/account/two-step/setup');
    assert.match(r.data.qr, /^data:image\/svg\+xml;base64,/);
    const secret = r.data.secret.replace(/\s/g, '');
    assert.equal((await ivy('POST', '/me/account/two-step', { password: 'ivy-password-77', code: '000000' })).status, 400);
    const step = currentStep();
    r = await ivy('POST', '/me/account/two-step', { password: 'ivy-password-77', code: codeAt(secret, step) });
    assert.equal(r.status, 200);
    assert.equal(r.data.twoStep.enabled, true);
    assert.equal(r.data.backupCodes.length, 10);
    const [backup, spare] = r.data.backupCodes;

    const phone = client();
    r = await phone('POST', '/auth/login', { login: 'ivy', password: 'ivy-password-77' });
    assert.equal(r.data.twoStep, true);
    assert.equal(r.data.user, undefined, 'no session from the password alone');
    assert.equal((await phone('GET', '/auth/me')).data.user, null);
    const ticket = r.data.ticket;
    assert.equal((await phone('POST', '/auth/login/code', { ticket, code: '123456' })).data.code, 'BAD_CODE');
    assert.equal((await phone('POST', '/auth/login/code', { ticket, code: codeAt(secret, step) })).data.code, 'BAD_CODE', 'a used code cannot be replayed');
    r = await phone('POST', '/auth/login/code', { ticket, code: codeAt(secret, step + 1) });
    assert.equal(r.status, 200);
    assert.equal(r.data.user.username, 'ivy');
    assert.equal((await phone('POST', '/auth/login/code', { ticket, code: codeAt(secret, step + 1) })).data.code, 'BAD_TICKET', 'tickets work once');

    // A backup code works once.
    const laptop = client();
    let t = (await laptop('POST', '/auth/login', { login: 'ivy', password: 'ivy-password-77' })).data.ticket;
    assert.equal((await laptop('POST', '/auth/login/code', { ticket: t, code: backup })).status, 200);
    t = (await client()('POST', '/auth/login', { login: 'ivy', password: 'ivy-password-77' })).data.ticket;
    assert.equal((await guest('POST', '/auth/login/code', { ticket: t, code: backup })).data.code, 'BAD_CODE');
    assert.equal((await ivy('GET', '/me/account')).data.twoStep.backupCodesLeft, 9);

    // Turning it off needs the password and a code.
    assert.equal((await ivy('DELETE', '/me/account/two-step', { password: 'ivy-password-77', code: '111111' })).status, 400);
    r = await ivy('DELETE', '/me/account/two-step', { password: 'ivy-password-77', code: spare });
    assert.equal(r.status, 200);
    assert.equal(r.data.twoStep.enabled, false);
    assert.ok((await client()('POST', '/auth/login', { login: 'ivy', password: 'ivy-password-77' })).data.user);
  });

  test('common passwords and passwords that are just the username are refused', async () => {
    const kim = client();
    for (const password of ['12345678', 'password1', 'qwertyuiop', 'kimberly2024!']) {
      const r = await kim('POST', '/auth/register', { username: 'kimberly', email: 'kim@example.com', password, acceptTerms: true });
      assert.equal(r.status, 400, password);
      assert.equal(r.data.code, 'WEAK_PASSWORD', password);
    }
    assert.equal((await kim('POST', '/auth/register', { username: 'kimberly', email: 'kim@example.com', password: 'violet-otter-42', acceptTerms: true })).status, 201);
    assert.equal((await kim('PUT', '/me/account/password', { current: 'violet-otter-42', password: '11111111' })).data.code, 'WEAK_PASSWORD');
  });

  test('wrong passwords are limited per account too, and unknown accounts get the same answer', async () => {
    const leo = client();
    await leo('POST', '/auth/register', { username: 'leo', email: 'leo@example.com', password: 'leo-real-pass-5', acceptTerms: true });
    for (let n = 0; n < 10; n += 1) assert.equal((await guest('POST', '/auth/login', { login: 'leo', password: `guess-${n}` })).status, 401);
    const r = await guest('POST', '/auth/login', { login: 'LEO', password: 'leo-real-pass-5' });
    assert.equal(r.status, 429, 'locked for a while, even with the right password');
    const nobody = await guest('POST', '/auth/login', { login: 'nobody-here', password: 'whatever1' });
    assert.equal(nobody.status, 401);
    assert.equal(nobody.data.code, 'BAD_LOGIN');
  });

  test('bad input gets a clear answer, never "something went wrong"', async () => {
    let res = await fetch(`${base}/api/auth/me`, { headers: { Cookie: 'digshelf_session=%E0%A4%A; other=%%%' } });
    assert.equal(res.status, 200);
    let r = await admin('PATCH', `/admin/items/${ids.movie}`, { releaseDate: '2024-02-31' });
    assert.equal(r.status, 400);
    r = await alice('PUT', `/me/items/${ids.movie}/rating`, { rating: 1e300 });
    assert.equal(r.status, 400);
    r = await admin('PATCH', `/admin/items/${ids.movie}`, { runtimeMinutes: 99999999999999999999 });
    assert.equal(r.status, 400);
    r = await alice('PUT', `/me/items/${ids.movie}/review`, { body: 'Nice\u0000film' });
    assert.equal(r.status, 400);
    assert.equal((await guest('GET', '/items/99999999999999')).status, 404);
    // Pages that don't exist answer 404, with the app's page so it can say so nicely.
    for (const path of ['/nope', '/item/999999', '/u/nobody-at-all', '/u/%E0%A4%A', '/person/999999']) {
      res = await fetch(base + path);
      assert.equal(res.status, 404, path);
      assert.match(await res.text(), /id="app"/, path);
    }
    assert.equal((await fetch(`${base}/u/alice`)).status, 200);
  });

  test('a dropped database connection does not crash the server', async () => {
    // Warm up a few pooled connections, then have Postgres cut every other connection.
    await Promise.all([guest('GET', '/items?type=movie'), guest('GET', '/items?type=show'), guest('GET', '/items?type=game')]);
    await pool.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await guest('GET', `/items/${ids.movie}`)).status, 200);
    assert.equal((await guest('GET', '/api-health-check-does-not-exist')).status, 404);
  });

  test('franchises with too few titles are shown only to admins', async () => {
    const { config } = await import('../server/config.js');
    const before = config.minFranchiseTitles;
    config.minFranchiseTitles = 3;
    try {
      const r = await admin('POST', '/admin/franchises', { name: 'Tiny Duo' });
      const tiny = r.data.franchiseId;
      await admin('PUT', `/admin/franchises/${tiny}/items`, { itemIds: [ids.movie, ids.show] });
      assert.equal((await guest('GET', `/franchises/${tiny}`)).status, 404);
      assert.ok(!(await guest('GET', '/franchises')).data.franchises.some((f) => f.id === tiny));
      const mine = (await admin('GET', '/franchises')).data.franchises.find((f) => f.id === tiny);
      assert.equal(mine.isPublic, false);
      assert.equal((await admin('GET', `/franchises/${tiny}`)).status, 200);
      assert.ok(!(await guest('GET', `/items/${ids.movie}`)).data.franchises.some((f) => f.id === tiny));
      // Search doesn't offer it to members either (it would open "not found").
      assert.ok(!(await guest('GET', '/search?q=Tiny%20Duo')).data.franchises.some((f) => f.id === tiny));
      assert.ok((await admin('GET', '/search?q=Tiny%20Duo')).data.franchises.some((f) => f.id === tiny));
      // As a child of a big franchise, it isn't listed on the parent's page for members.
      const big = (await admin('POST', '/admin/franchises', { name: 'Big Parent' })).data.franchiseId;
      await admin('PUT', `/admin/franchises/${big}/items`, { itemIds: [ids.movie, ids.show, ids.game] });
      assert.equal((await admin('PATCH', `/admin/franchises/${tiny}`, { name: 'Tiny Duo', parentId: big })).status, 200);
      assert.ok(!(await guest('GET', `/franchises/${big}`)).data.children.some((c) => c.id === tiny));
      assert.ok((await admin('GET', `/franchises/${big}`)).data.children.some((c) => c.id === tiny));
      await admin('PATCH', `/admin/franchises/${tiny}`, { name: 'Tiny Duo', parentId: null });
      await admin('DELETE', `/admin/franchises/${big}`);
      await admin('PUT', `/admin/franchises/${tiny}/items`, { itemIds: [ids.movie, ids.show, ids.game] });
      assert.equal((await guest('GET', `/franchises/${tiny}`)).status, 200);
      assert.ok((await guest('GET', '/site')).data.franchises >= 1);
      await admin('DELETE', `/admin/franchises/${tiny}`);
    } finally {
      config.minFranchiseTitles = before;
    }
  });

  test('shows always get an episode length, even when the source leaves it empty', async () => {
    const { showEpisodeLength } = await import('../server/services/sources/tmdb.js');
    assert.equal(showEpisodeLength({ episode_run_time: [42] }), 42);
    assert.equal(showEpisodeLength({ episode_run_time: [] }, [{ runtimeMinutes: 50 }, { runtimeMinutes: 58 }, { runtimeMinutes: 52 }]), 52);
    assert.equal(showEpisodeLength({ episode_run_time: [], last_episode_to_air: { runtime: 33 } }, []), 33);
    assert.equal(showEpisodeLength({ genres: [{ name: 'Animation' }, { name: 'Comedy' }] }), 25);
    assert.equal(showEpisodeLength({ genres: [{ name: 'Crime' }, { name: 'Drama' }] }), 45);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM items WHERE type = 'show' AND coalesce(runtime_minutes, 0) = 0`);
    assert.equal(rows[0].n, 0);
  });

  test('review spam is limited per member', async () => {
    const statuses = [];
    for (let n = 0; n < 22; n += 1) statuses.push((await bob('PUT', `/me/items/${ids.movie}/review`, { body: `Take number ${n} on this film.` })).status);
    assert.equal(statuses.filter((s) => s === 200).length <= 20, true);
    assert.equal(statuses.at(-1), 429);
  });
});
