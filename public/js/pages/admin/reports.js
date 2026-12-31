// /admin/reports — reviews members reported. Remove the review (its author gets a
// message with the reason) or dismiss the reports if it's fine.
import { api } from '../../api.js';
import { adminRemoveDialog, timeAgo } from '../../components/reviews.js';
import { h, icon, replace } from '../../dom.js';
import { TYPE_LABEL } from '../../format.js';
import { setTitle } from '../../router.js';
import { busy, toast } from '../../ui.js';
import { adminHead } from './common.js';

export async function adminReports() {
  setTitle('Reported reviews');
  const list = h('div', { class: 'report-list' });
  const draw = (reports) =>
    replace(
      list,
      reports.length
        ? reports.map((r) => {
            const dismiss = h('button', { type: 'button', class: 'btn btn--ghost btn--small' }, icon('check'), 'It’s fine — dismiss');
            dismiss.addEventListener('click', () =>
              busy(dismiss, async () => {
                try {
                  draw((await api(`/admin/reports/${r.reviewId}/dismiss`, { method: 'POST' })).reports);
                  toast('Report dismissed');
                } catch (error) {
                  toast(error.message, 'error');
                }
              }),
            );
            const remove = h('button', { type: 'button', class: 'btn btn--danger btn--small', onclick: () => adminRemoveDialog({ ...r, user: r.author }, load) }, icon('trash'), 'Remove review');
            return h(
              'article',
              { class: 'report glass' },
              h(
                'header',
                { class: 'report-head' },
                h('span', { class: 'report-count' }, icon('flag'), `${r.reports.length} report${r.reports.length === 1 ? '' : 's'}`),
                h('span', {}, h('a', { href: `/u/${encodeURIComponent(r.author.username)}` }, r.author.username), ' on ', h('a', { href: `/item/${r.item.id}#reviews` }, r.item.title), h('span', { class: 'muted' }, ` · ${TYPE_LABEL[r.item.type]} · ${timeAgo(r.createdAt)}`)),
              ),
              h('blockquote', { class: 'report-body' }, r.body),
              h(
                'ul',
                { class: 'report-reasons' },
                r.reports.map((x) => h('li', {}, h('b', {}, x.reasonLabel), x.note ? ` — “${x.note}”` : '', h('span', { class: 'muted' }, ` · ${x.by}, ${timeAgo(x.at)}`))),
              ),
              h('div', { class: 'form-actions' }, dismiss, remove),
            );
          })
        : h('p', { class: 'muted shelf-empty' }, 'No reported reviews. 🎉'),
    );
  const load = async () => draw((await api('/admin/reports')).reports);
  await load();
  return h('div', { class: 'admin-page' }, adminHead('Reported reviews', 'Most-reported first. Removing a review sends its author a message with your reason. Admins can also remove any review straight from a title page.'), list);
}
