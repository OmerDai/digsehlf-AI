// /import — bring your history from another site, or from your own spreadsheet.
// Steps: pick the export → we read it here in the browser → the server matches each
// title (in the background; we poll) → you check the unsure ones → titles are added.
// Applying only adds: nothing you already have on DigShelf is changed or removed.
import { api } from '../api.js';
import { h, icon, replace } from '../dom.js';
import { TYPE_LABEL, plural } from '../format.js';
import { readZip } from '../import/files.js';
import { MAX_TITLES, parseHistory } from '../import/history.js';
import { setTitle } from '../router.js';
import { state } from '../state.js';
import { busy, confirmDialog, inlineMessage, posterImage, toast } from '../ui.js';

const POLL_MS = 1500;
const typeBadge = (type) => (type ? h('span', { class: `kind-pill kind-pill--${type}` }, TYPE_LABEL[type]) : null);

export async function importPage() {
  setTitle('Import your history');
  const root = h('div', { class: 'hist-page' });
  const body = h('div', { class: 'hist-body' });
  let timer = null;

  root.append(
    h(
      'div',
      { class: 'page-head' },
      h('h1', {}, 'Import your history'),
      h('p', { class: 'muted' }, 'Bring the movies, shows and games you’ve watched, played, rated and saved elsewhere. Nothing you already have on DigShelf is changed or removed.'),
    ),
    body,
  );

  /** Show whatever step the latest import is at. */
  async function show(current) {
    clearTimeout(timer);
    const imp = current === undefined ? (await api('/me/import')).import : current;
    if (!imp || imp.status === 'failed') return replace(body, imp?.error ? failedNote(imp) : null, pickStep());
    if (imp.status === 'matching' || imp.status === 'applying') {
      replace(body, progressStep(imp));
      timer = setTimeout(async () => {
        if (!root.isConnected) return; // left the page
        try {
          await show((await api('/me/import')).import);
        } catch {
          timer = setTimeout(() => root.isConnected && show(), POLL_MS * 2);
        }
      }, POLL_MS);
      return;
    }
    if (imp.status === 'ready') return replace(body, reviewStep(imp));
    if (imp.status === 'done') return replace(body, doneStep(imp));
  }

  const failedNote = (imp) => h('div', { class: 'hist-note hist-note--error glass' }, icon('x'), h('p', {}, imp.error));

  // ── 1. Pick the export ──────────────────────────────────────────────────
  function pickStep() {
    const message = h('div', { 'aria-live': 'polite' });
    const input = h('input', { type: 'file', accept: '.zip,.csv,.json,application/zip,text/csv,application/json', multiple: true, class: 'sr-only', id: 'import-files' });
    const drop = h(
      'label',
      { class: 'drop-zone', for: 'import-files' },
      h('span', { class: 'drop-icon' }, icon('download')),
      h('b', {}, 'Choose your export'),
      h('span', { class: 'muted small' }, 'A ZIP, CSV or JSON file, as you downloaded it. Several files at once are fine. Or drop them here.'),
      input,
    );
    const handle = async (fileList) => {
      message.replaceChildren();
      drop.classList.add('is-busy');
      try {
        replace(body, confirmStep(await readFiles([...fileList])));
      } catch (error) {
        inlineMessage(message, error.message);
      } finally {
        drop.classList.remove('is-busy');
      }
    };
    input.addEventListener('change', () => input.files.length && handle(input.files));
    drop.addEventListener('dragover', (e) => (e.preventDefault(), drop.classList.add('is-over')));
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('is-over');
      if (e.dataTransfer.files.length) handle(e.dataTransfer.files);
    });

    return h(
      'div',
      { class: 'hist-grid' },
      h('section', { class: 'glass hist-card' }, drop, message),
      h(
        'aside',
        { class: 'glass hist-help' },
        h('h3', {}, 'Where to get your export'),
        h('p', {}, 'Most sites let you download your data from your account settings, usually under ', h('b', {}, 'Data'), ', ', h('b', {}, 'Privacy'), ' or ', h('b', {}, 'Export'), '. Upload the file as you got it; there’s no need to unzip it.'),
        h('h3', {}, 'What we read'),
        h(
          'ul',
          {},
          h('li', {}, 'Title, year and type (movie, show or game)'),
          h('li', {}, 'Your rating, on any scale: 5 stars, 10 or 100'),
          h('li', {}, 'When you watched or finished it, and whether you liked it'),
          h('li', {}, 'Status: finished, in progress, or want to watch / play'),
          h('li', {}, 'Links or IDs from movie and game databases, for exact matches'),
        ),
        h('h3', {}, 'Your own list works too'),
        h('p', {}, 'A spreadsheet saved as CSV with a ', h('b', {}, 'Title'), ' column is enough. Add any of these to help:'),
        h('code', { class: 'hist-example' }, 'Title, Year, Type, Rating, Watched date, Status'),
        h('h3', {}, 'What happens'),
        h(
          'ul',
          {},
          h('li', {}, 'Your file is read here in your browser; only the list of titles is sent.'),
          h('li', {}, 'You check anything we’re not sure about before it’s added.'),
          h('li', {}, 'Your existing statuses, ratings and likes always win.'),
        ),
      ),
    );
  }

  async function readFiles(files) {
    const texts = new Map();
    for (const file of files) {
      if (/\.zip$/i.test(file.name) || file.type.includes('zip')) {
        const inside = await readZip(await file.arrayBuffer(), (path) => /\.(csv|json)$/i.test(path) && !/(^|\/)(__macosx|\.)/i.test(path));
        // Everything inside one folder (someone zipped the folder): look inside it.
        const paths = [...inside.keys()];
        const tops = new Set(paths.map((p) => p.split('/')[0]));
        const strip = tops.size === 1 && paths.every((p) => p.includes('/')) ? `${[...tops][0]}/` : '';
        for (const [path, text] of inside) texts.set(path.slice(strip.length), text);
      } else if (/\.(csv|json)$/i.test(file.name)) {
        texts.set(file.name, await file.text());
      }
    }
    if (!texts.size) throw new Error('No CSV or JSON files found. Upload the export as a ZIP, or the CSV / JSON files from it.');
    const parsed = parseHistory(texts);
    if (!parsed.entries.length) throw new Error('We couldn’t find any titles in these files. Check that one of the columns is called Title or Name.');
    if (parsed.entries.length > MAX_TITLES) throw new Error(`That’s ${parsed.entries.length.toLocaleString()} titles. Up to ${MAX_TITLES.toLocaleString()} can be imported at once; split the file and import it in parts.`);
    return parsed;
  }

  // ── 2. Confirm what was found ───────────────────────────────────────────
  function confirmStep({ entries, counts, files, skipped }) {
    const message = h('div', { 'aria-live': 'polite' });
    const start = h('button', { type: 'button', class: 'btn btn--accent' }, icon('search'), `Look up ${plural(entries.length, 'title')}`);
    start.addEventListener('click', () =>
      busy(start, async () => {
        try {
          const r = await api('/me/import', { method: 'POST', body: { source: 'file', entries } });
          await show(r.import);
        } catch (error) {
          inlineMessage(message, error.message);
        }
      }),
    );
    const back = h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => replace(body, pickStep()) }, 'Choose other files');
    const types = [
      ['Movies', counts.movie],
      ['TV shows', counts.show],
      ['Games', counts.game],
      ['Type not given', counts.unknown],
    ].filter(([, n]) => n);
    return h(
      'section',
      { class: 'glass hist-card' },
      h('h2', {}, `Found ${plural(entries.length, 'title')}`),
      statTiles(
        [
          ['Finished', counts.watched, 'ok'],
          ['In progress', counts.started],
          ['Rated', counts.rated],
          ['Liked', counts.liked],
          ['Want to', counts.watchlist],
        ].filter(([, n], i) => n || i === 0),
      ),
      h('p', { class: 'muted small' }, types.map(([label, n]) => `${label}: ${n.toLocaleString()}`).join(' · '), counts.unknown ? ' (we’ll check whether those are movies or shows)' : ''),
      h(
        'details',
        { class: 'hist-files' },
        h('summary', {}, `From ${plural(files.length, 'file')}${skipped.length ? `, ${skipped.length} skipped` : ''}`),
        h(
          'ul',
          {},
          files.map((f) => h('li', {}, icon('check'), h('span', {}, f.name), h('span', { class: 'muted' }, plural(f.titles, 'row')))),
          skipped.map((f) => h('li', { class: 'muted' }, icon('x'), h('span', {}, f.name), h('span', {}, f.reason === 'not history' ? 'not a history file' : f.reason === 'no titles' ? 'no title column' : 'empty'))),
        ),
      ),
      h('p', { class: 'muted' }, 'Next we look each title up. That takes about a minute for a few hundred; you can leave this page and come back.'),
      message,
      h('div', { class: 'form-actions' }, back, start),
    );
  }

  // ── 3. Matching / adding: a progress bar ────────────────────────────────
  function progressStep(imp) {
    const adding = imp.status === 'applying';
    const done = adding ? imp.summary.done ?? 0 : imp.checked;
    const total = adding ? imp.summary.total ?? imp.total : imp.total;
    const pct = total ? Math.round((done / total) * 100) : 0;
    return h(
      'section',
      { class: 'glass hist-card hist-progress' },
      h('h2', {}, adding ? 'Adding to your profile…' : 'Looking up your titles…'),
      h('div', { class: 'fr-progress-bar', role: 'progressbar', 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('span', { style: { '--pct': `${pct}%` } })),
      h('p', { class: 'muted' }, `${done.toLocaleString()} of ${plural(total, 'title')}${adding && imp.summary.added ? ` · ${imp.summary.added} new to DigShelf` : ''}`),
      h('p', { class: 'muted small' }, adding ? 'Titles DigShelf doesn’t have yet are added with their details, so this can take a few minutes.' : 'You can leave this page; it keeps going.'),
    );
  }

  // ── 4. Review ───────────────────────────────────────────────────────────
  function reviewStep(imp) {
    const entries = imp.entries;
    const skip = new Set();
    const choose = {};
    const matched = entries.filter((e) => e.match?.status === 'matched');
    const unsure = entries.filter((e) => e.match?.status === 'unsure');
    const missing = entries.filter((e) => e.match?.status === 'missing');
    const message = h('div', { 'aria-live': 'polite' });
    const apply = h('button', { type: 'button', class: 'btn btn--accent' });
    const countUsed = () => matched.filter((e) => !skip.has(e.index)).length + Object.keys(choose).length;
    const refresh = () => {
      const n = countUsed();
      apply.disabled = n === 0;
      replace(apply, icon('check'), n ? `Add ${plural(n, 'title')} to my profile` : 'Pick titles to add');
    };
    refresh();

    const label = (e) => [e.title, e.year ? h('span', { class: 'muted' }, ` (${e.year})`) : null];
    const what = (e) =>
      [e.watched ? 'Finished' : null, e.started ? 'In progress' : null, e.rating !== null ? `${e.rating}/100` : null, e.liked ? '♥' : null, e.watchlist ? 'Want to' : null].filter(Boolean).join(' · ');

    // Unsure: pick the right one, or leave it out.
    const unsureRows = unsure.map((e) => {
      const name = `pick-${e.index}`;
      const choice = (value, content) => {
        const input = h('input', { type: 'radio', name, value, checked: value === '' });
        input.addEventListener('change', () => {
          if (value) choose[e.index] = value;
          else delete choose[e.index];
          refresh();
        });
        return h('label', { class: `pick-option${value ? '' : ' pick-option--skip'}` }, input, content);
      };
      return h(
        'li',
        { class: 'unsure-row' },
        h('div', { class: 'unsure-title' }, h('b', {}, label(e)), typeBadge(e.type), h('span', { class: 'muted small' }, what(e))),
        h(
          'div',
          { class: 'pick-options', role: 'radiogroup', 'aria-label': `Which one is ${e.title}?` },
          e.match.options.map((o) =>
            choice(
              `${o.type}:${o.sourceId}`,
              h(
                'span',
                { class: 'pick-card' },
                h('span', { class: 'pick-poster' }, posterImage(o.posterUrl, o.title)),
                h('span', { class: 'pick-text' }, o.title, h('span', { class: 'muted' }, o.year ? ` ${o.year}` : '')),
                e.type ? null : typeBadge(o.type),
              ),
            ),
          ),
          choice('', h('span', { class: 'pick-card pick-card--skip' }, 'None of these')),
        ),
      );
    });

    // Matched: all in, untick to leave one out.
    const matchedRows = matched.map((e) => {
      const box = h('input', { type: 'checkbox', checked: true, 'aria-label': `Add ${e.title}` });
      box.addEventListener('change', () => {
        if (box.checked) skip.delete(e.index);
        else skip.add(e.index);
        refresh();
      });
      const isNew = e.match.via !== 'catalog' && !e.match.itemId;
      return h(
        'li',
        { class: 'match-row' },
        h(
          'label',
          {},
          box,
          h('span', { class: 'match-title' }, label(e)),
          typeBadge(e.match.type),
          h('span', { class: 'muted small' }, what(e)),
          h('span', { class: `match-via${isNew ? ' match-via--new' : ''}` }, isNew ? 'New to DigShelf' : 'On DigShelf'),
        ),
      );
    });

    apply.addEventListener('click', () =>
      busy(apply, async () => {
        try {
          const r = await api(`/me/import/${imp.id}/apply`, { method: 'POST', body: { skip: [...skip], choose } });
          toast('Adding your titles…');
          await show(r.import);
        } catch (error) {
          inlineMessage(message, error.message);
        }
      }),
    );
    const restart = h('button', { type: 'button', class: 'btn btn--ghost' }, 'Start over');
    restart.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: 'Start over?', message: 'This forgets what was found so far. Nothing has been added yet.', confirmLabel: 'Start over' }))) return;
      await api('/me/import', { method: 'DELETE' });
      show(null);
    });

    const newCount = matched.filter((e) => e.match.via !== 'catalog' && !e.match.itemId).length;
    const missingRows = missing.map((e) => h('li', { class: 'match-row' }, h('span', { class: 'match-title' }, label(e)), typeBadge(e.type), h('span', { class: 'muted small' }, what(e))));
    return h(
      'div',
      { class: 'hist-review' },
      h(
        'section',
        { class: 'glass hist-card' },
        h('h2', {}, 'Check your titles'),
        statTiles([
          ['Found', matched.length, 'ok'],
          ['Need a look', unsure.length, unsure.length ? 'warn' : ''],
          ['Not found', missing.length, ''],
        ]),
        newCount ? h('p', { class: 'muted small' }, `${plural(newCount, 'title')} aren’t on DigShelf yet; they’ll be added with their details.`) : null,
      ),
      unsure.length
        ? h(
            'section',
            { class: 'glass hist-card' },
            h('h3', {}, `Which one did you mean? · ${unsure.length}`),
            h('p', { class: 'muted small' }, 'We found similar titles but couldn’t be sure. Pick one, or leave it out.'),
            pagedList('unsure-list', unsureRows),
          )
        : null,
      matched.length
        ? h('details', { class: 'glass hist-card hist-details' }, h('summary', {}, h('h3', {}, `Found · ${matched.length}`), h('span', { class: 'muted small' }, 'Untick any you don’t want')), pagedList('match-list', matchedRows, 100))
        : null,
      missing.length
        ? h('details', { class: 'glass hist-card hist-details' }, h('summary', {}, h('h3', {}, `Not found · ${missing.length}`), h('span', { class: 'muted small' }, 'These are left out')), pagedList('match-list match-list--missing', missingRows, 100))
        : null,
      h('div', { class: 'hist-actions glass' }, message, h('div', { class: 'form-actions' }, restart, apply)),
    );
  }

  // ── 5. Done ─────────────────────────────────────────────────────────────
  function doneStep(imp) {
    const s = imp.summary;
    const again = h('button', { type: 'button', class: 'btn btn--ghost' }, 'Import more');
    again.addEventListener('click', async () => {
      await api('/me/import', { method: 'DELETE' });
      show(null);
    });
    const byType = [
      [s.movie, 'movie'],
      [s.show, 'show'],
      [s.game, 'game'],
    ]
      .filter(([n]) => n)
      .map(([n, word]) => plural(n, word));
    return h(
      'section',
      { class: 'glass hist-card hist-done' },
      h('span', { class: 'hist-done-icon' }, icon('check')),
      h('h2', {}, 'Your history is on DigShelf'),
      statTiles(
        [
          ['Finished', s.watched ?? 0, 'ok'],
          ['In progress', s.started ?? 0],
          ['Ratings', s.ratings ?? 0],
          ['Likes', s.likes ?? 0],
          ['Watchlist', s.watchlist ?? 0],
        ].filter(([, n], i) => n || i === 0),
      ),
      h(
        'p',
        { class: 'muted small' },
        [
          byType.length ? `Finished: ${byType.join(', ')}.` : null,
          s.added ? `${plural(s.added, 'title')} new to DigShelf were added to the catalog.` : null,
          s.notOutYet ? `${plural(s.notOutYet, 'title')} aren’t out yet here, so they went on your watchlist.` : null,
          s.failed ? `${plural(s.failed, 'title')} couldn’t be added; try again later.` : null,
          'Importing the same file again is safe: nothing is added twice.',
        ]
          .filter(Boolean)
          .join(' '),
      ),
      h('div', { class: 'form-actions' }, again, h('a', { class: 'btn btn--accent', href: `/u/${encodeURIComponent(state.user.username)}` }, 'See my profile', icon('arrow'))),
    );
  }

  await show();
  return root;
}

/** A long list, shown a page at a time (hundreds of rows with posters at once is slow). */
function pagedList(className, rows, size = 30) {
  const list = h('ul', { class: className }, rows.slice(0, size));
  if (rows.length <= size) return list;
  let shown = size;
  const more = h('button', { type: 'button', class: 'btn btn--ghost btn--small hist-more' });
  const label = () => replace(more, `Show more (${(rows.length - shown).toLocaleString()} left)`);
  label();
  more.addEventListener('click', () => {
    list.append(...rows.slice(shown, shown + size));
    shown += size;
    if (shown >= rows.length) more.remove();
    else label();
  });
  return h('div', {}, list, more);
}

function statTiles(list) {
  return h(
    'div',
    { class: 'hist-stats' },
    list.map(([label, value, tone = '']) => h('div', { class: `hist-stat${tone ? ` hist-stat--${tone}` : ''}` }, h('b', {}, Number(value).toLocaleString()), h('span', {}, label))),
  );
}
