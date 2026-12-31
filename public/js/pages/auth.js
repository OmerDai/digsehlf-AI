// Signing in and getting back in:
//   /login, /register                 a centered glass card on the navy background
//   /forgot-password                  ask for a reset link by email
//   /reset-password?token=…           choose a new password from that link
//   /verify-email?token=…             confirm an email address (sign-up or change of email)
//   /contact                          write to the team without an account (e.g. locked out)
import { api } from '../api.js';
import { h, icon } from '../dom.js';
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
        await onSubmit(new FormData(form), message);
      } catch (error) {
        inlineMessage(message, error.message, 'error');
      }
    });
  });
  return shell(title, subtitle, [form, footer ? h('p', { class: 'auth-footer muted' }, footer) : null]);
}

function shell(title, subtitle, content) {
  return h(
    'div',
    { class: 'auth-wrap' },
    h(
      'section',
      { class: 'auth-card' },
      h('div', { class: 'auth-logo', 'aria-hidden': 'true' }, h('span', { class: 'logo-mark' }, h('i'), h('i'), h('i'))),
      h('h1', {}, title),
      subtitle ? h('p', { class: 'muted' }, subtitle) : null,
      content,
    ),
  );
}

function signedIn(user, next, greeting) {
  setUser(user);
  hideSessionBanner();
  toast(greeting);
  navigate(next, { replace: true });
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
      h('a', { class: 'auth-forgot', href: '/forgot-password' }, 'Forgot your password?'),
    ],
    onSubmit: async (form) => {
      const { user } = await api('/auth/login', { method: 'POST', body: { login: form.get('login'), password: form.get('password') } });
      signedIn(user, safeNext(query), `Welcome back, ${user.username}!`);
    },
    footer: ['New here? ', h('a', { href: `/register${next ? `?next=${encodeURIComponent(next)}` : ''}` }, 'Create an account')],
  });
}

export async function registerPage({ query }) {
  setTitle('Sign up');
  if (state.user) return navigate(safeNext(query), { replace: true });
  const next = query.get('next');
  const terms = h('input', { type: 'checkbox', name: 'acceptTerms', required: true });
  return authCard({
    title: 'Create your shelf',
    subtitle: 'Movies, shows and games — all in one place.',
    submitLabel: 'Sign up',
    fields: [
      field('Username', h('input', { class: 'input', name: 'username', autocomplete: 'username', required: true, maxlength: '24', autofocus: true }), '3–24 letters, numbers or underscores. Shown on your public profile.'),
      field('Email', h('input', { class: 'input', name: 'email', type: 'email', autocomplete: 'email', required: true }), "We'll send a link to confirm it. Never shown to anyone."),
      field('Password', h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: '8' }), 'At least 8 characters'),
      h(
        'div',
        { class: 'auth-notice' },
        icon('users'),
        h('p', {}, h('b', {}, 'Your profile is public. '), 'Anyone can see your username and what you watch, play, rate, like and review. Your watchlist and email stay private.'),
      ),
      h('label', { class: 'check-row' }, terms, h('span', {}, 'I agree to the ', h('a', { href: '/terms', target: '_blank' }, 'terms of use'), ' and the ', h('a', { href: '/privacy', target: '_blank' }, 'privacy policy'), '.')),
    ],
    onSubmit: async (form) => {
      if (!terms.checked) throw new Error('Please accept the terms and privacy policy to sign up.');
      const { user } = await api('/auth/register', {
        method: 'POST',
        body: { username: form.get('username'), email: form.get('email'), password: form.get('password'), acceptTerms: true },
      });
      signedIn(user, safeNext(query), `Welcome to DigShelf, ${user.username}! Check your email to confirm your address.`);
    },
    footer: ['Already have an account? ', h('a', { href: `/login${next ? `?next=${encodeURIComponent(next)}` : ''}` }, 'Log in')],
  });
}

