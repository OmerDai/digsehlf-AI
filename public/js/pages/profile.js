// /u/:username and /u/:username/:tab — a member's profile.
// Tabs: overview (stats + favorites), movies, shows, games, ratings, likes,
// reviews, followers, following, and — on your own profile — your watchlist.
import { api } from '../api.js';
import { posterCard, showBadge } from '../components/card.js';
import { followButton } from '../components/feed.js';
import { reviewCard, userAvatar } from '../components/reviews.js';
import { h, icon, replace } from '../dom.js';
import { TYPE_PLURAL, formatDate, formatTotalTime, plural } from '../format.js';
import { navigate, setTitle } from '../router.js';
import { state } from '../state.js';
import { watchlistView } from './watchlist.js';

const TABS = [
  ['overview', 'Overview'],
  ['movies', 'Movies'],
  ['shows', 'TV Shows'],
  ['games', 'Games'],
  ['ratings', 'Ratings'],
  ['likes', 'Likes'],
  ['reviews', 'Reviews'],
  ['watchlist', 'Watchlist', { mineOnly: true }],
  ['followers', 'Followers'],
  ['following', 'Following'],
];
const TYPE_ICON = { movie: 'film', show: 'tv', game: 'gamepad' };

/** /profile → your own profile, /watchlist → its watchlist tab. */
export const myProfileRedirect = (tab) => () => {
  navigate(`/u/${encodeURIComponent(state.user.username)}${tab ? `/${tab}` : ''}`, { replace: true });
  return h('div');
};

function timeTile(stats) {
  const { minutes } = stats;
  const max = Math.max(minutes.movie, minutes.show, minutes.game, 1);
  const row = (type, label) =>
    h(
      'li',
      { class: `time-row type-${type}` },
      icon(TYPE_ICON[type]),
      h('span', { class: 'time-row-label' }, label),
      h('span', { class: 'time-row-bar', 'aria-hidden': 'true' }, h('span', { style: { width: `${Math.round((minutes[type] / max) * 100)}%` } })),
      h('b', {}, formatTotalTime(minutes[type])),
    );
  const popover = h(
    'div',
    { class: 'time-popover glass', id: 'time-breakdown', role: 'tooltip' },
    h('p', { class: 'time-popover-title' }, 'Time by type'),
    h('ul', {}, row('movie', 'Movies'), row('show', 'TV Shows'), row('game', 'Games (completed)')),
  );
  const tile = h(
    'button',
    { type: 'button', class: 'stat-tile stat-tile--time glass', 'aria-expanded': 'false', 'aria-controls': 'time-breakdown' },
    h('div', { class: 'stat-value' }, formatTotalTime(minutes.total)),
    h('div', { class: 'stat-label' }, 'Time watched & played ', h('span', { class: 'stat-hint' }, '· details')),
  );
  const wrap = h('div', { class: 'time-wrap' }, tile, popover);
  tile.addEventListener('click', () => {
    const open = !wrap.classList.contains('is-open');
    wrap.classList.toggle('is-open', open);
    tile.setAttribute('aria-expanded', String(open));
  });
  wrap.addEventListener('keydown', (e) => e.key === 'Escape' && (wrap.classList.remove('is-open'), tile.setAttribute('aria-expanded', 'false')));
  return wrap;
}

function statTile({ label, value, sub, href, type }) {
  return h(
    'a',
    { class: `stat-tile glass${type ? ` type-${type}` : ''}`, href },
    h('div', { class: 'stat-value' }, String(value)),
    h('div', { class: 'stat-label' }, label),
    sub ? h('div', { class: 'stat-sub' }, sub) : null,
    h('span', { class: 'stat-go', 'aria-hidden': 'true' }, icon('arrow')),
  );
}

function grid(items, { emptyText, captions } = {}) {
  if (!items.length) return h('p', { class: 'muted shelf-empty' }, emptyText);
  return h('div', { class: 'poster-grid' }, items.map((item) => posterCard(item, captions?.(item))));
}

function userList(users, emptyText) {
  if (!users.length) return h('p', { class: 'muted shelf-empty' }, emptyText);
  return h(
    'ul',
    { class: 'user-list' },
    users.map((u) =>
      h(
        'li',
        { class: 'user-row glass' },
        userAvatar(u),
        h('a', { class: 'user-row-name', href: `/u/${encodeURIComponent(u.username)}` }, u.username),
        u.role === 'admin' ? h('span', { class: 'badge' }, 'Admin') : null,
      ),
    ),
  );
}

