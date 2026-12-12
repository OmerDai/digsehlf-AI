import { api } from '../api.js';
import { shelf } from '../components/card.js';
import { h } from '../dom.js';
import { setTitle } from '../router.js';
import { state } from '../state.js';

export async function homePage() {
  setTitle(null);
  const { shelves } = await api('/home');
  const empty = 'Nothing here yet — an admin can import titles from the Admin area.';
  return h(
    'div',
    { class: 'home' },
    h(
      'section',
      { class: 'home-hero' },
      h('p', { class: 'eyebrow' }, 'Movies · TV Shows · Video Games'),
      h('h1', {}, 'Everything you watch and play, ', h('span', { class: 'accent-text' }, 'on one shelf.')),
      h('p', { class: 'lead' }, 'Track progress, rate with a reaction, and keep a watchlist across every screen in your life.'),
      state.user ? null : h('div', { class: 'hero-actions' }, h('a', { class: 'btn btn--accent', href: '/register' }, 'Create your shelf'), h('a', { class: 'btn btn--ghost', href: '/login' }, 'Log in')),
    ),
    shelf({ title: 'Movies', href: '/movies', items: shelves.movie, type: 'movie', empty }),
    shelf({ title: 'TV Shows', href: '/shows', items: shelves.show, type: 'show', empty }),
    shelf({ title: 'Video Games', href: '/games', items: shelves.game, type: 'game', empty }),
  );
}
