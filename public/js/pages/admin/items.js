// /admin/items — find a title to edit.
import { api } from '../../api.js';
import { h, icon, replace } from '../../dom.js';
import { TYPE_LABEL, year } from '../../format.js';
import { setTitle } from '../../router.js';
import { posterImage, spinner } from '../../ui.js';
import { adminHead } from './common.js';

export async function adminItems({ query }) {
  setTitle('Edit items');
  const input = h('input', { class: 'input input--search', type: 'search', placeholder: 'Search titles…', 'aria-label': 'Search titles', value: query.get('q') || '', autofocus: true });
  const type = h(
    'select',
    { class: 'select', 'aria-label': 'Type' },
    h('option', { value: '' }, 'All types'),
    Object.entries(TYPE_LABEL).map(([value, label]) => h('option', { value, selected: query.get('type') === value }, label)),
  );
  const list = h('div', { class: 'admin-list', 'aria-live': 'polite' });

  let timer;
  let token = 0;
  async function load() {
    const mine = ++token;
    const q = input.value.trim();
    history.replaceState(null, '', `/admin/items?q=${encodeURIComponent(q)}&type=${type.value}`);
    replace(list, spinner());
    const { items } = await api(`/admin/items?q=${encodeURIComponent(q)}&type=${type.value}`);
    if (mine !== token) return;
    replace(
      list,
      items.length
        ? items.map((item) =>
            h(
              'a',
              { class: `admin-row glass type-${item.type}`, href: `/admin/items/${item.id}` },
              h('div', { class: 'admin-row-poster' }, posterImage(item.posterUrl, item.title)),
              h('div', { class: 'admin-row-text' }, h('b', {}, item.title, item.hidden ? h('span', { class: 'tag-hidden' }, 'Hidden') : null), h('span', { class: 'muted' }, `${year(item.releaseDate) || 'TBA'} · ${TYPE_LABEL[item.type]}`)),
              h('span', { class: 'btn btn--ghost btn--small' }, icon('edit'), 'Edit'),
            ),
          )
        : h('p', { class: 'muted' }, q ? `No titles match “${q}”.` : 'No titles yet.'),
    );
  }
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(load, 250);
  });
  type.addEventListener('change', load);
  await load();

  return h(
    'div',
    { class: 'admin-page' },
    adminHead('Edit items', 'Newest first. Search to find any title.'),
    h('div', { class: 'toolbar glass' }, h('label', { class: 'search-field grow' }, icon('search'), input), type),
    list,
  );
}
