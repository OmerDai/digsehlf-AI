// Small pages: "not found" and the profile.
import { api } from '../api.js';
import { h } from '../dom.js';
import { formatDate, formatRuntime } from '../format.js';
import { setTitle } from '../router.js';
import { state } from '../state.js';

export function notFoundPage(message) {
  setTitle('Not found');
  const isItem = /item/i.test(message || '') || location.pathname.startsWith('/item/');
  return h(
    'section',
    { class: 'empty-state glass not-found' },
    h('div', { class: 'empty-emoji', 'aria-hidden': 'true' }, '🔭'),
    h('h1', {}, isItem ? 'Item not found' : 'Page not found'),
    h('p', { class: 'muted' }, isItem ? "We couldn't find that title. It may have been removed, or the link is wrong." : "There's nothing at this address."),
    h('div', { class: 'hero-actions' }, h('a', { class: 'btn btn--accent', href: '/' }, 'Back to home'), h('a', { class: 'btn btn--ghost', href: '/movies' }, 'Browse movies')),
  );
}

export async function profilePage() {
  setTitle('Profile');
  const p = await api('/me/profile');
  const tile = (label, value, type) => h('div', { class: `stat-tile glass${type ? ` type-${type}` : ''}` }, h('div', { class: 'stat-value' }, value), h('div', { class: 'stat-label' }, label));
  return h(
    'div',
    { class: 'profile-page' },
    h(
      'section',
      { class: 'person-hero glass' },
      h('div', { class: 'avatar avatar--big', 'aria-hidden': 'true' }, state.user.username[0].toUpperCase()),
      h('div', {}, h('p', { class: 'eyebrow' }, p.role === 'admin' ? 'Admin' : 'Member'), h('h1', {}, p.username), h('p', { class: 'muted' }, `Joined ${formatDate(p.joined.slice(0, 10), { month: 'long' })}`)),
    ),
    h(
      'div',
      { class: 'stat-tiles' },
      tile('Movies watched', p.moviesWatched, 'movie'),
      tile('Episodes watched', p.episodesWatched, 'show'),
      tile('Games completed', p.gamesCompleted, 'game'),
      tile('Ratings', p.ratings),
      tile('Likes', p.likes),
      tile('Time watching', formatRuntime(p.minutesWatched) || '0m'),
    ),
    h('div', { class: 'hero-actions' }, h('a', { class: 'btn btn--ghost', href: '/watchlist' }, 'Open your watchlist')),
  );
}
