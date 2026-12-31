// Messages between members and the DigShelf team.
//   /support            your conversations + "new message"
//   /support/:id        one conversation
//   /admin/support      the admins' inbox
//   /admin/support/:id  one conversation, answered as the team
import { api } from '../api.js';
import { timeAgo } from '../components/reviews.js';
import { h, icon, replace } from '../dom.js';
import { navigate, setTitle } from '../router.js';
import { busy, inlineMessage, toast } from '../ui.js';
import { adminBack } from './admin/common.js';

function threadRow(t, base, { showUser }) {
  return h(
    'a',
    { class: `thread-row glass${t.unread ? ' is-unread' : ''}`, href: `${base}/${t.id}` },
    h('span', { class: `thread-status thread-status--${t.status}` }, t.status === 'open' ? 'Open' : 'Closed'),
    h(
      'span',
      { class: 'thread-text' },
      h('b', { class: 'thread-subject' }, t.subject, t.unread ? h('span', { class: 'unread-dot', 'aria-label': 'New reply' }) : null),
      h('span', { class: 'muted thread-last' }, showUser && t.user ? `${t.user.username}: ` : showUser && t.guest ? `${t.guest.name || t.guest.email} (visitor): ` : '', t.lastMessage ?? ''),
    ),
    h('span', { class: 'muted thread-time' }, timeAgo(t.updatedAt)),
  );
}

function conversation({ data, asAdmin, base, onRefresh }) {
  const { thread, messages } = data;
  const textarea = h('textarea', { class: 'input textarea', rows: '3', maxlength: '4000', placeholder: asAdmin ? 'Reply as the DigShelf team…' : 'Write a reply…', 'aria-label': 'Your message' });
  const msg = h('div', { class: 'form-message' });
  const send = h('button', { type: 'submit', class: 'btn btn--accent btn--small' }, icon('arrow'), 'Send');
  const path = asAdmin ? `/admin/support/${thread.id}` : `/me/support/${thread.id}`;
  const toggle = asAdmin
    ? h(
        'button',
        {
          type: 'button',
          class: 'btn btn--ghost btn--small',
          onclick: (e) =>
            busy(e.currentTarget, async () => {
              try {
                onRefresh(await api(path, { method: 'PATCH', body: { status: thread.status === 'open' ? 'closed' : 'open' } }));
                toast(thread.status === 'open' ? 'Conversation closed' : 'Conversation reopened');
              } catch (error) {
                toast(error.message, 'error');
              }
            }),
        },
        thread.status === 'open' ? [icon('check'), 'Mark as solved'] : 'Reopen',
      )
    : null;
  return h(
    'div',
    { class: 'conversation' },
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('h1', {}, thread.subject),
        h(
          'p',
          { class: 'muted' },
          asAdmin && thread.user ? ['From ', h('a', { href: `/u/${encodeURIComponent(thread.user.username)}` }, thread.user.username), ' · '] : null,
          asAdmin && thread.guest ? ['From a visitor without an account: ', h('b', {}, thread.guest.name ? `${thread.guest.name} <${thread.guest.email}>` : thread.guest.email), ' · Your reply is emailed to them · '] : null,
          thread.status === 'open' ? 'Open' : 'Closed — writing again reopens it',
        ),
      ),
      toggle,
    ),
    h(
      'ol',
      { class: 'messages' },
      messages.map((m) =>
        h(
          'li',
          { class: `message${m.fromAdmin ? ' message--team' : ' message--member'}${m.fromAdmin === asAdmin ? ' is-mine' : ''}` },
          h('div', { class: 'message-head' }, h('b', {}, m.author), h('span', { class: 'muted' }, timeAgo(m.createdAt))),
          h('p', { class: 'message-body' }, m.body),
        ),
      ),
    ),
    h(
      'form',
      {
        class: 'reply-form glass',
        onsubmit: (e) => {
          e.preventDefault();
          busy(send, async () => {
            try {
              const result = await api(`${path}/messages`, { method: 'POST', body: { body: textarea.value } });
              onRefresh(result);
              if (result.emailed === false) toast(`Saved, but email isn't set up on the server: write to ${thread.guest.email} yourself.`, 'error');
              else toast(result.emailed ? `Sent to ${thread.guest.email}` : 'Message sent');
            } catch (error) {
              inlineMessage(msg, error.message);
            }
          });
        },
      },
      textarea,
      msg,
      h('div', { class: 'reply-foot' }, h('a', { class: 'muted', href: base }, '← All conversations'), send),
    ),
  );
}

