// The "not found" page.
import { h } from '../dom.js';
import { setTitle } from '../router.js';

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
