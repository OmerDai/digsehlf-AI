// A stand-in for TMDB and IGDB used by the tests (and the local demo):
// replaces global fetch and answers with small, made-up responses shaped like
// the real APIs. All titles and people here are fictional.

const tmdbMovie = {
  id: 9001,
  title: 'The Long Orbit',
  release_date: '2021-03-12',
  runtime: 128,
  overview: 'A salvage pilot drifts past the edge of the charted lanes and finds a station that should not exist.',
  poster_path: '/long-orbit.jpg',
  status: 'Released',
  genres: [{ id: 878, name: 'Science Fiction' }, { id: 18, name: 'Drama' }],
  credits: {
    cast: [
      { id: 501, name: 'Mara Quill', character: 'Captain Ines Varo', profile_path: '/mara.jpg' },
      { id: 502, name: 'Tobias Rennick', character: 'Halden', profile_path: null },
    ],
    crew: [
      { id: 601, name: 'Sefa Lindqvist', job: 'Director', profile_path: '/sefa.jpg' },
      { id: 601, name: 'Sefa Lindqvist', job: 'Screenplay', profile_path: '/sefa.jpg' },
      { id: 602, name: 'Oren Malik', job: 'Original Music Composer', profile_path: null },
      { id: 603, name: 'Someone Else', job: 'Gaffer', profile_path: null },
    ],
  },
};

let showEpisodesInSeason2 = 3; // tests bump this to simulate new episodes airing

const tmdbShow = () => ({
  id: 7001,
  name: 'Harbor Lights',
  first_air_date: '2022-09-01',
  episode_run_time: [45],
  overview: 'A lighthouse keeper and a harbor detective untangle the secrets of a fishing town.',
  poster_path: '/harbor.jpg',
  status: 'Returning Series',
  genres: [{ id: 10765, name: 'Sci-Fi & Fantasy' }, { id: 35, name: 'Comedy' }],
  created_by: [{ id: 701, name: 'Ada Brightwater', profile_path: '/ada.jpg' }],
  seasons: [{ season_number: 0 }, { season_number: 1 }, { season_number: 2 }],
  aggregate_credits: {
    cast: [
      { id: 501, name: 'Mara Quill', profile_path: '/mara.jpg', roles: [{ character: 'Detective June Arlo' }] },
      { id: 702, name: 'Linus Okafor', profile_path: null, roles: [{ character: 'Keeper Tom' }, { character: 'Young Tom' }] },
    ],
    crew: [{ id: 602, name: 'Oren Malik', profile_path: null, jobs: [{ job: 'Original Music Composer' }] }],
  },
});

const season = (n, count) => ({
  episodes: Array.from({ length: count }, (_, i) => ({
    season_number: n,
    episode_number: i + 1,
    name: `${n === 1 ? 'Tide' : 'Storm'} ${i + 1}`,
    runtime: 44 + i,
    air_date: `202${n + 1}-0${i + 1}-15`,
  })),
});

const people = {
  // Born in Portugal but (per Wikidata) a citizen of Brazil — birthplace is not nationality.
  501: { birthday: '1984-06-02', place_of_birth: 'Porto, Portugal', profile_path: '/mara.jpg', biography: 'Mara Quill is an actor.', known_for_department: 'Acting', external_ids: { wikidata_id: 'Q501' } },
  502: { birthday: null, place_of_birth: null, profile_path: null },
  601: { birthday: '1975-01-20', place_of_birth: 'Gothenburg, Sweden', profile_path: '/sefa.jpg' },
  602: { birthday: '1990-11-11', place_of_birth: 'Lagos, Nigeria', profile_path: null },
  701: { birthday: '1980-02-29', place_of_birth: 'Halifax, Nova Scotia, Canada', profile_path: '/ada.jpg' },
  702: { birthday: '1995-07-07', place_of_birth: 'Leeds, England, UK', profile_path: null },
};

const igdbGame = {
  id: 3301,
  name: 'Ember Vale',
  summary: 'Rebuild a valley village after the volcano wakes up.',
  first_release_date: 1667433600, // 2022-11-03
  url: 'https://www.igdb.com/games/ember-vale',
  cover: { image_id: 'co_ember' },
  genres: [{ name: 'Role-playing (RPG)' }],
  themes: [{ name: 'Fantasy' }, { name: 'Horror' }],
  involved_companies: [
    { developer: true, company: { name: 'Lanternfish Studio' } },
    { developer: false, company: { name: 'Big Publisher' } },
  ],
};

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export const calls = [];
export const aiRequests = [];
let busyOnce = false;

