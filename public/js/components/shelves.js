// Draws the shelves an admin set up for a page (home, movies, shows, games).
import { api } from '../api.js';
import { h } from '../dom.js';
import { TYPE_PATH, TYPE_PLURAL } from '../format.js';
import { state } from '../state.js';
import { posterGrid } from '../pages/browse.js';
import { shelf, showBadge } from './card.js';
import { feedPost } from './feed.js';

async function feedShelf(s) {
  if (!state.user) return null;
  const feed = await api('/me/feed?limit=10').catch(() => null);
  if (!feed) return null;
  const head = h(
    'div',
    { class: 'section-head' },
    h('h2', {}, h('span', { class: 'spine-dot', 'aria-hidden': 'true' }), s.title),
    h('a', { class: 'see-all', href: '/feed' }, 'Open feed', h('span', { 'aria-hidden': 'true' }, ' →')),
  );
  const posts = feed.entries.map((e) => feedPost(e, { compact: true })).filter(Boolean);
  if (!posts.length) {
    return h(
      'section',
      { class: 'shelf shelf--feed' },
      head,
      h(
        'div',
        { class: 'shelf-empty feed-empty' },
        feed.following
          ? 'Nothing new from the people you follow yet.'
          : ['Follow people to see what they watch, play and review here. ', h('a', { href: '/feed' }, 'Find people to follow')],
      ),
    );
  }
  return h('section', { class: 'shelf shelf--feed' }, head, h('div', { class: 'feed-row' }, posts));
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
