// /franchise/:id — a franchise's page: a big hero over a blurred background
// picture (or a blurred collage of its posters), then its titles in one of
// several orders: the watch order, plus the lists an admin set up (release
// order, top rated, phases…). Child franchises' titles are included (Marvel
// includes the MCU; the MCU doesn't include all of Marvel).
// /franchises lists every franchise as a card.
import { api } from '../api.js';
import { posterCard } from '../components/card.js';
import { h, icon } from '../dom.js';
import { TYPE_LABEL, TYPE_PLURAL, formatTotalTime, plural, ratingLevel } from '../format.js';
import { setTitle } from '../router.js';
import { isAdmin, state } from '../state.js';

const TYPE_FILTERS = { all: 'Everything', movie: 'Movies', show: 'TV Shows', game: 'Games' };
const cssUrl = (url) => `url(${JSON.stringify(url)})`;

/** The blurred picture behind the hero: the franchise's backdrop, or a collage of its posters. */
function heroBackground(franchise, items) {
  if (franchise.backdropUrl) {
    return h('div', { class: 'fr-bg fr-bg--image', 'aria-hidden': 'true', style: { '--bg': cssUrl(franchise.backdropUrl) } });
  }
  const posters = items.map((i) => i.posterUrl).filter(Boolean).slice(0, 8);
  if (!posters.length) return h('div', { class: 'fr-bg fr-bg--empty', 'aria-hidden': 'true' });
  return h(
    'div',
    { class: 'fr-bg fr-bg--collage', 'aria-hidden': 'true' },
    posters.map((p) => h('span', { style: { '--bg': cssUrl(p) } })),
  );
}

/** Three posters fanned out on the right of the hero. */
function posterFan(items) {
  const picks = items.filter((i) => i.posterUrl).slice(0, 3);
  if (picks.length < 2) return null;
  return h(
    'div',
    { class: `fr-fan fr-fan--${picks.length}`, 'aria-hidden': 'true' },
    picks.map((i) => h('img', { src: i.posterUrl, alt: '', loading: 'lazy' })),
  );
}

const isDone = (item) => item.me && item.me.status === 'completed';

function heroStats(items) {
  const count = (type) => items.filter((i) => i.type === type).length;
  const stats = [h('div', { class: 'fr-stat' }, h('b', {}, String(items.length)), h('span', {}, items.length === 1 ? 'title' : 'titles'))];
  for (const type of ['movie', 'show', 'game']) {
    const n = count(type);
    if (n) stats.push(h('div', { class: `fr-stat type-${type}` }, h('b', {}, String(n)), h('span', {}, (n === 1 ? TYPE_LABEL[type] : TYPE_PLURAL[type]).toLowerCase())));
  }
  const movieMinutes = items.filter((i) => i.type === 'movie').reduce((sum, i) => sum + (i.runtimeMinutes || 0), 0);
  if (movieMinutes) stats.push(h('div', { class: 'fr-stat' }, h('b', {}, formatTotalTime(movieMinutes)), h('span', {}, 'of movies')));
  const rated = items.filter((i) => i.community);
  if (rated.length) {
    const avg = Math.round(rated.reduce((sum, i) => sum + i.community.average, 0) / rated.length);
    stats.push(h('div', { class: 'fr-stat' }, h('b', {}, `${ratingLevel(avg)?.emoji ?? ''} ${avg}`), h('span', {}, 'avg rating')));
  }
  return h('div', { class: 'fr-stats' }, stats);
}

function progress(items) {
  if (!state.user || !items.length) return null;
  const done = items.filter(isDone).length;
  const pct = Math.round((done / items.length) * 100);
  return h(
    'div',
    { class: 'fr-progress' },
    h('div', { class: 'fr-progress-text' }, h('span', {}, done ? `You've finished ${done} of ${items.length}` : "You haven't finished any of these yet"), h('b', {}, `${pct}%`)),
    h('div', { class: 'fr-progress-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': 'Franchise progress' }, h('span', { style: { '--pct': `${pct}%` } })),
  );
}

