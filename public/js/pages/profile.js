// /u/:username and /u/:username/:tab — a member's profile.
// Stats and favorites are always on top. Tabs: movies (default), shows, games,
// ratings, likes, reviews, followers, following, and — on your own profile —
// your watchlist. Title lists can be sorted (date added, release, A–Z…) either way.
import { api } from '../api.js';
import { posterCard, showBadge } from '../components/card.js';
import { followButton } from '../components/feed.js';
import { reviewCard, userAvatar } from '../components/reviews.js';
import { h, icon, replace } from '../dom.js';
import { TYPE_PLURAL, formatDate, formatTotalTime, plural } from '../format.js';
import { busy, confirmDialog, posterImage, toast } from '../ui.js';
import { navigate, render, setTitle } from '../router.js';
import { state } from '../state.js';
import { watchlistView } from './watchlist.js';

const TABS = [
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
  return h(
    'div',
    { class: 'poster-grid' },
    items.map((item) => posterCard(item, captions?.(item))),
  );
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

/** Favorites: always on the profile, three small rows (movies, shows, games). */
function favoritesPanel(favorites, isMe) {
  const groups = ['movie', 'show', 'game'].filter((type) => favorites[type].length || isMe);
  if (!groups.some((type) => favorites[type].length) && !isMe) return null;
  return h(
    'section',
    { class: 'fav-panel glass', 'aria-label': 'Favorites' },
    h('h2', { class: 'fav-panel-title' }, icon('star'), 'Favorites'),
    h(
      'div',
      { class: 'fav-groups' },
      groups.map((type) =>
        h(
          'div',
          { class: `fav-group type-${type}` },
          h('h3', {}, h('span', { class: 'spine-dot', 'aria-hidden': 'true' }), TYPE_PLURAL[type]),
          favorites[type].length
            ? h(
                'div',
                { class: 'fav-minis' },
                favorites[type].map((item) =>
                  h('a', { class: 'fav-mini', href: `/item/${item.id}`, title: item.title }, posterImage(item.posterUrl, item.title)),
                ),
              )
            : h('p', { class: 'muted small fav-hint' }, 'Pick up to 5: tap ★ Favorite on any title you’ve started.'),
        ),
      ),
    ),
  );
}

// ── Sorting a member's title lists ──────────────────────────────────────
// Each sort has a natural direction (newest first, A→Z…); "reverse" flips it.
// Titles without a value (no rating, no date) always go last.
const SORTS = {
  added: { label: 'Date added', value: (i) => i.me?.addedAt, desc: true },
  activity: { label: 'Last activity', value: (i) => i.me?.updatedAt, desc: true },
  release: { label: 'Release date', value: (i) => i.releaseDate, desc: true },
  title: { label: 'Title A–Z', value: (i) => i.title.toLowerCase(), desc: false },
  rating: { label: 'Rating', value: (i) => i.me?.rating, desc: true },
  length: { label: 'Length', value: (i) => (i.type === 'show' ? (i.episodeCount || 0) * (i.runtimeMinutes || 0) || null : i.runtimeMinutes), desc: true },
};
const SORTED_TABS = ['movies', 'shows', 'games', 'ratings', 'likes'];
const defaultSort = (tab) => (tab === 'ratings' ? 'rating' : 'added');

function sortItems(items, key, reversed) {
  const { value, desc } = SORTS[key];
  const down = desc !== reversed;
  return [...items].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x == null || y == null) return x == null && y == null ? a.title.localeCompare(b.title) : x == null ? 1 : -1;
    const order = typeof x === 'number' ? x - y : String(x).localeCompare(String(y));
    return (down ? -order : order) || a.title.localeCompare(b.title);
  });
}

function sortBar({ key, reversed, ratingLabel, onChange }) {
  const select = h(
    'select',
    { class: 'select select--small', 'aria-label': 'Sort by' },
    Object.entries(SORTS).map(([id, s]) => h('option', { value: id, selected: id === key }, id === 'rating' ? ratingLabel : s.label)),
  );
  const flip = h(
    'button',
    {
      type: 'button',
      class: `btn btn--ghost btn--small sort-flip${reversed ? ' is-reversed' : ''}`,
      'aria-pressed': String(reversed),
      title: 'Reverse the order',
    },
    icon('down'),
    h('span', { class: 'sort-flip-text' }, sortDirectionText(key, reversed)),
  );
  select.addEventListener('change', () => onChange(select.value, false));
  flip.addEventListener('click', () => onChange(key, !reversed));
  return h('div', { class: 'sort-bar' }, h('label', { class: 'inline-field' }, h('span', { class: 'muted small' }, 'Sort'), select), flip);
}

