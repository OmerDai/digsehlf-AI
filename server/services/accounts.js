// Account housekeeping: confirming email addresses, password resets, changing the
// password / email / username, deleting an account and downloading its data.
//
// Links sent by email carry a random one-time token; the database keeps only its
// SHA-256 hash (like session tokens), so a leaked database can't be used to reset
// anyone's password. A link stops working once used, or when it expires.
import crypto from 'node:crypto';
import { checkPassword, hashPassword } from '../auth.js';
import { config } from '../config.js';
import { many, one, run, transaction } from '../db.js';
import { HttpError, badRequest, conflict, notFound } from '../lib/errors.js';
import { emailEnabled, sendMail, siteUrl } from './mailer.js';
import { weakPasswordReason } from '../lib/common-passwords.js';

const HOURS = { verify_email: 72, reset_password: 1, change_email: 24 };
const mailFailed = (message) => new HttpError(503, message, 'MAIL_FAILED');
const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');

// ── Checks shared by sign-up, the admin's "add member" and account settings ──
export function checkUsername(username) {
  if (typeof username !== 'string' || !/^[A-Za-z0-9_]{3,24}$/.test(username)) throw badRequest('Usernames are 3–24 characters: letters, numbers and underscores.');
  return username;
}
export function checkEmail(email) {
  const clean = typeof email === 'string' ? email.trim() : '';
  if (clean.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw badRequest('Please enter a valid email address.');
  return clean;
}
/** who: { username, email } of the account, so the password can't just be one of them. */
export function checkNewPassword(password, who = {}) {
  if (typeof password !== 'string' || password.length < 8) throw badRequest('Passwords need at least 8 characters.');
  if (password.length > 200) throw badRequest('That password is too long.');
  const weak = weakPasswordReason(password, who);
  if (weak) throw new HttpError(400, weak, 'WEAK_PASSWORD');
  return password;
}

/**
 * Emails on ADMIN_EMAILS that don't belong to a confirmed account yet. Until each one
 * is claimed, whoever confirms that address first becomes an admin — so claim them.
 */
export async function unclaimedAdminEmails() {
  if (!config.adminEmails.length) return [];
  const rows = await many('SELECT lower(email) AS email FROM users WHERE lower(email) = ANY($1) AND email_verified_at IS NOT NULL', [config.adminEmails]);
  const claimed = new Set(rows.map((r) => r.email));
  return config.adminEmails.filter((e) => !claimed.has(e));
}

export const isAdminEmail = (email) => config.adminEmails.includes(String(email).toLowerCase());

/**
 * ADMIN_EMAILS only makes an account admin once it has proved it owns that address,
 * so nobody can become admin by signing up with someone else's email.
 */
export async function promoteIfListed(db, userId) {
  await db.run(`UPDATE users SET role = 'admin' WHERE id = $1 AND role <> 'admin' AND email_verified_at IS NOT NULL AND lower(email) = ANY($2::text[])`, [
    userId,
    config.adminEmails,
  ]);
}

// ── Tokens ──────────────────────────────────────────────────────────────
async function createToken(userId, purpose, { newEmail = null, hours = HOURS[purpose] } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  await transaction(async (db) => {
    await db.run('DELETE FROM account_tokens WHERE user_id = $1 AND purpose = $2', [userId, purpose]); // only the newest link works
    await db.run(`INSERT INTO account_tokens (token_hash, user_id, purpose, new_email, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5))`, [
      hash(token),
      userId,
      purpose,
      newEmail,
      hours,
    ]);
  });
  return token;
}

/** Use a token once. Returns its row (with the user's id) or throws. */
async function takeToken(db, token, purposes) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) throw badRequest('That link is not valid.', 'BAD_TOKEN');
  const row = await db.one('DELETE FROM account_tokens WHERE token_hash = $1 RETURNING user_id, purpose, new_email, expires_at', [hash(token)]);
  if (!row || !purposes.includes(row.purpose)) throw new HttpError(400, 'That link was already used or is not valid. Ask for a new one.', 'BAD_TOKEN');
  if (row.expires_at <= new Date()) throw new HttpError(400, 'That link has expired. Ask for a new one.', 'TOKEN_EXPIRED');
  return row;
}

