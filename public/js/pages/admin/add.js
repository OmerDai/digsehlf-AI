// /admin/new-item and /admin/new-person — manual fallbacks, with live previews.
import { api } from '../../api.js';
import { h, icon } from '../../dom.js';
import { navigate, setTitle } from '../../router.js';
import { busy, inlineMessage, toast } from '../../ui.js';
import { adminHead, field, imagePreview, typeSelect } from './common.js';

function existingLink(error, kind) {
  if (error.data?.itemId) return h('a', { href: `/admin/items/${error.data.itemId}` }, ` Open the existing ${kind}`);
  if (error.data?.personId) return h('a', { href: `/person/${error.data.personId}` }, ` Open the existing ${kind}`);
  return null;
}

export async function adminNewItem() {
  setTitle('Add an item');
  const type = typeSelect('movie');
  const poster = h('input', { class: 'input', name: 'posterUrl', type: 'url', placeholder: 'https://…' });
  const preview = imagePreview(poster, { label: 'Poster preview' });
  const studioField = field('Studio', h('input', { class: 'input', name: 'studio', placeholder: 'e.g. Lanternfish Studio' }), 'Games only');
  const syncType = () => (studioField.hidden = type.value !== 'game');
  type.addEventListener('change', syncType);
  syncType();

  const message = h('div', { 'aria-live': 'polite' });
  const submit = h('button', { type: 'submit', class: 'btn btn--accent' }, icon('plus'), 'Add item');
  const form = h(
    'form',
    { class: 'admin-form glass with-preview', novalidate: true },
    h(
      'div',
      { class: 'form-fields' },
      field('Type', type),
      field('Title', h('input', { class: 'input', name: 'title', required: true, maxlength: '300' })),
      h('div', { class: 'field-row' }, field('Release date', h('input', { class: 'input', name: 'releaseDate', type: 'date' })), field('Runtime (minutes)', h('input', { class: 'input', name: 'runtimeMinutes', type: 'number', min: '0' }), 'Games: time to beat')),
      field('Description', h('textarea', { class: 'input textarea', name: 'description', rows: '5', maxlength: '5000' })),
      field('Poster URL', poster),
      studioField,
      message,
      h('div', { class: 'form-actions' }, h('a', { class: 'btn btn--ghost', href: '/admin' }, 'Cancel'), submit),
    ),
    h('div', { class: 'preview-col' }, preview.el),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    busy(submit, async () => {
      try {
        const { itemId } = await api('/admin/items', {
          method: 'POST',
          body: {
            type: f.get('type'),
            title: f.get('title'),
            releaseDate: f.get('releaseDate') || null,
            runtimeMinutes: f.get('runtimeMinutes') || null,
            description: f.get('description'),
            posterUrl: f.get('posterUrl') || null,
            studio: f.get('studio') || null,
          },
        });
        toast('Item added. Now add its cast and crew.');
        navigate(`/admin/items/${itemId}`);
      } catch (error) {
        inlineMessage(message, [error.message, existingLink(error, 'item')]);
      }
    });
  });
  return h('div', { class: 'admin-page' }, adminHead('Add an item manually', "Only for titles TMDB and IGDB don't have — try Import first."), form);
}

export async function adminNewPerson() {
  setTitle('Add a person');
  const photo = h('input', { class: 'input', name: 'photoUrl', type: 'url', placeholder: 'https://…' });
  const preview = imagePreview(photo, { round: true, label: 'Photo preview' });
  const message = h('div', { 'aria-live': 'polite' });
  const submit = h('button', { type: 'submit', class: 'btn btn--accent' }, icon('plus'), 'Add person');
  const form = h(
    'form',
    { class: 'admin-form glass with-preview', novalidate: true },
    h(
      'div',
      { class: 'form-fields' },
      field('Name', h('input', { class: 'input', name: 'name', required: true, maxlength: '200' })),
      h('div', { class: 'field-row' }, field('Birthday', h('input', { class: 'input', name: 'birthday', type: 'date' })), field('Nationality', h('input', { class: 'input', name: 'country', maxlength: '100', placeholder: 'e.g. American' }))),
      field('Photo URL', photo),
      message,
      h('div', { class: 'form-actions' }, h('a', { class: 'btn btn--ghost', href: '/admin' }, 'Cancel'), submit),
    ),
    h('div', { class: 'preview-col' }, preview.el),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    busy(submit, async () => {
      try {
        const { personId } = await api('/admin/people', {
          method: 'POST',
          body: { name: f.get('name'), birthday: f.get('birthday') || null, country: f.get('country') || null, photoUrl: f.get('photoUrl') || null },
        });
        inlineMessage(message, ['Person added. ', h('a', { href: `/person/${personId}` }, 'View their page')], 'success');
        toast(`${f.get('name')} added`);
        form.reset();
        preview.draw();
      } catch (error) {
        inlineMessage(message, [error.message, existingLink(error, 'person')]);
      }
    });
  });
  return h('div', { class: 'admin-page' }, adminHead('Add a person', 'Then credit them from any item editor.'), form);
}