export async function profilePage({ params }) {
  const username = params.username;
  const tab = TABS.some(([id]) => id === (params.tab || 'overview')) ? params.tab || 'overview' : 'overview';
  const profile = await api(`/users/${encodeURIComponent(username)}`);
  const { user, stats, isMe } = profile;
  const base = `/u/${encodeURIComponent(user.username)}`;
  setTitle(isMe ? 'Your profile' : user.username);

  const followers = h('a', { href: `${base}/followers`, class: 'follow-count' }, h('b', {}, String(stats.followers)), stats.followers === 1 ? ' follower' : ' followers');
  const hero = h(
    'section',
    { class: 'profile-hero glass' },
    h('div', { class: 'avatar avatar--big', 'aria-hidden': 'true' }, user.username[0].toUpperCase()),
    h(
      'div',
      { class: 'profile-hero-text' },
      h('p', { class: 'eyebrow' }, user.role === 'admin' ? 'Admin' : 'Member', isMe ? ' · You' : ''),
      h('h1', {}, user.username),
      h(
        'p',
        { class: 'profile-meta' },
        followers,
        h('span', { class: 'dot', 'aria-hidden': 'true' }, '·'),
        h('a', { href: `${base}/following`, class: 'follow-count' }, h('b', {}, String(stats.following)), ' following'),
        h('span', { class: 'dot', 'aria-hidden': 'true' }, '·'),
        h('span', { class: 'muted' }, `Joined ${formatDate(user.joined.slice(0, 10), { month: 'long' })}`),
      ),
    ),
    h(
      'div',
      { class: 'profile-hero-actions' },
      !isMe && state.user
        ? followButton(user.username, profile.viewerFollows, {
            small: false,
            onChange: (r) => replace(followers, h('b', {}, String(r.followers)), r.followers === 1 ? ' follower' : ' followers'),
          })
        : null,
      isMe ? h('a', { class: 'btn btn--ghost btn--small', href: '/support' }, icon('mail'), 'Contact the team') : null,
    ),
  );

  const tiles = h(
    'div',
    { class: 'stat-tiles' },
    timeTile(stats),
    statTile({ label: 'Movies watched', value: stats.moviesWatched, href: `${base}/movies`, type: 'movie' }),
    statTile({
      label: 'Episodes watched',
      value: stats.episodesWatched,
      sub: `${plural(stats.showsFinished, 'show')} finished · ${stats.showsStarted - stats.showsFinished} watching`,
      href: `${base}/shows`,
      type: 'show',
    }),
    statTile({ label: 'Games completed', value: stats.gamesCompleted, sub: stats.gamesPlaying ? `${stats.gamesPlaying} playing` : null, href: `${base}/games`, type: 'game' }),
    statTile({ label: 'Ratings', value: stats.ratings, href: `${base}/ratings` }),
    statTile({ label: 'Likes', value: stats.likes, href: `${base}/likes` }),
    statTile({ label: 'Reviews', value: stats.reviews, href: `${base}/reviews` }),
  );

  const tabs = h(
    'nav',
    { class: 'tabs', 'aria-label': 'Profile sections' },
    TABS.filter(([, , o]) => !o?.mineOnly || isMe).map(([id, label]) =>
      h('a', { class: `tab${id === tab ? ' is-active' : ''}`, href: id === 'overview' ? base : `${base}/${id}`, 'aria-current': id === tab ? 'page' : null }, label),
    ),
  );

  const body = await tabBody({ tab, profile, username: user.username, isMe });
  return h('div', { class: 'profile-page' }, hero, tiles, tabs, h('div', { class: 'tab-body' }, body));
}

async function tabBody({ tab, profile, username, isMe }) {
  const load = () => api(`/users/${encodeURIComponent(username)}/${tab}`);
  switch (tab) {
    case 'overview': {
      const sections = ['movie', 'show', 'game'].map((type) => {
        const list = profile.favorites[type];
        return h(
          'section',
          { class: `fav-row type-${type}` },
          h('h3', {}, h('span', { class: 'spine-dot', 'aria-hidden': 'true' }), `Favorite ${TYPE_PLURAL[type].toLowerCase()}`),
          list.length
            ? h('div', { class: 'fav-grid' }, list.map((item) => posterCard(item)))
            : h('p', { class: 'muted fav-empty' }, isMe ? 'Pick up to 5 — tap ★ Favorite on any title you’ve started.' : 'None yet.'),
        );
      });
      return h('div', { class: 'favorites' }, h('h2', { class: 'favorites-title' }, icon('star'), 'Favorites'), sections);
    }
    case 'movies':
      return grid((await load()).items, { emptyText: isMe ? "You haven't watched any movies yet." : `${username} hasn't watched any movies yet.` });
    case 'games': {
      const { items } = await load();
      const playing = items.filter((i) => i.me.status === 'in_progress');
      const done = items.filter((i) => i.me.status === 'completed');
      return h(
        'div',
        {},
        playing.length ? [h('h3', { class: 'tab-sub' }, `Playing · ${playing.length}`), grid(playing)] : null,
        h('h3', { class: 'tab-sub' }, `Completed · ${done.length}`),
        grid(done, { emptyText: 'No completed games yet.' }),
      );
    }
    case 'shows': {
      const { items } = await load();
      const watching = items.filter((i) => i.me.status === 'in_progress');
      const finished = items.filter((i) => i.me.status === 'completed');
      const progress = (i) => ({ caption: `${i.me.watchedCount} / ${plural(i.me.airedCount, 'episode')}`, badge: isMe ? showBadge(i) : null });
      return h(
        'div',
        {},
        h('h3', { class: 'tab-sub' }, `Watching · ${watching.length}`),
        grid(watching, { emptyText: 'Not in the middle of any show.', captions: progress }),
        h('h3', { class: 'tab-sub' }, `Finished · ${finished.length}`),
        grid(finished, { emptyText: 'No finished shows yet.', captions: progress }),
      );
    }
    case 'ratings':
      return grid((await load()).items, { emptyText: 'No ratings yet.', captions: (i) => ({ caption: `Rated ${i.me.rating}` }) });
    case 'likes':
      return grid((await load()).items, { emptyText: 'No likes yet.' });
    case 'reviews': {
      const { reviews } = await load();
      return reviews.length
        ? h('div', { class: 'review-list review-list--profile' }, reviews.map((r) => h('div', { class: 'review-with-poster' }, r.item ? posterCard(r.item) : null, reviewCard(r, { showItem: true }))))
        : h('p', { class: 'muted shelf-empty' }, 'No reviews yet.');
    }
    case 'followers':
      return userList((await load()).users, 'No followers yet.');
    case 'following':
      return userList((await load()).users, isMe ? "You don't follow anyone yet. Search for people with the search bar." : 'Not following anyone yet.');
    case 'watchlist':
      return watchlistView();
    default:
      return null;
  }
}