// ── Confirming an email address ─────────────────────────────────────────
export async function sendVerification(user, req) {
  if (!emailEnabled()) return false; // email is off: nobody is asked to confirm
  const token = await createToken(user.id, 'verify_email');
  let url;
  try {
    url = `${siteUrl(req)}/verify-email?token=${token}`;
  } catch {
    return false;
  }
  return sendMail({
    to: user.email,
    subject: 'Confirm your email for DigShelf',
    paragraphs: [`Hi ${user.username},`, 'Please confirm this is your email address. It lets you reset your password if you ever forget it.'],
    button: { label: 'Confirm my email', url },
    footer: "Didn't sign up for DigShelf? You can ignore this email; nothing happens without a click.",
  });
}

/** A link from a "confirm your email" or "change your email" message. */
export async function confirmEmail(token) {
  return transaction(async (db) => {
    const row = await takeToken(db, token, ['verify_email', 'change_email']);
    if (row.purpose === 'change_email') {
      const taken = await db.one('SELECT 1 AS x FROM users WHERE lower(email) = lower($1) AND id <> $2', [row.new_email, row.user_id]);
      if (taken) throw conflict('Another account uses that email now.');
      await db.run('UPDATE users SET email = $2, email_verified_at = now() WHERE id = $1', [row.user_id, row.new_email]);
    } else {
      await db.run('UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1', [row.user_id]);
    }
    await promoteIfListed(db, row.user_id);
    return { userId: row.user_id, changed: row.purpose === 'change_email' };
  });
}

// ── Password reset ──────────────────────────────────────────────────────
/** "Forgot password": always answers the same, so it can't be used to find out who has an account. */
const emailOff = () =>
  new HttpError(503, 'Password reset by email is temporarily not working. Please contact the team and we’ll help you get back in.', 'EMAIL_OFF');

export async function requestPasswordReset(email, req) {
  if (!emailEnabled()) throw emailOff();
  const user = await one('SELECT id, username, email FROM users WHERE lower(email) = lower($1)', [String(email ?? '').trim()]);
  if (!user) return;
  const token = await createToken(user.id, 'reset_password');
  const sent = await sendMail({
    to: user.email,
    subject: 'Reset your DigShelf password',
    paragraphs: [`Hi ${user.username},`, 'Someone (hopefully you) asked to reset the password for your DigShelf account. The link works once, for one hour.'],
    button: { label: 'Choose a new password', url: `${siteUrl(req)}/reset-password?token=${token}` },
    footer: "Didn't ask for this? Ignore this email: your password stays the same.",
  });
  // Saying so tells this visitor the address has an account, but only while email is broken —
  // better than a cheerful "sent!" that leaves a locked-out member waiting forever.
  if (!sent) throw mailFailed("We couldn't send the email right now. Please try again later, or contact the team.");
}

/** An admin makes a reset link to pass on to a member who is locked out (valid 24 hours). */
export async function adminResetLink(userId, req) {
  const user = await one('SELECT id FROM users WHERE id = $1', [userId]);
  if (!user) throw notFound('User not found.');
  const token = await createToken(userId, 'reset_password', { hours: 24 });
  return `${siteUrl(req)}/reset-password?token=${token}`;
}

/** Set a new password from a reset link. Logs out everywhere; the link also proves the email is theirs. */
export async function resetPassword(token, password) {
  checkNewPassword(password);
  return transaction(async (db) => {
    const row = await takeToken(db, token, ['reset_password']);
    // A refused password rolls the transaction back, so the link still works for a better one.
    checkNewPassword(password, await db.one('SELECT username, email FROM users WHERE id = $1', [row.user_id]));
    const passwordHash = await hashPassword(password);
    await db.run('UPDATE users SET password_hash = $2, email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1', [row.user_id, passwordHash]);
    await db.run('DELETE FROM sessions WHERE user_id = $1', [row.user_id]);
    // Any other reset link or pending email change (maybe started by someone else) stops working.
    await db.run(`DELETE FROM account_tokens WHERE user_id = $1 AND purpose IN ('reset_password', 'change_email')`, [row.user_id]);
    await promoteIfListed(db, row.user_id);
    return row.user_id;
  });
}