// TMDB films that only members' history imports look for.
const IMPORT_FILMS = {
  9201: { title: 'Paper Moons', release_date: '2019-05-01' },
  9202: { title: 'Glass Harbor Stories', release_date: '2015-02-02' },
  9203: { title: 'The Glass Harbor', release_date: '2001-07-07' },
  9204: { title: 'Future Thing', release_date: '2031-01-01' },
};
const IMPORT_IMDB = { tt0000921: 9201 };
const IMPORT_SHOWS = {
  'Night Signal': [{ id: 7202, name: 'Night Signal', first_air_date: '2018-04-04', poster_path: null }],
  'Quiet Relay': [{ id: 7303, name: 'Quiet Relay', first_air_date: '2018-04-04', poster_path: null }],
  'Echo Harbor': [{ id: 7505, name: 'Echo Harbor', first_air_date: '2025-03-03', poster_path: null }],
  'Signal Lost': [{ id: 7404, name: 'Signal Lost', first_air_date: '2019-02-02', poster_path: null }],
};
const IMPORT_SEARCH = {
  'Paper Moons': [9201],
  'Glass Harbour Story': [9202, 9203],
  'Nowhere Film': [],
  'Future Thing': [9204],
};

export function installFakeSources() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    calls.push(url.toString());
    if (url.host === 'api.themoviedb.org') {
      const p = url.pathname.replace('/3', '');
      // Members' history imports search by title (and year).
      if (p === '/search/movie' && IMPORT_SEARCH[url.searchParams.get('query')]) {
        const year = url.searchParams.get('primary_release_year');
        const found = IMPORT_SEARCH[url.searchParams.get('query')].map((id) => ({ id, ...IMPORT_FILMS[id] }));
        return json({ results: year ? found.filter((f) => f.release_date.startsWith(year)) : found });
      }
      if (p === '/search/tv' && url.searchParams.get('query') in IMPORT_SHOWS) return json({ results: IMPORT_SHOWS[url.searchParams.get('query')] });
      if (p === '/search/tv' && /Nowhere|Future|Glass|Paper|Film 9006/.test(url.searchParams.get('query'))) return json({ results: [] });
      const imdb = p.match(/^\/find\/(tt\d+)$/);
      if (imdb) {
        const id = IMPORT_IMDB[imdb[1]];
        return json({ movie_results: id ? [{ id, ...IMPORT_FILMS[id], poster_path: null }] : [], tv_results: [] });
      }
      if (p === '/movie/9666') return json({ id: 9666, title: 'Adult Film', adult: true, release_date: '2020-01-01', runtime: 80, overview: '', poster_path: null, credits: { cast: [], crew: [] } });
      const importFilm = p.match(/^\/movie\/(92\d\d)$/);
      if (importFilm && IMPORT_FILMS[importFilm[1]]) {
        return json({ id: Number(importFilm[1]), ...IMPORT_FILMS[importFilm[1]], runtime: 100, overview: '', poster_path: null, credits: { cast: [], crew: [] } });
      }
      if (p === '/search/movie') return json({ results: [{ id: 9001, title: 'The Long Orbit', release_date: '2021-03-12', poster_path: '/long-orbit.jpg' }, { id: 9002, title: 'The Long Orbit II', release_date: '2027-01-01', poster_path: null }] });
      if (p === '/search/tv') return json({ results: [{ id: 7001, name: 'Harbor Lights', first_air_date: '2022-09-01', poster_path: '/harbor.jpg' }] });
      if (p === '/movie/9001') return json(tmdbMovie);
      // Bulk import lists: page 1 has an existing title (9001) and new ones; page 2 has one more.
      if (p === '/movie/popular') {
        const page = url.searchParams.get('page');
        const results = page === '1' ? [{ id: 9001, title: 'The Long Orbit' }, { id: 9004, title: 'Quiet Comet' }, { id: 9005, title: 'Busy Signal' }, { id: 9404, title: 'Ghost Film' }] : [{ id: 9006, title: 'Last Reel' }];
        return json({ page: Number(page), total_pages: 2, results });
      }
      // A collection (for franchises): the movie we already have plus one new film.
      if (p === '/search/collection') return json({ results: [{ id: 880, name: 'The Long Orbit Collection', overview: 'Every orbit.', poster_path: '/col.jpg', backdrop_path: '/col-wide.jpg' }] });
      if (p === '/collection/880') {
        return json({ id: 880, name: 'The Long Orbit Collection', overview: 'Every orbit, in one place.', backdrop_path: '/col-wide.jpg',
          parts: [{ id: 9007, title: 'Film 9007', release_date: '2024-05-01' }, { id: 9001, title: 'The Long Orbit', release_date: '2021-03-12' }] });
      }
      const generic = p.match(/^\/movie\/(900[4-7])$/);
      if (generic) {
        // 9005 says "too many requests" once, to check that DigShelf waits and retries.
        if (generic[1] === '9005' && !busyOnce) {
          busyOnce = true;
          return new Response('{}', { status: 429, headers: { 'retry-after': '0' } });
        }
        return json({ id: Number(generic[1]), title: `Film ${generic[1]}`, release_date: '2020-01-01', runtime: 90, overview: '', poster_path: null, credits: { cast: [], crew: [] } });
      }
      if (p === '/tv/7001') return json(tmdbShow());
      // A second show, only on TMDB (the franchise AI test imports it).
      if (p === '/tv/7303') return json({ id: 7303, name: 'Quiet Relay', first_air_date: '2018-04-04', episode_run_time: [50], overview: 'Radio static.', poster_path: null, status: 'Ended', genres: [], created_by: [], seasons: [{ season_number: 1 }], aggregate_credits: { cast: [], crew: [] } });
      if (p === '/tv/7303/season/1') return json(season(1, 3));
      if (p === '/tv/7404') return json({ id: 7404, name: 'Signal Lost', first_air_date: '2019-02-02', episode_run_time: [40], overview: 'Static.', poster_path: null, status: 'Ended', genres: [], created_by: [], seasons: [{ season_number: 1 }], aggregate_credits: { cast: [], crew: [] } });
      if (p === '/tv/7404/season/1') return json(season(1, 2));
      if (p === '/tv/7505') return json({ id: 7505, name: 'Echo Harbor', first_air_date: '2025-03-03', episode_run_time: [40], overview: 'Echoes.', poster_path: null, status: 'Returning Series', genres: [], created_by: [], seasons: [{ season_number: 1 }], aggregate_credits: { cast: [], crew: [] } });
      if (p === '/tv/7505/season/1') return json(season(1, 2));
      if (p === '/tv/7001/season/1') return json(season(1, 4));
      if (p === '/tv/7001/season/2') return json(season(2, showEpisodesInSeason2));
      const person = p.match(/^\/person\/(\d+)$/);
      if (person && people[person[1]]) return json(people[person[1]]);
      return json({ status_message: 'not found' }, 404);
    }
    if (url.host === 'www.wikidata.org') {
      const ids = url.searchParams.get('ids');
      if (url.searchParams.get('props') === 'labels') {
        const names = { Q155: 'Brazil', QA1: 'Silver Lens Award', QA2: 'Harbor Prize', QA3: 'Golden Reel', QW1: 'Glass Harbor' };
        for (let n = 1; n <= 5; n += 1) names[`QN${n}`] = `Critics Nomination ${n}`;
        const entities = {};
        for (const id of ids.split('|')) if (names[id]) entities[id] = { labels: { en: { value: names[id] } } };
        return json({ entities });
      }
      const claim = (id, rank = 'normal', qualifiers) => ({ rank, mainsnak: { datavalue: { value: { id } } }, qualifiers });
      const when = (y, work) => ({
        P585: [{ datavalue: { value: { time: `+${y}-00-00T00:00:00Z` } } }],
        ...(work ? { P1686: [{ datavalue: { value: { id: work } } }] } : {}),
      });
      if (ids === 'Q501') {
        return json({ entities: { Q501: { claims: {
          P27: [claim('Q155'), claim('Q999', 'deprecated')],
          P166: [claim('QA1', 'normal', when(2019, 'QW1')), claim('QA2', 'normal', when(2022)), claim('QA3')],
          P1411: [claim('QN1'), claim('QN2'), claim('QN3'), claim('QN4'), claim('QN5')],
        } } } });
      }
      return json({ entities: {} });
    }
    if (url.host === 'api.anthropic.com' && url.pathname === '/v1/messages') {
      const request = JSON.parse(options.body);
      aiRequests.push(request);
      // Updating a franchise: new titles and where they go.
      if (request.output_config.format.schema.properties.additions) {
        const update = {
          note: 'Found two new titles.',
          additions: [
            { title: 'Echo Harbor', year: 2025, type: 'show', watchOrderAfter: 1, lists: [{ list: 1, section: 'Phase One', after: 1 }] },
            { title: 'The Long Orbit', year: 2021, type: 'movie', watchOrderAfter: 0, lists: [] }, // already there
            { title: 'Nowhere At All', year: 2030, type: 'movie', watchOrderAfter: 2, lists: [{ list: 1, section: 'Phase Three', after: 0 }] },
            { title: 'Harbor Lights', year: 2022, type: 'show', watchOrderAfter: 2, lists: [{ list: 1, section: 'Phase Three', after: 0 }, { list: 9, section: 'x', after: 0 }] },
          ],
        };
        return json({ id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null, content: [{ type: 'text', text: JSON.stringify(update) }], usage: { input_tokens: 10, output_tokens: 10 } });
      }
      // Fixing one list: the answer is that list's sections.
      if (request.output_config.format.schema.properties.sections) {
        const list = {
          note: 'Split it into phases and added the missing show.',
          sections: [
            { name: 'Phase One', titles: [{ title: 'The Long Orbit', year: 2021, type: 'movie' }, { title: 'Harbor Lights (Season 1)', year: 2022, type: 'show' }] },
            { name: 'Phase Two', titles: [{ title: 'Signal Lost', year: 2019, type: 'show' }, { title: 'Nowhere At All', year: 2030, type: 'movie' }] },
          ],
        };
        return json({ id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null, content: [{ type: 'text', text: JSON.stringify(list) }], usage: { input_tokens: 10, output_tokens: 10 } });
      }
      const freshYear = new Date(Date.now() - 5 * 86_400_000).getUTCFullYear();
      const draft = {
        description: 'A saga about very long orbits.',
        tagline: 'Around and around we go.',
        watchOrder: [
          { title: 'The Long Orbit', year: 2021, type: 'movie' },
          { title: 'fresh film', year: freshYear, type: 'movie' },
          { title: 'The Long Orbit: Return', year: 2031, type: 'movie' },
          { title: 'Harbor Lights Season 2', year: 2024, type: 'show' }, // in DigShelf, named by season
          { title: 'Quiet Relay Season 2', year: 2020, type: 'show' }, // not in DigShelf yet, but on TMDB
        ],
        lists: [
          {
            name: 'Phases',
            description: 'The saga in phases.',
            sections: [
              { name: 'Phase One', titles: [{ title: 'The Long Orbit', year: 2021, type: 'movie' }] },
              { name: 'Phase Two', titles: [{ title: 'Fresh Film', year: freshYear, type: 'movie' }, { title: 'Harbor Lights', year: 2022, type: 'show' }] },
            ],
          },
        ],
      };
      return json({
        id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null,
        content: [{ type: 'text', text: JSON.stringify(draft) }],
        usage: { input_tokens: 10, output_tokens: 10 },
      });
    }
    // Resend (email). Addresses at bounce.example fail, like an undeliverable address would.
    if (url.host === 'api.resend.com' && url.pathname === '/emails') {
      const body = JSON.parse(options.body ?? '{}');
      if (body.to?.some((t) => t.endsWith('@bounce.example'))) return json({ message: 'You can only send testing emails to your own email address.' }, 403);
      return json({ id: 'fake-email-id' });
    }
    if (url.host === 'id.twitch.tv') return json({ access_token: 'fake-token', expires_in: 3600 });
    if (url.host === 'api.igdb.com') {
      const body = String(options.body || '');
      if (url.pathname.endsWith('/games') && body.startsWith('search')) {
        return json([{ id: 3301, name: 'Ember Vale', first_release_date: 1667433600, cover: { image_id: 'co_ember' } }]);
      }
      if (url.pathname.endsWith('/games') && body.includes('sort total_rating_count desc')) return json([{ id: 3301, name: 'Ember Vale' }, { id: 3302, name: 'Tin Garden' }]);
      if (url.pathname.endsWith('/games') && body.includes('where id = 3302')) return json([{ ...igdbGame, id: 3302, name: 'Tin Garden', involved_companies: [] }]);
      // Genres for many games at once: "where id = (3301,3302)".
      if (url.pathname.endsWith('/games') && body.includes('where id = (')) {
        return json([igdbGame].filter((g) => body.includes(String(g.id))).map((g) => ({ id: g.id, genres: g.genres, themes: g.themes })));
      }
      if (url.pathname.endsWith('/games')) return json(body.includes('where id = 3301') ? [igdbGame] : []);
      if (url.pathname.endsWith('/game_time_to_beats')) return json([{ normally: 30 * 3600 }]);
    }
    if (realFetch) return realFetch(input, options);
    throw new Error(`Unexpected fetch: ${url}`);
  };
}

export function airMoreEpisodes(count) {
  showEpisodesInSeason2 = count;
}
