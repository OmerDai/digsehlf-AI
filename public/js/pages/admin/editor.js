// /admin/items/:id — the item editor: details, refresh from source, cast, crew, episodes.
// Every save returns the item's fresh details from the server, and the editor redraws from that.
import { api } from '../../api.js';
import { h, icon, replace } from '../../dom.js';
import { TYPE_LABEL, formatDate, isFuture } from '../../format.js';
import { navigate, setTitle } from '../../router.js';
import { busy, confirmDialog, inlineMessage, personPhoto, toast } from '../../ui.js';
import { adminHead, field, imagePreview } from './common.js';

const SOURCE_NAME = { tmdb: 'TMDB', igdb: 'IGDB' };
const hoursText = (min) => (min >= 120 ? `≈ ${Math.round(min / 6) / 10} hours. ` : '');

export async function adminEditor({ params, query }) {
  const [initial, overview] = await Promise.all([api(`/items/${encodeURIComponent(params.id)}`), api('/admin/overview')]);
  let detail = initial;
  const item = () => detail.item;
  setTitle(`Edit ${item().title}`);

  const detailsEl = h('section', { class: 'glass editor-section' });
  const castEl = h('section', { class: 'glass editor-section' });
  const crewEl = h('section', { class: 'glass editor-section' });
  const episodesEl = item().type === 'show' ? h('section', { class: 'glass editor-section' }) : null;

  // A length changed here is kept on refresh; this offers the way back to the source's value.
  function lengthHelp(it) {
    if (it.source === 'manual') return null;
    if (!it.runtimeLocked) return `${hoursText(it.runtimeMinutes)}Changing it keeps your number, even when the title is refreshed.`;
    const unlock = h('button', { type: 'button', class: 'link-btn' }, `Use ${SOURCE_NAME[it.source]}'s length again`);
    unlock.addEventListener('click', () =>
      busy(unlock, async () => {
        try {
          apply(await api(`/admin/items/${it.id}`, { method: 'PATCH', body: { runtimeLocked: false } }));
          toast(`The next refresh takes the length from ${SOURCE_NAME[it.source]}`);
        } catch (error) {
          toast(error.message, 'error');
        }
      }),
    );
    return h('span', {}, `${hoursText(it.runtimeMinutes)}Fixed by hand, so refreshes keep it. `, unlock);
  }

  function apply(fresh) {
    detail = { ...detail, ...fresh };
    drawDetails();
    drawCredits('cast');
    drawCredits('crew');
    if (episodesEl) drawEpisodes();
  }

  // ── Details ──
  function drawDetails() {
    const it = item();
    const poster = h('input', { class: 'input', name: 'posterUrl', type: 'url', value: it.posterUrl || '', placeholder: 'https://…' });
    const preview = imagePreview(poster, { label: 'No poster' });
    const message = h('div', { 'aria-live': 'polite' });
    const save = h('button', { type: 'submit', class: 'btn btn--accent' }, 'Save changes');
    const cancel = h('button', { type: 'button', class: 'btn btn--ghost' }, 'Cancel');

    const form = h(
      'form',
      { class: 'with-preview', novalidate: true },
      h(
        'div',
        { class: 'form-fields' },
        field('Title', h('input', { class: 'input', name: 'title', value: it.title, maxlength: '300' })),
        h(
          'div',
          { class: 'field-row' },
          field('Release date', h('input', { class: 'input', name: 'releaseDate', type: 'date', value: it.releaseDate || '' })),
          field(it.type === 'game' ? 'Time to beat (minutes)' : it.type === 'show' ? 'Typical episode length (minutes)' : 'Runtime (minutes)', h('input', { class: 'input', name: 'runtimeMinutes', type: 'number', min: '0', value: it.runtimeMinutes ?? '' }), lengthHelp(it)),
        ),
        field('Description', h('textarea', { class: 'input textarea', name: 'description', rows: '5', maxlength: '5000' }, it.description || '')),
        field('Poster URL', poster),
        it.type === 'game' ? field('Studio', h('input', { class: 'input', name: 'studio', value: it.studio || '' })) : null,
        message,
        h('div', { class: 'form-actions' }, cancel, save),
      ),
      h('div', { class: 'preview-col' }, preview.el),
    );

    // Only send fields that actually changed.
    const original = {
      title: it.title,
      releaseDate: it.releaseDate || '',
      runtimeMinutes: it.runtimeMinutes === null ? '' : String(it.runtimeMinutes),
      description: it.description || '',
      posterUrl: it.posterUrl || '',
      ...(it.type === 'game' ? { studio: it.studio || '' } : {}),
    };
    const changes = () => {
      const f = new FormData(form);
      const changed = {};
      for (const key of Object.keys(original)) {
        const value = String(f.get(key) ?? '').trim();
        if (value !== original[key].trim()) changed[key] = value === '' ? null : value;
      }
      return changed;
    };

    cancel.addEventListener('click', () => {
      drawDetails();
      toast('Changes discarded', 'info');
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const changed = changes();
      if (!Object.keys(changed).length) return inlineMessage(message, 'No changes to save.', 'info');
      if ('title' in changed && !changed.title) return inlineMessage(message, 'Title is required.');
      busy(save, async () => {
        try {
          const fresh = await api(`/admin/items/${it.id}`, { method: 'PATCH', body: changed });
          apply(fresh);
          setTitle(`Edit ${item().title}`);
          toast('Details saved');
        } catch (error) {
          inlineMessage(message, error.message);
        }
      });
    });

    // Refresh from source
    let refreshBlock = h('p', { class: 'muted' }, 'Added by hand, so there is no source to refresh from.');
    if (it.source !== 'manual') {
      const refreshMsg = h('div', { 'aria-live': 'polite' });
      const refresh = h('button', { type: 'button', class: 'btn btn--ghost btn--small' }, icon('refresh'), `Refresh from ${SOURCE_NAME[it.source]}`);
      refresh.addEventListener('click', () =>
        busy(refresh, async () => {
          try {
            const r = await api(`/admin/items/${it.id}/refresh`, { method: 'POST' });
            apply(r.detail);
            const parts = [`Updated from ${SOURCE_NAME[it.source]}`];
            if (it.type === 'show') parts.push(r.episodesAdded ? `${r.episodesAdded} new episode${r.episodesAdded === 1 ? '' : 's'}` : 'no new episodes');
            toast(parts.join(' · '));
          } catch (error) {
            inlineMessage(refreshMsg, error.message);
          }
        }),
      );
      refreshBlock = h(
        'div',
        { class: 'refresh-block' },
        h('div', {}, h('p', {}, `Imported from ${SOURCE_NAME[it.source]}`, it.lastRefreshedAt ? h('span', { class: 'muted' }, ` · last refreshed ${new Date(it.lastRefreshedAt).toLocaleString()}`) : null), h('p', { class: 'muted small' }, "Pulls new episodes, dates and cast changes. Nobody's progress, likes, ratings or watchlists are touched. Your edits to details may be replaced by the source's.")),
        refresh,
        refreshMsg,
      );
    }

    replace(detailsEl, h('div', { class: 'section-head' }, h('h2', {}, 'Details'), h('a', { class: 'btn btn--ghost btn--small', href: `/item/${it.id}` }, 'View page', icon('arrow'))), refreshBlock, form);
  }

  // ── Cast & crew ──
  function drawCredits(kind) {
    const el = kind === 'cast' ? castEl : crewEl;
    const list = detail[kind];
    const message = h('div', { 'aria-live': 'polite' });

    const rows = list.map((c) => {
      const remove = h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove ${c.name}`, title: 'Remove' }, icon('trash'));
      remove.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: `Remove ${c.name}?`, message: `${c.name} will be removed from the ${kind} of ${item().title}.`, confirmLabel: 'Remove', danger: true });
        if (!ok) return;
        busy(remove, async () => {
          try {
            apply(await api(`/admin/credits/${c.creditId}`, { method: 'DELETE' }));
            toast(`${c.name} removed`);
          } catch (error) {
            toast(error.message, 'error');
          }
        });
      });
      return h(
        'li',
        { class: 'credit-row' },
        personPhoto(c.photoUrl, c.name, { className: 'credit-photo' }),
        h('div', { class: 'credit-text' }, h('a', { href: `/person/${c.personId}` }, c.name), h('span', { class: 'muted' }, (kind === 'cast' ? c.character : c.role) || '—')),
        c.source === 'manual' ? h('span', { class: 'badge' }, 'Manual') : null,
        remove,
      );
    });

    // Add someone: search people already in DigShelf.
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Search people…', 'aria-label': `Search people to add to the ${kind}`, autocomplete: 'off' });
    const suggestions = h('ul', { class: 'suggestions', role: 'listbox' });
    let picked = null;
    const pickedEl = h('div', { class: 'picked' });
    const extra =
      kind === 'cast'
        ? h('input', { class: 'input', placeholder: 'Character name', 'aria-label': 'Character name', maxlength: '300' })
        : h('select', { class: 'select', 'aria-label': 'Role' }, overview.crewRoles.map((r) => h('option', { value: r, selected: r === (item().type === 'game' ? 'Game Director' : item().type === 'show' ? 'Creator' : 'Director') }, r)));
    const add = h('button', { type: 'button', class: 'btn btn--accent btn--small', disabled: true }, icon('plus'), 'Add');

    const pick = (p) => {
      picked = p;
      replace(suggestions);
      search.value = '';
      replace(pickedEl, personPhoto(p.photoUrl, p.name, { className: 'credit-photo' }), h('b', {}, p.name), h('button', { type: 'button', class: 'icon-btn icon-btn--small', 'aria-label': 'Clear choice', onclick: () => ((picked = null), replace(pickedEl), (add.disabled = true), search.focus()) }, icon('x')));
      add.disabled = false;
      extra.focus();
    };

    let timer;
    search.addEventListener('input', () => {
      clearTimeout(timer);
      const q = search.value.trim();
      if (!q) return replace(suggestions);
      timer = setTimeout(async () => {
        try {
          const { people } = await api(`/admin/people?q=${encodeURIComponent(q)}`);
          replace(
            suggestions,
            people.length
              ? people.map((p) => h('li', {}, h('button', { type: 'button', class: 'suggestion', onclick: () => pick(p) }, personPhoto(p.photoUrl, p.name, { className: 'credit-photo' }), h('span', {}, p.name, h('span', { class: 'muted' }, [p.birthday ? ` · b. ${p.birthday.slice(0, 4)}` : '', p.country ? ` · ${p.country}` : ''].join(''))))))
              : h('li', { class: 'muted suggestion-empty' }, 'No one by that name. ', h('a', { href: '/admin/new-person' }, 'Add a person')),
          );
        } catch (error) {
          inlineMessage(message, error.message);
        }
      }, 200);
    });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') replace(suggestions);
    });

    add.addEventListener('click', () =>
      busy(add, async () => {
        try {
          const body = { kind, personId: picked.id, ...(kind === 'cast' ? { character: extra.value } : { role: extra.value }) };
          apply(await api(`/admin/items/${item().id}/credits`, { method: 'POST', body }));
          toast(`${picked.name} added to the ${kind}`);
        } catch (error) {
          inlineMessage(message, error.message);
          add.disabled = !picked;
        }
      }),
    );

    replace(
      el,
      h('div', { class: 'section-head' }, h('h2', {}, kind === 'cast' ? 'Cast' : 'Crew'), h('span', { class: 'muted' }, `${list.length} ${list.length === 1 ? 'person' : 'people'}`)),
      list.length ? h('ul', { class: 'credit-list' }, rows) : h('p', { class: 'muted' }, `No ${kind} yet.`),
      h('div', { class: 'credit-add' }, h('div', { class: 'credit-search' }, search, suggestions), pickedEl, extra, add),
      message,
    );
  }

  // ── Episodes (shows) ──
  let season = null;
  function drawEpisodes() {
    const episodes = detail.episodes;
    const seasons = [...new Set(episodes.map((e) => e.season))];
    if (season === null || !seasons.includes(season)) season = seasons[0] ?? 1;
    const message = h('div', { 'aria-live': 'polite' });

    const bubbles = h(
      'div',
      { class: 'season-bubbles' },
      seasons.map((n) => h('button', { type: 'button', class: `season-bubble${n === season ? ' is-active' : ''}`, 'aria-pressed': String(n === season), onclick: () => ((season = n), drawEpisodes()) }, `Season ${n}`)),
    );

    const rows = episodes
      .filter((e) => e.season === season)
      .map((e) => {
        const title = h('input', { class: 'input input--small', value: e.title, 'aria-label': `Title of S${e.season} E${e.episode}` });
        const runtime = h('input', { class: 'input input--small', type: 'number', min: '0', value: e.runtimeMinutes ?? '', 'aria-label': 'Length in minutes' });
        const air = h('input', { class: 'input input--small', type: 'date', value: e.airDate || '', 'aria-label': 'Air date' });
        const save = h('button', { type: 'button', class: 'btn btn--ghost btn--small' }, 'Save');
        save.addEventListener('click', () => {
          if (title.value === e.title && String(runtime.value) === String(e.runtimeMinutes ?? '') && air.value === (e.airDate || '')) {
            return inlineMessage(message, `No changes to save for E${e.episode}.`, 'info');
          }
          busy(save, async () => {
            try {
              apply(await api(`/admin/episodes/${e.id}`, { method: 'PATCH', body: { title: title.value, runtimeMinutes: runtime.value || null, airDate: air.value || null } }));
              toast(`S${e.season} E${e.episode} saved`);
            } catch (error) {
              inlineMessage(message, error.message);
            }
          });
        });
        return h('tr', { class: isFuture(e.airDate) ? 'is-upcoming' : '' }, h('td', { class: 'ep-num' }, `E${e.episode}`), h('td', {}, title), h('td', {}, runtime), h('td', {}, air), h('td', {}, save));
      });

    // Add an episode
    const newSeason = h('input', { class: 'input input--small', type: 'number', min: '1', value: season, 'aria-label': 'Season' });
    const newNumber = h('input', { class: 'input input--small', type: 'number', min: '1', value: (episodes.filter((e) => e.season === season).at(-1)?.episode ?? 0) + 1, 'aria-label': 'Episode number' });
    const newTitle = h('input', { class: 'input input--small', placeholder: 'Title', 'aria-label': 'New episode title' });
    const newRuntime = h('input', { class: 'input input--small', type: 'number', min: '0', placeholder: 'min', 'aria-label': 'New episode length in minutes' });
    const newAir = h('input', { class: 'input input--small', type: 'date', 'aria-label': 'New episode air date' });
    const addBtn = h('button', { type: 'button', class: 'btn btn--accent btn--small' }, icon('plus'), 'Add episode');
    addBtn.addEventListener('click', () =>
      busy(addBtn, async () => {
        try {
          const s = Number(newSeason.value);
          apply(await api(`/admin/items/${item().id}/episodes`, { method: 'POST', body: { season: newSeason.value, episode: newNumber.value, title: newTitle.value, runtimeMinutes: newRuntime.value || null, airDate: newAir.value || null } }));
          season = s;
          drawEpisodes();
          toast('Episode added');
        } catch (error) {
          inlineMessage(message, error.message);
        }
      }),
    );

    replace(
      episodesEl,
      h('div', { class: 'section-head' }, h('h2', {}, 'Episodes'), h('span', { class: 'muted' }, `${episodes.length} episodes · ${seasons.length} seasons`)),
      seasons.length ? bubbles : h('p', { class: 'muted' }, 'No episodes yet.'),
      rows.length
        ? h('div', { class: 'table-wrap' }, h('table', { class: 'episode-table' }, h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Title'), h('th', {}, 'Minutes'), h('th', {}, 'Air date'), h('th', {}, h('span', { class: 'sr-only' }, 'Save')))), h('tbody', {}, rows)))
        : null,
      h('div', { class: 'episode-add' }, h('span', { class: 'field-label' }, 'Add an episode'), h('div', { class: 'episode-add-fields' }, h('label', {}, 'S', newSeason), h('label', {}, 'E', newNumber), newTitle, newRuntime, newAir, addBtn)),
      message,
    );
  }

  // ── Tags & franchises ──
  const tagsEl = h('section', { class: 'glass editor-section' });
  let tags = (detail.tags ?? []).map((t) => t.name);
  function drawTags() {
    const input = h('input', { class: 'input', placeholder: 'Type a tag and press Enter (e.g. Oscar winners, Cozy)', maxlength: '40', list: 'tag-suggestions' });
    const message = h('div', { 'aria-live': 'polite' });
    const save = async (next) => {
      try {
        const r = await api(`/admin/items/${item().id}/tags`, { method: 'PUT', body: { tags: next } });
        tags = r.tags.map((t) => t.name);
        drawTags();
        tagsEl.querySelector('input')?.focus();
        toast('Tags saved');
      } catch (error) {
        inlineMessage(message, error.message);
      }
    };
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const name = input.value.trim();
      if (name && !tags.some((t) => t.toLowerCase() === name.toLowerCase())) save([...tags, name]);
    });
    replace(
      tagsEl,
      h('div', { class: 'section-head' }, h('h2', {}, 'Tags & franchises')),
      h('p', { class: 'muted' }, 'Tags let you build shelves (Admin → Pages & shelves). Titles from bulk lists are tagged automatically, e.g. “Popular”. “New” and “Soon” come from the release date by themselves.'),
      h(
        'div',
        { class: 'tag-editor' },
        tags.map((t) => h('span', { class: 'chip chip--tag' }, t, h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remove tag ${t}`, onclick: () => save(tags.filter((x) => x !== t)) }, icon('x')))),
        input,
      ),
      h('datalist', { id: 'tag-suggestions' }, allTags.map((t) => h('option', { value: t.name }))),
      message,
      h(
        'p',
        { class: 'editor-franchises' },
        detail.franchises?.length
          ? ['In franchises: ', detail.franchises.map((f, i) => [i ? ', ' : '', h('a', { href: `/admin/franchises/${f.id}` }, f.name)])]
          : h('span', { class: 'muted' }, 'Not in any franchise. '),
        ' ',
        h('a', { href: '/admin/franchises' }, 'Manage franchises →'),
      ),
    );
  }
  const allTags = (await api('/admin/tags').catch(() => ({ tags: [] }))).tags;
  drawTags();

  apply(detail);

  // Hide (reversible, keeps members' history) or delete for good.
  const visibilityEl = h('section', { class: 'glass editor-section' });
  function drawVisibility() {
    const hidden = item().hidden;
    const toggle = h('button', { type: 'button', class: 'btn btn--ghost' }, icon(hidden ? 'eye' : 'eye-off'), hidden ? 'Show it again' : 'Hide this title');
    toggle.addEventListener('click', () =>
      busy(toggle, async () => {
        try {
          detail = { ...detail, ...(await api(`/admin/items/${item().id}/hidden`, { method: 'PUT', body: { hidden: !hidden } })) };
          drawVisibility();
          toast(hidden ? 'Visible to everyone again' : 'Hidden: only admins can see it now');
        } catch (error) {
          toast(error.message, 'error');
        }
      }),
    );
    const del = h('button', { type: 'button', class: 'btn btn--danger' }, icon('trash'), 'Delete for good…');
    del.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: `Delete “${item().title}” for good?`,
        message: 'It disappears with everyone’s ratings, reviews, likes and episode progress for it. This can’t be undone. Hiding keeps all of that and can be reversed.',
        confirmLabel: 'Delete for good',
        danger: true,
      });
      if (!ok) return;
      busy(del, async () => {
        try {
          await api(`/admin/items/${item().id}`, { method: 'DELETE', body: { confirm: true } });
          toast(`“${item().title}” was deleted`);
          navigate('/admin/items', { replace: true });
        } catch (error) {
          toast(error.message, 'error');
        }
      });
    });
    replace(
      visibilityEl,
      h('h2', {}, 'Hide or delete'),
      hidden ? h('div', { class: 'item-admin-flag' }, icon('eye-off'), 'This title is hidden: it doesn’t appear anywhere on the site, and its page is “not found” for everyone but admins.') : null,
      h('p', { class: 'muted' }, 'Hiding takes it off the site (lists, search, profiles, the sitemap) but keeps members’ history, so you can bring it back. Deleting removes it and everyone’s history of it.'),
      h('div', { class: 'form-actions form-actions--start' }, toggle, del),
    );
  }
  drawVisibility();

  return h(
    'div',
    { class: 'admin-page editor' },
    adminHead(item().title, `${TYPE_LABEL[item().type]}${item().releaseDate ? ` · ${formatDate(item().releaseDate)}` : ''}`, query?.get('from') === 'checks' ? { href: '/admin/checks', label: 'Length check' } : { href: '/admin/items', label: 'Edit items' }),
    item().hidden ? h('div', { class: 'item-admin-flag' }, icon('eye-off'), 'Hidden from the site.') : null,
    detailsEl,
    tagsEl,
    h('div', { class: 'editor-columns' }, castEl, crewEl),
    episodesEl,
    visibilityEl,
  );
}
