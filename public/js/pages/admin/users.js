// /admin/users — every member: search, add, change role, reset link, remove.
import { api } from '../../api.js';
import { h, icon, replace } from '../../dom.js';
import { formatDate, plural } from '../../format.js';
import { setTitle } from '../../router.js';
import { busy, confirmDialog, inlineMessage, openModal, toast } from '../../ui.js';
import { adminHead, field, withAdminConfirm } from './common.js';

const day = (iso) => (iso ? formatDate(new Date(iso).toISOString().slice(0, 10)) : '—');

/** A one-time password-reset link for a locked-out member, to pass on to them. */
async function resetLinkDialog(u) {
  try {
    const result = await withAdminConfirm((creds) => api(`/admin/users/${u.id}/reset-link`, { method: 'POST', body: creds }));
    if (!result) return;
    const { link } = result;
    const box = h('input', { class: 'input', readonly: true, value: link });
    const copy = h('button', { type: 'button', class: 'btn btn--ghost btn--small' }, icon('check'), 'Copy');
    copy.addEventListener('click', async () => {
      box.select();
      try {
        await navigator.clipboard.writeText(link);
        toast('Link copied');
      } catch {
        toast('Select the link and copy it', 'info');
      }
    });
    openModal({
      title: `Password reset link for ${u.username}`,
      content: h(
        'div',
        { class: 'settings-form' },
        h('p', {}, 'Send this to them yourself (e.g. in reply to their message). It works once, for 24 hours, and logs them out everywhere. You never see their new password.'),
        h('div', { class: 'copy-row' }, box, copy),
        h('p', { class: 'muted small' }, 'Only give it to the account’s owner: anyone with the link can take over the account. If they can still read their email, “Forgot your password?” on the login page is simpler.'),
      ),
      actions: [{ label: 'Done', className: 'btn--accent', value: true }],
    });
  } catch (error) {
    toast(error.message, 'error');
  }
}

