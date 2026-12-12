// /franchise/:id — every title of a franchise in watch order, including the
// titles of its child franchises (Marvel includes the MCU; the MCU doesn't
// include all of Marvel). /franchises lists them all.
import { api } from '../api.js';
import { posterCard } from '../components/card.js';
import { h, icon } from '../dom.js';
import { TYPE_PLURAL, plural } from '../format.js';
import { setTitle } from '../router.js';
import { isAdmin } from '../state.js';

const TYPE_FILTERS = { all: 'Everything', movie: 'Movies', show: 'TV Shows', game: 'Games' };

export async function franchisePage({ params, query }) {
  const { franchise, ancestors, children, items } = await api(`/franchises/${encodeURIComponent(params.id)}`);
  setTitle(franchise.name);
  const filter = TYPE_FILTERS[query.get('type')] ? query.get('type') : 'all';
  const shown = filter === 'all' ? items : items.filter((i) => i.type === filter);
  const typesPresent = new Set(items.map((i) => i.type));

  const crumbs = ancestors.length
    ? h(
        'nav',
        { class: 'crumbs', 'aria-label': 'Part of' },
        h('a', { href: '/franchises' }, 'Franchises'),
        ancestors.map((a) => [h('span', { 'aria-hidden': 'true' }, ' › '), h('a', { href: `/franchise/${a.id}` }, a.name)]),
      )
    : h('nav', { class: 'crumbs' }, h('a', { href: '/franchises' }, 'Franchises'));

  return h(
    'div',
    { class: 'franchise-page' },
    h(
      'section',
      { class: 'franchise-hero glass' },
      crumbs,
      h('div', { class: 'franchise-title-row' }, h('h1', {}, franchise.name), isAdmin() ? h('a', { class: 'btn btn--ghost btn--small', href: `/admin/franchises/${franchise.id}` }, icon('edit'), 'Edit') : null),
      franchise.description ? h('p', { class: 'lead' }, franchise.description) : null,
      h(
        'p',
        { class: 'muted' },
        [plural(items.length, 'title'), ...['movie', 'show', 'game'].filter((t) => typesPresent.has(t)).map((t) => `${items.filter((i) => i.type === t).length} ${TYPE_PLURAL[t].toLowerCase()}`)].join(' · '),
      ),
      children.length
        ? h(
            'div',
            { class: 'franchise-children' },
            h('span', { class: 'muted' }, 'Includes'),
            children.map((c) => h('a', { class: 'chip chip--franchise', href: `/franchise/${c.id}` }, icon('layers'), c.name, h('span', { class: 'muted' }, ` · ${c.itemCount}`))),
          )
        : null,
    ),
    typesPresent.size > 1
      ? h(
          'div',
          { class: 'pill-group franchise-filter', role: 'group', 'aria-label': 'Show' },
          Object.entries(TYPE_FILTERS)
            .filter(([t]) => t === 'all' || typesPresent.has(t))
            .map(([t, label]) => h('a', { class: `pill${t === filter ? ' is-active' : ''}`, href: t === 'all' ? `/franchise/${franchise.id}` : `/franchise/${franchise.id}?type=${t}`, 'aria-current': t === filter ? 'true' : null }, label)),
        )
      : null,
    shown.length
      ? h(
          'ol',
          { class: 'poster-grid franchise-grid' },
          shown.map((item, n) =>
            h(
              'li',
              { class: 'franchise-entry' },
              h('span', { class: 'franchise-order', 'aria-hidden': 'true' }, String(n + 1)),
              posterCard(item, item.viaFranchise ? { caption: [h('span', { class: 'muted' }, 'via '), item.viaFranchise.name] } : {}),
            ),
          ),
        )
      : h('p', { class: 'muted shelf-empty' }, 'No titles in this franchise yet.'),
  );
}

export async function franchisesPage() {
  setTitle('Franchises');
  const { franchises } = await api('/franchises');
  const byParent = new Map();
  for (const f of franchises) byParent.set(f.parentId ?? 0, [...(byParent.get(f.parentId ?? 0) ?? []), f]);
  const tree = (parentId, depth) =>
    (byParent.get(parentId) ?? []).map((f) =>
      h(
        'li',
        { class: `franchise-node depth-${Math.min(depth, 3)}` },
        h('a', { class: 'franchise-link glass', href: `/franchise/${f.id}` }, icon('layers'), h('b', {}, f.name), h('span', { class: 'muted' }, plural(f.itemCount, 'title'))),
        byParent.has(f.id) ? h('ul', {}, tree(f.id, depth + 1)) : null,
      ),
    );
  return h(
    'div',
    { class: 'franchises-page' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Franchises')),
    franchises.length ? h('ul', { class: 'franchise-tree' }, tree(0, 0)) : h('p', { class: 'muted shelf-empty' }, 'No franchises yet.'),
  );
}