// ── Account settings ────────────────────────────────────────────────────
async function requirePassword(userId, password) {
  const row = await one('SELECT password_hash FROM users WHERE id = $1', [userId]);
  if (!row || typeof password !== 'string' || !(await checkPassword(password, row.password_hash))) {
    throw new HttpError(403, 'That password is not right.', 'BAD_PASSWORD');
  }
}

export async function accountInfo(userId) {
  const u = await one(
    'SELECT id, username, email, role, created_at, email_verified_at, terms_accepted_at, profile_private, totp_enabled_at, cardinality(totp_backup_codes) AS backups FROM users WHERE id = $1',
    [userId],
  );
  if (!u) throw notFound('User not found.');
  const pending = await one(`SELECT new_email FROM account_tokens WHERE user_id = $1 AND purpose = 'change_email' AND expires_at > now()`, [userId]);
  const blocked = await many('SELECT u.id, u.username FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = $1 ORDER BY u.username', [userId]);
  return {
    username: u.username,
    email: u.email,
    emailVerified: Boolean(u.email_verified_at),
    pendingEmail: pending?.new_email ?? null,
    role: u.role,
    joined: u.created_at,
    blocked,
    mailEnabled: emailEnabled(),
    profilePrivate: u.profile_private,
    twoStep: { enabled: Boolean(u.totp_enabled_at), backupCodesLeft: u.backups },
  };
}

