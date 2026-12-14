// The social feed: what you and the people you follow did lately.
// Each entry is a small "post": who did what, with the title attached
// (poster + info, clickable), like a photo post.
import { api } from '../api.js';
import { h, icon } from '../dom.js';
import { TYPE_LABEL, formatRuntime, plural, ratingLevel, statusLabel, year } from '../format.js';
import { busy, posterImage, toast } from '../ui.js';
import { timeAgo, userAvatar } from './reviews.js';

function actionText(entry) {
  const type = entry.item?.type;
  switch (entry.kind) {
    case 'watched':
      return 'watched';
    case 'started':
      return type === 'game' ? 'started playing' : 'started watching';
    case 'completed':
      return type === 'game' ? 'finished playing' : 'finished';
    case 'episodes':
      return `watched ${plural(entry.episodeCount ?? 1, 'episode')} of`;
    case 'liked':
      return 'liked';
    case 'rated':
      return 'rated';
    case 'reviewed':
      return 'reviewed';
    case 'favorited':
      return 'added a favorite:';
    default:
      return 'updated';
  }
}

const KIND_ICON = { liked: 'heart', reviewed: 'chat', favorited: 'star', rated: 'star', episodes: 'tv', completed: 'check', watched: 'check', started: 'play' };

function attachment(item) {
  const facts = [
    year(item.releaseDate) || 'TBA',
    TYPE_LABEL[item.type],
    item.type === 'show' && item.seasonCount ? plural(item.seasonCount, 'season') : formatRuntime(item.runtimeMinutes),
  ].filter(Boolean);
  const by = item.type === 'game' ? item.studio : item.keyPeople;
  return h(
    'a',
    { class: `post-media type-${item.type}`, href: `/item/${item.id}` },
    h('div', { class: 'post-media-bg', 'aria-hidden': 'true', style: item.posterUrl ? { '--poster': `url(${JSON.stringify(item.posterUrl)})` } : {} }),
    h('div', { class: 'post-poster' }, posterImage(item.posterUrl, item.title)),
    h(
      'div',
      { class: 'post-media-text' },
      h('span', { class: 'post-type' }, TYPE_LABEL[item.type]),
      h('strong', { class: 'post-title' }, item.title),
      h('span', { class: 'post-facts' }, facts.join(' · ')),
      by ? h('span', { class: 'post-by' }, item.type === 'game' ? by : `${item.type === 'show' ? 'Created' : 'Directed'} by ${by}`) : null,
      item.me && item.me.status !== 'not_started' ? h('span', { class: 'post-you' }, `You: ${statusLabel(item.type, item.me.status)}${item.me.rating !== null ? ` · ${ratingLevel(item.me.rating).emoji} ${item.me.rating}` : ''}`) : null,
    ),
  );
}

export function feedPost(entry, { compact = false } = {}) {
  if (!entry.item) return null;
  const level = ratingLevel(entry.rating);
  const who = entry.mine ? 'You' : entry.user.username;
  return h(
    'article',
    { class: `post glass${compact ? ' post--compact' : ''} kind-${entry.kind}` },
    h(
      'header',
      { class: 'post-head' },
      userAvatar(entry.user),
      h(
        'p',
        { class: 'post-line' },
        entry.mine ? h('b', {}, who) : h('a', { class: 'post-user', href: `/u/${encodeURIComponent(entry.user.username)}` }, who),
        ' ',
        actionText(entry),
        ' ',
        h('a', { href: `/item/${entry.item.id}`, class: 'post-item-link' }, entry.item.title),
      ),
      h('span', { class: 'post-icon', 'aria-hidden': 'true' }, icon(KIND_ICON[entry.kind] || 'check')),
    ),
    attachment(entry.item),
    level && (entry.kind === 'rated' || entry.kind === 'reviewed')
      ? h('div', { class: 'post-rating' }, h('span', { class: 'post-emoji', 'aria-hidden': 'true' }, level.emoji), h('b', {}, String(entry.rating)), h('span', { class: 'muted' }, ` / 100 · ${level.label}`))
      : null,
    entry.review ? h('p', { class: 'post-review' }, entry.review) : null,
    h('footer', { class: 'post-foot muted' }, timeAgo(entry.createdAt)),
  );
}

/**
 * One line of activity for the home feed panel: a small poster, who did what,
 * the rating and the start of the review.
 */
export function feedRow(entry) {
  if (!entry.item) return null;
  const level = ratingLevel(entry.rating);
  const who = entry.mine ? 'You' : entry.user.username;
  const item = entry.item;
  return h(
    'li',
    { class: `feed-item type-${item.type} kind-${entry.kind}` },
    h('a', { class: 'feed-item-poster', href: `/item/${item.id}`, tabindex: '-1', 'aria-hidden': 'true' }, posterImage(item.posterUrl, item.title)),
    h(
      'div',
      { class: 'feed-item-body' },
      h(
        'p',
        { class: 'feed-item-line' },
        entry.mine ? h('b', {}, who) : h('a', { class: 'post-user', href: `/u/${encodeURIComponent(entry.user.username)}` }, who),
        ' ',
        actionText(entry),
        ' ',
        h('a', { class: 'post-item-link', href: `/item/${item.id}` }, item.title),
      ),
      entry.review ? h('p', { class: 'feed-item-review' }, `“${entry.review}”`) : null,
      h(
        'p',
        { class: 'feed-item-meta' },
        level && (entry.kind === 'rated' || entry.kind === 'reviewed') ? h('span', { class: 'feed-item-score' }, `${level.emoji} ${entry.rating}`) : null,
        h('span', { class: 'feed-item-type' }, TYPE_LABEL[item.type]),
        h('span', {}, timeAgo(entry.createdAt)),
      ),
    ),
    h('span', { class: 'post-icon', 'aria-hidden': 'true' }, icon(KIND_ICON[entry.kind] || 'check')),
  );
}

/** "Follow" / "Following" button that updates itself. */
export function followButton(username, following, { onChange, small = true } = {}) {
  let on = following;
  const btn = h('button', { type: 'button', class: '' });
  const draw = () => {
    btn.className = `btn ${small ? 'btn--small ' : ''}${on ? 'btn--ghost follow-btn is-on' : 'btn--accent follow-btn'}`;
    btn.textContent = on ? 'Following' : 'Follow';
    btn.setAttribute('aria-pressed', String(on));
  };
  btn.addEventListener('click', () =>
    busy(btn, async () => {
      try {
        const result = await api(`/users/${encodeURIComponent(username)}/follow`, { method: 'PUT', body: { following: !on } });
        on = result.following;
        draw();
        toast(on ? `You're following ${username}` : `Unfollowed ${username}`);
        onChange?.(result);
      } catch (error) {
        toast(error.message, 'error');
      }
    }),
  );
  draw();
  return btn;
}

/** People to follow, as a small list. */
export async function suggestionsBox() {
  const { users } = await api('/me/suggestions').catch(() => ({ users: [] }));
  if (!users.length) return null;
  return h(
    'aside',
    { class: 'suggestions glass' },
    h('h3', {}, 'People to follow'),
    h(
      'ul',
      {},
      users.map((u) =>
        h(
          'li',
          {},
          userAvatar(u),
          h('a', { class: 'suggestion-name', href: `/u/${encodeURIComponent(u.username)}` }, u.username, u.activity ? h('span', { class: 'muted' }, ` · ${plural(u.activity, 'update')} lately`) : null),
          followButton(u.username, false),
        ),
      ),
    ),
  );
}
