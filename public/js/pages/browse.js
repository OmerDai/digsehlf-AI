// /movies, /shows, /games — a full poster grid for one type.
import { api } from '../api.js';
import { posterCard } from '../components/card.js';
import { h } from '../dom.js';
import { TYPE_PATH, TYPE_PLURAL, plural } from '../format.js';
import { navigate, setTitle } from '../router.js';
import { busy, toast } from '../ui.js';

const PAGE = 48;
const SORTS = { release: 'Newest', title: 'Title A–Z', added: 'Recently added' };

export function browsePage(type) {
  return async ({ query }) => {
    setTitle(TYPE_PLURAL[type]);
    const sort = SORTS[query.get('sort')] ? query.get('sort') : 'release';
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
      { class: 'select', 'aria-label': 'Sort by', onchange: (e) => navigate(`${TYPE_PATH[type]}?sort=${e.target.value}`, { replace: true }) },
      Object.entries(SORTS).map(([value, label]) => h('option', { value, selected: value === sort }, label)),
    );

    return h(
      'div',
      { class: `browse type-${type}` },
      h(
        'div',
        { class: 'page-head' },
        h('div', {}, h('h1', {}, h('span', { class: 'spine-dot', 'aria-hidden': 'true' }), TYPE_PLURAL[type]), h('p', { class: 'muted' }, plural(first.total, 'title'))),
        h('label', { class: 'inline-field' }, h('span', { class: 'muted' }, 'Sort'), sortSelect),
      ),
      first.items.length
        ? grid
        : h('div', { class: 'empty-state glass' }, h('div', { class: 'empty-emoji', 'aria-hidden': 'true' }, '🎞️'), h('h2', {}, 'Nothing here yet'), h('p', { class: 'muted' }, 'Admins can add titles from the Admin area.')),
      h('div', { class: 'load-more' }, more),
    );
  };
}
