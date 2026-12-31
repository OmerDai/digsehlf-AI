// /settings — your account: username, email, password, who sees what,
// blocked members, downloading your data and deleting your account.
import { api } from '../api.js';
import { h, icon, replace } from '../dom.js';
import { navigate, setTitle } from '../router.js';
import { setUser, state } from '../state.js';
import { busy, confirmDialog, inlineMessage, openModal, toast } from '../ui.js';

const input = (props) => h('input', { class: 'input', ...props });
const field = (label, el, help) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), el, help ? h('span', { class: 'field-help' }, help) : null);

/** One card with a small form. `submit` gets the form values and returns a success message. */
function formCard({ title, intro, fields, button, submit, danger = false }) {
  const message = h('div', { 'aria-live': 'polite' });
  const btn = h('button', { type: 'submit', class: `btn ${danger ? 'btn--danger' : 'btn--accent'}` }, button);
  const form = h('form', { class: 'settings-form', novalidate: true }, fields, message, h('div', { class: 'form-actions' }, btn));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    inlineMessage(message, null);
    busy(btn, async () => {
      try {
        const done = await submit(Object.fromEntries(new FormData(form)), form);
        if (done) inlineMessage(message, done, 'success');
      } catch (error) {
        inlineMessage(message, error.message);
      }
    });
  });
  return h('section', { class: `glass settings-card${danger ? ' settings-card--danger' : ''}` }, h('h2', {}, title), intro ? h('p', { class: 'muted' }, intro) : null, form);
}

export async function settingsPage() {
  setTitle('Settings');
  const root = h('div', { class: 'settings-page' });
  const draw = (info) => replace(root, ...sections(info, draw));
  draw(await api('/me/account'));
  return root;
}

