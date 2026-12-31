// TMDB (The Movie Database) client for movies and TV shows.
// Docs: https://developer.themoviedb.org/reference
//
// Every function returns DigShelf's own "normalized" shape, so the importer
// does not need to know anything about TMDB:
//   { item: {...}, cast: [{ person, character }], crew: [{ person, role }], episodes: [...] }
import { config } from '../../config.js';
import { HttpError } from '../../lib/errors.js';
import { fetchJson, mapLimit } from './http.js';

const API = 'https://api.themoviedb.org/3';
const IMAGES = 'https://image.tmdb.org/t/p';
const MAX_CAST = 20;

export const isConfigured = () => Boolean(config.tmdbToken);

/** DigShelf's catalog is public and family-friendly: TMDB's adult titles are never imported. */
function refuseAdult(data) {
  if (data?.adult === true) throw new HttpError(422, "That's an adult title, and DigShelf doesn't add those to its catalog.", 'ADULT_TITLE');
}

const image = (path, size = 'w500') => (path ? `${IMAGES}/${size}${path}` : null);

async function tmdb(path, params = {}) {
  if (!isConfigured()) {
    throw new HttpError(503, 'TMDB is not set up on this server (TMDB_READ_TOKEN is missing).', 'SOURCE_NOT_CONFIGURED');
  }
  const url = new URL(API + path);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  // TMDB offers two kinds of credential: the long "API Read Access Token" (sent as a header)
  // and the short 32-character "API Key" (sent in the URL). Either works here.
  const headers = { Accept: 'application/json' };
  if (/^[0-9a-f]{32}$/i.test(config.tmdbToken)) url.searchParams.set('api_key', config.tmdbToken);
  else headers.Authorization = `Bearer ${config.tmdbToken}`;
  return fetchJson(url, { headers }, 'TMDB');
}

// TMDB job names → DigShelf crew roles (anything else is skipped).
const MOVIE_JOBS = {
  Director: 'Director',
  Screenplay: 'Writer',
  Writer: 'Writer',
  Producer: 'Producer',
  'Original Music Composer': 'Composer',
  'Director of Photography': 'Cinematographer',
  Editor: 'Editor',
};
const SHOW_JOBS = { 'Original Music Composer': 'Composer' };

const person = (p) => ({ sourceId: String(p.id), name: p.name, photoUrl: image(p.profile_path, 'w185') });

/** Movies by title, optionally only from one release year (for matching imported history). */
export async function searchMovies(query, year = null) {
  const params = { query, include_adult: 'false' };
  if (year) params.primary_release_year = String(year);
  const data = await tmdb('/search/movie', params);
  return (data.results || []).filter((r) => !r.adult).slice(0, 10).map((r) => ({
    sourceId: String(r.id),
    title: r.title,
    year: (r.release_date || '').slice(0, 4) || null,
    posterUrl: image(r.poster_path, 'w342'),
  }));
}

/** A title by its IMDb id ("tt0133093"), as a movie or a show; null when TMDB doesn't know it. */
export async function findByImdb(imdbId) {
  const data = await tmdb(`/find/${encodeURIComponent(imdbId)}`, { external_source: 'imdb_id' });
  const movie = data.movie_results?.find((r) => !r.adult);
  const show = data.tv_results?.find((r) => !r.adult);
  const r = movie ?? show;
  if (!r) return null;
  return {
    type: movie ? 'movie' : 'show',
    sourceId: String(r.id),
    title: r.title ?? r.name,
    year: (r.release_date || r.first_air_date || '').slice(0, 4) || null,
    posterUrl: image(r.poster_path, 'w342'),
  };
}

export async function search(type, query) {
  const kind = type === 'movie' ? 'movie' : 'tv';
  const data = await tmdb(`/search/${kind}`, { query, include_adult: 'false' });
  return (data.results || []).filter((r) => !r.adult).slice(0, 20).map((r) => ({
    sourceId: String(r.id),
    title: r.title ?? r.name,
    year: (r.release_date || r.first_air_date || '').slice(0, 4) || null,
    posterUrl: image(r.poster_path, 'w342'),
    overview: r.overview || '',
  }));
}

export async function fetchMovie(id) {
  const m = await tmdb(`/movie/${encodeURIComponent(id)}`, { append_to_response: 'credits' });
  refuseAdult(m);
  const today = new Date().toISOString().slice(0, 10);
  return {
    item: {
      type: 'movie',
      title: m.title,
      releaseDate: m.release_date || null,
      runtimeMinutes: m.runtime || null,
      description: m.overview || '',
      posterUrl: image(m.poster_path),
      studio: null,
      sourceUrl: `https://www.themoviedb.org/movie/${m.id}`,
      sourceStatus: m.status || (m.release_date && m.release_date <= today ? 'Released' : 'Upcoming'),
    },
    cast: (m.credits?.cast || []).slice(0, MAX_CAST).map((c) => ({ person: person(c), character: c.character || '' })),
    crew: (m.credits?.crew || [])
      .filter((c) => MOVIE_JOBS[c.job])
      .slice(0, 25)
      .map((c) => ({ person: person(c), role: MOVIE_JOBS[c.job] })),
    episodes: [],
    genres: (m.genres || []).map((g) => g.name),
  };
}

/** Typical episode length in minutes. TMDB's episode_run_time is often empty for newer
 *  shows, so fall back to the episodes themselves, then a rough estimate by genre. */
export function showEpisodeLength(s, episodes = []) {
  const listed = s.episode_run_time?.find((n) => n > 0);
  if (listed) return listed;
  const lengths = episodes.map((e) => e.runtimeMinutes).filter((n) => n > 0).sort((a, b) => a - b);
  if (lengths.length) return lengths[Math.floor(lengths.length / 2)]; // the median
  const aired = s.last_episode_to_air?.runtime || s.next_episode_to_air?.runtime;
  if (aired > 0) return aired;
  return estimateByGenre((s.genres || []).map((g) => g.name));
}

