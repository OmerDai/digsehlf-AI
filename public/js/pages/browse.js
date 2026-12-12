// /movies, /shows, /games — the shelves an admin chose for the page, usually
// ending with a full poster grid ("all") that can be sorted.
import { api } from '../api.js';
import { posterCard } from '../components/card.js';
import { renderShelves } from '../components/shelves.js';
import { h } from '../dom.js';
import { TYPE_PATH, TYPE_PLURAL, plural } from '../format.js';
import { navigate, setTitle } from '../router.js';
import { busy, toast } from '../ui.js';

const PAGE = 48;
const SORTS = { release: 'Newest', title: 'Title A–Z', added: 'Recently added' };

/** The full, sortable grid of one type, with "Load more". */
export async function posterGrid({ type, sort, title }) {
  const first = await api(`/items?type=${type}&sort=${sort}&limit=${PAGE}`);
  let loaded = first.items.length;

  const grid = h('div', { class: 'poster-grid' }, first.items.map((item) => posterCard(item)));
  const more = h('button', { class: 'btn btn--ghost', type: 'button' }, 'Load more');
  more.hidden = loaded >= first.total;
  more.addEventListener('click', () =>
    busy(more, async () => {
      try {
        const next = await api(`/items?type=${type}&sort=${sort}&limit=${PAGE}&offset=${loaded}`);
        grid.append(...next.items.map((item) => posterCard(item)));
        loaded += next.items.length;
        more.hidden = loaded >= next.total || !next.items.length;
      } catch (error) {
        toast(error.message, 'error');
      }
    }),
  );

  const sortSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Sort by', onchange: (e) => navigate(`${TYPE_PATH[type]}?sort=${e.target.value}#all`, { replace: true }) },
    Object.entries(SORTS).map(([value, label]) => h('option', { value, selected: value === sort }, label)),
  );

  return h(
    'section',
    { class: `shelf all-grid type-${type}`, id: 'all' },
    h(
      'div',
      { class: 'section-head' },
      h('h2', {}, h('span', { class: 'spine-dot', 'aria-hidden': 'true' }), title, h('span', { class: 'muted section-count' }, plural(first.total, 'title'))),
      h('label', { class: 'inline-field' }, h('span', { class: 'muted' }, 'Sort'), sortSelect),
    ),
    first.items.length
      ? grid
      : h('div', { class: 'empty-state glass' }, h('div', { class: 'empty-emoji', 'aria-hidden': 'true' }, '🎞️'), h('h2', {}, 'Nothing here yet'), h('p', { class: 'muted' }, 'Admins can add titles from the Admin area.')),
    h('div', { class: 'load-more' }, more),
  );
}

export function browsePage(type) {
  return async ({ query }) => {
    setTitle(TYPE_PLURAL[type]);
    const sort = SORTS[query.get('sort')] ? query.get('sort') : 'release';
    const { shelves } = await api(`/shelves/${type}`);
    const sections = await renderShelves(shelves, { page: type, sort });
    if (query.get('sort')) setTimeout(() => document.getElementById('all')?.scrollIntoView({ block: 'start' }), 50);
    return h(
      'div',
      { class: `browse type-${type}` },
      h('div', { class: 'page-head' }, h('h1', {}, h('span', { class: 'spine-dot', 'aria-hidden': 'true' }), TYPE_PLURAL[type])),
      sections.length ? sections : h('p', { class: 'muted shelf-empty' }, 'Nothing here yet.'),
    );
  };
}
