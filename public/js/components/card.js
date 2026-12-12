// Poster cards: used on shelves, browse grids, person pages and the watchlist.
//
// Hovering a card reveals:
//   top    — your own rating + status, e.g. "😍 82 · Watched"
//   bottom — movie: director + runtime · show: creator + seasons/episodes · game: studio + game director
import { h } from '../dom.js';
import { episodeCode, formatRuntime, plural, ratingLevel, statusLabel, TYPE_LABEL, year } from '../format.js';
import { posterImage } from '../ui.js';

function hoverInfo(item) {
  const line = (label, value) => (value ? h('div', { class: 'card-info-line' }, h('span', {}, label), ' ', h('b', {}, value)) : null);
  if (item.type === 'movie') {
    return [line('Directed by', item.keyPeople), line('Runtime', formatRuntime(item.runtimeMinutes))];
  }
  if (item.type === 'show') {
    return [
      line('Created by', item.keyPeople),
      item.episodeCount ? h('div', { class: 'card-info-line' }, h('b', {}, `${plural(item.seasonCount, 'season')} · ${plural(item.episodeCount, 'episode')}`)) : null,
    ];
  }
  return [line('Studio', item.studio), line('Game director', item.keyPeople)];
}

/** "😍 82 · Watched" — or nothing when the viewer hasn't touched this title. */
function myLine(item) {
  const me = item.me;
  if (!me) return null;
  const parts = [];
  const level = ratingLevel(me.rating);
  if (level) parts.push(h('span', { class: 'card-me-score' }, `${level.emoji} ${me.rating}`));
  if (me.status !== 'not_started') parts.push(h('span', {}, statusLabel(item.type, me.status)));
  if (me.liked) parts.push(h('span', { class: 'card-me-like', 'aria-label': 'Liked' }, '♥'));
  if (!parts.length && me.inWatchlist) parts.push(h('span', {}, 'On your watchlist'));
  if (!parts.length) return null;
  const withDots = parts.flatMap((p, i) => (i ? [h('span', { class: 'dot', 'aria-hidden': 'true' }, '·'), p] : [p]));
  return h('div', { class: 'card-me' }, withDots);
}

/**
 * @param item     a card from the API
 * @param options  { caption, badge, actions: [nodes], dim }
 */
export function posterCard(item, { caption, badge, actions, dim } = {}) {
  const info = hoverInfo(item).filter(Boolean);
  const done = dim ?? false;
  return h(
    'article',
    { class: `card type-${item.type}${done ? ' is-done' : ''}` },
    h(
      'a',
      { class: 'card-link', href: `/item/${item.id}` },
      h(
        'div',
        { class: 'card-poster' },
        posterImage(item.posterUrl, item.title),
        badge ? h('span', { class: 'card-badge' }, badge) : null,
        h('div', { class: 'card-hover', 'aria-hidden': 'true' }, myLine(item), h('div', { class: 'card-info' }, info)),
      ),
      h('div', { class: 'card-title' }, item.title),
      h(
        'div',
        { class: 'card-sub' },
        caption ?? [year(item.releaseDate) || 'TBA', h('span', { class: 'dot', 'aria-hidden': 'true' }, '·'), TYPE_LABEL[item.type]],
      ),
    ),
    actions?.length ? h('div', { class: 'card-actions' }, actions) : null,
  );
}

/** The "S1 E5" badge for a started show. */
export function showBadge(item) {
  const next = item.me?.nextEpisode;
  if (item.type !== 'show' || item.me?.status !== 'in_progress' || !next) return null;
  return episodeCode(next.season, next.episode);
}

/** A titled, horizontally scrolling row of cards with a "See all" link. */
export function shelf({ title, href, items, type, empty }) {
  return h(
    'section',
    { class: `shelf type-${type}` },
    h(
      'div',
      { class: 'section-head' },
      h('h2', {}, h('span', { class: 'spine-dot', 'aria-hidden': 'true' }), title),
      href ? h('a', { class: 'see-all', href }, 'See all', h('span', { 'aria-hidden': 'true' }, ' →')) : null,
    ),
    items.length ? h('div', { class: 'shelf-row' }, items.map((item) => posterCard(item))) : h('p', { class: 'muted shelf-empty' }, empty),
  );
}
