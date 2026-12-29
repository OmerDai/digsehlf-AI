// Poster cards: used on shelves, browse grids, person pages, profiles and the feed.
//
// Hovering a card darkens its lower half and shows, from the bottom up:
//   facts — genres, then movie: 🎬 director, ⏱ runtime · show: 🎬 creator, ▤ seasons/episodes
//           game: 🏢 studio, ⏱ time to beat
//   you   — your rating, status and like, e.g. "😍 82 · Watched ♥"
import { h, icon } from '../dom.js';
import { episodeCode, formatRuntime, plural, ratingLevel, statusLabel, TYPE_LABEL, year } from '../format.js';
import { posterImage } from '../ui.js';

const BADGE_TEXT = { new: 'New', soon: 'Soon' };

function facts(item) {
  const fact = (iconName, label, value) =>
    value ? h('li', { class: 'card-fact' }, icon(iconName), h('span', { class: 'sr-only' }, `${label}: `), h('span', { class: 'card-fact-text' }, value)) : null;
  const genres = item.genres?.length ? fact('tag', 'Genres', item.genres.slice(0, 2).join(', ')) : null;
  if (item.type === 'movie') {
    return [genres, fact('clapper', 'Directed by', item.keyPeople), fact('clock', 'Runtime', formatRuntime(item.runtimeMinutes))];
  }
  if (item.type === 'show') {
    return [
      genres,
      fact('clapper', 'Created by', item.keyPeople),
      item.episodeCount ? fact('layers', 'Length', `${plural(item.seasonCount, 'season')} · ${plural(item.episodeCount, 'ep', 'eps')}`) : null,
    ];
  }
  return [genres, fact('building', 'Studio', item.studio), fact('clock', 'Time to beat', formatRuntime(item.runtimeMinutes))];
}

/** "😍 82 · Watched ♥" — or nothing when the viewer hasn't touched this title. */
function myLine(item) {
  const me = item.me;
  if (!me) return null;
  const parts = [];
  const level = ratingLevel(me.rating);
  if (level) parts.push(h('span', { class: 'card-me-score' }, `${level.emoji} ${me.rating}`));
  if (me.status !== 'not_started') parts.push(h('span', {}, statusLabel(item.type, me.status)));
  if (me.liked) parts.push(h('span', { class: 'card-me-like', 'aria-label': 'Liked' }, '♥'));
  if (me.favorite) parts.push(h('span', { class: 'card-me-fav', 'aria-label': 'Favorite' }, '★'));
  if (!parts.length && me.inWatchlist) parts.push(h('span', {}, 'On your watchlist'));
  if (!parts.length) return null;
  const withDots = parts.flatMap((p, i) => (i ? [h('span', { class: 'dot', 'aria-hidden': 'true' }, '·'), p] : [p]));
  return h('div', { class: 'card-me' }, withDots);
}

/**
 * @param item     a card from the API
 * @param options  { caption, badge, actions: [nodes], dim, meLabel }
 */
export function posterCard(item, { caption, badge, actions, dim } = {}) {
  const list = facts(item).filter(Boolean);
  const release = item.badge ? h('span', { class: `card-release card-release--${item.badge}` }, item.badgeLabel || BADGE_TEXT[item.badge]) : null;
  return h(
    'article',
    { class: `card type-${item.type}${dim ? ' is-done' : ''}` },
    h(
      'a',
      { class: 'card-link', href: `/item/${item.id}` },
      h(
        'div',
        { class: 'card-poster' },
        posterImage(item.posterUrl, item.title),
        release,
        badge ? h('span', { class: 'card-badge' }, badge) : null,
        h(
          'div',
          { class: 'card-hover' },
          h('div', { class: 'card-hover-body' }, list.length ? h('ul', { class: 'card-facts' }, list) : null, myLine(item)),
        ),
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
export function shelf({ title, href, items, type, empty, cardOptions }) {
  return h(
    'section',
    { class: `shelf type-${type || 'mixed'}` },
    h(
      'div',
      { class: 'section-head' },
      h('h2', {}, h('span', { class: 'spine-dot', 'aria-hidden': 'true' }), title),
      href ? h('a', { class: 'see-all', href }, 'See all', h('span', { 'aria-hidden': 'true' }, ' →')) : null,
    ),
    items.length
      ? h('div', { class: 'shelf-row' }, items.map((item) => posterCard(item, cardOptions?.(item))))
      : h('p', { class: 'muted shelf-empty' }, empty),
  );
}