function sections(info, redraw) {
  const refreshUser = async () => setUser((await api('/auth/me')).user);

  // While email is off there's nothing to confirm, so members see no status at all.
  const emailStatus = !info.mailEnabled
    ? null
    : info.emailVerified
    ? h('span', { class: 'status-pill status-pill--ok' }, icon('check'), 'Confirmed')
    : h(
        'span',
        { class: 'status-pill status-pill--warn' },
        'Not confirmed',
        h(
          'button',
          {
            type: 'button',
            class: 'link-btn',
            onclick: (e) =>
              busy(e.currentTarget, async () => {
                try {
                  await api('/auth/resend-verification', { method: 'POST' });
                  toast(`Sent a new link to ${info.email}`);
                } catch (error) {
                  toast(error.message, 'error');
                }
              }),
          },
          'Send the link again',
        ),
      );

  return [
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Settings'), h('p', { class: 'muted' }, 'Your account, your privacy and your data.'))),

    formCard({
      title: 'Username',
      intro: 'Your name on DigShelf. Changing it changes your profile address too.',
      fields: [field('Username', input({ name: 'username', value: info.username, maxlength: '24', autocomplete: 'username', required: true }), '3–24 letters, numbers or underscores')],
      button: 'Save username',
      submit: async ({ username }) => {
        const next = await api('/me/account/username', { method: 'PUT', body: { username } });
        await refreshUser();
        redraw(next);
        toast('Username changed');
      },
    }),

    formCard({
      title: 'Email',
      intro: [
        h('span', {}, h('b', {}, info.email), ' '),
        emailStatus,
        info.pendingEmail
          ? h(
              'span',
              { class: 'muted' },
              ` · Waiting for ${info.pendingEmail} to confirm `,
              h(
                'button',
                {
                  type: 'button',
                  class: 'link-btn',
                  onclick: async () => {
                    redraw(await api('/me/account/email', { method: 'DELETE' }));
                    toast('Email change cancelled');
                  },
                },
                'Cancel',
              ),
            )
          : null,
      ],
      fields: [
        field('New email', input({ name: 'email', type: 'email', autocomplete: 'email', required: true })),
        field('Your password', input({ name: 'password', type: 'password', autocomplete: 'current-password', required: true }), 'To make sure it’s you'),
      ],
      button: 'Change email',
      submit: async ({ email, password }, form) => {
        const next = await api('/me/account/email', { method: 'PUT', body: { email, password } });
        form.reset();
        redraw(next);
        if (info.mailEnabled) toast(`Check ${email}: the change happens once you click the link we sent.`);
        else {
          await refreshUser();
          toast('Email changed');
        }
      },
    }),

    formCard({
      title: 'Password',
      intro: 'You stay logged in here; other devices are logged out.',
      fields: [
        field('Current password', input({ name: 'current', type: 'password', autocomplete: 'current-password', required: true })),
        field('New password', input({ name: 'password', type: 'password', autocomplete: 'new-password', minlength: '8', required: true }), 'At least 8 characters'),
      ],
      button: 'Change password',
      submit: async ({ current, password }, form) => {
        await api('/me/account/password', { method: 'PUT', body: { current, password } });
        form.reset();
        return 'Password changed.';
      },
    }),

    h(
      'section',
      { class: 'glass settings-card' },
      h('h2', {}, 'Who sees what'),
      h(
        'ul',
        { class: 'privacy-list' },
        info.profilePrivate
          ? h('li', {}, icon('lock'), h('span', {}, h('b', {}, 'Only you: '), 'your profile — what you’ve watched and played, ratings, likes, favorites and who you follow. Others see only your username. Reviews you write still show on the title’s page.'))
          : h('li', {}, icon('users'), h('span', {}, h('b', {}, 'Public: '), 'your username, profile, what you’ve watched and played, ratings, likes, favorites, reviews, and who you follow.')),
        h('li', {}, icon('lock'), h('span', {}, h('b', {}, 'Always only you: '), 'your email, your watchlist, your imports and your messages with the team.')),
      ),
      privacySwitch(info, redraw),
      h('p', { class: 'muted small' }, 'More in the ', h('a', { href: '/privacy' }, 'privacy policy'), '.'),
    ),

    twoStepCard(info, redraw),

    h(
      'section',
      { class: 'glass settings-card' },
      h('h2', {}, 'Blocked members'),
      h('p', { class: 'muted' }, 'You don’t see their reviews or activity, and neither of you can follow the other. They aren’t told.'),
      info.blocked.length
        ? h(
            'ul',
            { class: 'blocked-list' },
            info.blocked.map((u) =>
              h(
                'li',
                {},
                h('a', { href: `/u/${encodeURIComponent(u.username)}` }, u.username),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'btn btn--ghost btn--small',
                    onclick: (e) =>
                      busy(e.currentTarget, async () => {
                        await api(`/users/${encodeURIComponent(u.username)}/block`, { method: 'PUT', body: { blocked: false } });
                        redraw(await api('/me/account'));
                        toast(`Unblocked ${u.username}`);
                      }),
                  },
                  'Unblock',
                ),
              ),
            ),
          )
        : h('p', { class: 'muted small' }, 'Nobody. You can block someone from their profile.'),
    ),

    h(
      'section',
      { class: 'glass settings-card' },
      h('h2', {}, 'Your data'),
      h('p', { class: 'muted' }, 'Download everything DigShelf keeps about you, in one file (JSON): your account, everything you’ve tracked, episodes, reviews, follows and messages with the team.'),
      h('a', { class: 'btn btn--ghost', href: '/api/me/account/export', download: '' }, icon('download'), 'Download my data'),
      h('p', { class: 'muted small' }, 'Moving here from another site? ', h('a', { href: '/import' }, 'Import your history'), '.'),
    ),

    h(
      'section',
      { class: 'glass settings-card settings-card--danger' },
      h('h2', {}, 'Delete my account'),
      h('p', { class: 'muted' }, 'This deletes your account and everything in it — ratings, reviews, follows, messages — for good. It can’t be undone. You may want to download your data first.'),
      h('button', { type: 'button', class: 'btn btn--danger', onclick: () => deleteDialog(info) }, icon('trash'), 'Delete my account…'),
    ),
  ];
}

function privacySwitch(info, redraw) {
  const box = h('input', { type: 'checkbox', checked: info.profilePrivate });
  box.addEventListener('change', async () => {
    box.disabled = true;
    try {
      redraw(await api('/me/account/privacy', { method: 'PUT', body: { profilePrivate: box.checked } }));
      toast(box.checked ? 'Your profile is now private' : 'Your profile is public again');
    } catch (error) {
      box.checked = !box.checked;
      box.disabled = false;
      toast(error.message, 'error');
    }
  });
  return h('label', { class: 'check-row switch-row' }, box, h('span', {}, h('b', {}, 'Private profile'), ' — only you see what you watch, play and rate.'));
}

