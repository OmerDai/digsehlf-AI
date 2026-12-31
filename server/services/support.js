// Support messages: a member writes to the DigShelf team, admins answer.
import { many, one, run, transaction } from '../db.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { emailEnabled, sendMail } from './mailer.js';

const MAX_BODY = 4000;

function readBody(value) {
  const body = typeof value === 'string' ? value.trim() : '';
  if (!body) throw badRequest('Write a message first.');
  if (body.length > MAX_BODY) throw badRequest(`Messages can be up to ${MAX_BODY} characters.`);
  return body;
}

function threadJson(t, asAdmin) {
  return {
    id: t.id,
    subject: t.subject,
    status: t.status,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    user: t.username ? { id: t.user_id, username: t.username } : undefined,
    // Visitors who wrote without an account: answered by email.
    guest: t.guest_email && asAdmin ? { email: t.guest_email, name: t.guest_name } : undefined,
    unread: asAdmin ? t.last_user_message > t.admin_read_at : t.last_admin_message > t.user_read_at,
    lastMessage: t.last_body ?? null,
  };
}

const THREAD_SQL = `
  SELECT t.*, u.username,
         (SELECT max(created_at) FROM support_messages m WHERE m.thread_id = t.id AND NOT m.from_admin) AS last_user_message,
         (SELECT max(created_at) FROM support_messages m WHERE m.thread_id = t.id AND m.from_admin) AS last_admin_message,
         (SELECT body FROM support_messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_body
    FROM support_threads t LEFT JOIN users u ON u.id = t.user_id`;

export async function listThreads({ userId = null, status = null }) {
  const rows = await many(
    `${THREAD_SQL} WHERE ($1::int IS NULL OR t.user_id = $1) AND ($2::text IS NULL OR t.status = $2)
     ORDER BY (t.status = 'open') DESC, t.updated_at DESC LIMIT 200`,
    [userId, status],
  );
  return rows.map((t) => threadJson(t, userId === null));
}

/** One conversation. Viewing it marks it read for that side. */
export async function getThread(threadId, viewer) {
  const t = await one(`${THREAD_SQL} WHERE t.id = $1`, [threadId]);
  if (!t) throw notFound('Conversation not found.');
  const asAdmin = viewer.role === 'admin' && t.user_id !== viewer.id;
  if (!asAdmin && t.user_id !== viewer.id) throw notFound('Conversation not found.');
  await run(`UPDATE support_threads SET ${asAdmin ? 'admin_read_at' : 'user_read_at'} = now() WHERE id = $1`, [threadId]);
  const messages = await many(
    `SELECT m.id, m.body, m.from_admin, m.created_at, u.username
       FROM support_messages m LEFT JOIN users u ON u.id = m.sender_id
      WHERE m.thread_id = $1 ORDER BY m.id`,
    [threadId],
  );
  return {
    thread: { ...threadJson(t, asAdmin), unread: false },
    messages: messages.map((m) => ({
      id: m.id,
      body: m.body,
      fromAdmin: m.from_admin,
      // Members see "DigShelf team", admins see which admin answered.
      author: m.from_admin ? (asAdmin ? m.username ?? 'Admin' : 'DigShelf team') : m.username ?? t.guest_name ?? t.guest_email ?? 'Visitor',
      createdAt: m.created_at,
    })),
  };
}

export async function createThread(user, { subject, body }) {
  const cleanSubject = typeof subject === 'string' ? subject.trim().slice(0, 120) : '';
  if (!cleanSubject) throw badRequest('Add a short subject.');
  const text = readBody(body);
  const open = await one(`SELECT count(*)::int AS n FROM support_threads WHERE user_id = $1 AND status = 'open'`, [user.id]);
  if (open.n >= 10) throw new HttpError(429, 'You have 10 open conversations. Please wait for an answer first.', 'TOO_MANY');
  return transaction(async (db) => {
    const t = await db.one('INSERT INTO support_threads (user_id, subject) VALUES ($1, $2) RETURNING id', [user.id, cleanSubject]);
    await db.run('INSERT INTO support_messages (thread_id, sender_id, from_admin, body) VALUES ($1, $2, false, $3)', [t.id, user.id, text]);
    return t.id;
  });
}

