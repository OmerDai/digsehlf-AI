// Admin helpers for a franchise: its lists (release order, top rated, phases…),
// filling it from a TMDB collection, and the AI helper that drafts it.
// Everything here ends by re-drawing the editor page (render).
import { api } from '../../api.js';
import { h, icon, replace } from '../../dom.js';
import { TYPE_LABEL, plural, year } from '../../format.js';
import { render } from '../../router.js';
import { busy, confirmDialog, inlineMessage, openModal, posterImage, toast } from '../../ui.js';
import { field } from './common.js';

const KIND_TEXT = {
  manual: 'Hand-picked',
  release: 'Automatic · by release date',
  rating: 'Automatic · best rated first',
};

const itemLine = (item) => [
  h('span', { class: 'mini-poster' }, posterImage(item.posterUrl, item.title)),
  h('span', { class: 'franchise-edit-text' }, h('b', {}, item.title), h('span', { class: 'muted' }, `${year(item.releaseDate) || 'TBA'} · ${TYPE_LABEL[item.type]}`)),
];

/** A catalog search box; `onPick(item)` is called with the chosen card. */
function catalogSearch(onPick, isAdded) {
  const input = h('input', { class: 'input', type: 'search', placeholder: 'Search the catalog to add a title…', 'aria-label': 'Search titles to add' });
  const results = h('div', { class: 'franchise-search-results' });
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = input.value.trim();
      if (!q) return replace(results);
      try {
        const { items } = await api(`/admin/items?q=${encodeURIComponent(q)}`);
        replace(
          results,
          items.slice(0, 8).map((item) => {
            const added = isAdded(item);
            return h(
              'button',
              {
                type: 'button',
                class: `franchise-result type-${item.type}`,
                disabled: added,
                onclick: () => {
                  onPick(item);
                  input.value = '';
                  replace(results);
                  input.focus();
                },
              },
              itemLine(item),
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
  return h('div', { class: 'franchise-add' }, h('label', { class: 'search-field' }, icon('search'), input), results);
}

/* ---------- Lists ---------- */

/**
 * Edit a hand-picked list in a popup. The list is a run of rows: section
 * headings ("Phase One") and titles; each title belongs to the heading above it.
 */
function editManualList(list, cards) {
  let rows = [];
  let lastSection = null;
  for (const e of list.entries) {
    const item = cards.get(e.itemId);
    if (!item) continue;
    if (e.section !== lastSection && (e.section || lastSection !== null)) rows.push({ heading: e.section });
    lastSection = e.section;
    rows.push({ item });
  }
  const name = h('input', { class: 'input', maxlength: '80', value: list.name });
  const description = h('input', { class: 'input', maxlength: '500', value: list.description, placeholder: 'Optional, shown above the list' });
  const rowsEl = h('ol', { class: 'franchise-edit-list list-rows' });
  const message = h('div', { class: 'form-message' });

  const move = (i, by) => {
    const j = i + by;
    if (j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j], rows[i]];
    draw();
  };
  function draw() {
    let n = 0;
    replace(
      rowsEl,
      rows.length
        ? rows.map((row, i) => {
            const controls = h(
              'span',
              { class: 'shelf-edit-actions' },
              h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move up', disabled: i === 0, onclick: () => move(i, -1) }, icon('up')),
              h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move down', disabled: i === rows.length - 1, onclick: () => move(i, 1) }, icon('down')),
              h('button', { type: 'button', class: 'icon-btn icon-btn--danger', 'aria-label': 'Remove', onclick: () => ((rows = rows.filter((r) => r !== row)), draw()) }, icon('x')),
            );
            if ('heading' in row) {
              const input = h('input', { class: 'input input--heading', maxlength: '80', value: row.heading, placeholder: 'Section name, e.g. Phase One', 'aria-label': 'Section name' });
              input.addEventListener('input', () => (row.heading = input.value));
              return h('li', { class: 'list-heading-row' }, icon('layers'), input, controls);
            }
            n += 1;
            return h('li', { class: `franchise-edit-row glass type-${row.item.type}` }, h('span', { class: 'shelf-edit-pos' }, String(n)), itemLine(row.item), controls);
          })
        : h('li', { class: 'muted shelf-empty' }, 'Empty — add a section heading or search for titles below.'),
    );
  }
  draw();

  const addHeading = h('button', { type: 'button', class: 'btn btn--ghost btn--small' }, icon('plus'), 'Add section heading');
  addHeading.addEventListener('click', () => {
    rows.push({ heading: '' });
    draw();
    rowsEl.querySelector('li:last-child input')?.focus();
  });
  const search = catalogSearch(
    (item) => (rows.push({ item }), draw()),
    (item) => rows.some((r) => r.item?.id === item.id),
  );

  const modal = openModal({
    title: `Edit “${list.name}”`,
    className: 'modal-wide',
    content: h(
      'div',
      { class: 'form-fields' },
      h('div', { class: 'field-row' }, field('Name', name), field('Description', description)),
      rowsEl,
      h('div', { class: 'form-actions form-actions--start' }, addHeading),
      search,
      message,
    ),
    actions: [
      { label: 'Cancel', className: 'btn--ghost', value: false },
      {
        label: 'Save list',
        className: 'btn--accent',
        onClick: async (close) => {
          let section = '';
          const entries = [];
          for (const row of rows) {
            if ('heading' in row) section = row.heading.trim();
            else entries.push({ itemId: row.item.id, section });
          }
          try {
            await api(`/admin/franchise-lists/${list.id}`, { method: 'PATCH', body: { name: name.value, description: description.value } });
            await api(`/admin/franchise-lists/${list.id}/items`, { method: 'PUT', body: { entries } });
            toast('List saved');
            close(true);
            render({ scroll: false });
          } catch (error) {
            inlineMessage(message, error.message);
          }
        },
      },
    ],
  });
  return modal;
}

function renameList(list) {
  const name = h('input', { class: 'input', maxlength: '80', value: list.name });
  const description = h('input', { class: 'input', maxlength: '500', value: list.description });
  const message = h('div', { class: 'form-message' });
  openModal({
    title: 'Rename list',
    content: h('div', { class: 'form-fields' }, field('Name', name), field('Description (optional)', description), message),
    actions: [
      { label: 'Cancel', className: 'btn--ghost', value: false },
      {
        label: 'Save',
        className: 'btn--accent',
        onClick: async (close) => {
          try {
            await api(`/admin/franchise-lists/${list.id}`, { method: 'PATCH', body: { name: name.value, description: description.value } });
            close(true);
            render({ scroll: false });
          } catch (error) {
            inlineMessage(message, error.message);
          }
        },
      },
    ],
  });
}

/** The "Lists" section of the franchise editor. */
export function listsSection(data) {
  const { franchise } = data;
  const cards = new Map([...data.items, ...(data.extraItems || [])].map((i) => [i.id, i]));
  const lists = data.lists;

  const reorder = async (i, by) => {
    const ids = lists.map((l) => l.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    try {
      await api(`/admin/franchises/${franchise.id}/lists/order`, { method: 'PUT', body: { listIds: ids } });
      render({ scroll: false });
    } catch (error) {
      toast(error.message, 'error');
    }
  };
  const remove = async (list) => {
    const ok = await confirmDialog({ title: `Delete “${list.name}”?`, message: 'Only the list goes; the titles stay.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try {
      await api(`/admin/franchise-lists/${list.id}`, { method: 'DELETE' });
      toast('List deleted');
      render({ scroll: false });
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const rows = lists.map((list, i) => {
    const sections = new Set(list.entries.map((e) => e.section).filter(Boolean)).size;
    const detail =
      list.kind === 'manual'
        ? `${plural(list.entries.length, 'title')}${sections ? ` in ${plural(sections, 'section')}` : ''}`
        : `${plural(list.entries.length, 'title')} right now`;
    return h(
      'li',
      { class: 'franchise-edit-row glass list-row' },
      h('span', { class: 'shelf-edit-pos' }, String(i + 2)),
      h('span', { class: 'franchise-edit-text' }, h('b', {}, list.name), h('span', { class: 'muted' }, `${KIND_TEXT[list.kind]} · ${detail}`)),
      h(
        'span',
        { class: 'shelf-edit-actions' },
        list.kind === 'manual'
          ? h('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: () => editManualList(list, cards) }, icon('edit'), 'Edit titles')
          : null,
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Rename ${list.name}`, onclick: () => renameList(list) }, icon('tag')),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Move ${list.name} earlier`, disabled: i === 0, onclick: () => reorder(i, -1) }, icon('up')),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Move ${list.name} later`, disabled: i === lists.length - 1, onclick: () => reorder(i, 1) }, icon('down')),
        h('button', { type: 'button', class: 'icon-btn icon-btn--danger', 'aria-label': `Delete ${list.name}`, onclick: () => remove(list) }, icon('trash')),
      ),
    );
  });

  // Adding a list
  const name = h('input', { class: 'input', maxlength: '80', placeholder: 'e.g. Phases, Chronological order' });
  const kind = h(
    'select',
    { class: 'select' },
    h('option', { value: 'manual' }, 'Hand-picked (with sections)'),
    h('option', { value: 'release' }, 'Automatic: release order'),
    h('option', { value: 'rating' }, 'Automatic: top rated'),
  );
  const add = h('button', { type: 'submit', class: 'btn btn--accent' }, icon('plus'), 'Add list');
  const message = h('div', { class: 'form-message' });
  kind.addEventListener('change', () => {
    if (!name.value.trim() || ['Release order', 'Top rated'].includes(name.value)) name.value = { release: 'Release order', rating: 'Top rated', manual: '' }[kind.value];
  });

  return h(
    'section',
    { class: 'glass editor-section' },
    h('h2', {}, 'Lists'),
    h('p', { class: 'muted' }, 'Tabs on the franchise page, after the watch order. Automatic lists keep themselves up to date; hand-picked ones can be split into sections like “Phase One”.'),
    h(
      'ol',
      { class: 'franchise-edit-list' },
      h('li', { class: 'franchise-edit-row glass list-row is-fixed' }, h('span', { class: 'shelf-edit-pos' }, '1'), h('span', { class: 'franchise-edit-text' }, h('b', {}, 'Watch order'), h('span', { class: 'muted' }, 'Always first · edited above'))),
      rows,
    ),
    h(
      'form',
      {
        class: 'form-fields',
        onsubmit: (e) => {
          e.preventDefault();
          busy(add, async () => {
            try {
              const r = await api(`/admin/franchises/${franchise.id}/lists`, { method: 'POST', body: { name: name.value, kind: kind.value } });
              toast('List added');
              if (kind.value === 'manual') {
                const created = r.lists.find((l) => l.id === r.listId);
                if (created) editManualList(created, new Map([...r.items, ...(r.extraItems || [])].map((i) => [i.id, i])));
              }
              render({ scroll: false });
            } catch (error) {
              inlineMessage(message, error.message);
            }
          });
        },
      },
      h('div', { class: 'field-row field-row--end' }, field('New list', name), field('Kind', kind), h('div', { class: 'field' }, add)),
      message,
    ),
  );
}

/* ---------- Filling: TMDB collection and the AI helper ---------- */

function collectionDialog(franchise) {
  const input = h('input', { class: 'input', type: 'search', value: franchise.name, 'aria-label': 'Collection name' });
  const results = h('div', { class: 'collection-results' });
  const message = h('div', { class: 'form-message' });
  const go = h('button', { type: 'submit', class: 'btn btn--accent' }, icon('search'), 'Search');

  const pick = (c, button) =>
    busy(button, async () => {
      try {
        const r = await api(`/admin/franchises/${franchise.id}/collection`, { method: 'POST', body: { collectionId: c.sourceId } });
        const s = r.summary;
        toast(`Linked “${c.name}”: ${plural(s.added, 'title')} added${s.imported.length ? `, ${s.imported.length} newly imported` : ''}${s.failed.length ? `, ${s.failed.length} failed` : ''}`);
        modal.close(true);
        render({ scroll: false });
      } catch (error) {
        inlineMessage(message, error.message);
      }
    });

  const search = () =>
    busy(go, async () => {
      try {
        const { results: found } = await api(`/admin/tmdb/collections?q=${encodeURIComponent(input.value)}`);
        replace(
          results,
          found.length
            ? found.map((c) => {
                const button = h('button', { type: 'button', class: 'btn btn--accent btn--small' }, 'Use this');
                button.addEventListener('click', () => pick(c, button));
                return h(
                  'div',
                  { class: 'collection-result glass' },
                  h('div', { class: 'collection-art', style: c.backdropUrl ? { '--bg': `url(${JSON.stringify(c.backdropUrl)})` } : {} }),
                  h('div', { class: 'collection-text' }, h('b', {}, c.name), c.overview ? h('p', { class: 'muted' }, c.overview) : null),
                  button,
                );
              })
            : h('p', { class: 'muted' }, 'No collections found. TMDB collections cover movie series only.'),
        );
      } catch (error) {
        inlineMessage(message, error.message);
      }
    });

  const modal = openModal({
    title: 'Fill from a TMDB collection',
    className: 'modal-wide',
    content: h(
      'div',
      { class: 'form-fields' },
      h('p', { class: 'muted' }, 'Takes the collection’s background picture and overview (if this franchise has none), imports its movies that DigShelf doesn’t have yet, and adds them to the watch order. Run it again later to pick up new movies.'),
      h('form', { class: 'search-row', onsubmit: (e) => (e.preventDefault(), search()) }, h('label', { class: 'search-field' }, icon('search'), input), go),
      message,
      results,
    ),
    actions: [{ label: 'Close', className: 'btn--ghost', value: false }],
  });
  search();
}

function draftTitle(t) {
  return h(
    'li',
    { class: `draft-title${t.itemId || t.source ? '' : ' is-missing'}` },
    h('span', {}, t.title, h('span', { class: 'muted' }, ` · ${t.year || '?'} · ${TYPE_LABEL[t.type]}`)),
    t.itemId
      ? h('span', { class: 'draft-ok', title: 'In DigShelf' }, icon('check'))
      : t.source
        ? h('span', { class: 'draft-new', title: `Found: ${t.source.title}${t.source.year ? ` (${t.source.year})` : ''}` }, icon('download'), 'Imported when you apply')
        : h('a', { class: 'draft-missing', href: `/admin/import?type=${t.type}&q=${encodeURIComponent(t.title)}`, target: '_blank', rel: 'noopener' }, 'Not found — import by hand'),
  );
}

function reviewDraft(franchise, draft, body, close) {
  const check = (label, on = true) => h('input', { type: 'checkbox', checked: on, 'aria-label': label });
  const parts = [];
  const block = (checkbox, title, content) => {
    parts.push(checkbox);
    return h('section', { class: 'draft-block' }, h('label', { class: 'draft-block-head' }, checkbox, h('b', {}, title)), content);
  };
  const descBox = check('Use the description', !franchise.description);
  const tagBox = check('Use the tagline', !franchise.tagline);
  const orderBox = check('Use the watch order');
  // What Apply sends for a title: its id, or where to import it from.
  const ref = (t) => (t.itemId ? { itemId: t.itemId } : t.source ? { type: t.source.type, sourceId: t.source.sourceId, title: t.source.title } : null);
  const matched = draft.watchOrder.filter(ref);
  const all = [...draft.watchOrder, ...draft.lists.flatMap((l) => l.sections.flatMap((s) => s.titles))];
  const toImport = new Set(all.filter((t) => !t.itemId && t.source).map((t) => `${t.source.type}:${t.source.sourceId}`)).size;
  const listBoxes = draft.lists.map((l) => check(`Add the list ${l.name}`));
  const message = h('div', { class: 'form-message' });
  const missing = new Set(all.filter((t) => !t.itemId && !t.source).map((t) => `${t.type}:${t.title}`)).size;

  const apply = h('button', { type: 'button', class: 'btn btn--accent' }, icon('check'), 'Apply selected');
  apply.addEventListener('click', () =>
    busy(apply, async () => {
      const payload = {};
      if (descBox.checked) payload.description = draft.description;
      if (tagBox.checked) payload.tagline = draft.tagline;
      if (orderBox.checked && matched.length) payload.watchOrder = matched.map(ref);
      payload.lists = draft.lists
        .filter((_, i) => listBoxes[i].checked)
        .map((l) => ({ name: l.name, description: l.description, entries: l.sections.flatMap((s) => s.titles.filter(ref).map((t) => ({ ...ref(t), section: s.name }))) }));
      if (toImport) inlineMessage(message, `Importing ${plural(toImport, 'new title')}… this can take a minute.`, 'info');
      try {
        const result = await api(`/admin/franchises/${franchise.id}/apply`, { method: 'POST', body: payload });
        const failed = result.failed?.length ? `, ${plural(result.failed.length, 'title')} could not be imported (${result.failed.map((f) => f.title).join(', ')})` : '';
        toast(`Applied${result.imported?.length ? `: ${plural(result.imported.length, 'new title')} imported` : ''}${failed}`);
        close(true);
        render({ scroll: false });
      } catch (error) {
        inlineMessage(message, error.message);
      }
    }),
  );

  replace(
    body,
    h(
      'p',
      { class: 'muted' },
      'Tick what you want to keep.',
      toImport ? ` ${plural(toImport, 'title')} not in DigShelf yet ${toImport === 1 ? 'was' : 'were'} found on TMDB/IGDB and will be imported when you apply.` : '',
      missing ? ` ${plural(missing, 'title')} couldn’t be found and will be skipped: import ${missing === 1 ? 'it' : 'them'} by hand, then draft again.` : '',
    ),
    block(descBox, 'Description', h('p', { class: 'draft-text' }, draft.description || '—')),
    block(tagBox, 'Tagline', h('p', { class: 'draft-text' }, draft.tagline || '—')),
    block(
      orderBox,
      `Watch order (${matched.length} of ${draft.watchOrder.length} titles — replaces the current order)`,
      h('ol', { class: 'draft-titles' }, draft.watchOrder.map(draftTitle)),
    ),
    draft.lists.map((l, i) =>
      block(
        listBoxes[i],
        `List: ${l.name}`,
        h(
          'div',
          {},
          l.description ? h('p', { class: 'muted' }, l.description) : null,
          l.sections.map((s) => h('div', { class: 'draft-section' }, s.name ? h('h4', {}, s.name) : null, h('ol', { class: 'draft-titles' }, s.titles.map(draftTitle)))),
        ),
      ),
    ),
    message,
    h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => close(false) }, 'Discard'), apply),
  );
  apply.focus();
}

function aiDialog(franchise) {
  const instructions = h('textarea', {
    class: 'input textarea',
    rows: '3',
    maxlength: '1000',
    placeholder: 'Optional, e.g. “Group the movies into Phases One to Six” or “Include the Disney+ shows”',
  });
  const message = h('div', { class: 'form-message' });
  const go = h('button', { type: 'button', class: 'btn btn--accent' }, icon('star'), 'Draft it');
  const body = h(
    'div',
    { class: 'form-fields' },
    h('p', { class: 'muted' }, 'Claude drafts a description, a tagline, a watch order and useful lists (like phases). Nothing changes until you review the draft and apply it.'),
    field('Instructions for the AI', instructions),
    message,
    h('div', { class: 'form-actions' }, go),
  );
  const modal = openModal({ title: `Draft “${franchise.name}” with AI`, className: 'modal-wide', content: body });
  go.addEventListener('click', () =>
    busy(go, async () => {
      go.lastChild.textContent = 'Drafting… (up to a minute)';
      try {
        const { draft } = await api(`/admin/franchises/${franchise.id}/ai-draft`, { method: 'POST', body: { instructions: instructions.value } });
        reviewDraft(franchise, draft, body, modal.close);
      } catch (error) {
        go.lastChild.textContent = 'Try again';
        inlineMessage(message, error.message);
      }
    }),
  );
  instructions.focus();
}

/**
 * "Fill it in": the TMDB collection and AI buttons. Shown big on a brand-new
 * (empty) franchise, as a compact section otherwise.
 */
export async function fillSection(data, { fresh }) {
  const { franchise } = data;
  const tools = await api('/admin/franchise-tools').catch(() => ({ tmdb: false, ai: false }));
  const option = (iconName, title, text, enabled, disabledText, onClick) =>
    h(
      'button',
      { type: 'button', class: 'fill-option glass', disabled: !enabled, onclick: onClick },
      h('span', { class: 'fill-option-icon' }, icon(iconName)),
      h('b', {}, title),
      h('span', { class: 'muted' }, enabled ? text : disabledText),
    );
  return h(
    'section',
    { class: `glass editor-section fill-section${fresh ? ' is-fresh' : ''}` },
    h('h2', {}, fresh ? 'How do you want to fill this franchise?' : 'Fill & refresh'),
    fresh ? h('p', { class: 'muted' }, 'Start from a source, or skip this and add titles by hand below.') : null,
    h(
      'div',
      { class: 'fill-options' },
      option(
        'layers',
        franchise.tmdbCollectionId ? 'Refresh from TMDB collection' : 'Fill from a TMDB collection',
        franchise.tmdbCollectionId ? 'Pick up new movies and the background picture again.' : 'Movie series: imports the movies, overview and background picture.',
        tools.tmdb,
        'TMDB is not set up on this server.',
        () => collectionDialog(franchise),
      ),
      option(
        'star',
        'Draft with AI',
        'Description, tagline, watch order and lists such as phases — you review before anything is saved.',
        tools.ai,
        'Add ANTHROPIC_API_KEY on the server to turn this on.',
        () => aiDialog(franchise),
      ),
    ),
  );
}