/** Two-step login: an authenticator app code after the password. */
function twoStepCard(info, redraw) {
  const card = h('section', { class: 'glass settings-card' });
  const title = h('h2', {}, 'Two-step login ', info.twoStep.enabled ? h('span', { class: 'status-pill status-pill--ok' }, icon('check'), 'On') : null);
  if (info.twoStep.enabled) {
    replace(
      card,
      title,
      h('p', { class: 'muted' }, `After your password, we ask for the 6-digit code from your authenticator app. Backup codes left: ${info.twoStep.backupCodesLeft}.`),
      formCard({
        title: 'Turn it off',
        fields: [
          field('Your password', input({ name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
          field('A code from your app (or a backup code)', input({ name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', required: true })),
        ],
        button: 'Turn off two-step login',
        danger: true,
        submit: async ({ password, code }) => {
          redraw(await api('/me/account/two-step', { method: 'DELETE', body: { password, code } }));
          toast('Two-step login is off');
        },
      }),
    );
    return card;
  }
  const start = h('button', { type: 'button', class: 'btn btn--ghost' }, icon('lock'), 'Set up two-step login');
  start.addEventListener('click', () =>
    busy(start, async () => {
      const setup = await api('/me/account/two-step/setup', { method: 'POST' });
      start.replaceWith(
        h(
          'div',
          { class: 'two-step-setup' },
          h('ol', { class: 'steps' }, h('li', {}, 'Open an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…) and scan this code:'), h('li', {}, 'Type the 6-digit code it shows, with your password.')),
          h('img', { class: 'qr', src: setup.qr, alt: 'QR code for your authenticator app', width: '180', height: '180' }),
          h('p', { class: 'muted small' }, 'Can’t scan? Enter this key by hand: ', h('code', {}, setup.secret)),
          formCard({
            title: 'Confirm',
            fields: [
              field('Code from the app', input({ name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', required: true })),
              field('Your password', input({ name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
            ],
            button: 'Turn on two-step login',
            submit: async ({ code, password }) => {
              const result = await api('/me/account/two-step', { method: 'POST', body: { code, password } });
              backupCodesDialog(result.backupCodes);
              redraw(result);
            },
          }),
        ),
      );
    }),
  );
  replace(card, title, h('p', { class: 'muted' }, 'Protect your account even if someone learns your password: after it, you also type a code from an app on your phone. Recommended for admins.'), start);
  return card;
}

function backupCodesDialog(codes) {
  openModal({
    title: 'Save your backup codes',
    content: h(
      'div',
      {},
      h('p', {}, 'If you lose your phone, each of these codes logs you in once. Keep them somewhere safe (a password manager, or printed). They won’t be shown again.'),
      h('ul', { class: 'backup-codes' }, codes.map((c) => h('li', {}, h('code', {}, c)))),
    ),
    actions: [
      { label: 'Copy', className: 'btn--ghost', onClick: async () => { await navigator.clipboard?.writeText(codes.join('\n')); toast('Copied'); } },
      { label: 'I saved them', className: 'btn--accent', value: true },
    ],
  });
}

function deleteDialog(info) {
  const password = input({ type: 'password', autocomplete: 'current-password', placeholder: 'Your password' });
  const confirmName = input({ placeholder: info.username, autocomplete: 'off' });
  const message = h('div', { 'aria-live': 'polite' });
  openModal({
    title: 'Delete your account for good?',
    content: h(
      'div',
      { class: 'settings-form' },
      h('p', {}, 'Everything goes, and it can’t be brought back.'),
      field(`Type your username (${info.username}) to confirm`, confirmName),
      field('Your password', password),
      message,
    ),
    actions: [
      { label: 'Keep my account', className: 'btn--ghost', value: false },
      {
        label: 'Delete everything',
        className: 'btn--danger',
        onClick: async (close) => {
          if (confirmName.value.trim().toLowerCase() !== info.username.toLowerCase()) return inlineMessage(message, 'Type your username to confirm.');
          try {
            await api('/me/account', { method: 'DELETE', body: { password: password.value } });
            close(true);
            setUser(null);
            toast('Your account is deleted. Thanks for being here.');
            navigate('/', { replace: true });
          } catch (error) {
            inlineMessage(message, error.message);
          }
        },
      },
    ],
  });
}

/** A slim banner reminding members to confirm their email (needed to reset a forgotten password). */
export function verifyBanner() {
  const slot = document.getElementById('verify-banner');
  if (!slot) return;
  const show = state.emailEnabled && state.user && !state.user.emailVerified && !sessionStorage.getItem('hide-verify-banner');
  slot.hidden = !show;
  if (!show) return slot.replaceChildren();
  const resend = h('button', { type: 'button', class: 'link-btn' }, 'Send the link again');
  resend.addEventListener('click', () =>
    busy(resend, async () => {
      try {
        await api('/auth/resend-verification', { method: 'POST' });
        toast(`Sent! Check ${state.user.email}`);
      } catch (error) {
        toast(error.message, 'error');
      }
    }),
  );
  const close = h('button', { type: 'button', class: 'banner-close', 'aria-label': 'Hide for now' }, icon('x'));
  close.addEventListener('click', () => {
    sessionStorage.setItem('hide-verify-banner', '1');
    verifyBanner();
  });
  replace(slot, h('div', { class: 'verify-inner' }, icon('mail'), h('span', {}, 'Please confirm your email: we sent a link to ', h('b', {}, state.user.email), '. It’s how you get back in if you forget your password.'), resend, close));
}
