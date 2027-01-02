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
  // Browsers read "/\other.site" like "//other.site", so check where the link really leads.
  try {
    const url = new URL(next, location.origin);
    if (next.startsWith('/') && url.origin === location.origin) return url.pathname + url.search + url.hash;
  } catch {
    // not a link at all
  }
  return '/';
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
    onSubmit: async (form, message) => {
      const result = await api('/auth/login', { method: 'POST', body: { login: form.get('login'), password: form.get('password') } });
      if (result.twoStep) return askForCode(message.closest('.auth-card'), result.ticket, safeNext(query));
      signedIn(result.user, safeNext(query), `Welcome back, ${result.user.username}!`);
    },
    footer: ['New here? ', h('a', { href: `/register${next ? `?next=${encodeURIComponent(next)}` : ''}` }, 'Create an account')],
  });
}

/** Two-step login: the password was right, now the code from the authenticator app. */
function askForCode(cardEl, ticket, next) {
  const codeInput = h('input', { class: 'input code-input', name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', required: true, autofocus: true, maxlength: '11' });
  const message = h('div', { 'aria-live': 'polite' });
  const submit = h('button', { type: 'submit', class: 'btn btn--accent btn--block' }, 'Log in');
  const form = h(
    'form',
    { class: 'auth-form', novalidate: true },
    field('6-digit code', codeInput, 'From your authenticator app. Lost your phone? Type one of your backup codes.'),
    message,
    submit,
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    inlineMessage(message, null);
    busy(submit, async () => {
      try {
        const { user } = await api('/auth/login/code', { method: 'POST', body: { ticket, code: codeInput.value } });
        signedIn(user, next, `Welcome back, ${user.username}!`);
      } catch (error) {
        inlineMessage(message, error.message, 'error');
        if (error.code === 'BAD_TICKET') setTimeout(() => navigate('/login', { replace: true }), 1500);
      }
    });
  });
  cardEl.querySelector('h1').textContent = 'One more step';
  cardEl.querySelector('p.muted')?.replaceChildren('Your account uses two-step login.');
  cardEl.querySelector('.auth-form').replaceWith(form);
  codeInput.focus();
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
      field('Email', h('input', { class: 'input', name: 'email', type: 'email', autocomplete: 'email', required: true }), state.emailEnabled ? "We'll send a link to confirm it. Never shown to anyone." : 'Never shown to anyone.'),
      field('Password', h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: '8' }), 'At least 8 characters'),
      h(
        'div',
        { class: 'auth-notice' },
        icon('users'),
        h('p', {}, h('b', {}, 'Your profile is public. '), 'Anyone can see your username and what you watch, play, rate, like and review. Your watchlist and email stay private. You can make your profile private any time in Settings.'),
      ),
      h('label', { class: 'check-row' }, terms, h('span', {}, 'I agree to the ', h('a', { href: '/terms', target: '_blank' }, 'terms of use'), ' and the ', h('a', { href: '/privacy', target: '_blank' }, 'privacy policy'), '.')),
    ],
    onSubmit: async (form) => {
      if (!terms.checked) throw new Error('Please accept the terms and privacy policy to sign up.');
      const { user, verificationSent } = await api('/auth/register', {
        method: 'POST',
        body: { username: form.get('username'), email: form.get('email'), password: form.get('password'), acceptTerms: true },
      });
      signedIn(user, safeNext(query), verificationSent === null ? `Welcome to DigShelf, ${user.username}!` : `Welcome to DigShelf, ${user.username}! Check your email to confirm your address.`);
      if (verificationSent === false) {
        setTimeout(() => toast("We couldn't send the confirmation email just now. You can send it again from Settings.", 'error'), 400);
      }
    },
    footer: ['Already have an account? ', h('a', { href: `/login${next ? `?next=${encodeURIComponent(next)}` : ''}` }, 'Log in')],
  });
}

/**
 * While email is off: the form is greyed out, and the member writes to the team instead —
 * with the message already written for them. The admin makes a reset link (Admin → Users).
 */
