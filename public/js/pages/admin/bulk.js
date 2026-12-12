// /admin/bulk-import — import a whole list (e.g. 200 popular movies) in one go.
// The import runs on the server; this page shows its progress, checking every 1.5 seconds.
import { api } from '../../api.js';
import { h, icon, replace } from '../../dom.js';
import { TYPE_PATH, TYPE_PLURAL } from '../../format.js';
import { setTitle } from '../../router.js';
import { busy, inlineMessage, toast } from '../../ui.js';
import { adminHead, field } from './common.js';

const COUNTS = [20, 50, 100, 200, 500, 1000];
const SOURCE = { movie: 'TMDB', show: 'TMDB', game: 'IGDB' };
const HINT = {
  movie: 'Movies are quick: about 100 a minute.',
  show: 'Shows take longer, because every season’s episodes come too: roughly 10–30 a minute.',
  game: 'Games follow IGDB’s speed limit: about 60 a minute.',
};

export async function adminBulkImport() {
  setTitle('Bulk import');
  const initial = await api('/admin/bulk-import');
  const { lists } = initial;
  let type = 'movie';

  const message = h('div', { 'aria-live': 'polite' });
  const progressEl = h('section', { class: 'glass bulk-progress', 'aria-live': 'polite' });
  const listSelect = h('select', { class: 'select', name: 'list' });
  const countSelect = h('select', { class: 'select', name: 'count' }, COUNTS.map((n) => h('option', { value: n, selected: n === 100 }, String(n))));
  const hint = h('p', { class: 'muted small' });
  const start = h('button', { type: 'submit', class: 'btn btn--accent' }, icon('download'), 'Start import');

  function drawLists() {
    replace(listSelect, lists[type].map((l) => h('option', { value: l.id }, l.label)));
    hint.textContent = `From ${SOURCE[type]}. ${HINT[type]} Titles already in DigShelf are skipped.`;
  }

  const typePills = h(
    'div',
    { class: 'pill-group', role: 'group', 'aria-label': 'What to import' },
    Object.keys(lists).map((value) =>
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
          drawLists();
        },
      }, TYPE_PLURAL[value]),
    ),
  );

  // ── Progress ──
  let timer = null;
  // The progress panel is redrawn every 1.5 s; remember whether "Recent problems"
  // is open (and where it was scrolled) so it doesn't snap shut while being read.
  let problemsOpen = false;
  let problemsScroll = 0;
  function problemsPanel(errors) {
    const list = h('ul', {}, errors.map((e) => h('li', {}, e)));
    const panel = h('details', { class: 'bulk-errors', open: problemsOpen }, h('summary', {}, `Recent problems (${errors.length})`), list);
    panel.addEventListener('toggle', () => (problemsOpen = panel.open));
    list.addEventListener('scroll', () => (problemsScroll = list.scrollTop));
    requestAnimationFrame(() => (list.scrollTop = problemsScroll));
    return panel;
  }
  function drawJob(job) {
    if (!job) return replace(progressEl, h('p', { class: 'muted' }, 'No bulk import has run since the server last started.'));
    const running = job.status === 'running';
    const pct = job.total ? Math.round((job.processed / job.total) * 100) : 0;
    const cancel = h('button', { type: 'button', class: 'btn btn--ghost btn--small' }, icon('x'), 'Stop');
    cancel.addEventListener('click', () =>
      busy(cancel, async () => {
        drawJob((await api('/admin/bulk-import/cancel', { method: 'POST' })).job);
        toast('Stopping after the titles in progress finish…', 'info');
      }),
    );
    const stat = (label, value, cls = '') => h('div', { class: `bulk-stat ${cls}` }, h('b', {}, value), h('span', { class: 'muted' }, label));
    replace(
      progressEl,
      h(
        'div',
        { class: 'section-head' },
        h('h2', {}, running ? 'Importing' : job.status === 'done' ? 'Done' : job.status === 'cancelled' ? 'Stopped' : 'Failed', ' · ', `${job.listLabel} ${TYPE_PLURAL[job.type].toLowerCase()}`),
        running ? cancel : null,
      ),
      h(
        'div',
        { class: 'progress-line' },
        h('div', { class: `progress${running ? ' is-running' : ''}` }, h('span', { style: { width: `${job.total ? pct : running ? 3 : 100}%` } })),
        h('span', { class: 'progress-text' }, job.total ? `${job.processed} / ${job.total}` : job.phase),
      ),
      h('div', { class: 'bulk-stats' }, stat('imported', job.imported, 'is-good'), stat('already here', job.skipped), stat('failed', job.failed, job.failed ? 'is-bad' : '')),
      running && job.current ? h('p', { class: 'muted small' }, `Now: ${job.current}`) : null,
      job.status === 'failed' ? h('p', { class: 'inline-msg inline-msg--error' }, job.phase) : null,
      job.errors.length ? problemsPanel(job.errors) : null,
      running ? h('p', { class: 'muted small' }, 'Keep this page open: on the free hosting plan the server sleeps when no one is visiting.') : null,
      !running && job.imported ? h('a', { class: 'btn btn--ghost btn--small', href: TYPE_PATH[job.type] }, `See ${TYPE_PLURAL[job.type].toLowerCase()}`, icon('arrow')) : null,
    );
    start.disabled = running;

    clearTimeout(timer);
    if (running) {
      timer = setTimeout(async () => {
        if (!progressEl.isConnected) return; // the admin left this page
        try {
          const latest = (await api('/admin/bulk-import')).job;
          drawJob(latest);
          if (latest && latest.status !== 'running') toast(`Bulk import finished: ${latest.imported} imported`);
        } catch {
          timer = setTimeout(() => drawJob(job), 3000); // try again shortly
        }
      }, 1500);
    }
  }

  const form = h(
    'form',
    { class: 'glass import-form', novalidate: true },
    typePills,
    h('div', { class: 'field-row' }, field('List', listSelect), field('How many', countSelect)),
    hint,
    message,
    h('div', { class: 'form-actions' }, start),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    inlineMessage(message, null);
    busy(start, async () => {
      try {
        const { job } = await api('/admin/bulk-import', { method: 'POST', body: { type, list: listSelect.value, count: Number(countSelect.value) } });
        drawJob(job);
      } catch (error) {
        inlineMessage(message, error.message);
      }
    }).then(() => (start.disabled = progressEl.querySelector('.is-running') !== null));
  });

  drawLists();
  drawJob(initial.job);

  return h(
    'div',
    { class: 'admin-page' },
    adminHead('Bulk import', 'Fill the catalog from a ready-made list, like the most popular movies.'),
    form,
    progressEl,
  );
}
