// IGDB (Internet Game Database) client for video games.
// Docs: https://api-docs.igdb.com/ — IGDB uses Twitch app credentials.
//
// Note: IGDB does not publish people credits (directors etc.), so imported
// games come with their studio and time-to-beat; admins can add the game
// director and other crew from the item editor.
import { config } from '../../config.js';
import { HttpError } from '../../lib/errors.js';
import { fetchJson, unixToDate } from './http.js';

const API = 'https://api.igdb.com/v4';
const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';

export const isConfigured = () => Boolean(config.igdbClientId && config.igdbClientSecret);

let token = null; // { value, expiresAt }

async function getToken() {
  if (token && token.expiresAt > Date.now() + 60_000) return token.value;
  const url = new URL(TOKEN_URL);
  url.searchParams.set('client_id', config.igdbClientId);
  url.searchParams.set('client_secret', config.igdbClientSecret);
  url.searchParams.set('grant_type', 'client_credentials');
  const data = await fetchJson(url, { method: 'POST' }, 'Twitch (IGDB login)');
  token = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return token.value;
}

// IGDB allows 4 requests per second, so requests are spaced at least 260 ms apart.
let nextSlot = 0;
async function waitForSlot() {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + 260;
  if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
}

async function igdb(endpoint, body) {
  if (!isConfigured()) {
    throw new HttpError(503, 'IGDB is not set up on this server (IGDB_CLIENT_ID / IGDB_CLIENT_SECRET are missing).', 'SOURCE_NOT_CONFIGURED');
  }
  await waitForSlot();
  const headers = { 'Client-ID': config.igdbClientId, Authorization: `Bearer ${await getToken()}`, Accept: 'application/json' };
  return fetchJson(`${API}/${endpoint}`, { method: 'POST', headers, body }, 'IGDB');
}

// t_cover_big_2x is 528×748 — sharp on big and high-density screens.
const cover = (c, size = 't_cover_big_2x') => (c?.image_id ? `https://images.igdb.com/igdb/image/upload/${size}/${c.image_id}.jpg` : null);

// IGDB queries are written in "Apicalypse"; quotes in user text must be escaped.
const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function numericId(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'That is not a valid IGDB id.', 'BAD_REQUEST');
  return n;
}

export async function search(query) {
  const rows = await igdb(
    'games',
    `search ${quote(query)}; fields name,first_release_date,cover.image_id,summary; where version_parent = null; limit 20;`,
  );
  return rows.map((g) => ({
    sourceId: String(g.id),
    title: g.name,
    year: g.first_release_date ? unixToDate(g.first_release_date).slice(0, 4) : null,
    posterUrl: cover(g.cover),
    overview: g.summary || '',
  }));
}

export async function fetchGame(id) {
  const gameId = numericId(id);
  const [game] = await igdb(
    'games',
    `fields name,summary,first_release_date,url,cover.image_id,involved_companies.developer,involved_companies.company.name,genres.name,themes.name; where id = ${gameId};`,
  );
  if (!game) throw new HttpError(404, 'IGDB has no such title.', 'SOURCE_NOT_FOUND');
  // IGDB marks sexual content with the "Erotic" theme; those stay out of the public catalog.
  if ((game.themes || []).some((t) => /erotic/i.test(t.name))) {
    throw new HttpError(422, "That's an adult title, and DigShelf doesn't add those to its catalog.", 'ADULT_TITLE');
  }

  // How long it takes to beat ("normally" = main story + some extras), in seconds.
  let minutes = null;
  try {
    const [ttb] = await igdb('game_time_to_beats', `fields hastily,normally,completely; where game_id = ${gameId};`);
    const seconds = ttb?.normally || ttb?.hastily || ttb?.completely;
    if (seconds) minutes = Math.round(seconds / 60);
  } catch {
    // Time-to-beat is optional; the rest of the import still works.
  }

  const developers = (game.involved_companies || []).filter((c) => c.developer && c.company?.name).map((c) => c.company.name);
  const releaseDate = unixToDate(game.first_release_date);
  const today = new Date().toISOString().slice(0, 10);

  return {
    item: {
      type: 'game',
      title: game.name,
      releaseDate,
      runtimeMinutes: minutes,
      description: game.summary || '',
      posterUrl: cover(game.cover),
      studio: developers.join(', ') || null,
      sourceUrl: game.url || null,
      sourceStatus: releaseDate && releaseDate <= today ? 'Released' : 'Upcoming',
    },
    cast: [],
    crew: [],
    episodes: [],
    genres: genreNames(game),
  };
}

const genreNames = (game) => [...(game.genres || []), ...(game.themes || [])].map((g) => g?.name).filter(Boolean);

/** Genre names for many games at once: Map of game id (string) → names. */
export async function fetchGenresMany(ids) {
  const clean = ids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!clean.length) return new Map();
  const rows = await igdb('games', `fields genres.name,themes.name; where id = (${clean.join(',')}); limit 500;`);
  return new Map(rows.map((g) => [String(g.id), genreNames(g)]));
}

// Ready-made lists for bulk import. Only main games: no editions, DLCs or expansions.
const MAIN_GAMES = 'version_parent = null & parent_game = null';
export const LISTS = {
  popular: { label: 'Most popular', query: () => `where ${MAIN_GAMES} & total_rating_count > 0; sort total_rating_count desc;` },
  top_rated: { label: 'Top rated', query: () => `where ${MAIN_GAMES} & total_rating_count >= 50; sort total_rating desc;` },
  upcoming: {
    label: 'Upcoming & anticipated',
    query: () => `where ${MAIN_GAMES} & first_release_date > ${Math.floor(Date.now() / 1000)} & hypes > 0; sort hypes desc;`,
  },
};

/** Up to `count` game ids from one of the LISTS, best first. */
export async function listIds(list, count) {
  const query = LISTS[list].query();
  const ids = [];
  while (ids.length < count) {
    const limit = Math.min(500, count - ids.length);
    const rows = await igdb('games', `fields name; ${query} limit ${limit}; offset ${ids.length};`);
    ids.push(...rows.map((g) => ({ sourceId: String(g.id), title: g.name })));
    if (rows.length < limit) break;
  }
  return ids;
}
