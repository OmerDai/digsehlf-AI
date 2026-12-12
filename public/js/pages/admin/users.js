// /admin/users — every member: search, add, change role, remove.
import { api } from '../../api.js';
import { h, icon, replace } from '../../dom.js';
import { formatDate, plural } from '../../format.js';
import { setTitle } from '../../router.js';
import { busy, confirmDialog, inlineMessage, openModal, toast } from '../../ui.js';
import { adminHead, field } from './common.js';

const day = (iso) => (iso ? formatDate(new Date(iso).toISOString().slice(0, 10)) : '—');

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
        await api(`/admin/users/${u.id}`, { method: 'PATCH', body: { role } });
        u.role = role;
        toast(`${u.username} is now ${role === 'admin' ? 'an admin' : 'a member'}`);
      } catch (error) {
        select.value = u.role;
        toast(error.message, 'error');
      }
    });
    return select;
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
                    {},
                    h('td', {}, h('a', { href: `/u/${encodeURIComponent(u.username)}`, class: 'table-user' }, h('span', { class: 'avatar avatar--tiny' }, u.username[0].toUpperCase()), u.username), u.isMe ? h('span', { class: 'badge' }, 'You') : null),
                    h('td', { class: 'muted' }, u.email),
                    h('td', {}, roleSelect(u)),
                    h('td', {}, day(u.joined)),
                    h('td', {}, day(u.lastLogin)),
                    h('td', { class: 'muted' }, `${plural(u.tracked, 'title')} · ${plural(u.episodes, 'ep', 'eps')} · ${plural(u.reviews, 'review')}`),
                    h(
                      'td',
                      {},
                      u.isMe
                        ? null
                        : h(
                            'button',
                            {
                              type: 'button',
                              class: 'btn btn--ghost btn--small btn--danger-text',
                              onclick: async (e) => {
                                const button = e.currentTarget;
                                const ok = await confirmDialog({
                                  title: `Delete ${u.username}?`,
                                  message: 'Their account, ratings, reviews, progress and messages are deleted for good. This cannot be undone.',
                                  confirmLabel: 'Delete account',
                                  danger: true,
                                });
                                if (!ok) return;
                                busy(button, async () => {
                                  try {
                                    await api(`/admin/users/${u.id}`, { method: 'DELETE' });
                                    toast(`${u.username} was deleted`);
                                    await load();
                                  } catch (error) {
                                    toast(error.message, 'error');
                                  }
                                });
                              },
                            },
                            icon('trash'),
                            'Delete',
                          ),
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
