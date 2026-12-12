import { api } from '../api.js';
import { renderShelves } from '../components/shelves.js';
import { h } from '../dom.js';
import { setTitle } from '../router.js';
import { state } from '../state.js';

export async function homePage() {
  setTitle(null);
  const { shelves } = await api('/shelves/home');
  const sections = await renderShelves(shelves, { page: 'home' });
  return h(
    'div',
    { class: 'home' },
    h(
      'section',
      { class: 'home-hero' },
      h('p', { class: 'eyebrow' }, 'Movies · TV Shows · Video Games'),
      h('h1', {}, 'Everything you watch and play, on one ', h('span', { class: 'accent-text' }, 'digital shelf.')),
      h('p', { class: 'lead' }, 'Track progress, rate with a reaction, follow friends and keep a watchlist across every screen in your life.'),
      state.user ? null : h('div', { class: 'hero-actions' }, h('a', { class: 'btn btn--accent', href: '/register' }, 'Create your shelf'), h('a', { class: 'btn btn--ghost', href: '/login' }, 'Log in')),
    ),
    sections.length ? sections : h('p', { class: 'muted shelf-empty' }, 'Nothing here yet — an admin can import titles from the Admin area.'),
  );
}
