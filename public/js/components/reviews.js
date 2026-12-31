// Reviews on an item page: everyone's reviews, plus a form for your own.
// You can review a title once it is out and you've started it; one review
// per person per title (saving again edits it).
import { api } from '../api.js';
import { h, icon, replace } from '../dom.js';
import { formatDate, ratingLevel, startVerb } from '../format.js';
import { loginUrl } from '../router.js';
import { isAdmin, state } from '../state.js';
import { busy, confirmDialog, inlineMessage, openModal, toast } from '../ui.js';

export function timeAgo(iso) {
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  const ago = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return ago(Math.floor(seconds / 60), 'minute');
  if (seconds < 86400) return ago(Math.floor(seconds / 3600), 'hour');
  if (seconds < 7 * 86400) return ago(Math.floor(seconds / 86400), 'day');
  if (seconds < 35 * 86400) return ago(Math.floor(seconds / (7 * 86400)), 'week');
  return formatDate(new Date(iso).toISOString().slice(0, 10));
}

export function userAvatar(user, size = '') {
  return h('a', { class: `avatar avatar--link ${size}`.trim(), href: `/u/${encodeURIComponent(user.username)}`, 'aria-label': user.username }, user.username[0].toUpperCase());
}

let reasons = null;
/** "Report this review": pick a reason, add a note if you like. Admins see it in Admin → Reports. */
async function reportDialog(review) {
  reasons ??= (await api('/report-reasons')).reasons;
  const select = h('select', { class: 'input' }, reasons.map((r) => h('option', { value: r.id }, r.label)));
  const note = h('textarea', { class: 'input textarea', rows: '3', maxlength: '500', placeholder: 'Anything the team should know? (optional)' });
  const message = h('div', { 'aria-live': 'polite' });
  openModal({
    title: `Report ${review.user.username}’s review`,
    content: h('div', { class: 'settings-form' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'What’s wrong with it?'), select), note, message, h('p', { class: 'muted small' }, 'Only admins see reports. The author isn’t told who reported it.')),
    actions: [
      { label: 'Cancel', className: 'btn--ghost', value: false },
      {
        label: 'Send report',
        className: 'btn--accent',
        onClick: async (close) => {
          try {
            await api(`/reviews/${review.id}/report`, { method: 'POST', body: { reason: select.value, note: note.value } });
            close(true);
            toast('Thanks. The team will take a look.');
          } catch (error) {
            inlineMessage(message, error.message);
          }
        },
      },
    ],
  });
}

