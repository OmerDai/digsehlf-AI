// /search?q=… — every match: titles first, then people, members and franchises.
import { api } from '../api.js';
import { posterCard } from '../components/card.js';
import { userAvatar } from '../components/reviews.js';
import { h, icon } from '../dom.js';
import { plural } from '../format.js';
import { navigate, setTitle } from '../router.js';
import { personPhoto } from '../ui.js';

export async function searchPage({ query }) {
  const q = (query.get('q') || '').trim();
  setTitle(q ? `Search: ${q}` : 'Search');
  const result = q ? await api(`/search?q=${encodeURIComponent(q)}&limit=40`) : null;

  const input = h('input', { class: 'input search-page-input', type: 'search', value: q, placeholder: 'Search titles, people, members, franchises', 'aria-label': 'Search' });
  const form = h(
    'form',
    { class: 'search-page-form', role: 'search', onsubmit: (e) => (e.preventDefault(), input.value.trim() && navigate(`/search?q=${encodeURIComponent(input.value.trim())}`)) },
    h('label', { class: 'search-field search-field--big' }, icon('search'), input),
    h('button', { class: 'btn btn--accent', type: 'submit' }, 'Search'),
  );
  if (!q) setTimeout(() => input.focus(), 0);

  const section = (title, count, body) => (count ? h('section', { class: 'search-section' }, h('div', { class: 'section-head' }, h('h2', {}, title, h('span', { class: 'muted section-count' }, String(count)))), body) : null);
  const total = result ? result.items.length + result.people.length + result.users.length + result.franchises.length : 0;

  return h(
    'div',
    { class: 'search-page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Search'), result ? h('p', { class: 'muted' }, `${plural(total, 'result')} for “${q}”`) : null)),
    form,
    result && !total ? h('div', { class: 'empty-state glass' }, h('div', { class: 'empty-emoji', 'aria-hidden': 'true' }, '🔍'), h('h2', {}, 'No matches'), h('p', { class: 'muted' }, 'Try a shorter word, or check the spelling.')) : null,
    result
      ? [
          section('Titles', result.items.length, h('div', { class: 'poster-grid' }, result.items.map((i) => posterCard(i)))),
          section(
            'People',
            result.people.length,
            h('div', { class: 'people-grid' }, result.people.map((p) => h('a', { class: 'person-card glass', href: `/person/${p.id}` }, personPhoto(p.photoUrl, p.name), h('div', { class: 'person-name' }, p.name), h('div', { class: 'person-role' }, p.knownFor || plural(p.credits, 'credit'))))),
          ),
          section(
            'Members',
            result.users.length,
            h('ul', { class: 'user-list' }, result.users.map((u) => h('li', { class: 'user-row glass' }, userAvatar(u), h('a', { class: 'user-row-name', href: `/u/${encodeURIComponent(u.username)}` }, u.username), u.role === 'admin' ? h('span', { class: 'badge' }, 'Admin') : null))),
          ),
          section(
            'Franchises',
            result.franchises.length,
            h('ul', { class: 'user-list' }, result.franchises.map((f) => h('li', { class: 'user-row glass' }, h('span', { class: 'search-icon' }, icon('layers')), h('a', { class: 'user-row-name', href: `/franchise/${f.id}` }, f.name)))),
          ),
        ]
      : null,
  );
}