function sortDirectionText(key, reversed) {
  const down = SORTS[key].desc !== reversed;
  const words = {
    added: ['Newest first', 'Oldest first'],
    activity: ['Most recent first', 'Least recent first'],
    release: ['Newest first', 'Oldest first'],
    title: ['Z → A', 'A → Z'],
    rating: ['Highest first', 'Lowest first'],
    length: ['Longest first', 'Shortest first'],
  }[key];
  return down ? words[0] : words[1];
}

/** Block or unblock a member (asks first). Reloads the profile so the follow button and reviews update. */
function blockButton(username, blocked) {
  const btn = h('button', { type: 'button', class: 'btn btn--ghost btn--small' }, icon('block'), blocked ? 'Unblock' : 'Block');
  btn.addEventListener('click', async () => {
    if (
      !blocked &&
      !(await confirmDialog({
        title: `Block ${username}?`,
        message: 'You won’t see their reviews or activity, and neither of you can follow the other (any follows end now). They aren’t told. You can unblock them any time.',
        confirmLabel: 'Block',
        danger: true,
      }))
    )
      return;
    busy(btn, async () => {
      try {
        await api(`/users/${encodeURIComponent(username)}/block`, { method: 'PUT', body: { blocked: !blocked } });
        toast(blocked ? `Unblocked ${username}` : `Blocked ${username}`);
        render({ scroll: false });
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });
  return btn;
}

/** Someone else's private profile: just the name, and follow / block. */
function privateProfile(profile) {
  const { user } = profile;
  return h(
    'div',
    { class: 'profile-page' },
    h(
      'section',
      { class: 'profile-hero glass' },
      h('div', { class: 'avatar avatar--big', 'aria-hidden': 'true' }, user.username[0].toUpperCase()),
      h(
        'div',
        { class: 'profile-hero-text' },
        h('p', { class: 'eyebrow' }, user.role === 'admin' ? 'Admin' : 'Member'),
        h('h1', {}, user.username),
        h('p', { class: 'profile-meta muted' }, `Joined ${formatDate(user.joined.slice(0, 10), { month: 'long' })}`),
      ),
      h(
        'div',
        { class: 'profile-hero-actions' },
        state.user && !profile.viewerBlocks ? followButton(user.username, profile.viewerFollows, { small: false }) : null,
        state.user && user.role !== 'admin' ? blockButton(user.username, profile.viewerBlocks) : null,
      ),
    ),
    h('div', { class: 'glass profile-private' }, icon('lock'), h('h2', {}, 'This profile is private'), h('p', {}, `${user.username} keeps what they watch, play and rate to themselves.`)),
  );
}

export async function profilePage({ params, query }) {
  const username = params.username;
  // Old links to the removed "overview" tab land on Movies.
  const tab = TABS.some(([id]) => id === params.tab) ? params.tab : 'movies';
  const profile = await api(`/users/${encodeURIComponent(username)}`);
  const { user, isMe } = profile;
  const base = `/u/${encodeURIComponent(user.username)}`;
  setTitle(isMe ? 'Your profile' : user.username);
  if (profile.private) return privateProfile(profile);
  const { stats } = profile;

  const followers = h(
    'a',
    { href: `${base}/followers`, class: 'follow-count' },
    h('b', {}, String(stats.followers)),
    stats.followers === 1 ? ' follower' : ' followers',
  );
  const hero = h(
    'section',
    { class: 'profile-hero glass' },
    h('div', { class: 'avatar avatar--big', 'aria-hidden': 'true' }, user.username[0].toUpperCase()),
    h(
      'div',
      { class: 'profile-hero-text' },
      h('p', { class: 'eyebrow' }, user.role === 'admin' ? 'Admin' : 'Member', isMe ? ' · You' : '', isMe && profile.profilePrivate ? ' · Private: only you see this' : '', profile.suspended ? ' · Suspended' : ''),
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
      !isMe && state.user && !profile.viewerBlocks
        ? followButton(user.username, profile.viewerFollows, {
            small: false,
            onChange: (r) => replace(followers, h('b', {}, String(r.followers)), r.followers === 1 ? ' follower' : ' followers'),
          })
        : null,
      !isMe && state.user && user.role !== 'admin' ? blockButton(user.username, profile.viewerBlocks) : null,
      isMe ? h('a', { class: 'btn btn--ghost btn--small', href: '/import' }, icon('download'), 'Import history') : null,
      isMe ? h('a', { class: 'btn btn--ghost btn--small', href: '/settings' }, icon('gear'), 'Settings') : null,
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
    statTile({
      label: 'Games completed',
      value: stats.gamesCompleted,
      sub: stats.gamesPlaying ? `${stats.gamesPlaying} playing` : null,
      href: `${base}/games`,
      type: 'game',
    }),
    statTile({ label: 'Ratings', value: stats.ratings, href: `${base}/ratings` }),
    statTile({ label: 'Likes', value: stats.likes, href: `${base}/likes` }),
    statTile({ label: 'Reviews', value: stats.reviews, href: `${base}/reviews` }),
  );

  const tabs = h(
    'nav',
    { class: 'tabs', 'aria-label': 'Profile sections' },
    TABS.filter(([, , o]) => !o?.mineOnly || isMe).map(([id, label]) =>
      h(
        'a',
        { class: `tab${id === tab ? ' is-active' : ''}`, href: id === 'movies' ? base : `${base}/${id}`, 'aria-current': id === tab ? 'page' : null },
        label,
      ),
    ),
  );

  const sort = {
    key: SORTS[query?.get('sort')] ? query.get('sort') : defaultSort(tab),
    reversed: query?.get('order') === 'reversed',
    ratingLabel: isMe ? 'Your rating' : `${user.username}'s rating`,
  };
  const bodyEl = h('div', { class: 'tab-body' });
  if (SORTED_TABS.includes(tab)) {
    // Load once; re-sorting only redraws (and keeps the choice in the address).
    const { items } = await api(`/users/${encodeURIComponent(user.username)}/${tab}`);
    const draw = () => {
      const bar =
        items.length
          ? sortBar({
              ...sort,
              onChange: (key, reversed) => {
                sort.key = key;
                sort.reversed = reversed;
                const q = new URLSearchParams();
                if (key !== defaultSort(tab)) q.set('sort', key);
                if (reversed) q.set('order', 'reversed');
                history.replaceState(null, '', `${location.pathname}${q.size ? `?${q}` : ''}`);
                draw();
              },
            })
          : null;
      replace(bodyEl, bar, listTab({ tab, items: sortItems(items, sort.key, sort.reversed), username: user.username, isMe }));
    };
    draw();
  } else {
    replace(bodyEl, await tabBody({ tab, username: user.username, isMe }));
  }
  return h('div', { class: 'profile-page' }, hero, tiles, favoritesPanel(profile.favorites, isMe), tabs, bodyEl);
}

/** The title-list tabs, already sorted. Games and shows keep their two groups. */
function listTab({ tab, items, username, isMe }) {
  switch (tab) {
    case 'movies':
      return grid(items, { emptyText: isMe ? "You haven't watched any movies yet." : `${username} hasn't watched any movies yet.` });
    case 'games': {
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
      return grid(items, { emptyText: 'No ratings yet.', captions: (i) => ({ caption: `Rated ${i.me.rating}` }) });
    case 'likes':
      return grid(items, { emptyText: 'No likes yet.' });
    default:
      return null;
  }
}

async function tabBody({ tab, username, isMe }) {
  const load = () => api(`/users/${encodeURIComponent(username)}/${tab}`);
  switch (tab) {
    case 'reviews': {
      const { reviews } = await load();
      return reviews.length
        ? h(
            'div',
            { class: 'review-list review-list--profile' },
            reviews.map((r) => h('div', { class: 'review-with-poster' }, r.item ? posterCard(r.item) : null, reviewCard(r, { showItem: true, onRemoved: () => render({ scroll: false }) }))),
          )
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
