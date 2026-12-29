// /movies, /shows, /games — the shelves an admin chose for the page, usually
// ending with a full poster grid ("all") that can be sorted and filtered.
// Filters combine: genres/tags (a title must have all of them) plus New or Coming soon,
// e.g. /movies?when=new&tags=12 = new comedies. They live in the address, so they can be shared.
import { api } from '../api.js';
import { posterCard } from '../components/card.js';
import { renderShelves } from '../components/shelves.js';
import { h, icon } from '../dom.js';
import { TYPE_PATH, TYPE_PLURAL, plural } from '../format.js';
import { navigate, setTitle } from '../router.js';
import { busy, toast } from '../ui.js';

const PAGE = 48;
const SORTS = { release: 'Newest', title: 'Title A–Z', added: 'Recently added' };
const WHENS = { new: 'New', soon: 'Coming soon' };
const MAX_TAGS = 5;
const GENRES_SHOWN = 12;

/** Read the grid's filters from the address. */
export function readFilters(query) {
  const tags = [...new Set((query.get('tags') || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, MAX_TAGS);
  const when = WHENS[query.get('when')] ? query.get('when') : null;
  return { tags, when };
}

function gridUrl(type, { sort, tags, when }) {
  const q = new URLSearchParams();
  if (sort && sort !== 'release') q.set('sort', sort);
  if (when) q.set('when', when);
  if (tags.length) q.set('tags', tags.join(','));
  return `${TYPE_PATH[type]}${q.size ? `?${q}` : ''}#all`;
}

function apiQuery(type, { sort, tags, when }, offset = 0) {
  const q = new URLSearchParams({ type, sort, limit: PAGE, offset });
  if (when) q.set('when', when);
  if (tags.length) q.set('tags', tags.join(','));
  return `/items?${q}`;
}

/** The chips above the grid: New / Coming soon, then genres (and any other tag in use). */
function filterBar({ type, sort, filters, genres, allTags }) {
  const go = (next) => navigate(gridUrl(type, { sort, ...filters, ...next }), { replace: true, scroll: false });
  const toggleTag = (id) => go({ tags: filters.tags.includes(id) ? filters.tags.filter((t) => t !== id) : [...filters.tags, id].slice(-MAX_TAGS) });
  const chip = (label, active, onClick, extra = '') =>
    h('button', { type: 'button', class: `filter-chip${active ? ' is-active' : ''}${extra}`, 'aria-pressed': String(active), onclick: onClick }, active ? icon('check') : null, label);

  // Selected tags first (even if they aren't genres or are rare), then the most used genres.
  const selected = filters.tags.map((id) => allTags.get(id)).filter(Boolean);
  const rest = genres.filter((g) => !filters.tags.includes(g.id));
  const shown = rest.slice(0, Math.max(0, GENRES_SHOWN - selected.length));
  const hidden = rest.slice(shown.length);

  const moreWrap = h('span', { class: 'filter-more', hidden: true }, hidden.map((g) => chip(g.name, false, () => toggleTag(g.id))));
  const moreBtn = hidden.length
    ? h('button', { type: 'button', class: 'filter-chip filter-chip--more', onclick: (e) => ((moreWrap.hidden = false), e.currentTarget.remove()) }, `+${hidden.length} more`)
    : null;
  const active = filters.tags.length || filters.when;

  return h(
    'div',
    { class: 'filter-bar', role: 'group', 'aria-label': 'Filter' },
    Object.entries(WHENS).map(([id, label]) => chip(label, filters.when === id, () => go({ when: filters.when === id ? null : id }), ' filter-chip--when')),
    genres.length || selected.length ? h('span', { class: 'filter-sep', 'aria-hidden': 'true' }) : null,
    selected.map((t) => chip(t.name, true, () => toggleTag(t.id))),
    shown.map((g) => chip(g.name, false, () => toggleTag(g.id))),
    moreBtn,
    moreWrap,
    active ? h('button', { type: 'button', class: 'filter-clear', onclick: () => go({ tags: [], when: null }) }, icon('x'), 'Clear filters') : null,
  );
}

/** The full, sortable and filterable grid of one type, with "Load more". */
export async function posterGrid({ type, sort, title, filters = { tags: [], when: null } }) {
  const [first, { genres }, tagList] = await Promise.all([
    api(apiQuery(type, { sort, ...filters })),
    api(`/genres?type=${type}`),
    filters.tags.length ? api('/tags') : Promise.resolve({ tags: [] }),
  ]);
  const allTags = new Map([...genres, ...tagList.tags].map((t) => [t.id, t]));
  let loaded = first.items.length;

  const grid = h('div', { class: 'poster-grid' }, first.items.map((item) => posterCard(item)));
  const more = h('button', { class: 'btn btn--ghost', type: 'button' }, 'Load more');
  more.hidden = loaded >= first.total;
  more.addEventListener('click', () =>
    busy(more, async () => {
      try {
        const next = await api(apiQuery(type, { sort, ...filters }, loaded));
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
    { class: 'select', 'aria-label': 'Sort by', onchange: (e) => navigate(gridUrl(type, { sort: e.target.value, ...filters }), { replace: true, scroll: false }) },
    Object.entries(SORTS).map(([value, label]) => h('option', { value, selected: value === sort }, label)),
  );

  const filtered = filters.tags.length || filters.when;
  return h(
    'section',
    { class: `shelf all-grid type-${type}`, id: 'all' },
    h(
      'div',
      { class: 'section-head' },
      h('h2', {}, h('span', { class: 'spine-dot', 'aria-hidden': 'true' }), title, h('span', { class: 'muted section-count' }, plural(first.total, 'title'))),
      h('label', { class: 'inline-field' }, h('span', { class: 'muted' }, 'Sort'), sortSelect),
    ),
    filterBar({ type, sort, filters, genres, allTags }),
    first.items.length
      ? grid
      : filtered
        ? h('div', { class: 'empty-state glass' }, h('div', { class: 'empty-emoji', 'aria-hidden': 'true' }, '🔎'), h('h2', {}, 'No titles match all of these'), h('p', { class: 'muted' }, 'Remove a filter to see more.'))
        : h('div', { class: 'empty-state glass' }, h('div', { class: 'empty-emoji', 'aria-hidden': 'true' }, '🎞️'), h('h2', {}, 'Nothing here yet'), h('p', { class: 'muted' }, 'Admins can add titles from the Admin area.')),
    h('div', { class: 'load-more' }, more),
  );
}

export function browsePage(type) {
  return async ({ query }) => {
    setTitle(TYPE_PLURAL[type]);
    const sort = SORTS[query.get('sort')] ? query.get('sort') : 'release';
    const filters = readFilters(query);
    let { shelves } = await api(`/shelves/${type}`);
    // A filtered link ("See all" on a shelf) always needs the full grid, even if this page has none.
    const wantsGrid = query.get('sort') || filters.tags.length || filters.when || location.hash === '#all';
    if (wantsGrid && !shelves.some((s) => s.kind === 'all')) shelves = [...shelves, { kind: 'all', title: `All ${TYPE_PLURAL[type].toLowerCase()}`, itemType: type }];
    const sections = await renderShelves(shelves, { page: type, sort, filters });
    // Bring the grid into view (only if it isn't already, so changing a filter doesn't jump).
    if (wantsGrid) {
      setTimeout(() => {
        const top = document.getElementById('all')?.getBoundingClientRect().top;
        if (top !== undefined && (top < 0 || top > innerHeight * 0.6)) document.getElementById('all').scrollIntoView({ block: 'start' });
      }, 50);
    }
    return h(
      'div',
      { class: `browse type-${type}` },
      h('div', { class: 'page-head' }, h('h1', {}, h('span', { class: 'spine-dot', 'aria-hidden': 'true' }), TYPE_PLURAL[type])),
      sections.length ? sections : h('p', { class: 'muted shelf-empty' }, 'Nothing here yet.'),
    );
  };
}
