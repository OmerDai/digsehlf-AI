// /admin/shelves — which rows appear on Home, Movies, TV Shows and Games, in
// what order. Also: the release badges ("New" / "Soon": how long they last,
// what they say) and the list of tags (rename / delete).
import { api } from '../../api.js';
import { h, icon, replace } from '../../dom.js';
import { TYPE_PATH, plural } from '../../format.js';
import { setTitle } from '../../router.js';
import { busy, confirmDialog, inlineMessage, toast } from '../../ui.js';
import { adminHead, field } from './common.js';

const PAGES = { home: 'Home', movie: 'Movies', show: 'TV Shows', game: 'Video Games' };
const DEFAULT_TITLES = {
  continue: 'Continue watching',
  feed: 'From people you follow',
  new: 'New releases',
  upcoming: 'Coming soon',
  popular: 'Popular',
  top_rated: 'Top rated',
  most_liked: 'Most liked',
  recent: 'Recently added',
  tag: 'Tagged',
  franchise: 'Franchise',
  all: 'Everything',
};

export async function adminShelves({ query }) {
  setTitle('Pages & shelves');
  const data = await api('/admin/shelves');
  const page = PAGES[query.get('page')] ? query.get('page') : 'home';
  const editable = (s) => ({ ...s, filterTagIds: (s.filterTags || []).map((t) => t.id) });
  let rows = data.pages[page].map(editable);
  let dirty = false;

  const listEl = h('ol', { class: 'shelf-editor' });
  const message = h('div', { 'aria-live': 'polite' });
  const save = h('button', { type: 'button', class: 'btn btn--accent' }, 'Save order & shelves');
  const status = h('span', { class: 'muted' });

  const markDirty = () => {
    dirty = true;
    status.textContent = 'Unsaved changes';
  };

  function select(options, value, onChange, label) {
    const el = h('select', { class: 'select select--small', 'aria-label': label }, options.map(([v, text]) => h('option', { value: v ?? '', selected: String(v ?? '') === String(value ?? '') }, text)));
    el.addEventListener('change', () => onChange(el.value || null));
    return el;
  }

  // "Only with": narrow any shelf by genres/tags, e.g. New releases + Comedy. Items need all of them.
  const tagName = (id) => data.tags.find((t) => t.id === id)?.name ?? `#${id}`;
  function filterPicker(s) {
    const chosen = s.filterTagIds;
    const options = data.tags.filter((t) => !chosen.includes(t.id) && t.id !== s.tagId);
    const genres = options.filter((t) => t.isGenre);
    const others = options.filter((t) => !t.isGenre);
    const adder = h(
      'select',
      { class: 'select select--small', 'aria-label': `Add a filter to "${s.title}"` },
      h('option', { value: '' }, chosen.length ? '+ and also…' : '+ Only with a genre or tag…'),
      genres.length ? h('optgroup', { label: 'Genres' }, genres.map((t) => h('option', { value: t.id }, `${t.name} (${t.items})`))) : null,
      others.length ? h('optgroup', { label: 'Tags' }, others.map((t) => h('option', { value: t.id }, `${t.name} (${t.items})`))) : null,
    );
    adder.addEventListener('change', () => {
      if (!adder.value) return;
      s.filterTagIds = [...chosen, Number(adder.value)];
      markDirty();
      draw();
    });
    return h(
      'div',
      { class: 'shelf-filters' },
      chosen.length ? h('span', { class: 'muted small' }, 'Only with') : null,
      chosen.map((id) =>
        h(
          'span',
          { class: 'chip chip--tag' },
          tagName(id),
          h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remove filter ${tagName(id)}`, onclick: () => ((s.filterTagIds = chosen.filter((x) => x !== id)), markDirty(), draw()) }, icon('x')),
        ),
      ),
      chosen.length < 5 && options.length ? adder : null,
    );
  }

  function draw() {
    replace(
      listEl,
      rows.map((s, i) => {
        const kind = data.kinds.find((k) => k.id === s.kind);
        const titleInput = h('input', { class: 'input input--small', value: s.title, maxlength: '80', 'aria-label': 'Shelf title' });
        titleInput.addEventListener('input', () => ((s.title = titleInput.value), markDirty()));
        const move = (delta) => {
          const j = i + delta;
          if (j < 0 || j >= rows.length) return;
          [rows[i], rows[j]] = [rows[j], rows[i]];
          markDirty();
          draw();
          listEl.children[j]?.querySelector(delta < 0 ? '.move-up' : '.move-down')?.focus();
        };
        return h(
          'li',
          { class: 'shelf-edit-row glass' },
          h('span', { class: 'shelf-edit-pos' }, String(i + 1)),
          h(
            'div',
            { class: 'shelf-edit-fields' },
            titleInput,
            select(
              data.kinds.map((k) => [k.id, k.label]),
              s.kind,
              (v) => {
                const oldDefault = DEFAULT_TITLES[s.kind];
                s.kind = v;
                if (!s.title || s.title === oldDefault) s.title = DEFAULT_TITLES[v];
                markDirty();
                draw();
              },
              'What it shows',
            ),
            page === 'home' && !['feed', 'continue'].includes(s.kind)
              ? select([[null, 'All types'], ['movie', 'Movies'], ['show', 'TV Shows'], ['game', 'Games']], s.itemType, (v) => ((s.itemType = v), markDirty()), 'Type')
              : null,
            kind?.needs === 'tag'
              ? select([[null, 'Pick a tag…'], ...data.tags.map((t) => [t.id, `${t.name} (${t.items})`])], s.tagId, (v) => ((s.tagId = v && Number(v)), markDirty()), 'Tag')
              : null,
            kind?.needs === 'franchise'
              ? select([[null, 'Pick a franchise…'], ...data.franchises.map((f) => [f.id, f.name])], s.franchiseId, (v) => ((s.franchiseId = v && Number(v)), markDirty()), 'Franchise')
              : null,
            kind?.filterable ? filterPicker(s) : null,
          ),
          h(
            'div',
            { class: 'shelf-edit-actions' },
            h('button', { type: 'button', class: 'icon-btn move-up', 'aria-label': `Move "${s.title}" up`, disabled: i === 0, onclick: () => move(-1) }, icon('up')),
            h('button', { type: 'button', class: 'icon-btn move-down', 'aria-label': `Move "${s.title}" down`, disabled: i === rows.length - 1, onclick: () => move(1) }, icon('down')),
            h('button', { type: 'button', class: 'icon-btn icon-btn--danger', 'aria-label': `Remove "${s.title}"`, onclick: () => ((rows = rows.filter((r) => r !== s)), markDirty(), draw()) }, icon('trash')),
          ),
        );
      }),
    );
  }

  save.addEventListener('click', () =>
    busy(save, async () => {
      try {
        const result = await api(`/admin/shelves/${page}`, { method: 'PUT', body: { shelves: rows } });
        rows = result.shelves.map(editable);
        dirty = false;
        status.textContent = 'Saved';
        message.replaceChildren();
        draw();
        toast(`${PAGES[page]} shelves saved`);
      } catch (error) {
        inlineMessage(message, error.message);
      }
    }),
  );
  const add = h('button', { type: 'button', class: 'btn btn--ghost' }, icon('plus'), 'Add a shelf');
  add.addEventListener('click', () => {
    rows.push({ title: DEFAULT_TITLES.popular, kind: 'popular', itemType: null, tagId: null, franchiseId: null, filterTagIds: [] });
    markDirty();
    draw();
    listEl.lastElementChild?.querySelector('input')?.focus();
  });

  // Leaving with unsaved changes? Ask once (page links only).
  const pills = h(
    'div',
    { class: 'pill-group' },
    Object.entries(PAGES).map(([id, label]) =>
      h(
        'a',
        {
          class: `pill${id === page ? ' is-active' : ''}`,
          href: `/admin/shelves?page=${id}`,
          onclick: async (e) => {
            if (!dirty) return;
            e.preventDefault();
            e.stopPropagation();
            if (await confirmDialog({ title: 'Discard changes?', message: `Your changes to the ${PAGES[page]} shelves are not saved.`, confirmLabel: 'Discard' })) {
              dirty = false;
              e.target.click();
            }
          },
        },
        label,
      ),
    ),
  );

  draw();
  return h(
    'div',
    { class: 'admin-page' },
    adminHead('Pages & shelves', 'Choose the rows on each page and their order. Empty shelves are hidden automatically; personal ones (continue, feed) only show to logged-in members.'),
    pills,
    h('section', { class: 'glass editor-section' }, h('div', { class: 'section-head' }, h('h2', {}, `${PAGES[page]} page`), h('a', { class: 'see-all', href: page === 'home' ? '/' : TYPE_PATH[page] }, 'View page →')), listEl, message, h('div', { class: 'form-actions form-actions--split' }, add, h('div', { class: 'form-actions' }, status, save))),
    await badgesSection(),
    tagsSection(data.tags),
  );
}

/** The "New" and "Soon" badges on poster cards, and the matching shelves. */
async function badgesSection() {
  const { badges } = await api('/admin/settings/badges');
  const toggle = (on, label) => h('input', { type: 'checkbox', checked: on, 'aria-label': label });
  const number = (value, min, max, label) => h('input', { class: 'input input--small', type: 'number', min: String(min), max: String(max), step: '1', value: String(value), 'aria-label': label });
  const text = (value, label) => h('input', { class: 'input input--small', maxlength: '16', value, 'aria-label': label });

  const newOn = toggle(badges.newEnabled, 'Show the New badge');
  const newDays = number(badges.newDays, 1, 730, 'Days a title stays new');
  const newLabel = text(badges.newLabel, 'New badge text');
  const soonOn = toggle(badges.soonEnabled, 'Show the Soon badge');
  const soonDays = number(badges.soonDays, 0, 3650, 'Days before release the Soon badge appears (0 = any time)');
  const soonLabel = text(badges.soonLabel, 'Soon badge text');
  const message = h('div', { class: 'form-message' });
  const save = h('button', { type: 'submit', class: 'btn btn--accent' }, 'Save badges');

  const previewNew = h('span', { class: 'card-release card-release--new badge-preview' });
  const previewSoon = h('span', { class: 'card-release card-release--soon badge-preview' });
  const preview = () => {
    previewNew.textContent = newLabel.value.trim() || 'New';
    previewSoon.textContent = soonLabel.value.trim() || 'Soon';
    previewNew.classList.toggle('is-off', !newOn.checked);
    previewSoon.classList.toggle('is-off', !soonOn.checked);
  };
  for (const el of [newOn, newLabel, soonOn, soonLabel]) el.addEventListener('input', preview);
  preview();

  return h(
    'form',
    {
      class: 'glass editor-section form-fields',
      onsubmit: (e) => {
        e.preventDefault();
        busy(save, async () => {
          try {
            await api('/admin/settings/badges', {
              method: 'PUT',
              body: {
                newEnabled: newOn.checked,
                newDays: Number(newDays.value),
                newLabel: newLabel.value,
                soonEnabled: soonOn.checked,
                soonDays: Number(soonDays.value),
                soonLabel: soonLabel.value,
              },
            });
            inlineMessage(message, 'Saved. Cards and the “New releases” / “Coming soon” shelves follow these now.', 'success');
          } catch (error) {
            inlineMessage(message, error.message);
          }
        });
      },
    },
    h('h2', {}, 'Release badges'),
    h('p', { class: 'muted' }, 'The little badge on a poster. “New” also decides what the New releases shelf shows; “Soon” decides the Coming soon shelf.'),
    h(
      'div',
      { class: 'badge-settings' },
      h(
        'div',
        { class: 'badge-setting' },
        h('label', { class: 'badge-setting-head' }, newOn, h('b', {}, 'New'), previewNew),
        field('Stays for (days after release)', newDays),
        field('Text', newLabel),
      ),
      h(
        'div',
        { class: 'badge-setting' },
        h('label', { class: 'badge-setting-head' }, soonOn, h('b', {}, 'Soon'), previewSoon),
        field('Shows from (days before release)', soonDays, '0 = for every title with a future date'),
        field('Text', soonLabel),
      ),
    ),
    message,
    h('div', { class: 'form-actions' }, save),
  );
}

function tagsSection(initial) {
  const section = h('section', { class: 'glass editor-section' });
  const draw = (tags) =>
    replace(
      section,
      h('h2', {}, 'Tags'),
      h('p', { class: 'muted' }, 'Add tags to titles in the item editor. Bulk imports tag titles by list (e.g. “Popular”).'),
      tags.length
        ? h(
            'ul',
            { class: 'tag-admin-list' },
            tags.map((t) => {
              const name = h('input', { class: 'input input--small', value: t.name, maxlength: '40', 'aria-label': `Rename tag ${t.name}` });
              const saveName = async () => {
                if (name.value.trim() === t.name) return;
                try {
                  draw((await api(`/admin/tags/${t.id}`, { method: 'PATCH', body: { name: name.value } })).tags);
                  toast('Tag renamed');
                } catch (error) {
                  toast(error.message, 'error');
                  name.value = t.name;
                }
              };
              name.addEventListener('change', saveName);
              name.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), name.blur()));
              return h(
                'li',
                { class: 'tag-admin-row' },
                icon('tag'),
                name,
                h('span', { class: 'muted' }, plural(t.items, 'title')),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'icon-btn icon-btn--danger',
                    'aria-label': `Delete tag ${t.name}`,
                    onclick: async () => {
                      if (!(await confirmDialog({ title: `Delete the tag “${t.name}”?`, message: 'It is removed from every title, and shelves that use it disappear.', confirmLabel: 'Delete tag', danger: true }))) return;
                      try {
                        draw((await api(`/admin/tags/${t.id}`, { method: 'DELETE' })).tags);
                        toast('Tag deleted');
                      } catch (error) {
                        toast(error.message, 'error');
                      }
                    },
                  },
                  icon('trash'),
                ),
              );
            }),
          )
        : h('p', { class: 'muted' }, 'No tags yet.'),
    );
  draw(initial);
  return section;
}
