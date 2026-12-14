// Draws the shelves an admin set up for a page (home, movies, shows, games).
import { api } from '../api.js';
import { h, icon } from '../dom.js';
import { TYPE_PATH, TYPE_PLURAL } from '../format.js';
import { state } from '../state.js';
import { posterGrid } from '../pages/browse.js';
import { shelf, showBadge } from './card.js';
import { feedRow, suggestionsBox } from './feed.js';

/**
 * The feed on the home page: a framed panel with the latest activity of the
 * people you follow (scrolls inside), and people to follow on the side.
 */
async function feedShelf(s) {
  if (!state.user) return null;
  const [feed, side] = await Promise.all([api('/me/feed?limit=20').catch(() => null), suggestionsBox().catch(() => null)]);
  if (!feed) return null;
  const rows = feed.entries.map(feedRow).filter(Boolean);
  const body = rows.length
    ? h('ol', { class: 'feed-panel-list' }, rows)
    : h(
        'div',
        { class: 'feed-panel-empty' },
        h('span', { class: 'feed-panel-empty-icon', 'aria-hidden': 'true' }, icon('users')),
        h('p', {}, feed.following ? 'Nothing new from the people you follow yet.' : 'Follow people to see what they watch, play and review here.'),
        feed.following ? null : h('a', { class: 'btn btn--small btn--accent', href: '/feed' }, 'Find people to follow'),
      );
  return h(
    'section',
    { class: 'shelf feed-panel glass', 'aria-label': s.title },
    h(
      'header',
      { class: 'feed-panel-head' },
      h('h2', {}, h('span', { class: 'feed-panel-pulse', 'aria-hidden': 'true' }), s.title),
      h('a', { class: 'see-all', href: '/feed' }, 'Open feed', h('span', { 'aria-hidden': 'true' }, ' →')),
    ),
    h('div', { class: `feed-panel-grid${side ? '' : ' is-single'}` }, h('div', { class: 'feed-panel-scroll' }, body), side),
  );
}

function shelfHref(s) {
  if (s.kind === 'franchise') return `/franchise/${s.franchiseId}`;
  if (s.kind === 'continue') return state.user ? `/u/${encodeURIComponent(state.user.username)}/shows` : null;
  return s.itemType ? TYPE_PATH[s.itemType] : null;
}

/** Turn the API's shelves into page sections, in order. */
export async function renderShelves(shelves, { page, sort }) {
  const sections = await Promise.all(
    shelves.map(async (s) => {
      if (s.kind === 'feed') return feedShelf(s);
      if (s.kind === 'all') {
        if (page === 'home') {
          if (!s.itemType) return null;
          return h('section', { class: `shelf type-${s.itemType}` }, h('a', { class: 'btn btn--ghost browse-all-btn', href: TYPE_PATH[s.itemType] }, `Browse all ${TYPE_PLURAL[s.itemType].toLowerCase()} →`));
        }
        return posterGrid({ type: page, sort, title: s.title });
      }
      if (!s.items?.length) return null; // empty shelves are hidden
      return shelf({
        title: s.title,
        href: shelfHref(s),
        items: s.items,
        type: s.itemType,
        cardOptions: s.kind === 'continue' ? (item) => ({ badge: showBadge(item) }) : undefined,
      });
    }),
  );
  return sections.filter(Boolean);
}
