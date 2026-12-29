// /admin/history — who imported, bulk-imported or refreshed what, and when.
import { api } from '../../api.js';
import { h, icon } from '../../dom.js';
import { TYPE_LABEL, TYPE_PLURAL, plural } from '../../format.js';
import { setTitle } from '../../router.js';
import { busy, toast } from '../../ui.js';
import { adminHead } from './common.js';

const ACTIONS = {
  import: ['Imported', 'download'],
  bulk: ['Bulk import', 'list'],
  refresh: ['Refreshed', 'refresh'],
  auto_refresh: ['Automatic update', 'clock'],
  manual: ['Added by hand', 'plus'],
  member_import: ['Member import', 'users'],
};
const FILTERS = { all: 'Everything', import: 'Imports', bulk: 'Bulk imports', refresh: 'Refreshes', auto_refresh: 'Automatic updates', manual: 'Added by hand', member_import: 'Member imports' };

function describe(e) {
  const d = e.details || {};
  switch (e.action) {
    case 'bulk':
      return `“${d.listLabel}” ${TYPE_PLURAL[e.itemType]?.toLowerCase() ?? ''} · asked for ${d.requested}, found ${d.found ?? 0} · ${d.imported ?? 0} added, ${d.skipped ?? 0} already here${d.failed ? `, ${d.failed} failed` : ''}${d.status && d.status !== 'done' ? ` · ${d.status}` : ''}`;
    case 'refresh':
      return `${d.episodesAdded ? `${plural(d.episodesAdded, 'new episode')} · ` : ''}${plural(d.castCount ?? 0, 'cast member')}, ${plural(d.crewCount ?? 0, 'crew credit')}`;
    case 'auto_refresh':
      return `Checked ${plural(d.checked ?? 0, 'title')}, refreshed ${d.refreshed ?? 0} · ${plural(d.newEpisodes ?? 0, 'new episode')}${d.manual ? ' (started by hand)' : ''}`;
    case 'member_import':
      return `${plural(d.watched ?? 0, 'title')} finished, ${d.ratings ?? 0} rated · ${plural(d.added ?? 0, 'title')} new to the catalog${d.failed ? ` · ${d.failed} failed` : ''}`;
    case 'import':
      return `From ${String(d.source || '').toUpperCase()} #${d.sourceId}`;
    default:
      return '';
  }
}

function row(e) {
  const [label, iconName] = ACTIONS[e.action] ?? [e.action, 'history'];
  const title =
    e.action === 'bulk' || e.action === 'auto_refresh' || e.action === 'member_import'
      ? h('b', {}, e.action === 'auto_refresh' ? 'Ongoing shows & upcoming titles' : e.title)
      : e.itemId
        ? h('a', { href: `/item/${e.itemId}` }, e.title)
        : h('b', {}, e.title ?? 'A removed title', h('span', { class: 'muted' }, ' (removed)'));
  return h(
    'li',
    { class: `history-row glass action-${e.action}${e.itemType ? ` type-${e.itemType}` : ''}` },
    h('span', { class: 'history-icon', 'aria-hidden': 'true' }, icon(iconName)),
    h(
      'div',
      { class: 'history-text' },
      h('div', {}, h('span', { class: 'history-action' }, label), e.itemType && e.action !== 'bulk' ? h('span', { class: 'muted' }, ` · ${TYPE_LABEL[e.itemType]}`) : null, ' — ', title),
      h('div', { class: 'muted history-details' }, describe(e)),
    ),
    h('div', { class: 'history-who' }, h('b', {}, e.admin ? e.admin.username : 'DigShelf (automatic)'), h('span', { class: 'muted' }, new Date(e.createdAt).toLocaleString())),
  );
}

export async function adminHistory({ query }) {
  setTitle('Import history');
  const action = FILTERS[query.get('action')] && query.get('action') !== 'all' ? query.get('action') : null;
  const filter = action ? `&action=${action}` : '';
  const first = await api(`/admin/import-log?limit=50${filter}`);
  let loaded = first.entries.length;
  const list = h('ol', { class: 'history-list' }, first.entries.map(row));
  const more = h('button', { type: 'button', class: 'btn btn--ghost' }, 'Load more');
  more.hidden = loaded >= first.total;
  more.addEventListener('click', () =>
    busy(more, async () => {
      try {
        const next = await api(`/admin/import-log?limit=50&offset=${loaded}${filter}`);
        list.append(...next.entries.map(row));
        loaded += next.entries.length;
        more.hidden = loaded >= next.total || !next.entries.length;
      } catch (error) {
        toast(error.message, 'error');
      }
    }),
  );
  return h(
    'div',
    { class: 'admin-page' },
    adminHead('Import history', `${plural(first.total, 'entry', 'entries')}. Newest first.`),
    h(
      'div',
      { class: 'pill-group history-filter' },
      Object.entries(FILTERS).map(([id, label]) => h('a', { class: `pill${(action ?? 'all') === id ? ' is-active' : ''}`, href: id === 'all' ? '/admin/history' : `/admin/history?action=${id}` }, label)),
    ),
    first.entries.length ? list : h('p', { class: 'muted shelf-empty' }, 'Nothing yet.'),
    h('div', { class: 'load-more' }, more),
  );
}