function forgotWithoutEmail() {
  const who = h('input', { class: 'input', name: 'who', autocomplete: 'username', required: true, autofocus: true, maxlength: '80' });
  const message = h('div', { 'aria-live': 'polite' });
  const toTeam = h('button', { type: 'button', class: 'btn btn--accent btn--block' }, icon('mail'), 'Ask the team for a new password');
  toTeam.addEventListener('click', () => {
    const name = who.value.trim();
    if (!name) return inlineMessage(message, 'Type your username or email first, so we know which account it is.', 'error');
    const body = `Hi, I forgot my password and can't log in. My username / email on DigShelf is: ${name}. Please help me set a new one.`;
    navigate(`/contact?subject=${encodeURIComponent('I forgot my password')}&body=${encodeURIComponent(body)}&name=${encodeURIComponent(name)}`);
  });
  return shell('Forgot your password?', null, [
    h(
      'div',
      { class: 'auth-off' },
      h('div', { class: 'auth-off-note' }, icon('mail'), h('p', {}, h('b', {}, 'Reset by email is temporarily not working. '), 'Send the team a message instead (it’s already written for you) and we’ll help you set a new password.')),
      h('div', { class: 'auth-form auth-form--disabled', 'aria-disabled': 'true' }, field('Email', h('input', { class: 'input', type: 'email', disabled: true, placeholder: 'Not available right now' })), h('button', { type: 'button', class: 'btn btn--block', disabled: true }, 'Send me a link')),
      h('div', { class: 'auth-form' }, field('Your username or email', who), message, toTeam),
    ),
    h('p', { class: 'auth-footer muted' }, 'Remembered it? ', h('a', { href: '/login' }, 'Log in')),
  ]);
}

export async function forgotPasswordPage() {
  setTitle('Forgot password');
  if (!state.emailEnabled) return forgotWithoutEmail();
  const card = authCard({
    title: 'Forgot your password?',
    subtitle: "Enter your account's email and we'll send you a link to choose a new one.",
    submitLabel: 'Send me a link',
    fields: [field('Email', h('input', { class: 'input', name: 'email', type: 'email', autocomplete: 'email', required: true, autofocus: true }))],
    onSubmit: async (form) => {
      try {
        await api('/auth/forgot-password', { method: 'POST', body: { email: form.get('email') } });
      } catch (error) {
        if (error.code !== 'EMAIL_OFF') throw error;
        state.emailEnabled = false; // turned off since the page loaded
        return card.replaceWith(forgotWithoutEmail());
      }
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
export async function contactPage({ query } = {}) {
  setTitle('Contact the team');
  const preset = (key, max) => (query?.get(key) ?? '').slice(0, max);
  if (state.user) return navigate('/support', { replace: true });
  const honeypot = h('input', { class: 'hp-field', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' });
  const card = authCard({
    title: 'Contact the team',
    subtitle: "Can't log in, or have a question? Write to us and we'll answer by email.",
    submitLabel: 'Send',
    fields: [
      field('Your email', h('input', { class: 'input', name: 'email', type: 'email', autocomplete: 'email', required: true, autofocus: Boolean(query?.get('body')) }), 'We reply here.'),
      field('Your name or username (optional)', h('input', { class: 'input', name: 'name', maxlength: '80', autocomplete: 'nickname', value: preset('name', 80) })),
      field('Subject', h('input', { class: 'input', name: 'subject', maxlength: '120', required: true, placeholder: "e.g. I can't get into my account", value: preset('subject', 120) })),
      field('Message', h('textarea', { class: 'input textarea', name: 'body', rows: '5', maxlength: '4000', required: true }, preset('body', 4000))),
      honeypot,
    ],
    onSubmit: async (form) => {
      await api('/auth/contact', {
        method: 'POST',
        body: { email: form.get('email'), name: form.get('name'), subject: form.get('subject'), body: form.get('body'), website: form.get('website') },
      });
      card.querySelector('.auth-form').replaceWith(h('div', { class: 'auth-done' }, icon('check'), h('p', {}, `Sent! We'll answer at ${form.get('email')}.`)));
    },
    footer: state.emailEnabled
      ? ['Forgot your password? ', h('a', { href: '/forgot-password' }, 'Reset it yourself'), ' · Have an account? ', h('a', { href: '/login?next=/support' }, 'Log in')]
      : ['Have an account? ', h('a', { href: '/login?next=/support' }, 'Log in')],
  });
  return card;
}