async function threadPage({ params, asAdmin }) {
  const base = asAdmin ? '/admin/support' : '/support';
  const path = asAdmin ? `/admin/support/${encodeURIComponent(params.id)}` : `/me/support/${encodeURIComponent(params.id)}`;
  const holder = h('div', { class: 'support-page' });
  const draw = (data) => {
    setTitle(data.thread.subject);
    replace(holder, asAdmin ? adminBack() : null, conversation({ data, asAdmin, base, onRefresh: draw }));
    holder.querySelector('.messages li:last-child')?.scrollIntoView({ block: 'nearest' });
  };
  draw(await api(path));
  return holder;
}

export async function supportPage() {
  setTitle('Contact the team');
  const { threads } = await api('/me/support');
  const subject = h('input', { class: 'input', maxlength: '120', placeholder: 'e.g. A poster is missing', required: true });
  const body = h('textarea', { class: 'input textarea', rows: '5', maxlength: '4000', placeholder: 'Tell us what happened…', required: true });
  const msg = h('div', { class: 'form-message' });
  const send = h('button', { type: 'submit', class: 'btn btn--accent' }, 'Send to the team');
  return h(
    'div',
    { class: 'support-page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Contact the team'), h('p', { class: 'muted' }, 'Found a problem, a wrong detail or a review that breaks the rules? Write to the DigShelf admins — answers show up here.'))),
    h(
      'div',
      { class: 'support-layout' },
      h(
        'form',
        {
          class: 'glass support-form',
          onsubmit: (e) => {
            e.preventDefault();
            busy(send, async () => {
              try {
                const data = await api('/me/support', { method: 'POST', body: { subject: subject.value, body: body.value } });
                toast('Sent! We’ll answer here.');
                navigate(`/support/${data.thread.id}`);
              } catch (error) {
                inlineMessage(msg, error.message);
              }
            });
          },
        },
        h('h2', {}, 'New message'),
        h('label', { class: 'field' }, h('span', {}, 'Subject'), subject),
        h('label', { class: 'field' }, h('span', {}, 'Message'), body),
        msg,
        send,
      ),
      h(
        'section',
        {},
        h('h2', {}, 'Your conversations'),
        threads.length ? h('div', { class: 'thread-list' }, threads.map((t) => threadRow(t, '/support', { showUser: false }))) : h('p', { class: 'muted shelf-empty' }, 'No messages yet.'),
      ),
    ),
  );
}

export const supportThreadPage = ({ params }) => threadPage({ params, asAdmin: false });
export const adminSupportThreadPage = ({ params }) => threadPage({ params, asAdmin: true });

export async function adminSupportPage({ query }) {
  setTitle('Messages');
  const status = ['open', 'closed'].includes(query.get('status')) ? query.get('status') : 'open';
  const { threads } = await api(`/admin/support?status=${status}`);
  return h(
    'div',
    { class: 'support-page' },
    adminBack(),
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Messages from members'), h('p', { class: 'muted' }, 'Conversations with new messages are marked with a dot.'))),
    h(
      'div',
      { class: 'pill-group' },
      ['open', 'closed'].map((s) => h('a', { class: `pill${s === status ? ' is-active' : ''}`, href: `/admin/support?status=${s}` }, s === 'open' ? 'Open' : 'Solved')),
    ),
    threads.length ? h('div', { class: 'thread-list' }, threads.map((t) => threadRow(t, '/admin/support', { showUser: true }))) : h('p', { class: 'muted shelf-empty' }, status === 'open' ? 'Inbox zero 🎉' : 'Nothing here.'),
  );
}
