// /item/:id — the page for one movie, show or game.
//
// Data flow: the page loads everything once from /api/items/:id. Every action
// (status, like, rating, watchlist, episodes) sends one request; the server
// answers with fresh tracking data, and the page re-draws from that answer.
import { api } from '../api.js';
import { peopleRow } from '../components/people-row.js';
import { ratingBox } from '../components/rating-box.js';
import { h, icon, replace } from '../dom.js';
import {
  TYPE_LABEL,
  TYPE_PATH,
  TYPE_PLURAL,
  episodeCode,
  formatDate,
  formatRuntime,
  isFuture,
  plural,
  statusLabel,
} from '../format.js';
import { goToLogin, setTitle } from '../router.js';
import { isAdmin, state } from '../state.js';
import { busy, confirmDialog, posterImage, toast } from '../ui.js';

const SOURCE_NAME = { tmdb: 'TMDB', igdb: 'IGDB' };

export async function itemPage({ params, query }) {
  const data = await api(`/items/${encodeURIComponent(params.id)}`);
  const { item } = data;
  setTitle(item.title);

  // ── Talking to the server ──
  // Runs an action; afterwards everything is re-drawn from the server's answer.
  async function act(request, { success } = {}) {
    if (!state.user) {
      goToLogin();
      return;
    }
    try {
      const fresh = await request();
      data.me = fresh.me;
      data.community = fresh.community;
      redraw();
      if (fresh.removedLikeAndRating) toast('Back to not started — your like and rating were removed.', 'info');
      else if (success) toast(typeof success === 'function' ? success(fresh) : success);
      return fresh;
    } catch (error) {
      toast(error.message, 'error');
      throw error;
    }
  }
  const put = (path, body) => () => api(path, { method: 'PUT', body });

  // ── Header pieces ──
  const controls = h('div', { class: 'item-controls' });
  const progress = h('div', { class: 'show-progress' });
  const rating = ratingBox({
    type: item.type,
    onSave: (score) => act(put(`/me/items/${item.id}/rating`, { rating: score }), { success: 'Rating saved' }),
    onClear: () => act(() => api(`/me/items/${item.id}/rating`, { method: 'DELETE' }), { success: 'Rating cleared' }),
  });
  const episodes = item.type === 'show' ? episodeSection() : null;

  function statusControl() {
    const me = data.me;
    const current = me?.status ?? 'not_started';
    if (item.type === 'show') {
      return h(
        'div',
        { class: `status-pill status--${current}`, title: "A show's status follows the episodes you've watched" },
        h('span', { class: 'status-dot', 'aria-hidden': 'true' }),
        statusLabel('show', current),
        h('span', { class: 'muted' }, ' · from your episodes'),
      );
    }
    const options = item.type === 'movie' ? ['not_started', 'completed'] : ['not_started', 'in_progress', 'completed'];
    return h(
      'div',
      { class: 'segmented', role: 'group', 'aria-label': 'Your status' },
      options.map((status) =>
        h(
          'button',
          {
            type: 'button',
            class: `segment status--${status}${state.user && current === status ? ' is-active' : ''}`,
            'aria-pressed': String(Boolean(state.user) && current === status),
            onclick: (e) => {
              if (state.user && current === status) return;
              busy(e.currentTarget, () =>
                act(put(`/me/items/${item.id}/status`, { status }), { success: `Marked as ${statusLabel(item.type, status).toLowerCase()}` }).catch(() => {}),
              );
            },
          },
          status === 'completed' ? icon('check') : null,
          statusLabel(item.type, status),
        ),
      ),
    );
  }

  function drawControls() {
    const me = data.me;
    const started = Boolean(me?.started);
    const liked = Boolean(me?.liked);
    const listed = Boolean(me?.inWatchlist);

    const likeBtn = h(
      'button',
      {
        type: 'button',
        class: `btn btn--icon-text like-btn${liked ? ' is-on' : ''}`,
        'aria-pressed': String(liked),
        'aria-disabled': state.user && !started ? 'true' : null,
        title: state.user && !started ? `Start ${item.type === 'game' ? 'playing' : 'watching'} to like it` : null,
        onclick: (e) => {
          if (state.user && !started) return toast(`Start ${item.type === 'game' ? 'playing' : 'watching'} first, then you can like it.`, 'info');
          busy(e.currentTarget, () => act(put(`/me/items/${item.id}/like`, { liked: !liked }), { success: liked ? 'Like removed' : 'Liked!' }).catch(() => {}));
        },
      },
      icon('heart'),
      liked ? 'Liked' : 'Like',
    );

    const listBtn = h(
      'button',
      {
        type: 'button',
        class: `btn btn--icon-text watchlist-btn${listed ? ' is-on' : ''}`,
        'aria-pressed': String(listed),
        onclick: (e) =>
          busy(e.currentTarget, () =>
            act(put(`/me/items/${item.id}/watchlist`, { inWatchlist: !listed }), { success: listed ? 'Removed from your watchlist' : 'Added to your watchlist' }).catch(() => {}),
          ),
      },
      icon(listed ? 'check' : 'bookmark'),
      listed ? 'On watchlist' : 'Watchlist',
    );

    replace(controls, statusControl(), h('div', { class: 'control-buttons' }, likeBtn, listBtn));
  }

  function drawProgress() {
    if (item.type !== 'show') return;
    const me = data.me;
    const total = data.episodes.filter((e) => !isFuture(e.airDate)).length;
    const watched = me?.watchedCount ?? 0;
    const pct = total ? Math.round((Math.min(watched, total) / total) * 100) : 0;
    const next = me?.nextEpisode;
    let cta = null;
    if (state.user && next && watched > 0) {
      cta = isFuture(next.airDate)
        ? h('div', { class: 'next-up muted' }, `Next: ${episodeCode(next.season, next.episode)} airs ${formatDate(next.airDate)}`)
        : h('button', { type: 'button', class: 'btn btn--accent continue-btn', onclick: () => episodes.focusEpisode(next.id) }, icon('play'), `Continue ${episodeCode(next.season, next.episode)} · ${next.title}`);
    } else if (state.user && watched > 0 && !next) {
      cta = h('div', { class: 'next-up muted' }, 'All caught up 🎉');
    }
    replace(
      progress,
      h(
        'div',
        { class: 'progress-line' },
        h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(watched), 'aria-label': 'Episodes watched' }, h('span', { style: { width: `${pct}%` } })),
        h('span', { class: 'progress-text' }, state.user ? `${watched} / ${plural(total, 'episode')}` : plural(total, 'episode')),
      ),
      cta,
    );
  }

  function redraw() {
    drawControls();
    drawProgress();
    rating.update({ me: data.me, community: data.community, loggedIn: Boolean(state.user) });
    episodes?.update();
  }

  // ── Episodes (shows) ──
  function episodeSection() {
    const seasons = [...new Set(data.episodes.map((e) => e.season))];
    const wantedEpisode = Number(query.get('ep')) || null;
    const startEp = data.episodes.find((e) => e.id === wantedEpisode) || data.episodes.find((e) => e.id === data.me?.nextEpisode?.id);
    let season = startEp?.season ?? seasons[0];

    const bubbles = h('div', { class: 'season-bubbles', role: 'tablist', 'aria-label': 'Seasons' });
    const list = h('div', { class: 'episode-grid', role: 'tabpanel' });
    const markAll = h('button', { type: 'button', class: 'btn btn--ghost btn--small' }, icon('check'), 'Mark all watched');
    const unmarkAll = h('button', { type: 'button', class: 'btn btn--ghost btn--small' }, 'Unmark all');

    markAll.addEventListener('click', async () => {
      if (!state.user) return goToLogin();
      const ok = await confirmDialog({ title: 'Mark every episode watched?', message: `All aired episodes of ${item.title} will be marked as watched.`, confirmLabel: 'Mark all watched' });
      if (ok) busy(markAll, () => act(put(`/me/items/${item.id}/episodes`, { watched: true }), { success: 'All episodes marked watched' }).catch(() => {}));
    });
    unmarkAll.addEventListener('click', async () => {
      if (!state.user) return goToLogin();
      const ok = await confirmDialog({
        title: 'Unmark every episode?',
        message: 'This clears your progress for this show. Your like and rating will be removed too, since the show goes back to not started.',
        confirmLabel: 'Unmark all',
        danger: true,
      });
      if (ok) busy(unmarkAll, () => act(put(`/me/items/${item.id}/episodes`, { watched: false }), { success: 'Progress cleared' }).catch(() => {}));
    });

    const watchedSet = () => new Set(data.me?.watchedEpisodeIds ?? []);

    function drawBubbles() {
      const watched = watchedSet();
      replace(
        bubbles,
        seasons.map((n) => {
          const eps = data.episodes.filter((e) => e.season === n && !isFuture(e.airDate));
          const complete = eps.length > 0 && eps.every((e) => watched.has(e.id));
          return h(
            'button',
            {
              type: 'button',
              role: 'tab',
              class: `season-bubble${n === season ? ' is-active' : ''}${complete ? ' is-complete' : ''}`,
              'aria-selected': String(n === season),
              onclick: () => {
                season = n;
                drawBubbles();
                drawList();
              },
            },
            `Season ${n}`,
            complete ? icon('check') : null,
          );
        }),
      );
    }

    function drawList() {
      const watched = watchedSet();
      replace(
        list,
        data.episodes
          .filter((e) => e.season === season)
          .map((e) => {
            const isWatched = watched.has(e.id);
            const upcoming = isFuture(e.airDate);
            const toggle = h(
              'button',
              {
                type: 'button',
                class: `ep-toggle${isWatched ? ' is-on' : ''}`,
                'aria-pressed': String(isWatched),
                'aria-label': `${isWatched ? 'Unmark' : 'Mark'} ${episodeCode(e.season, e.episode)} watched`,
                disabled: upcoming,
                onclick: (ev) =>
                  busy(ev.currentTarget, () =>
                    act(put(`/me/episodes/${e.id}/watched`, { watched: !isWatched }), {
                      success: `${episodeCode(e.season, e.episode)} ${isWatched ? 'unmarked' : 'watched'}`,
                    }).catch(() => {}),
                  ),
              },
              icon('check'),
            );
            return h(
              'div',
              { class: `episode-card glass${isWatched ? ' is-watched' : ''}${upcoming ? ' is-upcoming' : ''}`, id: `ep-${e.id}` },
              h(
                'div',
                { class: 'ep-text' },
                h('div', { class: 'ep-code' }, `S${e.season} · E${e.episode}`),
                h('div', { class: 'ep-title' }, e.title || `Episode ${e.episode}`),
                h('div', { class: 'ep-meta' }, [formatRuntime(e.runtimeMinutes), upcoming ? `Airs ${formatDate(e.airDate)}` : formatDate(e.airDate)].filter(Boolean).join(' · ')),
              ),
              toggle,
            );
          }),
      );
    }

    function focusEpisode(episodeId) {
      const ep = data.episodes.find((e) => e.id === episodeId);
      if (!ep) return;
      if (ep.season !== season) {
        season = ep.season;
        drawBubbles();
        drawList();
      }
      const card = document.getElementById(`ep-${episodeId}`);
      card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card?.classList.remove('is-highlight');
      void card?.offsetWidth; // restart the animation
      card?.classList.add('is-highlight');
      card?.querySelector('.ep-toggle')?.focus({ preventScroll: true });
    }

    const el = data.episodes.length
      ? h(
          'section',
          { class: 'episodes-section', id: 'episodes' },
          h('div', { class: 'section-head' }, h('h2', {}, 'Episodes'), h('div', { class: 'section-actions' }, markAll, unmarkAll)),
          bubbles,
          list,
        )
      : h('section', { class: 'episodes-section' }, h('h2', {}, 'Episodes'), h('p', { class: 'muted' }, 'No episodes listed yet.'));

    if (wantedEpisode) setTimeout(() => focusEpisode(wantedEpisode), 300);

    return {
      el,
      focusEpisode,
      update() {
        if (!data.episodes.length) return;
        drawBubbles();
        drawList();
      },
    };
  }

  // ── Layout ──
  const meta = [
    formatDate(item.releaseDate, { month: 'long' }) ?? 'Release date TBA',
    item.type === 'show'
      ? (() => {
          const seasons = new Set(data.episodes.map((e) => e.season)).size;
          return seasons ? `${plural(seasons, 'season')} · ${plural(data.episodes.length, 'episode')}` : null;
        })()
      : null,
    item.runtimeMinutes ? (item.type === 'game' ? `${formatRuntime(item.runtimeMinutes)} to beat` : item.type === 'show' ? `${formatRuntime(item.runtimeMinutes)} per episode` : formatRuntime(item.runtimeMinutes)) : null,
    item.studio,
  ].filter(Boolean);

  // Merge crew so one person with several jobs gets one card ("Director, Writer").
  const crew = [];
  for (const c of data.crew) {
    const existing = crew.find((x) => x.personId === c.personId);
    if (existing) existing.role += `, ${c.role}`;
    else crew.push({ ...c });
  }

  const hero = h(
    'section',
    { class: 'item-hero' },
    h('div', { class: 'hero-backdrop', 'aria-hidden': 'true', style: item.posterUrl ? { '--poster': `url(${JSON.stringify(item.posterUrl)})` } : {} }),
    h(
      'div',
      { class: 'hero-inner' },
      h('div', { class: `hero-poster type-${item.type}` }, posterImage(item.posterUrl, item.title)),
      h(
        'div',
        { class: 'hero-text' },
        h(
          'div',
          { class: 'hero-top' },
          h('a', { class: `type-pill type-${item.type}`, href: TYPE_PATH[item.type] }, TYPE_LABEL[item.type]),
          isAdmin() ? h('a', { class: 'btn btn--ghost btn--small', href: `/admin/items/${item.id}` }, icon('edit'), 'Edit') : null,
        ),
        h('h1', { class: 'item-title' }, item.title),
        h('p', { class: 'item-meta' }, meta.flatMap((m, i) => (i ? [h('span', { class: 'dot', 'aria-hidden': 'true' }, '·'), m] : [m]))),
        controls,
        progress,
        item.description ? h('p', { class: 'item-description' }, item.description) : h('p', { class: 'item-description muted' }, 'No description yet.'),
        rating.el,
      ),
    ),
  );

  redraw();

  return h(
    'article',
    { class: `item-page type-${item.type}` },
    hero,
    h(
      'div',
      { class: 'item-body' },
      peopleRow('Cast', data.cast),
      peopleRow('Crew', crew),
      episodes?.el,
      item.source !== 'manual'
        ? h(
            'p',
            { class: 'source-credit muted' },
            `Data from ${SOURCE_NAME[item.source]}`,
            item.sourceUrl ? [' · ', h('a', { href: item.sourceUrl, target: '_blank', rel: 'noopener' }, `View on ${SOURCE_NAME[item.source]}`, icon('external'))] : null,
          )
        : null,
      h('p', { class: 'back-link' }, h('a', { href: TYPE_PATH[item.type] }, `← All ${TYPE_PLURAL[item.type]}`)),
    ),
  );
}
