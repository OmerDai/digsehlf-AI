// /feed — the full activity feed, with people to follow on the side.
import { api } from '../api.js';
import { feedPost, suggestionsBox } from '../components/feed.js';
import { h } from '../dom.js';
import { setTitle } from '../router.js';
import { busy, toast } from '../ui.js';

export async function feedPage() {
  setTitle('Feed');
  const [first, suggestions] = await Promise.all([api('/me/feed?limit=20'), suggestionsBox()]);
  let cursor = first.nextBefore;
  const list = h('div', { class: 'feed-list' }, first.entries.map((e) => feedPost(e)));
  const more = h('button', { type: 'button', class: 'btn btn--ghost' }, 'Load more');
  more.hidden = !cursor;
  more.addEventListener('click', () =>
    busy(more, async () => {
      try {
        const next = await api(`/me/feed?limit=20&before=${cursor}`);
        list.append(...next.entries.map((e) => feedPost(e)).filter(Boolean));
        cursor = next.nextBefore;
        more.hidden = !cursor;
      } catch (error) {
        toast(error.message, 'error');
      }
    }),
  );
  const empty = !first.entries.length
    ? h(
        'div',
        { class: 'empty-state glass' },
        h('div', { class: 'empty-emoji', 'aria-hidden': 'true' }, '👋'),
        h('h2', {}, first.following ? 'Quiet for now' : 'Your feed is empty'),
        h('p', { class: 'muted' }, first.following ? 'Nothing new from the people you follow yet.' : 'Follow people to see what they watch, play, rate and review. Search for members with the search bar, or pick someone on the right.'),
      )
    : null;
  return h(
    'div',
    { class: 'feed-page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Feed'), h('p', { class: 'muted' }, `Following ${first.following}`))),
    h('div', { class: 'feed-layout' }, h('div', {}, empty, list, h('div', { class: 'load-more' }, more)), suggestions),
  );
}