/** A rough length when nothing better is known: half an hour for comedy and animation, else 45. */
export function estimateByGenre(genres = []) {
  const g = genres.map((x) => String(x).toLowerCase());
  if (g.some((x) => /comedy|animation|kids/.test(x)) && !g.some((x) => /drama|crime|mystery/.test(x))) return 25;
  if (g.some((x) => /documentary|reality|talk|news/.test(x))) return 40;
  return 45;
}

export async function fetchShow(id) {
  const s = await tmdb(`/tv/${encodeURIComponent(id)}`, { append_to_response: 'aggregate_credits' });
  refuseAdult(s);

  const seasonNumbers = (s.seasons || []).map((x) => x.season_number).filter((n) => n >= 1); // skip "Specials"
  const seasons = await mapLimit(seasonNumbers, 3, (n) => tmdb(`/tv/${encodeURIComponent(id)}/season/${n}`));
  const episodes = seasons.flatMap((season) =>
    (season.episodes || []).map((e) => ({
      season: e.season_number,
      episode: e.episode_number,
      title: e.name || `Episode ${e.episode_number}`,
      runtimeMinutes: e.runtime || null,
      airDate: e.air_date || null,
    })),
  );

  const crew = (s.created_by || []).map((c) => ({ person: person(c), role: 'Creator' }));
  for (const c of s.aggregate_credits?.crew || []) {
    for (const job of c.jobs || []) if (SHOW_JOBS[job.job]) crew.push({ person: person(c), role: SHOW_JOBS[job.job] });
  }

  return {
    item: {
      type: 'show',
      title: s.name,
      releaseDate: s.first_air_date || null,
      runtimeMinutes: showEpisodeLength(s, episodes),
      description: s.overview || '',
      posterUrl: image(s.poster_path),
      studio: null,
      sourceUrl: `https://www.themoviedb.org/tv/${s.id}`,
      sourceStatus: s.status || null,
    },
    cast: (s.aggregate_credits?.cast || []).slice(0, MAX_CAST).map((c) => ({
      person: person(c),
      character: (c.roles || []).map((r) => r.character).filter(Boolean).join(' / '),
    })),
    crew: crew.slice(0, 15),
    episodes,
    genres: (s.genres || []).map((g) => g.name),
  };
}

/** Just the genre names of a movie or show (one small request). */
export async function fetchGenres(type, id) {
  const r = await tmdb(`/${type === 'show' ? 'tv' : 'movie'}/${encodeURIComponent(id)}`);
  return (r.genres || []).map((g) => g.name);
}

/** Birthday and country for a person (one extra request per person). */
/** Bio, dates and birthplace for a person (one extra request per person). */
export async function fetchPersonDetails(sourceId) {
  const p = await tmdb(`/person/${encodeURIComponent(sourceId)}`, { append_to_response: 'external_ids' });
  return {
    birthday: p.birthday || null,
    deathday: p.deathday || null,
    placeOfBirth: p.place_of_birth || null, // where they were born — not their nationality
    biography: p.biography || null,
    knownFor: p.known_for_department || null,
    wikidataId: p.external_ids?.wikidata_id || null,
    photoUrl: image(p.profile_path, 'w185'),
  };
}

// Ready-made lists for bulk import (TMDB returns 20 titles per page).
export const LISTS = {
  movie: {
    popular: { label: 'Popular', path: '/movie/popular' },
    top_rated: { label: 'Top rated', path: '/movie/top_rated' },
    trending: { label: 'Trending this week', path: '/trending/movie/week' },
    now_playing: { label: 'Now in cinemas', path: '/movie/now_playing' },
    upcoming: { label: 'Upcoming', path: '/movie/upcoming' },
  },
  show: {
    popular: { label: 'Popular', path: '/tv/popular' },
    top_rated: { label: 'Top rated', path: '/tv/top_rated' },
    trending: { label: 'Trending this week', path: '/trending/tv/week' },
    on_the_air: { label: 'On the air', path: '/tv/on_the_air' },
  },
};

/** Up to `count` ids from one of the LISTS, best first. */
export async function listIds(type, list, count) {
  const ids = [];
  const seen = new Set();
  for (let page = 1; ids.length < count && page <= 500; page++) {
    const data = await tmdb(LISTS[type][list].path, { page: String(page) });
    for (const r of data.results || []) {
      if (seen.has(r.id) || ids.length >= count) continue;
      seen.add(r.id);
      ids.push({ sourceId: String(r.id), title: r.title ?? r.name });
    }
    if (page >= (data.total_pages || 1)) break;
  }
  return ids;
}

// Collections: TMDB's groups of movies in a series ("The Lord of the Rings Collection").
// Used to fill a franchise: its overview, a wide backdrop and the movies in it.

export async function searchCollections(query) {
  const data = await tmdb('/search/collection', { query, include_adult: 'false' });
  return (data.results || []).slice(0, 12).map((c) => ({
    sourceId: String(c.id),
    name: c.name,
    overview: c.overview || '',
    posterUrl: image(c.poster_path, 'w342'),
    backdropUrl: image(c.backdrop_path, 'w780'),
  }));
}

export async function fetchCollection(id) {
  const c = await tmdb(`/collection/${encodeURIComponent(id)}`);
  return {
    sourceId: String(c.id),
    name: c.name,
    overview: c.overview || '',
    backdropUrl: image(c.backdrop_path, 'original'),
    parts: (c.parts || [])
      .map((p) => ({ sourceId: String(p.id), title: p.title, releaseDate: p.release_date || null }))
      .sort((a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999')),
  };
}
