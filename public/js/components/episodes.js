// The episodes section of a show page.
//
// Layout: a season rail on the left (each season with its own progress), and
// the chosen season's episodes on the right as compact rows. A watched episode
// can be rated 1–10 with one click; the community average sits next to it.
import { api } from '../api.js';
import { h, icon, replace } from '../dom.js';
import { episodeCode, formatDate, formatRuntime, isFuture, plural } from '../format.js';
import { goToLogin } from '../router.js';
import { state } from '../state.js';
import { busy, confirmDialog } from '../ui.js';

/**
 * @param data   the item page data (episodes, me, community) — read live on every draw
 * @param act    the item page's action runner (sends, then re-draws everything)
 */
export function episodesSection({ item, data, act, initialEpisodeId }) {
  const put = (path, body) => () => api(path, { method: 'PUT', body });
  const seasons = [...new Set(data.episodes.map((e) => e.season))];
  const startEp = data.episodes.find((e) => e.id === initialEpisodeId) || data.episodes.find((e) => e.id === data.me?.nextEpisode?.id);
  let season = startEp?.season ?? seasons[0];
  let ratingOpenFor = null; // the episode whose 1–10 picker is open

  const rail = h('nav', { class: 'season-rail', 'aria-label': 'Seasons' });
  const panel = h('div', { class: 'season-panel' });

  const watchedSet = () => new Set(data.me?.watchedEpisodeIds ?? []);
  const aired = (eps) => eps.filter((e) => !isFuture(e.airDate));
  const seasonEpisodes = (n) => data.episodes.filter((e) => e.season === n);

  function seasonLabel(n) {
    return n === 0 ? 'Specials' : `Season ${n}`;
  }

  function drawRail() {
    const watched = watchedSet();
    replace(
      rail,
      seasons.map((n) => {
        const eps = aired(seasonEpisodes(n));
        const done = eps.filter((e) => watched.has(e.id)).length;
        const pct = eps.length ? Math.round((done / eps.length) * 100) : 0;
        const complete = eps.length > 0 && done === eps.length;
        return h(
          'button',
          {
            type: 'button',
            class: `season-tab${n === season ? ' is-active' : ''}${complete ? ' is-complete' : ''}`,
            'aria-current': n === season ? 'true' : null,
            onclick: () => {
              season = n;
              ratingOpenFor = null;
              draw();
            },
          },
          h('span', { class: 'season-tab-name' }, seasonLabel(n), complete ? icon('check') : null),
          h('span', { class: 'season-tab-count' }, state.user ? `${done}/${eps.length}` : plural(seasonEpisodes(n).length, 'ep', 'eps')),
          h('span', { class: 'season-tab-bar', 'aria-hidden': 'true' }, h('span', { style: { width: `${state.user ? pct : 0}%` } })),
        );
      }),
    );
  }

  async function markSeason(watched) {
    if (!state.user) return goToLogin();
    const label = seasonLabel(season);
    if (!watched) {
      const ok = await confirmDialog({
        title: `Unmark ${label}?`,
        message: `Every episode of ${label} goes back to unwatched. If nothing else is watched, your like and rating are removed too.`,
        confirmLabel: 'Unmark season',
        danger: true,
      });
      if (!ok) return;
    }
    await act(put(`/me/items/${item.id}/episodes`, { watched, season }), { success: watched ? `${label} marked watched` : `${label} unmarked` }).catch(() => {});
  }

  function ratingControl(e, myRating, avg) {
    const open = ratingOpenFor === e.id;
    const avgText = avg ? h('span', { class: 'ep-avg', title: `Average of ${plural(avg.count, 'rating')}` }, icon('star'), avg.average.toFixed(1)) : null;
    if (!state.user || !watchedSet().has(e.id)) return h('div', { class: 'ep-rating' }, avgText);
    const button = h(
      'button',
      {
        type: 'button',
        class: `ep-rate-btn${myRating ? ' has-rating' : ''}${open ? ' is-open' : ''}`,
        'aria-expanded': String(open),
        'aria-label': myRating ? `Your rating: ${myRating} out of 10. Change it` : `Rate ${episodeCode(e.season, e.episode)} from 1 to 10`,
        onclick: () => {
          ratingOpenFor = open ? null : e.id;
          drawPanel();
          if (!open) document.querySelector(`#ep-${e.id} .ep-scale button`)?.focus();
        },
      },
      myRating ? [h('b', {}, String(myRating)), h('span', { class: 'muted' }, '/10')] : 'Rate',
    );
    return h('div', { class: 'ep-rating' }, avgText, button);
  }

  function scale(e, myRating) {
    const pick = (value) => (ev) =>
      busy(ev.currentTarget, async () => {
        ratingOpenFor = null;
        await act(put(`/me/episodes/${e.id}/rating`, { rating: value }), {
          success: value ? `${episodeCode(e.season, e.episode)} rated ${value}/10` : 'Episode rating cleared',
        }).catch(() => {});
      });
    return h(
      'div',
      { class: 'ep-scale', role: 'group', 'aria-label': `Rate ${episodeCode(e.season, e.episode)}` },
      Array.from({ length: 10 }, (_, i) => i + 1).map((n) =>
        h(
          'button',
          {
            type: 'button',
            class: `ep-scale-n${n === myRating ? ' is-on' : ''}`,
            style: { '--hue': String(Math.round(((n - 1) / 9) * 130)) },
            'aria-pressed': String(n === myRating),
            onclick: pick(n),
          },
          String(n),
        ),
      ),
      myRating ? h('button', { type: 'button', class: 'ep-scale-clear', onclick: pick(null) }, 'Clear') : null,
      h('button', { type: 'button', class: 'ep-scale-close', 'aria-label': 'Close', onclick: () => { ratingOpenFor = null; drawPanel(); } }, icon('x')),
    );
  }

  function episodeRow(e) {
    const watched = watchedSet().has(e.id);
    const upcoming = isFuture(e.airDate);
    const myRating = data.me?.episodeRatings?.[e.id] ?? null;
    const avg = data.community?.episodeRatings?.[e.id] ?? null;
    const isNext = data.me?.nextEpisode?.id === e.id && (data.me?.watchedCount ?? 0) > 0;
    const toggle = h(
      'button',
      {
        type: 'button',
        class: `ep-check${watched ? ' is-on' : ''}`,
        'aria-pressed': String(watched),
        'aria-label': `${watched ? 'Unmark' : 'Mark'} ${episodeCode(e.season, e.episode)} watched`,
        disabled: upcoming,
        title: upcoming ? `Airs ${formatDate(e.airDate)}` : null,
        onclick: (ev) => {
          if (!state.user) return goToLogin();
          busy(ev.currentTarget, () =>
            act(put(`/me/episodes/${e.id}/watched`, { watched: !watched }), {
              success: `${episodeCode(e.season, e.episode)} ${watched ? 'unmarked' : 'watched'}`,
            }).catch(() => {}),
          );
        },
      },
      icon('check'),
    );
    return h(
      'li',
      { class: `ep-row${watched ? ' is-watched' : ''}${upcoming ? ' is-upcoming' : ''}${isNext ? ' is-next' : ''}`, id: `ep-${e.id}` },
      h(
        'div',
        { class: 'ep-main' },
        toggle,
        h('span', { class: 'ep-num', 'aria-hidden': 'true' }, String(e.episode).padStart(2, '0')),
        h(
          'div',
          { class: 'ep-text' },
          h('div', { class: 'ep-title' }, h('span', { class: 'sr-only' }, `${episodeCode(e.season, e.episode)}: `), e.title || `Episode ${e.episode}`, isNext ? h('span', { class: 'ep-next-tag' }, 'Up next') : null),
          h(
            'div',
            { class: 'ep-meta' },
            [upcoming ? `Airs ${formatDate(e.airDate)}` : formatDate(e.airDate), formatRuntime(e.runtimeMinutes)].filter(Boolean).join(' · ') || ' ',
          ),
        ),
        ratingControl(e, myRating, avg),
      ),
      ratingOpenFor === e.id ? scale(e, myRating) : null,
    );
  }

  function drawPanel() {
    const eps = seasonEpisodes(season);
    const watched = watchedSet();
    const airedEps = aired(eps);
    const done = airedEps.filter((e) => watched.has(e.id)).length;
    const runtime = eps.reduce((sum, e) => sum + (e.runtimeMinutes || 0), 0);
    replace(
      panel,
      h(
        'div',
        { class: 'season-head' },
        h(
          'div',
          {},
          h('h3', {}, seasonLabel(season)),
          h(
            'p',
            { class: 'muted' },
            [plural(eps.length, 'episode'), runtime ? formatRuntime(runtime) : null, state.user ? `${done} of ${airedEps.length} watched` : null].filter(Boolean).join(' · '),
          ),
        ),
        h(
          'div',
          { class: 'season-actions' },
          done < airedEps.length
            ? h('button', { type: 'button', class: 'btn btn--small btn--accent-soft', onclick: (ev) => busy(ev.currentTarget, () => markSeason(true)) }, icon('check'), 'Mark season watched')
            : null,
          state.user && done > 0
            ? h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: (ev) => busy(ev.currentTarget, () => markSeason(false)) }, 'Unmark season')
            : null,
        ),
      ),
      h('ol', { class: 'ep-list' }, eps.map(episodeRow)),
    );
  }

  function draw() {
    drawRail();
    drawPanel();
  }

  function focusEpisode(episodeId) {
    const ep = data.episodes.find((e) => e.id === episodeId);
    if (!ep) return;
    if (ep.season !== season) {
      season = ep.season;
      draw();
    }
    const row = document.getElementById(`ep-${episodeId}`);
    row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row?.classList.remove('is-highlight');
    void row?.offsetWidth; // restart the animation
    row?.classList.add('is-highlight');
    row?.querySelector('.ep-check')?.focus({ preventScroll: true });
  }

  async function markAll(watched) {
    if (!state.user) return goToLogin();
    const ok = await confirmDialog(
      watched
        ? { title: 'Mark every episode watched?', message: `All aired episodes of ${item.title} will be marked as watched.`, confirmLabel: 'Mark all watched' }
        : {
            title: 'Unmark every episode?',
            message: 'This clears your progress for this show. Your like, rating and favorite are removed too, since the show goes back to not started.',
            confirmLabel: 'Unmark all',
            danger: true,
          },
    );
    if (ok) await act(put(`/me/items/${item.id}/episodes`, { watched }), { success: watched ? 'All episodes marked watched' : 'Progress cleared' }).catch(() => {});
  }

  // Escape closes an open rating picker.
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ratingOpenFor) {
      const id = ratingOpenFor;
      ratingOpenFor = null;
      drawPanel();
      document.querySelector(`#ep-${id} .ep-rate-btn`)?.focus();
    }
  });

  const el = data.episodes.length
    ? h(
        'section',
        { class: 'episodes-section', id: 'episodes' },
        h(
          'div',
          { class: 'section-head' },
          h('h2', {}, 'Episodes'),
          h(
            'div',
            { class: 'section-actions' },
            h('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: (ev) => busy(ev.currentTarget, () => markAll(true)) }, icon('check'), 'Mark all watched'),
            h('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: (ev) => busy(ev.currentTarget, () => markAll(false)) }, 'Unmark all'),
          ),
        ),
        h('div', { class: 'episodes-layout' }, rail, panel),
      )
    : h('section', { class: 'episodes-section' }, h('h2', {}, 'Episodes'), h('p', { class: 'muted' }, 'No episodes listed yet.'));

  if (initialEpisodeId) setTimeout(() => focusEpisode(initialEpisodeId), 300);

  return {
    el,
    focusEpisode,
    update() {
      if (data.episodes.length) draw();
    },
  };
}

