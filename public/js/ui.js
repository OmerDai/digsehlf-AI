// Shared UI pieces: toasts, popups (modals), confirmation, images with fallbacks.
import { h, icon, replace } from './dom.js';

// ── Toasts: small messages that fade away ──────────────────────────────
export function toast(message, type = 'success') {
  const box = document.getElementById('toasts');
  const el = h('div', { class: `toast toast--${type}` }, h('span', { class: 'toast-dot', 'aria-hidden': 'true' }), message);
  box.append(el);
  setTimeout(() => {
    el.classList.add('is-leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }, type === 'error' ? 5000 : 3200);
}

/** An inline message inside a form or section (replaces the previous one). */
export function inlineMessage(container, message, type = 'error') {
  replace(container, message ? h('p', { class: `inline-msg inline-msg--${type}` }, message) : null);
  if (message && type === 'success') {
    setTimeout(() => container.firstChild?.classList.add('is-fading'), 3000);
  }
}

// ── Session expired banner ─────────────────────────────────────────────
export function showSessionExpired() {
  const banner = document.getElementById('session-banner');
  const next = encodeURIComponent(location.pathname + location.search);
  replace(
    banner,
    h('span', {}, 'Your session has expired, so you were logged out.'),
    h('a', { class: 'btn btn--small btn--accent', href: `/login?next=${next}` }, 'Log in again'),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Dismiss', onclick: () => (banner.hidden = true) }, icon('x')),
  );
  banner.hidden = false;
}

export function hideSessionBanner() {
  document.getElementById('session-banner').hidden = true;
}

// ── Modal popups ───────────────────────────────────────────────────────
// A centered card over a darkened page. Closes on Escape, a click outside,
// or whatever the content calls close() for. Keyboard focus stays inside.
export function openModal({ title, content, actions = [], className = '', onClose }) {
  const previousFocus = document.activeElement;
  const titleId = `modal-title-${Math.random().toString(36).slice(2)}`;
  let closed = false;

  const close = (result) => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.classList.add('is-leaving');
    setTimeout(() => backdrop.remove(), 180);
    document.body.classList.remove('has-modal');
    previousFocus?.focus?.();
    onClose?.(result);
  };

  const buttons = actions.map((a) =>
    h('button', { type: 'button', class: `btn ${a.className || ''}`, onclick: () => (a.onClick ? a.onClick(close) : close(a.value)) }, a.label),
  );
  const card = h(
    'div',
    { class: `modal-card glass ${className}`, tabindex: '-1', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h('h2', { class: 'modal-title', id: titleId }, title),
    h('div', { class: 'modal-body' }, content),
    buttons.length ? h('div', { class: 'modal-actions' }, buttons) : null,
  );
  const backdrop = h('div', { class: 'modal-backdrop', onmousedown: (e) => e.target === backdrop && close(false) }, card);

  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(false);
    } else if (event.key === 'Tab') {
      const focusable = [...card.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
        (el) => !el.disabled,
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  document.body.classList.add('has-modal');
  (buttons.at(-1) || card).focus();
  return { close };
}

/** Ask a yes/no question in a popup. Resolves to true or false. */
export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    openModal({
      title,
      content: h('p', {}, message),
      onClose: (result) => resolve(result === true),
      actions: [
        { label: 'Cancel', className: 'btn--ghost', value: false },
        { label: confirmLabel, className: danger ? 'btn--danger' : 'btn--accent', value: true },
      ],
    });
  });
}

// ── Images ─────────────────────────────────────────────────────────────
const initials = (text) =>
  String(text || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');

/** A poster image that falls back to a tidy title card if it is missing or broken. */
export function posterImage(url, title, { className = '' } = {}) {
  const fallback = () => h('div', { class: `poster-fallback ${className}` }, h('span', {}, title));
  if (!url) return fallback();
  const img = h('img', { class: className, src: url, alt: `Poster for ${title}`, loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => img.replaceWith(fallback()), { once: true });
  return img;
}

/** A round/square photo of a person that falls back to their initials. */
export function personPhoto(url, name, { className = 'person-photo' } = {}) {
  const fallback = () => h('div', { class: `${className} person-photo--empty`, 'aria-hidden': 'true' }, initials(name));
  if (!url) return fallback();
  const img = h('img', { class: className, src: url, alt: `Photo of ${name}`, loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => img.replaceWith(fallback()), { once: true });
  return img;
}

export function spinner(label = 'Loading…') {
  return h('div', { class: 'loading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { class: 'sr-only' }, label));
}

/** Disable a button while an async action runs. */
export async function busy(button, fn) {
  button.disabled = true;
  button.classList.add('is-busy');
  try {
    return await fn();
  } finally {
    button.disabled = false;
    button.classList.remove('is-busy');
  }
}
