// /admin/log — every admin action that changed members or the catalog, newest first.
import { api } from '../../api.js';
import { h } from '../../dom.js';
import { setTitle } from '../../router.js';
import { busy, toast } from '../../ui.js';
import { adminHead } from './common.js';

const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function target(e) {
  if (!e.target) return '—';
  const label = e.target.label || `#${e.target.id}`;
  if (e.target.type === 'user' && !['user_delete'].includes(e.action)) return h('a', { href: `/u/${encodeURIComponent(label)}` }, label);
  if (e.target.type === 'item' && e.action !== 'item_delete') return h('a', { href: `/admin/items/${e.target.id}` }, label);
  return label;
}

function detail(e) {
  const d = e.details || {};
  if (e.action === 'user_role') return `${d.from} → ${d.to}`;
  if (d.reason) return `“${d.reason}”`;
  if (e.action === 'item_edit' && d.fields) return d.fields.join(', ').replaceAll('_', ' ');
  if (e.action === 'item_delete' && d.members) return `${d.members} members had it`;
  return '';
}

export async function adminLog() {
  setTitle('Admin log');
  const body = h('tbody');
  const more = h('button', { type: 'button', class: 'btn btn--ghost', hidden: true }, 'Show older');
  let offset = 0;

  async function load() {
    const data = await api(`/admin/log?limit=100&offset=${offset}`);
    for (const e of data.entries) {
      body.append(h('tr', {}, h('td', { class: 'when' }, when(e.at)), h('td', {}, e.admin), h('td', {}, e.label), h('td', {}, target(e)), h('td', { class: 'detail' }, detail(e))));
    }
    offset += data.entries.length;
    more.hidden = offset >= data.total;
    if (!data.total) body.append(h('tr', {}, h('td', { colspan: '5', class: 'muted' }, 'Nothing yet.')));
  }
  more.addEventListener('click', () => busy(more, () => load().catch((e) => toast(e.message, 'error'))));
  await load();

  return h(
    'div',
    {},
    adminHead('Admin log', 'Who changed roles, suspended or deleted members, removed reviews, or hid, edited and deleted titles — and when. Entries can’t be edited or removed.'),
    h(
      'div',
      { class: 'table-wrap glass' },
      h('table', { class: 'data-table admin-log-table' }, h('thead', {}, h('tr', {}, ['When', 'Admin', 'What', 'Who / which', 'Details'].map((t) => h('th', {}, t)))), body),
    ),
    h('div', { class: 'form-actions' }, more),
  );
}