/** Logged-in members change their password; their other sessions are logged out. */
export async function changePassword(userId, { current, password }, keepSessionHash) {
  await requirePassword(userId, current);
  checkNewPassword(password, await one('SELECT username, email FROM users WHERE id = $1', [userId]));
  const passwordHash = await hashPassword(password);
  await transaction(async (db) => {
    await db.run('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, passwordHash]);
    await db.run('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [userId, keepSessionHash ?? '']);
    // If someone else got in and asked to move the account to their email, or asked for a
    // reset link, changing the password cancels it — as the "email is being changed" warning promises.
    await db.run(`DELETE FROM account_tokens WHERE user_id = $1 AND purpose IN ('reset_password', 'change_email')`, [userId]);
  });
}

/** Cancel a pending email change (also happens on any password change). */
export async function cancelEmailChange(userId) {
  await run(`DELETE FROM account_tokens WHERE user_id = $1 AND purpose = 'change_email'`, [userId]);
}

/** A new email only takes effect once a link sent to it is clicked. */
export async function changeEmail(user, { password, email }, req) {
  await requirePassword(user.id, password);
  const clean = checkEmail(email);
  if (clean.toLowerCase() === user.email.toLowerCase()) throw badRequest('That is already your email.');
  if (await one('SELECT 1 AS x FROM users WHERE lower(email) = lower($1)', [clean])) throw conflict('An account with that email already exists.');
  // While email is off, the new address is used at once (the password was checked above).
  // It counts as unconfirmed, and nobody is ever promoted from an unconfirmed address.
  if (!emailEnabled()) {
    await transaction(async (db) => {
      await db.run('UPDATE users SET email = $2, email_verified_at = NULL WHERE id = $1', [user.id, clean]);
      await db.run(`DELETE FROM account_tokens WHERE user_id = $1 AND purpose IN ('verify_email', 'change_email')`, [user.id]);
    });
    return { changed: true };
  }
  const token = await createToken(user.id, 'change_email', { newEmail: clean });
  const sent = await sendMail({
    to: clean,
    subject: 'Confirm your new email for DigShelf',
    paragraphs: [`Hi ${user.username},`, `Click below to use ${clean} for your DigShelf account. Until then, your old address stays in use.`],
    button: { label: 'Use this email', url: `${siteUrl(req)}/verify-email?token=${token}` },
    footer: "Didn't ask for this? Ignore this email and nothing changes.",
  });
  if (!sent) {
    await cancelEmailChange(user.id);
    throw mailFailed(`We couldn't send the confirmation email to ${clean}, so nothing changed.`);
  }
  // Let the old address know, in case it wasn't them.
  await sendMail({
    to: user.email,
    subject: 'Your DigShelf email is being changed',
    paragraphs: [
      `Hi ${user.username},`,
      `Someone asked to change your DigShelf email to ${clean}. It changes only once that address confirms.`,
      "If this wasn't you, change your password now (or reset it from the login page): that cancels the change.",
    ],
  });
}

export async function changeUsername(userId, username) {
  checkUsername(username);
  const taken = await one('SELECT 1 AS x FROM users WHERE lower(username) = lower($1) AND id <> $2', [username, userId]);
  if (taken) throw conflict('That username is taken.');
  await run('UPDATE users SET username = $2 WHERE id = $1', [userId, username]);
}

/** Delete an account and everything it made (ratings, reviews, follows, messages…). */
export async function deleteAccount(userId, { password }) {
  await requirePassword(userId, password);
  const me = await one('SELECT role FROM users WHERE id = $1', [userId]);
  if (me?.role === 'admin') {
    const { n } = await one(`SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND id <> $1`, [userId]);
    if (!n) throw new HttpError(409, "You're the only admin. Make someone else an admin first, so the site isn't left without one.", 'LAST_ADMIN');
  }
  await run('DELETE FROM users WHERE id = $1', [userId]);
}

/** Everything DigShelf keeps about a member, as one JSON document ("download my data"). */
export async function exportData(userId) {
  const q = (sql) => many(sql, [userId]);
  const [account] = await q('SELECT username, email, role, created_at, email_verified_at, terms_accepted_at, profile_private FROM users WHERE id = $1');
  if (!account) throw notFound('User not found.');
  const [titles, episodes, reviews, following, followers, activity, blocks, reports, threads, sessions] = await Promise.all([
    q(`SELECT i.type, i.title, i.release_date, ui.status, ui.rating, ui.liked, ui.in_watchlist, ui.watchlist_added_at, ui.favorite_at, ui.created_at AS added_at, ui.updated_at
         FROM user_items ui JOIN items i ON i.id = ui.item_id WHERE ui.user_id = $1 ORDER BY ui.created_at`),
    q(`SELECT i.title AS show, e.season_number, e.episode_number, e.title, ue.watched_at, ue.rating
         FROM user_episodes ue JOIN episodes e ON e.id = ue.episode_id JOIN items i ON i.id = e.item_id WHERE ue.user_id = $1 ORDER BY ue.watched_at`),
    q('SELECT i.title, r.body, r.created_at, r.updated_at FROM reviews r JOIN items i ON i.id = r.item_id WHERE r.user_id = $1 ORDER BY r.created_at'),
    q('SELECT u.username, f.created_at FROM follows f JOIN users u ON u.id = f.followee_id WHERE f.follower_id = $1'),
    q('SELECT u.username, f.created_at FROM follows f JOIN users u ON u.id = f.follower_id WHERE f.followee_id = $1'),
    q('SELECT a.kind, i.title, a.rating, a.episode_count, a.created_at FROM activities a LEFT JOIN items i ON i.id = a.item_id WHERE a.user_id = $1 ORDER BY a.id'),
    q('SELECT u.username, b.created_at FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = $1'),
    q('SELECT r.reason, r.note, r.created_at FROM review_reports r WHERE r.reporter_id = $1'),
    q(`SELECT t.subject, t.status, t.created_at,
              (SELECT json_agg(json_build_object('fromTeam', m.from_admin, 'body', m.body, 'at', m.created_at) ORDER BY m.id) FROM support_messages m WHERE m.thread_id = t.id) AS messages
         FROM support_threads t WHERE t.user_id = $1`),
    q('SELECT created_at, expires_at FROM sessions WHERE user_id = $1'),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    about: 'Everything DigShelf stores about your account. Your password is stored only as a one-way hash, so it is not included.',
    account,
    titles,
    episodes,
    reviews,
    following,
    followers,
    activity,
    blocked: blocks,
    reportsYouMade: reports,
    messagesWithTheTeam: threads,
    activeSessions: sessions,
  };
}
