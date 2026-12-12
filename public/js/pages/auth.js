// /login and /register — a centered glass card on the navy background.
import { api } from '../api.js';
import { h } from '../dom.js';
import { navigate, setTitle } from '../router.js';
import { setUser, state } from '../state.js';
import { busy, hideSessionBanner, inlineMessage, toast } from '../ui.js';

/** Only follow "next" links that stay on this site. */
function safeNext(query) {
  const next = query.get('next') || '/';
  return next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

function field(label, input, help) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, help ? h('span', { class: 'field-help' }, help) : null);
}

function authCard({ title, subtitle, fields, submitLabel, onSubmit, footer }) {
  const message = h('div', { 'aria-live': 'polite' });
  const submit = h('button', { type: 'submit', class: 'btn btn--accent btn--block' }, submitLabel);
  const form = h('form', { class: 'auth-form', novalidate: true }, fields, message, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    inlineMessage(message, null);
    busy(submit, async () => {
      try {
        await onSubmit(new FormData(form));
      } catch (error) {
        inlineMessage(message, error.message, 'error');
      }
    });
  });
  return h(
    'div',
    { class: 'auth-wrap' },
    h(
      'section',
      { class: 'auth-card' },
      h('div', { class: 'auth-logo', 'aria-hidden': 'true' }, h('span', { class: 'logo-mark' }, h('i'), h('i'), h('i'))),
      h('h1', {}, title),
      h('p', { class: 'muted' }, subtitle),
      form,
      h('p', { class: 'auth-footer muted' }, footer),
    ),
  );
}

function signedIn(user, query, greeting) {
  setUser(user);
  hideSessionBanner();
  toast(greeting);
  navigate(safeNext(query), { replace: true });
}

export async function loginPage({ query }) {
  setTitle('Log in');
  if (state.user) return navigate(safeNext(query), { replace: true });
  const next = query.get('next');
  return authCard({
    title: 'Welcome back',
    subtitle: 'Log in to track, rate and keep your watchlist.',
    submitLabel: 'Log in',
    fields: [
      field('Username or email', h('input', { class: 'input', name: 'login', autocomplete: 'username', required: true, autofocus: true })),
      field('Password', h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    ],
    onSubmit: async (form) => {
      const { user } = await api('/auth/login', { method: 'POST', body: { login: form.get('login'), password: form.get('password') } });
      signedIn(user, query, `Welcome back, ${user.username}!`);
    },
    footer: ['New here? ', h('a', { href: `/register${next ? `?next=${encodeURIComponent(next)}` : ''}` }, 'Create an account')],
  });
}

export async function registerPage({ query }) {
  setTitle('Sign up');
  if (state.user) return navigate(safeNext(query), { replace: true });
  const next = query.get('next');
  return authCard({
    title: 'Create your shelf',
    subtitle: 'Movies, shows and games — all in one place.',
    submitLabel: 'Sign up',
    fields: [
      field('Username', h('input', { class: 'input', name: 'username', autocomplete: 'username', required: true, maxlength: '24', autofocus: true }), '3–24 letters, numbers or underscores'),
      field('Email', h('input', { class: 'input', name: 'email', type: 'email', autocomplete: 'email', required: true })),
      field('Password', h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: '8' }), 'At least 8 characters'),
    ],
    onSubmit: async (form) => {
      const { user } = await api('/auth/register', {
        method: 'POST',
        body: { username: form.get('username'), email: form.get('email'), password: form.get('password') },
      });
      signedIn(user, query, `Welcome to DigShelf, ${user.username}!`);
    },
    footer: ['Already have an account? ', h('a', { href: `/login${next ? `?next=${encodeURIComponent(next)}` : ''}` }, 'Log in')],
  });
}
