// /watchlist — private to the logged-in user.
import { api } from '../api.js';
import { posterCard, showBadge } from '../components/card.js';
import { h, icon, replace } from '../dom.js';
import { episodeCode, formatRuntime, plural } from '../format.js';
import { setTitle } from '../router.js';
import { busy, posterImage, toast } from '../ui.js';

const FILTERS = { all: 'All', movie: 'Movies', show: 'TV Shows', game: 'Games' };
const SORTS = {
  added: ['Recently added', (a, b) => String(b.me.watchlistAddedAt).localeCompare(String(a.me.watchlistAddedAt))],
  release: ['Release date', (a, b) => String(b.releaseDate ?? '9999').localeCompare(String(a.releaseDate ?? '9999'))],
  title: ['Title', (a, b) => a.title.localeCompare(b.title)],
  type: ['Type', (a, b) => a.type.localeCompare(b.type) || a.title.localeCompare(b.title)],
};

/** Minutes left to finish a title (unknown → null). */
function timeLeft(item) {
  if (item.me.status === 'completed') return null;
  if (item.type === 'show') return item.me.remainingMinutes || null;
  return item.runtimeMinutes ?? null;
}

export async function watchlistPage() {
  setTitle('Watchlist');
  let data = await api('/me/watchlist');
  const view = { filter: 'all', search: '', sort: 'added' };

  const statsEl = h('div', { class: 'stat-tiles' });
  const upNextEl = h('div');
  const gridEl = h('div');
  const countEl = h('p', { class: 'muted' });

  async function reload() {
    data = await api('/me/watchlist');
    draw();
  }

  async function act(button, request, message) {
    await busy(button, async () => {
      try {
        await request();
        toast(message);
        await reload(); // show the server's truth
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }

  function cardActions(item) {
    const remove = h(
      'button',
      { type: 'button', class: 'card-action', title: 'Remove from watchlist', onclick: (e) => act(e.currentTarget, () => api(`/me/items/${item.id}/watchlist`, { method: 'PUT', body: { inWatchlist: false } }), `Removed ${item.title}`) },
      icon('x'),
      'Remove',
    );
    if (item.me.status !== 'not_started') return [remove];
    let start;
    if (item.type === 'show') {
      const first = item.me.nextEpisode;
      start = first
        ? h('button', { type: 'button', class: 'card-action card-action--accent', title: `Mark ${episodeCode(first.season, first.episode)} watched`, onclick: (e) => act(e.currentTarget, () => api(`/me/episodes/${first.id}/watched`, { method: 'PUT', body: { watched: true } }), `Started ${item.title} — ${episodeCode(first.season, first.episode)} watched`) }, icon('play'), 'Start watching')
        : null;
    } else if (item.type === 'game') {
      start = h('button', { type: 'button', class: 'card-action card-action--accent', onclick: (e) => act(e.currentTarget, () => api(`/me/items/${item.id}/status`, { method: 'PUT', body: { status: 'in_progress' } }), `Now playing ${item.title}`) }, icon('play'), 'Start playing');
    } else {
      start = h('button', { type: 'button', class: 'card-action card-action--accent', onclick: (e) => act(e.currentTarget, () => api(`/me/items/${item.id}/status`, { method: 'PUT', body: { status: 'completed' } }), `Marked ${item.title} as watched`) }, icon('check'), 'Mark watched');
    }
    return [start, remove].filter(Boolean);
  }

  function drawStats() {
    const count = (type) => data.items.filter((i) => i.type === type).length;
    const candidates = data.items.map((i) => ({ item: i, left: timeLeft(i) })).filter((x) => x.left);
    const quickest = candidates.sort((a, b) => a.left - b.left)[0];
    const tile = (label, value, type, extra) =>
      h('div', { class: `stat-tile glass${type ? ` type-${type}` : ''}` }, h('div', { class: 'stat-value' }, value), h('div', { class: 'stat-label' }, label), extra);
    replace(
      statsEl,
      tile('Movies', count('movie'), 'movie'),
      tile('TV Shows', count('show'), 'show'),
      tile('Games', count('game'), 'game'),
      quickest
        ? h(
            'a',
            { class: 'stat-tile stat-tile--wide glass', href: `/item/${quickest.item.id}` },
            h('div', { class: 'stat-label' }, 'Quickest to finish'),
            h('div', { class: 'stat-title' }, quickest.item.title),
            h('div', { class: 'stat-label' }, `${formatRuntime(quickest.left)} left`),
          )
        : null,
    );
  }

  function drawUpNext() {
    if (!data.upNext.length) return replace(upNextEl);
    replace(
      upNextEl,
      h(
        'section',
        { class: 'up-next' },
        h('div', { class: 'section-head' }, h('h2', {}, 'Up next'), h('span', { class: 'muted' }, 'Shows you’ve started')),
        h(
          'div',
          { class: 'up-next-row' },
          data.upNext.map((show) => {
            const pct = show.me.airedCount ? Math.round((show.me.watchedCount / show.me.airedCount) * 100) : 0;
            const next = show.me.nextEpisode;
            return h(
              'div',
              { class: 'up-next-card glass type-show' },
              h('a', { class: 'up-next-poster', href: `/item/${show.id}`, tabindex: '-1', 'aria-hidden': 'true' }, posterImage(show.posterUrl, show.title)),
              h(
                'div',
                { class: 'up-next-text' },
                h('a', { class: 'up-next-title', href: `/item/${show.id}` }, show.title),
                h('div', { class: 'progress-line' }, h('div', { class: 'progress' }, h('span', { style: { width: `${pct}%` } })), h('span', { class: 'progress-text' }, `${show.me.watchedCount}/${show.me.airedCount}`)),
                next
                  ? h('a', { class: 'btn btn--accent btn--small', href: `/item/${show.id}?ep=${next.id}` }, icon('play'), `Continue ${episodeCode(next.season, next.episode)}`, h('span', { class: 'ep-name' }, ` · ${next.title}`))
                  : null,
              ),
            );
          }),
        ),
      ),
    );
  }

  function drawGrid() {
    const q = view.search.trim().toLowerCase();
    const items = data.items
      .filter((i) => view.filter === 'all' || i.type === view.filter)
      .filter((i) => !q || i.title.toLowerCase().includes(q))
      .sort(SORTS[view.sort][1]);

    countEl.textContent = plural(data.items.length, 'title');

    if (!data.items.length) {
      return replace(
        gridEl,
        h(
          'div',
          { class: 'empty-state glass' },
          h('div', { class: 'empty-emoji', 'aria-hidden': 'true' }, '🍿'),
          h('h2', {}, 'Your watchlist is empty'),
          h('p', { class: 'muted' }, 'Find something good and tap Watchlist on its page to save it here.'),
          h('div', { class: 'hero-actions' }, h('a', { class: 'btn btn--ghost', href: '/movies' }, 'Browse movies'), h('a', { class: 'btn btn--ghost', href: '/shows' }, 'Browse TV shows'), h('a', { class: 'btn btn--ghost', href: '/games' }, 'Browse games')),
        ),
      );
    }
    replace(
      gridEl,
      items.length
        ? h(
            'div',
            { class: 'poster-grid' },
            items.map((item) => posterCard(item, { badge: showBadge(item), actions: cardActions(item), dim: item.me.status === 'completed' })),
          )
        : h('p', { class: 'muted empty-filter' }, 'Nothing matches those filters.'),
    );
  }

  function draw() {
    drawStats();
    drawUpNext();
    drawGrid();
  }

  const filterPills = h(
    'div',
    { class: 'pill-group', role: 'group', 'aria-label': 'Filter by type' },
    Object.entries(FILTERS).map(([value, label]) =>
      h('button', {
        type: 'button',
        class: `pill${value === view.filter ? ' is-active' : ''}`,
        'aria-pressed': String(value === view.filter),
        onclick: (e) => {
          view.filter = value;
          for (const b of filterPills.children) {
            b.classList.toggle('is-active', b === e.currentTarget);
            b.setAttribute('aria-pressed', String(b === e.currentTarget));
          }
          drawGrid();
        },
      }, label),
    ),
  );

  const search = h('input', { class: 'input input--search', type: 'search', placeholder: 'Search your watchlist', 'aria-label': 'Search your watchlist' });
  search.addEventListener('input', () => {
    view.search = search.value;
    drawGrid();
  });
  const sort = h(
    'select',
    { class: 'select', 'aria-label': 'Sort by', onchange: (e) => ((view.sort = e.target.value), drawGrid()) },
    Object.entries(SORTS).map(([value, [label]]) => h('option', { value }, label)),
  );

  draw();
  return h(
    'div',
    { class: 'watchlist-page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Your watchlist'), countEl)),
    statsEl,
    upNextEl,
    h('div', { class: 'toolbar glass' }, filterPills, h('div', { class: 'toolbar-right' }, h('label', { class: 'search-field' }, icon('search'), search), sort)),
    gridEl,
  );
}

