// /admin/franchises and /admin/franchises/:id — create franchises, nest them
// (MCU inside Marvel), give them a look (tagline, background picture), put
// their titles in watch order and manage their lists. A new franchise opens
// with a choice: fill it from a TMDB collection, draft it with AI, or by hand.
import { api } from '../../api.js';
import { h, icon, replace } from '../../dom.js';
import { TYPE_LABEL, plural, year } from '../../format.js';
import { navigate, setTitle } from '../../router.js';
import { busy, confirmDialog, inlineMessage, posterImage, toast } from '../../ui.js';
import { adminHead, field, imagePreview } from './common.js';
import { fillSection, listsSection } from './franchise-tools.js';

function parentSelect(franchises, value, excludeId) {
  return h(
    'select',
    { class: 'select', name: 'parentId' },
    h('option', { value: '' }, 'None (top level)'),
    franchises.filter((f) => f.id !== excludeId).map((f) => h('option', { value: String(f.id), selected: f.id === value }, f.name)),
  );
}

export async function adminFranchises() {
  setTitle('Franchises');
  const { franchises } = await api('/franchises');
  const name = h('input', { class: 'input', maxlength: '120', placeholder: 'e.g. Marvel Cinematic Universe' });
  const description = h('textarea', { class: 'input textarea', rows: '2', maxlength: '2000' });
  const parent = parentSelect(franchises, null);
  const message = h('div', { class: 'form-message' });
  const create = h('button', { type: 'submit', class: 'btn btn--accent' }, icon('plus'), 'Create franchise');
  const byId = new Map(franchises.map((f) => [f.id, f]));
  const path = (f) => {
    const names = [f.name];
    for (let p = byId.get(f.parentId), i = 0; p && i < 10; p = byId.get(p.parentId), i++) names.unshift(p.name);
    return names.join(' › ');
  };
  return h(
    'div',
    { class: 'admin-page' },
    adminHead('Franchises', 'A franchise page shows its own titles in watch order, then the titles of the franchises inside it. Members see a franchise once it has enough titles (3 by default); until then only admins do (marked “Not public yet”).'),
    h(
      'form',
      {
        class: 'glass editor-section form-fields',
        onsubmit: (e) => {
          e.preventDefault();
          busy(create, async () => {
            try {
              const r = await api('/admin/franchises', { method: 'POST', body: { name: name.value, description: description.value, parentId: parent.value || null } });
              toast('Franchise created');
              navigate(`/admin/franchises/${r.franchiseId}?new=1`);
            } catch (error) {
              inlineMessage(message, error.message);
            }
          });
        },
      },
      h('h2', {}, 'New franchise'),
      h('div', { class: 'field-row' }, field('Name', name), field('Part of', parent, 'e.g. the MCU is part of Marvel')),
      field('Description (optional)', description),
      message,
      h('div', { class: 'form-actions' }, create),
    ),
    franchises.length
      ? h(
          'ul',
          { class: 'user-list' },
          franchises
            .slice()
            .sort((a, b) => path(a).localeCompare(path(b)))
            .map((f) =>
              h(
                'li',
                { class: 'user-row glass' },
                h('span', { class: 'search-icon' }, icon('layers')),
                h('a', { class: 'user-row-name', href: `/admin/franchises/${f.id}` }, path(f)),
                h('span', { class: 'muted' }, plural(f.itemCount, 'title')), f.isPublic === false ? h('span', { class: 'tag-hidden' }, 'Not public yet') : null,
                h('a', { class: 'btn btn--ghost btn--small', href: `/franchise/${f.id}` }, 'View'),
              ),
            ),
        )
      : h('p', { class: 'muted shelf-empty' }, 'No franchises yet.'),
  );
}

