// /admin/checks — titles whose length is much bigger than usual for their type.
// Imports aren't checked by a person, so this is where a wrong time-to-beat or
// runtime shows up. Each row: fix it in the editor, or mark it as correct.
import { api } from '../../api.js';
import { h, icon, replace } from '../../dom.js';
import { TYPE_LABEL, TYPE_PLURAL, formatRuntime, plural, year } from '../../format.js';
import { setTitle } from '../../router.js';
import { busy, confirmDialog, toast } from '../../ui.js';
import { adminHead } from './common.js';

const SOURCE_NAME = { tmdb: 'TMDB', igdb: 'IGDB', manual: 'Added by hand' };
const LENGTH_WORD = { movie: 'runtime', show: 'episode length', game: 'time to beat' };
const hours = (min) => (min >= 120 ? `${Math.round(min / 6) / 10} h` : formatRuntime(min));

export async function adminChecks({ query }) {
  setTitle('Length check');
  let factor = Number(query.get('factor')) || 3;
  let type = ['movie', 'show', 'game'].includes(query.get('type')) ? query.get('type') : 'all';
  let data = await api(`/admin/checks/length?factor=${factor}`);

  const statsEl = h('div', { class: 'check-stats' });
  const controlsEl = h('div', { class: 'check-controls' });
  const listEl = h('div', { class: 'admin-list' });

  const setUrl = () => {
    const params = new URLSearchParams();
    if (factor !== 3) params.set('factor', factor);
    if (type !== 'all') params.set('type', type);
    history.replaceState(null, '', `/admin/checks${params.size ? `?${params}` : ''}`);
  };

  async function reload() {
    data = await api(`/admin/checks/length?factor=${factor}`);
    draw();
  }

  function drawStats() {
    replace(
      statsEl,
      ...['movie', 'show', 'game'].map((t) => {
        const s = data.stats[t];
        const flagged = data.flagged.filter((f) => f.type === t).length;
        return h(
          'div',
          { class: `check-stat glass type-${t}` },
          h('span', { class: 'check-stat-type' }, TYPE_PLURAL[t]),
          s
            ? [
                h('b', {}, hours(s.median)),
                h('span', { class: 'muted small' }, `usual ${LENGTH_WORD[t]} · average ${hours(s.average)} · ${plural(s.count, 'title')}`),
                h('span', { class: `check-stat-flag${flagged ? ' has-flags' : ''}` }, flagged ? `${flagged} look too long` : 'All look fine'),
              ]
            : h('span', { class: 'muted small' }, 'No lengths yet'),
        );
      }),
    );
  }

  function drawControls() {
    const chip = (label, active, onClick) => {
      const b = h('button', { type: 'button', class: `chip${active ? ' is-active' : ''}`, 'aria-pressed': String(active) }, label);
      b.addEventListener('click', onClick);
      return b;
    };
    const count = (t) => data.flagged.filter((f) => t === 'all' || f.type === t).length;
    const reset = data.okCount
      ? (() => {
          const b = h('button', { type: 'button', class: 'btn btn--ghost btn--small' }, icon('refresh'), `Show ${data.okCount} marked as correct again`);
          b.addEventListener('click', async () => {
            if (!(await confirmDialog({ title: 'Check them again?', message: 'Every title you marked as correct comes back to this list if it is still much longer than usual.', confirmLabel: 'Show them again' }))) return;
            busy(b, async () => {
              await api('/admin/checks/length/reset', { method: 'POST' });
              toast('Marks cleared');
              await reload();
            });
          });
          return b;
        })()
      : null;
    replace(
      controlsEl,
      h(
        'div',
        { class: 'chip-row', role: 'group', 'aria-label': 'How much longer than usual' },
        h('span', { class: 'muted small' }, 'Flag titles longer than'),
        ...data.factors.map((f) =>
          chip(`${f}×`, f === factor, async () => {
            factor = f;
            setUrl();
            await reload();
          }),
        ),
        h('span', { class: 'muted small' }, 'the usual length'),
      ),
      h(
        'div',
        { class: 'chip-row', role: 'group', 'aria-label': 'Type' },
        ...['all', 'game', 'movie', 'show'].map((t) =>
          chip(`${t === 'all' ? 'All' : TYPE_PLURAL[t]} · ${count(t)}`, t === type, () => {
            type = t;
            setUrl();
            draw();
          }),
        ),
        reset,
      ),
    );
  }

  function row(f) {
    const usual = data.stats[f.type]?.median;
    const ok = h('button', { type: 'button', class: 'btn btn--ghost btn--small', title: 'The length is right — stop flagging this title' }, icon('check'), "It's correct");
    const el = h(
      'div',
      { class: 'check-row glass' },
      h('a', { class: 'check-poster', href: `/item/${f.id}` }, f.posterUrl ? h('img', { src: f.posterUrl, alt: '', loading: 'lazy' }) : h('span', {}, icon(f.type === 'game' ? 'gamepad' : f.type === 'show' ? 'tv' : 'film'))),
      h(
        'div',
        { class: 'check-main' },
        h('a', { class: 'check-title', href: `/item/${f.id}` }, f.title, f.releaseDate ? h('span', { class: 'muted' }, ` (${year(f.releaseDate)})`) : null),
        h(
          'p',
          { class: 'muted small' },
          `${TYPE_LABEL[f.type]} · ${SOURCE_NAME[f.source] || f.source}`,
          f.runtimeLocked ? ' · length fixed by hand' : null,
          f.sourceUrl ? [' · ', h('a', { href: f.sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, `Open on ${SOURCE_NAME[f.source]}`, icon('external'))] : null,
        ),
      ),
      h(
        'div',
        { class: 'check-length' },
        h('b', {}, hours(f.runtimeMinutes)),
        h('span', { class: 'muted small' }, `${f.runtimeMinutes.toLocaleString()} min · usual ${hours(usual)}`),
        h('span', { class: `check-ratio${f.ratio >= 10 ? ' is-severe' : ''}` }, `${f.ratio}× usual`),
      ),
      h('div', { class: 'check-actions' }, h('a', { class: 'btn btn--accent btn--small', href: `/admin/items/${f.id}?from=checks` }, icon('edit'), 'Fix'), ok),
    );
    ok.addEventListener('click', () =>
      busy(ok, async () => {
        try {
          await api(`/admin/checks/length/${f.id}/ok`, { method: 'POST' });
          data.flagged = data.flagged.filter((x) => x.id !== f.id);
          data.okCount += 1;
          toast(`“${f.title}” marked as correct`);
          draw();
        } catch (error) {
          toast(error.message, 'error');
        }
      }),
    );
    return el;
  }

  function draw() {
    drawStats();
    drawControls();
    const rows = data.flagged.filter((f) => type === 'all' || f.type === type);
    replace(
      listEl,
      ...(rows.length
        ? rows.map(row)
        : [h('div', { class: 'empty-state glass' }, h('span', { class: 'check-ok-icon' }, icon('check')), h('h3', {}, 'Nothing to check'), h('p', { class: 'muted' }, `No ${type === 'all' ? 'title' : TYPE_LABEL[type].toLowerCase()} is more than ${factor}× the usual length.`))]),
    );
  }

  draw();
  return h(
    'section',
    { class: 'container page admin-page' },
    adminHead('Length check', 'Titles much longer than usual for their type. Imports aren’t checked by a person, so a wrong time to beat or runtime shows up here. “Usual” is the middle length of all titles of that type, so a few broken ones can’t push it up. A length you fix stays fixed when the title is refreshed.'),
    statsEl,
    controlsEl,
    listEl,
  );
}
