// The rating box: six emoji reactions + a 0–100 slider, kept in sync both ways.
//
//  • Clicking an emoji saves the middle of its range (🤩 = 95, 😡 = 10)
//  • Dragging the slider shows the score live and saves when you let go
//  • A big rolling number shows the score; the matching emoji glows
//  • Greyed out with a hint when you can't rate yet
import { h, icon, replace } from '../dom.js';
import { RATING_LEVELS, formatDate, ratingLevel, startVerb } from '../format.js';
import { loginUrl } from '../router.js';
import { openModal } from '../ui.js';
import { odometer } from './odometer.js';

const HELP_SEEN_KEY = 'digshelf.ratingHelpSeen';

export function showRatingHelp() {
  localStorage.setItem(HELP_SEEN_KEY, '1');
  document.querySelectorAll('.rating-help-hint').forEach((el) => el.remove());
  openModal({
    title: 'How rating works',
    className: 'rating-help',
    content: [
      h('p', {}, 'Pick the reaction that fits, or drag the slider for an exact score from 0 to 100.'),
      h(
        'ul',
        { class: 'help-scale' },
        [...RATING_LEVELS].reverse().map((l) =>
          h('li', {}, h('span', { class: 'help-emoji', 'aria-hidden': 'true' }, l.emoji), h('b', {}, l.label), h('span', { class: 'muted' }, `${l.min}–${l.max}`)),
        ),
      ),
      h('p', { class: 'muted' }, 'Clicking a reaction gives the middle of its range (🤩 is 95, 😡 is 10), so averages stay fair. Your score is added to the community average for everyone to see.'),
    ],
    actions: [{ label: 'Got it', className: 'btn--accent' }],
  });
}

/**
 * @param onSave   async (score) => fresh tracking from the server
 * @param onClear  async () => fresh tracking from the server
 */
export function ratingBox({ type, releaseDate, onSave, onClear }) {
  const odo = odometer();
  const label = h('div', { class: 'rating-label' });
  const hint = h('div', { class: 'rating-hint' });
  const community = h('div', { class: 'rating-community' });
  let enabled = false;
  let saved = null; // the server's value

  const emojiButtons = RATING_LEVELS.map((level) =>
    h(
      'button',
      {
        type: 'button',
        class: 'emoji-btn',
        title: `${level.label} (${level.min}–${level.max})`,
        'aria-label': `${level.label}, ${level.value} out of 100`,
        onclick: () => commit(level.value),
      },
      h('span', { class: 'emoji', 'aria-hidden': 'true' }, level.emoji),
    ),
  );

  const slider = h('input', { type: 'range', min: '0', max: '100', step: '1', class: 'rating-slider', 'aria-label': 'Your rating, 0 to 100' });
  slider.addEventListener('input', () => preview(Number(slider.value)));
  slider.addEventListener('change', () => commit(Number(slider.value)));

  const clearBtn = h('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: () => clear() }, 'Clear');
  const helpBtn = h(
    'button',
    { type: 'button', class: 'icon-btn icon-btn--small', 'aria-label': 'How rating works', title: 'How rating works', onclick: showRatingHelp },
    icon('question'),
  );
  // Never pops up by itself: newcomers just see a small link they can open when they want.
  const helpHint = h('button', { type: 'button', class: 'link-btn rating-help-hint', hidden: true, onclick: showRatingHelp }, 'How rating works');

  const el = h(
    'section',
    { class: 'rating-box glass', 'aria-label': 'Your rating' },
    h('div', { class: 'rating-head' }, h('h2', {}, 'Your rating'), helpHint, helpBtn),
    h('div', { class: 'rating-score' }, odo.el, label),
    h('div', { class: 'emoji-row' }, emojiButtons),
    slider,
    h('div', { class: 'rating-foot' }, community, clearBtn),
    hint,
  );

  /** Show a score (while dragging, or after saving) without saving it. */
  function preview(score, { animate = true } = {}) {
    odo.set(score, { animate });
    const level = ratingLevel(score);
    replace(label, level ? [h('span', { 'aria-hidden': 'true' }, level.emoji), ' ', level.label] : 'Not rated yet');
    emojiButtons.forEach((btn, i) => {
      const on = level === RATING_LEVELS[i];
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    slider.classList.toggle('is-unset', score === null);
    slider.value = score ?? 50;
    slider.style.setProperty('--fill', `${score ?? 0}%`);
  }

  let saveTimer = null;
  function commit(score) {
    if (!enabled) return;
    preview(score);
    clearTimeout(saveTimer);
    // A tiny delay so holding an arrow key doesn't send a request per step.
    saveTimer = setTimeout(async () => {
      if (score === saved) return;
      try {
        await onSave(score);
      } catch {
        preview(saved); // the page already showed the error
      }
    }, 250);
  }

  async function clear() {
    if (!enabled || saved === null) return;
    try {
      await onClear();
    } catch {
      /* error already shown */
    }
  }

  let first = true;
  let helpChecked = false;
  /** Called by the item page with fresh data from the server. */
  function update({ me, community: stats, loggedIn }) {
    const released = stats?.released !== false;
    enabled = Boolean(loggedIn && me?.started && released);
    el.classList.toggle('is-unreleased', !released);
    saved = me?.rating ?? null;
    preview(saved, { animate: !first });

    el.classList.toggle('is-disabled', !enabled);
    slider.disabled = !enabled;
    emojiButtons.forEach((b) => (b.disabled = !enabled));
    clearBtn.hidden = !enabled || saved === null;

    if (!released) replace(hint, `Not out yet — rating opens ${releaseDate ? `on ${formatDate(releaseDate)}` : 'on release day'}`);
    else if (!loggedIn) replace(hint, h('a', { href: loginUrl() }, 'Sign in to rate'));
    else if (!enabled) replace(hint, `Start ${startVerb(type)} to rate`);
    else replace(hint);
    hint.hidden = enabled;

    const avgLevel = ratingLevel(stats?.average);
    replace(
      community,
      !released
        ? 'Ratings open when it comes out'
        : stats?.count
        ? [h('span', { 'aria-hidden': 'true' }, avgLevel?.emoji, ' '), h('b', {}, stats.average), ` average · ${stats.count} ${stats.count === 1 ? 'rating' : 'ratings'}`]
        : 'No ratings yet',
    );

    // The first time you're able to rate: explain how it works, once.
    if (enabled && !helpChecked) {
      helpChecked = true;
      if (!localStorage.getItem(HELP_SEEN_KEY)) helpHint.hidden = false;
    }
    first = false;
  }

  return { el, update };
}