export async function addMessage(threadId, viewer, body) {
  const text = readBody(body);
  const t = await one('SELECT user_id, guest_email, guest_name, subject FROM support_threads WHERE id = $1', [threadId]);
  const asAdmin = t && viewer.role === 'admin' && t.user_id !== viewer.id;
  if (!t || (!asAdmin && t.user_id !== viewer.id)) throw notFound('Conversation not found.');
  await transaction(async (db) => {
    await db.run('INSERT INTO support_messages (thread_id, sender_id, from_admin, body) VALUES ($1, $2, $3, $4)', [threadId, viewer.id, asAdmin, text]);
    // A new message from the member reopens a closed conversation.
    await db.run(
      asAdmin
        ? 'UPDATE support_threads SET updated_at = now(), admin_read_at = now() WHERE id = $1'
        : `UPDATE support_threads SET updated_at = now(), user_read_at = now(), status = 'open' WHERE id = $1`,
      [threadId],
    );
  });
  // A visitor without an account gets the answer by email (they can reply to it).
  let emailed = null;
  if (asAdmin && t.guest_email) {
    emailed = !emailEnabled() ? false : await sendMail({
      to: t.guest_email,
      subject: `Re: ${t.subject}`,
      paragraphs: [`Hi${t.guest_name ? ` ${t.guest_name}` : ''},`, text, '— The DigShelf team'],
      footer: 'You wrote to us through the contact form on DigShelf.',
    });
  }
  return { ...(await getThread(threadId, viewer)), emailed };
}

/** The contact form for visitors who aren't logged in (e.g. locked out of their account). */
export async function createGuestThread({ email, name, subject, body }) {
  const cleanSubject = typeof subject === 'string' ? subject.trim().slice(0, 120) : '';
  if (!cleanSubject) throw badRequest('Add a short subject.');
  const text = readBody(body);
  const open = await one(`SELECT count(*)::int AS n FROM support_threads WHERE lower(guest_email) = lower($1) AND status = 'open'`, [email]);
  if (open.n >= 5) throw new HttpError(429, 'You already have messages waiting for an answer. We’ll reply by email.', 'TOO_MANY');
  await transaction(async (db) => {
    const t = await db.one('INSERT INTO support_threads (guest_email, guest_name, subject) VALUES ($1, $2, $3) RETURNING id', [email, name || null, cleanSubject]);
    await db.run('INSERT INTO support_messages (thread_id, sender_id, from_admin, body) VALUES ($1, NULL, false, $2)', [t.id, text]);
  });
}

export async function setThreadStatus(threadId, status) {
  if (!['open', 'closed'].includes(status)) throw badRequest('Status must be open or closed.');
  if (!(await run('UPDATE support_threads SET status = $2 WHERE id = $1', [threadId, status]))) throw notFound('Conversation not found.');
}

/** Unread counts for the nav badges. */
export async function unreadCounts(user) {
  const mine = await one(
    `SELECT count(*)::int AS n FROM support_threads t
      WHERE t.user_id = $1 AND EXISTS (SELECT 1 FROM support_messages m WHERE m.thread_id = t.id AND m.from_admin AND m.created_at > t.user_read_at)`,
    [user.id],
  );
  const result = { support: mine.n };
  if (user.role === 'admin') {
    const inbox = await one(
      `SELECT count(*)::int AS n FROM support_threads t
        WHERE t.status = 'open' AND t.user_id IS DISTINCT FROM $1
          AND EXISTS (SELECT 1 FROM support_messages m WHERE m.thread_id = t.id AND NOT m.from_admin AND m.created_at > t.admin_read_at)`,
      [user.id],
    );
    const reports = await one('SELECT count(DISTINCT review_id)::int AS n FROM review_reports WHERE dismissed_at IS NULL');
    result.adminInbox = inbox.n + reports.n;
    result.reports = reports.n;
  }
  return result;
}