export async function adminUsers() {
  setTitle('Users');
  let q = '';
  const tableSlot = h('div');
  const count = h('p', { class: 'muted' });

  async function load() {
    const data = await api(`/admin/users?q=${encodeURIComponent(q)}`);
    count.textContent = q ? `${plural(data.users.length, 'match', 'matches')} · ${data.total} members in total` : `${plural(data.total, 'member')}`;
    draw(data.users);
  }

  function roleSelect(u) {
    const select = h(
      'select',
      { class: 'select select--small', 'aria-label': `Role of ${u.username}`, disabled: u.isMe },
      h('option', { value: 'user', selected: u.role === 'user' }, 'Member'),
      h('option', { value: 'admin', selected: u.role === 'admin' }, 'Admin'),
    );
    select.addEventListener('change', async () => {
      const role = select.value;
      const ok = await confirmDialog({
        title: role === 'admin' ? `Make ${u.username} an admin?` : `Remove ${u.username}'s admin role?`,
        message: role === 'admin' ? 'Admins can import, edit and delete titles, and manage users.' : 'They will keep their account as a normal member.',
        confirmLabel: role === 'admin' ? 'Make admin' : 'Remove admin role',
      });
      if (!ok) return (select.value = u.role);
      try {
        const done = await withAdminConfirm((creds) => api(`/admin/users/${u.id}`, { method: 'PATCH', body: { role, ...creds } }));
        if (!done) return (select.value = u.role);
        u.role = role;
        toast(`${u.username} is now ${role === 'admin' ? 'an admin' : 'a member'}`);
      } catch (error) {
        select.value = u.role;
        toast(error.message, 'error');
      }
    });
    return select;
  }

  /** Reset link, suspend or lift, delete — in one small dialog, so the table stays narrow. */
  function manageDialog(u) {
    const run = (fn) => async (close) => {
      close(true);
      try {
        await fn();
      } catch (error) {
        toast(error.message, 'error');
      }
    };
    openModal({
      title: `Manage ${u.username}`,
      content: h(
        'div',
        { class: 'manage-list' },
        u.suspended ? h('p', { class: 'muted' }, `Suspended since ${day(u.suspended.at)}${u.suspended.reason ? `: “${u.suspended.reason}”` : ''}.`) : null,
        h('p', { class: 'muted small' }, u.role === 'admin' ? 'They are an admin: you’ll be asked for your password.' : ''),
      ),
      actions: [
        { label: 'Reset link', className: 'btn--ghost', onClick: run(() => resetLinkDialog(u)) },
        u.suspended
          ? { label: 'Lift suspension', className: 'btn--ghost', onClick: run(() => setSuspended(u, false)) }
          : { label: 'Suspend…', className: 'btn--ghost', onClick: run(() => suspendDialog(u)) },
        { label: 'Delete…', className: 'btn--danger', onClick: run(() => deleteUser(u)) },
      ],
    });
  }

  async function setSuspended(u, suspended, reason) {
    const done = await withAdminConfirm((creds) => api(`/admin/users/${u.id}/suspension`, { method: 'PUT', body: { suspended, reason, ...creds } }));
    if (!done) return;
    toast(suspended ? `${u.username} is suspended` : `${u.username} can log in again`);
    await load();
  }

  function suspendDialog(u) {
    const reason = h('input', { class: 'input', maxlength: '500', placeholder: 'e.g. Spam reviews' });
    openModal({
      title: `Suspend ${u.username}?`,
      content: h(
        'div',
        { class: 'form-fields' },
        h('p', {}, 'They’re logged out at once and can’t log in. Their profile and reviews are hidden from everyone. Nothing is deleted; you can lift it any time.'),
        field('Reason (only admins see it)', reason),
      ),
      actions: [
        { label: 'Cancel', className: 'btn--ghost', value: false },
        { label: 'Suspend', className: 'btn--danger', onClick: (close) => { close(true); setSuspended(u, true, reason.value.trim() || undefined).catch((e) => toast(e.message, 'error')); } },
      ],
    });
  }

  async function deleteUser(u) {
    const ok = await confirmDialog({
      title: `Delete ${u.username}?`,
      message: 'Their account, ratings, reviews, progress and messages are deleted for good. This cannot be undone. (Suspending keeps everything.)',
      confirmLabel: 'Delete account',
      danger: true,
    });
    if (!ok) return;
    const done = await withAdminConfirm((creds) => api(`/admin/users/${u.id}`, { method: 'DELETE', body: creds }));
    if (!done) return;
    toast(`${u.username} was deleted`);
    await load();
  }

  function draw(users) {
    replace(
      tableSlot,
      users.length
        ? h(
            'div',
            { class: 'table-wrap glass' },
            h(
              'table',
              { class: 'data-table' },
              h('thead', {}, h('tr', {}, ['Member', 'Email', 'Role', 'Joined', 'Last login', 'Activity', ''].map((t) => h('th', {}, t)))),
              h(
                'tbody',
                {},
                users.map((u) =>
                  h(
                    'tr',
                    { class: u.suspended ? 'is-suspended' : '' },
                    h('td', {}, h('a', { href: `/u/${encodeURIComponent(u.username)}`, class: 'table-user' }, h('span', { class: 'avatar avatar--tiny' }, u.username[0].toUpperCase()), u.username), u.isMe ? h('span', { class: 'badge' }, 'You') : null, u.suspended ? h('span', { class: 'tag-suspended', title: u.suspended.reason || 'Suspended' }, 'Suspended') : null, u.twoStep ? h('span', { class: 'tag-2fa', title: 'Uses two-step login' }, icon('lock')) : null),
                    h('td', { class: 'muted' }, u.email, u.emailVerified ? h('span', { class: 'mini-ok', title: 'Email confirmed' }, ' ✓') : h('span', { class: 'mini-warn', title: 'Email not confirmed yet' }, ' · not confirmed')),
                    h('td', {}, roleSelect(u)),
                    h('td', {}, day(u.joined)),
                    h('td', {}, day(u.lastLogin)),
                    h('td', { class: 'muted' }, `${plural(u.tracked, 'title')} · ${plural(u.episodes, 'ep', 'eps')} · ${plural(u.reviews, 'review')}`),
                    h(
                      'td',
                      { class: 'cell-actions' },
                      u.isMe ? null : h('div', { class: 'row-actions' }, h('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: () => manageDialog(u) }, 'Manage…')),
                    ),
                  ),
                ),
              ),
            ),
          )
        : h('p', { class: 'muted shelf-empty' }, 'No members match.'),
    );
  }

  function addUser() {
    const username = h('input', { class: 'input', maxlength: '24', autocomplete: 'off' });
    const email = h('input', { class: 'input', type: 'email', maxlength: '200', autocomplete: 'off' });
    const password = h('input', { class: 'input', type: 'text', minlength: '8', autocomplete: 'off', value: tempPassword() });
    const role = h('select', { class: 'select' }, h('option', { value: 'user' }, 'Member'), h('option', { value: 'admin' }, 'Admin'));
    const message = h('div', { class: 'form-message' });
    const modal = openModal({
      title: 'Add a user',
      content: h(
        'div',
        { class: 'form-fields' },
        field('Username', username, 'Letters, numbers and underscores.'),
        field('Email', email),
        field('Temporary password', password, 'Send it to them privately; they can log in with it right away.'),
        field('Role', role),
        message,
      ),
      actions: [
        { label: 'Cancel', className: 'btn--ghost', value: false },
        {
          label: 'Add user',
          className: 'btn--accent',
          onClick: async (close) => {
            try {
              await api('/admin/users', { method: 'POST', body: { username: username.value, email: email.value, password: password.value, role: role.value } });
              toast(`${username.value} was added`);
              close(true);
              await load();
            } catch (error) {
              inlineMessage(message, error.message);
            }
          },
        },
      ],
    });
    setTimeout(() => username.focus(), 50);
    return modal;
  }

  const search = h('input', { class: 'input input--search', type: 'search', placeholder: 'Search by username or email', 'aria-label': 'Search users' });
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      q = search.value.trim();
      load().catch((error) => toast(error.message, 'error'));
    }, 220);
  });

  await load();
  return h(
    'div',
    { class: 'admin-page' },
    adminHead('Users', 'Everyone with a DigShelf account.'),
    h('div', { class: 'toolbar glass' }, h('label', { class: 'search-field' }, icon('search'), search), h('div', { class: 'toolbar-right' }, count, h('button', { type: 'button', class: 'btn btn--accent btn--small', onclick: addUser }, icon('plus'), 'Add user'))),
    tableSlot,
  );
}

function tempPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}