export async function forgotPasswordPage() {
  setTitle('Forgot password');
  const card = authCard({
    title: 'Forgot your password?',
    subtitle: "Enter your account's email and we'll send you a link to choose a new one.",
    submitLabel: 'Send me a link',
    fields: [field('Email', h('input', { class: 'input', name: 'email', type: 'email', autocomplete: 'email', required: true, autofocus: true }))],
    onSubmit: async (form) => {
      await api('/auth/forgot-password', { method: 'POST', body: { email: form.get('email') } });
      card.querySelector('.auth-form').replaceWith(
        h(
          'div',
          { class: 'auth-done' },
          icon('mail'),
          h('p', {}, `If an account uses ${form.get('email')}, a link is on its way. It works once, for one hour.`),
          h('p', { class: 'muted' }, 'Nothing arrived after a few minutes? Check your spam folder, or ', h('a', { href: '/contact' }, 'ask the team for help'), '.'),
        ),
      );
    },
    footer: ['Remembered it? ', h('a', { href: '/login' }, 'Log in')],
  });
  return card;
}

export async function resetPasswordPage({ query }) {
  setTitle('Choose a new password');
  const token = query.get('token') ?? '';
  return authCard({
    title: 'Choose a new password',
    subtitle: "You'll be logged out everywhere else.",
    submitLabel: 'Save my new password',
    fields: [
      field('New password', h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: '8', autofocus: true }), 'At least 8 characters'),
      field('The same again', h('input', { class: 'input', name: 'again', type: 'password', autocomplete: 'new-password', required: true })),
    ],
    onSubmit: async (form) => {
      if (form.get('password') !== form.get('again')) throw new Error("The two passwords don't match.");
      const { user } = await api('/auth/reset-password', { method: 'POST', body: { token, password: form.get('password') } });
      signedIn(user, '/', 'Your password is changed. Welcome back!');
    },
    footer: ['Link expired? ', h('a', { href: '/forgot-password' }, 'Get a new one')],
  });
}

export async function verifyEmailPage({ query }) {
  setTitle('Confirm your email');
  try {
    const { changed } = await api('/auth/verify-email', { method: 'POST', body: { token: query.get('token') ?? '' } });
    if (state.user) setUser((await api('/auth/me')).user);
    return shell(changed ? 'Your new email is set' : 'Email confirmed', changed ? 'From now on we use this address for your account.' : "Thanks! You can now reset your password with it if you ever need to.", [
      h('div', { class: 'auth-done' }, icon('check')),
      h('a', { class: 'btn btn--accent btn--block', href: state.user ? '/' : '/login' }, state.user ? 'Go to DigShelf' : 'Log in'),
    ]);
  } catch (error) {
    return shell("That link didn't work", error.message, [
      h('div', { class: 'auth-done auth-done--error' }, icon('x')),
      state.user ? h('a', { class: 'btn btn--accent btn--block', href: '/settings' }, 'Send a new link from Settings') : h('a', { class: 'btn btn--accent btn--block', href: '/login' }, 'Log in to get a new link'),
    ]);
  }
}

/** Write to the team without an account. Logged-in members use /support instead. */
export async function contactPage() {
  setTitle('Contact the team');
  if (state.user) return navigate('/support', { replace: true });
  const honeypot = h('input', { class: 'hp-field', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' });
  const card = authCard({
    title: 'Contact the team',
    subtitle: "Can't log in, or have a question? Write to us and we'll answer by email.",
    submitLabel: 'Send',
    fields: [
      field('Your email', h('input', { class: 'input', name: 'email', type: 'email', autocomplete: 'email', required: true }), 'We reply here.'),
      field('Your name or username (optional)', h('input', { class: 'input', name: 'name', maxlength: '80', autocomplete: 'nickname' })),
      field('Subject', h('input', { class: 'input', name: 'subject', maxlength: '120', required: true, placeholder: "e.g. I can't get into my account" })),
      field('Message', h('textarea', { class: 'input textarea', name: 'body', rows: '5', maxlength: '4000', required: true })),
      honeypot,
    ],
    onSubmit: async (form) => {
      await api('/auth/contact', {
        method: 'POST',
        body: { email: form.get('email'), name: form.get('name'), subject: form.get('subject'), body: form.get('body'), website: form.get('website') },
      });
      card.querySelector('.auth-form').replaceWith(h('div', { class: 'auth-done' }, icon('check'), h('p', {}, `Sent! We'll answer at ${form.get('email')}.`)));
    },
    footer: ['Forgot your password? ', h('a', { href: '/forgot-password' }, 'Reset it yourself'), ' · Have an account? ', h('a', { href: '/login?next=/support' }, 'Log in')],
  });
  return card;
}