/** Admins remove anyone's review; the author gets a message saying why. */
export function adminRemoveDialog(review, onRemoved) {
  const reason = h('input', { class: 'input', maxlength: '500', placeholder: 'e.g. Spoilers without a warning' });
  const message = h('div', { 'aria-live': 'polite' });
  openModal({
    title: `Remove ${review.user?.username ?? review.author?.username}’s review?`,
    content: h('div', { class: 'settings-form' }, h('p', {}, 'The review is deleted and its author gets a message from the team with your reason.'), h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Reason (shown to the author)'), reason), message),
    actions: [
      { label: 'Cancel', className: 'btn--ghost', value: false },
      {
        label: 'Remove review',
        className: 'btn--danger',
        onClick: async (close) => {
          try {
            await api(`/admin/reviews/${review.id ?? review.reviewId}`, { method: 'DELETE', body: { reason: reason.value } });
            close(true);
            toast('Review removed; the author was told why.');
            onRemoved?.();
          } catch (error) {
            inlineMessage(message, error.message);
          }
        },
      },
    ],
  });
}

export function reviewCard(review, { onEdit, onDelete, onRemoved, showItem = false } = {}) {
  const level = ratingLevel(review.rating);
  const others =
    !review.mine && state.user
      ? h(
          'div',
          { class: 'review-actions review-actions--others' },
          h('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: () => reportDialog(review).catch((e) => toast(e.message, 'error')) }, icon('flag'), 'Report'),
          isAdmin() ? h('button', { type: 'button', class: 'btn btn--ghost btn--small btn--danger-text', onclick: () => adminRemoveDialog(review, onRemoved) }, icon('trash'), 'Remove') : null,
        )
      : null;
  return h(
    'article',
    { class: 'review glass' },
    h(
      'header',
      { class: 'review-head' },
      userAvatar(review.user),
      h(
        'div',
        { class: 'review-who' },
        h('a', { class: 'review-name', href: `/u/${encodeURIComponent(review.user.username)}` }, review.user.username),
        h('span', { class: 'muted' }, timeAgo(review.updatedAt), review.edited ? ' · edited' : ''),
      ),
      level ? h('span', { class: 'review-score', title: level.label }, `${level.emoji} ${review.rating}`) : null,
    ),
    showItem && review.item ? h('a', { class: 'review-item', href: `/item/${review.item.id}` }, review.item.title) : null,
    h('p', { class: 'review-body' }, review.body),
    review.mine && onEdit
      ? h(
          'div',
          { class: 'review-actions' },
          h('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: onEdit }, icon('edit'), 'Edit'),
          h('button', { type: 'button', class: 'btn btn--ghost btn--small btn--danger-text', onclick: onDelete }, icon('trash'), 'Delete'),
        )
      : others,
  );
}

export function reviewsSection({ item, getData }) {
  let reviews = null;
  let editing = false;
  const list = h('div', { class: 'review-list' });
  const formSlot = h('div', { class: 'review-form-slot' });
  const count = h('span', { class: 'muted section-count' });

  const mine = () => reviews?.find((r) => r.mine) ?? null;

  function form() {
    const { me, community } = getData();
    if (!state.user) {
      return h('p', { class: 'review-hint' }, h('a', { href: loginUrl() }, 'Log in'), ' to write a review.');
    }
    if (community.released === false) return h('p', { class: 'review-hint muted' }, 'Reviews open when it comes out.');
    if (!me?.started) return h('p', { class: 'review-hint muted' }, `Start ${startVerb(item.type)} it to write a review.`);
    if (mine() && !editing) return null;
    if (state.emailEnabled && !state.user.emailVerified && !isAdmin()) {
      return h('p', { class: 'review-hint muted' }, 'Confirm your email to write reviews: use the link we sent you, or ', h('a', { href: '/settings' }, 'send it again from Settings'), '.');
    }

    const textarea = h('textarea', {
      class: 'input textarea review-input',
      rows: '4',
      maxlength: '4000',
      placeholder: `What did you think of ${item.title}?`,
      'aria-label': 'Your review',
    });
    textarea.value = mine()?.body ?? '';
    const counter = h('span', { class: 'muted review-counter' }, `${textarea.value.length} / 4000`);
    textarea.addEventListener('input', () => (counter.textContent = `${textarea.value.length} / 4000`));
    const message = h('div', { class: 'form-message' });
    const save = h('button', { type: 'submit', class: 'btn btn--accent btn--small' }, mine() ? 'Save changes' : 'Post review');
    const el = h(
      'form',
      {
        class: 'review-form glass',
        onsubmit: (e) => {
          e.preventDefault();
          busy(save, async () => {
            try {
              const result = await api(`/me/items/${item.id}/review`, { method: 'PUT', body: { body: textarea.value } });
              const wasEditing = Boolean(mine());
              reviews = result.reviews;
              editing = false;
              draw();
              toast(wasEditing ? 'Review updated' : 'Review posted — your followers will see it in their feed');
            } catch (error) {
              inlineMessage(message, error.message);
            }
          });
        },
      },
      h('label', { class: 'review-form-label' }, mine() ? 'Edit your review' : 'Write a review'),
      textarea,
      message,
      h(
        'div',
        { class: 'review-form-foot' },
        counter,
        editing ? h('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: () => ((editing = false), draw()) }, 'Cancel') : null,
        save,
      ),
    );
    if (editing) setTimeout(() => textarea.focus(), 0);
    return el;
  }

  async function remove() {
    const ok = await confirmDialog({ title: 'Delete your review?', message: 'It will disappear from this page and from feeds.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try {
      reviews = (await api(`/me/items/${item.id}/review`, { method: 'DELETE' })).reviews;
      draw();
      toast('Review deleted');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function draw() {
    if (!reviews) return;
    count.textContent = reviews.length ? String(reviews.length) : '';
    replace(formSlot, form());
    replace(
      list,
      reviews.length
        ? reviews.map((r) => reviewCard(r, { onEdit: () => ((editing = true), draw()), onDelete: remove, onRemoved: reload }))
        : h('p', { class: 'muted shelf-empty' }, 'No reviews yet.'),
    );
  }

  function reload() {
    return api(`/items/${item.id}/reviews`)
      .then((r) => {
        reviews = r.reviews;
        draw();
      })
      .catch(() => replace(list, h('p', { class: 'muted' }, "Couldn't load reviews.")));
  }
  reload();

  return {
    el: h('section', { class: 'reviews-section', id: 'reviews' }, h('div', { class: 'section-head' }, h('h2', {}, 'Reviews ', count)), formSlot, list),
    update: draw,
  };
}