function hero({ franchise, ancestors, children, items }) {
  const crumbs = h(
    'nav',
    { class: 'crumbs', 'aria-label': 'Part of' },
    h('a', { href: '/franchises' }, 'Franchises'),
    ancestors.map((a) => [h('span', { 'aria-hidden': 'true' }, ' › '), h('a', { href: `/franchise/${a.id}` }, a.name)]),
  );
  return h(
    'section',
    { class: 'fr-hero' },
    heroBackground(franchise, items),
    h(
      'div',
      { class: 'fr-hero-inner' },
      h(
        'div',
        { class: 'fr-hero-text' },
        crumbs,
        h('p', { class: 'eyebrow fr-eyebrow' }, icon('layers'), 'Franchise'),
        h('h1', { class: 'fr-title' }, franchise.name),
        franchise.tagline ? h('p', { class: 'fr-tagline' }, franchise.tagline) : null,
        franchise.description ? h('p', { class: 'fr-description' }, franchise.description) : null,
        heroStats(items),
        progress(items),
        children.length
          ? h(
              'div',
              { class: 'franchise-children' },
              h('span', { class: 'muted' }, 'Includes'),
              children.map((c) => h('a', { class: 'chip chip--franchise', href: `/franchise/${c.id}` }, icon('layers'), c.name, h('span', { class: 'muted' }, ` · ${c.itemCount}`))),
            )
          : null,
        isAdmin() ? h('a', { class: 'btn btn--ghost btn--small fr-edit', href: `/admin/franchises/${franchise.id}` }, icon('edit'), 'Edit franchise') : null,
      ),
      posterFan(items),
    ),
  );
}

/** The orders this page can show: the watch order first, then the admin's lists. */
function ordersOf(data) {
  const cards = new Map([...data.items, ...(data.extraItems || [])].map((i) => [i.id, i]));
  const watch = {
    key: 'watch',
    name: 'Watch order',
    kind: 'watch',
    description: '',
    entries: data.items.map((i) => ({ item: i, section: '', via: i.viaFranchise })),
  };
  const lists = data.lists.map((l) => ({
    key: String(l.id),
    name: l.name,
    kind: l.kind,
    description: l.description,
    entries: l.entries.map((e) => ({ item: cards.get(e.itemId), section: e.section })).filter((e) => e.item),
  }));
  return [watch, ...lists];
}

function caption(entry, order) {
  if (order.kind === 'rating' && entry.item.community) {
    const level = ratingLevel(entry.item.community.average);
    return [h('b', { class: 'fr-score' }, `${level?.emoji ?? ''} ${entry.item.community.average}`), h('span', { class: 'muted' }, ` · ${plural(entry.item.community.count, 'rating')}`)];
  }
  if (entry.via) return [h('span', { class: 'muted' }, 'via '), entry.via.name];
  return undefined;
}

/** A numbered grid, split into sections ("Phase One") when the list has them. */
function orderView(order, filter) {
  const entries = filter === 'all' ? order.entries : order.entries.filter((e) => e.item.type === filter);
  if (!entries.length) {
    return h('p', { class: 'muted shelf-empty' }, order.kind === 'rating' ? 'Nothing here has been rated yet.' : 'No titles here yet.');
  }
  const groups = [];
  for (const entry of entries) {
    const last = groups.at(-1);
    if (last && last.name === entry.section) last.entries.push(entry);
    else groups.push({ name: entry.section, entries: [entry] });
  }
  let n = 0;
  const grid = (list) =>
    h(
      'ol',
      { class: 'poster-grid franchise-grid', start: String(n + 1) },
      list.map((entry) => {
        n += 1;
        return h(
          'li',
          { class: `franchise-entry${isDone(entry.item) ? ' is-done' : ''}` },
          h('span', { class: 'franchise-order', 'aria-hidden': 'true' }, order.kind === 'rating' && n <= 3 ? ['🥇', '🥈', '🥉'][n - 1] : String(n)),
          posterCard(entry.item, { caption: caption(entry, order) }),
        );
      }),
    );
  return h(
    'div',
    { class: 'fr-order' },
    order.description ? h('p', { class: 'fr-order-description muted' }, order.description) : null,
    groups.map((g) =>
      g.name
        ? h(
            'section',
            { class: 'fr-section' },
            h('header', { class: 'fr-section-head' }, h('h2', {}, g.name), h('span', { class: 'muted' }, plural(g.entries.length, 'title'))),
            grid(g.entries),
          )
        : grid(g.entries),
    ),
  );
}