export async function adminFranchiseEditor({ params, query }) {
  const [data, all] = await Promise.all([api(`/franchises/${encodeURIComponent(params.id)}`), api('/franchises')]);
  const { franchise } = data;
  setTitle(`Edit ${franchise.name}`);
  // The franchise's *own* titles, in watch order (titles from child franchises are managed there).
  let own = data.items.filter((i) => !i.viaFranchise);
  const viaChildren = data.items.filter((i) => i.viaFranchise);

  // Details form
  const name = h('input', { class: 'input', maxlength: '120', value: franchise.name });
  const description = h('textarea', { class: 'input textarea', rows: '3', maxlength: '2000' }, franchise.description);
  const tagline = h('input', { class: 'input', maxlength: '160', value: franchise.tagline, placeholder: 'One short line under the name' });
  const backdrop = h('input', { class: 'input', type: 'url', maxlength: '1000', value: franchise.backdropUrl || '', placeholder: 'https://… (a wide picture; shown blurred behind the title)' });
  const backdropPreview = imagePreview(backdrop, { label: 'Background preview' });
  const parent = parentSelect(all.franchises, franchise.parentId, franchise.id);
  const detailsMsg = h('div', { class: 'form-message' });
  const saveDetails = h('button', { type: 'submit', class: 'btn btn--accent' }, 'Save details');

  // Titles
  const listEl = h('ol', { class: 'franchise-edit-list' });
  const orderMsg = h('div', { class: 'form-message' });
  const saveOrder = h('button', { type: 'button', class: 'btn btn--accent' }, 'Save titles & order');
  const orderStatus = h('span', { class: 'muted' });
  const changed = () => (orderStatus.textContent = 'Unsaved changes');

  function drawList() {
    replace(
      listEl,
      own.length
        ? own.map((item, i) =>
            h(
              'li',
              { class: `franchise-edit-row glass type-${item.type}` },
              h('span', { class: 'shelf-edit-pos' }, String(i + 1)),
              h('span', { class: 'mini-poster' }, posterImage(item.posterUrl, item.title)),
              h('span', { class: 'franchise-edit-text' }, h('b', {}, item.title), h('span', { class: 'muted' }, `${year(item.releaseDate) || 'TBA'} · ${TYPE_LABEL[item.type]}`)),
              h(
                'span',
                { class: 'shelf-edit-actions' },
                h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Move ${item.title} earlier`, disabled: i === 0, onclick: () => (([own[i - 1], own[i]] = [own[i], own[i - 1]]), changed(), drawList()) }, icon('up')),
                h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Move ${item.title} later`, disabled: i === own.length - 1, onclick: () => (([own[i + 1], own[i]] = [own[i], own[i + 1]]), changed(), drawList()) }, icon('down')),
                h('button', { type: 'button', class: 'icon-btn icon-btn--danger', 'aria-label': `Remove ${item.title}`, onclick: () => ((own = own.filter((x) => x !== item)), changed(), drawList()) }, icon('x')),
              ),
            ),
          )
        : h('li', { class: 'muted shelf-empty' }, 'No titles yet — search below to add some.'),
    );
  }

  // Adding titles: search the catalog
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search the catalog to add a title…', 'aria-label': 'Search titles to add' });
  const results = h('div', { class: 'franchise-search-results' });
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = search.value.trim();
      if (!q) return replace(results);
      try {
        const { items } = await api(`/admin/items?q=${encodeURIComponent(q)}`);
        replace(
          results,
          items.slice(0, 8).map((item) => {
            const added = own.some((x) => x.id === item.id);
            return h(
              'button',
              {
                type: 'button',
                class: `franchise-result type-${item.type}`,
                disabled: added,
                onclick: () => {
                  own.push(item);
                  changed();
                  drawList();
                  search.value = '';
                  replace(results);
                  search.focus();
                },
              },
              h('span', { class: 'mini-poster' }, posterImage(item.posterUrl, item.title)),
              h('span', { class: 'franchise-edit-text' }, h('b', {}, item.title), h('span', { class: 'muted' }, `${year(item.releaseDate) || 'TBA'} · ${TYPE_LABEL[item.type]}`)),
              added ? h('span', { class: 'muted' }, 'Added') : icon('plus'),
            );
          }),
          items.length ? null : h('p', { class: 'muted' }, 'No titles found.'),
        );
      } catch (error) {
        toast(error.message, 'error');
      }
    }, 220);
  });

  saveOrder.addEventListener('click', () =>
    busy(saveOrder, async () => {
      try {
        await api(`/admin/franchises/${franchise.id}/items`, { method: 'PUT', body: { itemIds: own.map((i) => i.id) } });
        orderStatus.textContent = 'Saved';
        orderMsg.replaceChildren();
        toast('Titles saved');
      } catch (error) {
        inlineMessage(orderMsg, error.message);
      }
    }),
  );

  const remove = h('button', { type: 'button', class: 'btn btn--ghost btn--danger-text' }, icon('trash'), 'Delete franchise');
  remove.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: `Delete ${franchise.name}?`,
      message: 'The titles stay in DigShelf; only the grouping is removed. Franchises inside it move to the top level.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/admin/franchises/${franchise.id}`, { method: 'DELETE' });
      toast('Franchise deleted');
      navigate('/admin/franchises');
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  drawList();
  const fresh = query?.get('new') === '1' && !own.length;
  const fill = await fillSection(data, { fresh });
  return h(
    'div',
    { class: 'admin-page' },
    adminHead(franchise.name, data.ancestors.length ? `Part of ${data.ancestors.map((a) => a.name).join(' › ')}` : 'Top-level franchise', { href: '/admin/franchises', label: 'Franchises' }),
    fresh ? fill : null,
    h(
      'form',
      {
        class: 'glass editor-section form-fields',
        onsubmit: (e) => {
          e.preventDefault();
          busy(saveDetails, async () => {
            try {
              await api(`/admin/franchises/${franchise.id}`, {
                method: 'PATCH',
                body: { name: name.value, description: description.value, tagline: tagline.value, backdropUrl: backdrop.value.trim() || null, parentId: parent.value || null },
              });
              toast('Saved');
              detailsMsg.replaceChildren();
            } catch (error) {
              inlineMessage(detailsMsg, error.message);
            }
          });
        },
      },
      h('div', { class: 'field-row' }, field('Name', name), field('Part of', parent)),
      field('Tagline', tagline),
      field('Description', description),
      h('div', { class: 'backdrop-field' }, field('Background picture', backdrop, 'Leave empty to use a blurred collage of the posters.'), backdropPreview.el),
      detailsMsg,
      h('div', { class: 'form-actions form-actions--split' }, remove, h('div', { class: 'form-actions' }, h('a', { class: 'btn btn--ghost', href: `/franchise/${franchise.id}` }, 'View page'), saveDetails)),
    ),
    h(
      'section',
      { class: 'glass editor-section' },
      h('h2', {}, 'Titles in watch order'),
      listEl,
      h('div', { class: 'franchise-add' }, h('label', { class: 'search-field' }, icon('search'), search), results),
      orderMsg,
      h('div', { class: 'form-actions' }, orderStatus, saveOrder),
      viaChildren.length
        ? h(
            'p',
            { class: 'muted' },
            `Also shown on this page: ${plural(viaChildren.length, 'title')} from `,
            data.children.map((c, i) => [i ? ', ' : '', h('a', { href: `/admin/franchises/${c.id}` }, c.name)]),
            '.',
          )
        : null,
    ),
    listsSection(data),
    fresh ? null : fill,
  );
}
