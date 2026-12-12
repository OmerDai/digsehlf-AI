// A rolling number display (0–100). When the number goes up, new digits roll
// in from the top; when it goes down, they roll in from the bottom.
import { h } from '../dom.js';

const SLOTS = 3;

export function odometer() {
  const slots = Array.from({ length: SLOTS }, () => h('span', { class: 'odo-slot is-blank' }, h('span', { class: 'odo-digit' }, '')));
  const el = h('div', { class: 'odometer', role: 'img', 'aria-label': 'Not rated' }, slots);
  let shown = null; // the number currently displayed (or null)
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function charsFor(value) {
    if (value === null) return ['', '', '–'];
    return String(value).padStart(SLOTS, ' ').split('').map((c) => (c === ' ' ? '' : c));
  }

  function set(value, { animate = true } = {}) {
    if (value === shown) return;
    const from = charsFor(shown);
    const to = charsFor(value);
    const goingUp = shown === null || (value !== null && value > shown);
    shown = value;
    el.setAttribute('aria-label', value === null ? 'Not rated' : `${value} out of 100`);

    to.forEach((char, i) => {
      const slot = slots[i];
      slot.classList.toggle('is-blank', char === '');
      if (char === from[i]) return;
      const old = slot.lastElementChild;
      const digit = h('span', { class: 'odo-digit' }, char);
      if (!animate || reduceMotion) {
        slot.replaceChildren(digit);
        return;
      }
      // Remove any digits still mid-animation, then roll old out and new in.
      while (slot.children.length > 1) slot.firstElementChild.remove();
      digit.style.transform = `translateY(${goingUp ? '-100%' : '100%'})`;
      slot.append(digit);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          digit.classList.add('is-rolling');
          old?.classList.add('is-rolling');
          digit.style.transform = 'translateY(0)';
          if (old) old.style.transform = `translateY(${goingUp ? '100%' : '-100%'})`;
        });
      });
      setTimeout(() => old?.isConnected && old.remove(), 450);
    });
  }

  return { el, set };
}
