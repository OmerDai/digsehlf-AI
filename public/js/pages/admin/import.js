// /admin/import — search the online sources and import with one click.
import { api } from '../../api.js';
import { h, icon, replace } from '../../dom.js';
import { setTitle } from '../../router.js';
import { busy, inlineMessage, posterImage, spinner, toast } from '../../ui.js';
import { adminHead } from './common.js';

const TYPES = { movie: 'Movies', show: 'TV Shows', game: 'Video Games' };
const SOURCE = { movie: 'TMDB', show: 'TMDB', game: 'IGDB' };

export async function adminImport({ query }) {
  setTitle('Import');
  let type = TYPES[query.get('type')] ? query.get('type') : 'movie';

  const input = h('input', { class: 'input input--search', type: 'search', name: 'q', placeholder: 'Search by title…', 'aria-label': 'Title to search for', autofocus: true, value: query.get('q') || '' });
  const results = h('div', { class: 'import-results', 'aria-live': 'polite' });
  const message = h('div');
  const submit = h('button', { type: 'submit', class: 'btn btn--accent' }, icon('search'), 'Search');

  const typePills = h(
    'div',
    { class: 'pill-group', role: 'group', 'aria-label': 'What to import' },
    Object.entries(TYPES).map(([value, label]) =>
      h('button', {
        type: 'button',
        class: `pill type-${value}${value === type ? ' is-active' : ''}`,
        'aria-pressed': String(value === type),
        onclick: () => {
          type = value;
          for (const b of typePills.children) {
            const on = b.classList.contains(`type-${value}`);
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', String(on));
          }
          hint.textContent = `Searching ${SOURCE[type]}`;
          if (input.value.trim()) search();
        },
      }, label),
    ),
  );
  const hint = h('span', { class: 'muted' }, `Searching ${SOURCE[type]}`);

  function resultCard(r) {
    const action = h('div', { class: 'import-action' });
    const drawAdded = (itemId, label = 'Already added') =>
      replace(
        action,
        h('span', { class: 'badge badge--added' }, icon('check'), label),
        h('a', { class: 'btn btn--ghost btn--small', href: `/item/${itemId}` }, 'Open'),
        h('a', { class: 'btn btn--ghost btn--small', href: `/admin/items/${itemId}` }, 'Edit'),
      );
    if (r.existingItemId) drawAdded(r.existingItemId);
    else {
      const btn = h('button', { type: 'button', class: 'btn btn--accent btn--small' }, icon('download'), 'Import');
      btn.addEventListener('click', () =>
        busy(btn, async () => {
          btn.lastChild.textContent = 'Importing…';
          try {
            const res = await api('/admin/import', { method: 'POST', body: { type, sourceId: r.sourceId } });
            toast(`Imported ${r.title}${res.episodeCount ? ` with ${res.episodeCount} episodes` : ''}`);
            drawAdded(res.itemId, 'Imported');
          } catch (error) {
            if (error.data?.itemId) drawAdded(error.data.itemId);
            else btn.lastChild.textContent = 'Import';
            toast(error.message, 'error');
          }
        }),
      );
      replace(action, btn);
    }
    return h(
      'article',
      { class: `import-card glass type-${type}` },
      h('div', { class: 'import-poster' }, posterImage(r.posterUrl, r.title)),
      h('div', { class: 'import-text' }, h('h3', {}, r.title), h('p', { class: 'muted' }, r.year || 'Year unknown'), r.overview ? h('p', { class: 'import-overview' }, r.overview) : null, action),
    );
  }

  async function search() {
    const q = input.value.trim();
    if (!q) return inlineMessage(message, 'Type a title to search for.');
    inlineMessage(message, null);
    history.replaceState(null, '', `/admin/import?type=${type}&q=${encodeURIComponent(q)}`);
    replace(results, spinner('Searching…'));
    await busy(submit, async () => {
      try {
        const data = await api(`/admin/source-search?type=${type}&q=${encodeURIComponent(q)}`);
        replace(results, data.results.length ? data.results.map(resultCard) : h('p', { class: 'muted' }, `${SOURCE[type]} found nothing for “${q}”.`));
      } catch (error) {
        replace(results);
        inlineMessage(message, error.message);
      }
    });
  }

  const form = h('form', { class: 'import-form glass' }, typePills, h('div', { class: 'import-search' }, h('label', { class: 'search-field' }, icon('search'), input), submit), h('div', { class: 'import-foot' }, hint, h('span', { class: 'import-links' }, h('a', { href: '/admin/bulk-import' }, 'Import many at once'), h('a', { href: '/admin/new-item' }, 'Not there? Add it manually'))));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    search();
  });
  if (input.value) setTimeout(search);

  return h('div', { class: 'admin-page' }, adminHead('Import a title', 'Details, poster, cast, crew and every episode come in automatically.'), form, message, results);
}