export async function franchisePage({ params, query }) {
  const data = await api(`/franchises/${encodeURIComponent(params.id)}`);
  const { franchise, items } = data;
  setTitle(franchise.name);

  const orders = ordersOf(data);
  const order = orders.find((o) => o.key === query.get('list')) ?? orders[0];
  const typesPresent = new Set(order.entries.map((e) => e.item.type));
  const filter = TYPE_FILTERS[query.get('type')] && typesPresent.has(query.get('type')) ? query.get('type') : 'all';
  const link = (list, type) => {
    const q = new URLSearchParams();
    if (list !== 'watch') q.set('list', list);
    if (type !== 'all') q.set('type', type);
    const s = q.toString();
    return `/franchise/${franchise.id}${s ? `?${s}` : ''}`;
  };

  const tabs = h(
    'nav',
    { class: 'fr-tabs', 'aria-label': 'Order' },
    orders.map((o) =>
      h(
        'a',
        { class: `fr-tab${o === order ? ' is-active' : ''}`, href: link(o.key, 'all'), 'aria-current': o === order ? 'page' : null },
        icon(o.kind === 'rating' ? 'star' : o.kind === 'release' ? 'clock' : o.kind === 'watch' ? 'play' : 'layers'),
        o.name,
      ),
    ),
  );
  const filters =
    typesPresent.size > 1
      ? h(
          'div',
          { class: 'pill-group franchise-filter', role: 'group', 'aria-label': 'Show' },
          Object.entries(TYPE_FILTERS)
            .filter(([t]) => t === 'all' || typesPresent.has(t))
            .map(([t, label]) => h('a', { class: `pill${t === filter ? ' is-active' : ''}`, href: link(order.key, t), 'aria-current': t === filter ? 'true' : null }, label)),
        )
      : null;

  return h(
    'div',
    { class: 'franchise-page' },
    hero({ ...data, items }),
    h('div', { class: 'fr-toolbar' }, tabs, filters),
    orderView(order, filter),
  );
}

export async function franchisesPage() {
  setTitle('Franchises');
  const { franchises } = await api('/franchises');
  const byParent = new Map();
  for (const f of franchises) byParent.set(f.parentId ?? 0, [...(byParent.get(f.parentId ?? 0) ?? []), f]);

  const card = (f) =>
    h(
      'a',
      { class: 'fr-card', href: `/franchise/${f.id}` },
      f.backdropUrl
        ? h('div', { class: 'fr-card-bg', 'aria-hidden': 'true', style: { '--bg': cssUrl(f.backdropUrl) } })
        : h('div', { class: 'fr-card-bg fr-card-bg--collage', 'aria-hidden': 'true' }, (f.posters || []).map((p) => h('span', { style: { '--bg': cssUrl(p) } }))),
      h(
        'div',
        { class: 'fr-card-text' },
        h('b', { class: 'fr-card-name' }, f.name),
        f.tagline ? h('span', { class: 'fr-card-tagline' }, f.tagline) : null,
        h('span', { class: 'fr-card-count' }, icon('layers'), plural(f.itemCount, 'title'), byParent.has(f.id) ? ` · ${plural(byParent.get(f.id).length, 'sub-franchise', 'sub-franchises')}` : ''),
      ),
    );
  const tree = (parentId, depth) =>
    (byParent.get(parentId) ?? []).map((f) =>
      h('li', { class: `franchise-node depth-${Math.min(depth, 3)}` }, card(f), byParent.has(f.id) ? h('ul', { class: 'fr-children' }, tree(f.id, depth + 1)) : null),
    );
  return h(
    'div',
    { class: 'franchises-page' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Franchises'), h('p', { class: 'muted' }, 'Sagas, universes and series — in the order worth watching and playing.')),
    franchises.length ? h('ul', { class: 'franchise-tree' }, tree(0, 0)) : h('p', { class: 'muted shelf-empty' }, 'No franchises yet.'),
  );
}
