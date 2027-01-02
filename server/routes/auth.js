// /api/auth: sign up, log in, log out, who am I, confirming an email,
// forgotten passwords, and the contact form for visitors who can't log in.
import crypto from 'node:crypto';
import { Router } from 'express';
import { checkPassword, endSession, hashPassword, selfUser, startSession } from '../auth.js';
import { one, transaction } from '../db.js';
import { HttpError, badRequest, conflict } from '../lib/errors.js';
import { rateLimit } from '../lib/rate-limit.js';
import { text } from '../lib/validate.js';
import * as accounts from '../services/accounts.js';
import * as support from '../services/support.js';
import * as twoStep from '../services/two-step.js';
import { emailEnabled } from '../services/mailer.js';

export const authRoutes = Router();
const limiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 20, message: 'Too many attempts. Please wait a few minutes and try again.' });
// Anything that sends an email gets a tighter limit, so the site can't be used to flood someone's inbox.
const mailLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 6, message: 'Too many emails asked for. Please wait an hour and try again.' });

authRoutes.get('/me', (req, res) => {
  res.json({ user: selfUser(req.user), sessionExpired: req.sessionExpired, emailEnabled: emailEnabled() });
});

authRoutes.post('/register', limiter, async (req, res) => {
  const username = accounts.checkUsername(text(req.body.username, 'Username', { required: true, max: 24 }));
  const email = accounts.checkEmail(req.body.email);
  const password = accounts.checkNewPassword(req.body.password, { username, email });
  if (req.body.acceptTerms !== true) throw badRequest('Please accept the terms and privacy policy to sign up.');

  const taken = await one(
    'SELECT lower(username) = lower($1) AS name_taken FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($2) LIMIT 1',
    [username, email],
  );
  if (taken) throw conflict(taken.name_taken ? 'That username is taken.' : 'An account with that email already exists.');

  // Everyone starts as a member. An address on ADMIN_EMAILS becomes admin only after it's confirmed.
  const user = await one(
    `INSERT INTO users (username, email, password_hash, role, terms_accepted_at) VALUES ($1, $2, $3, 'user', now())
     RETURNING id, username, email, role, email_verified_at`,
    [username, email, await hashPassword(password)],
  );
  await startSession(res, user.id);
  // While email is off nobody is asked to confirm, so there's nothing to send (null, not false).
  const sent = emailEnabled() ? await accounts.sendVerification(user, req) : null;
  res.status(201).json({ user: selfUser(user), verificationSent: sent });
});

const suspended = () => new HttpError(403, 'This account is suspended. If you think this is a mistake, contact the team.', 'SUSPENDED');

// Wrong passwords are also counted per account, so guessing from many addresses doesn't help.
const ACCOUNT_WINDOW_MS = 15 * 60 * 1000;
const ACCOUNT_MAX_FAILURES = 10;
const failures = new Map(); // lower(login) -> { count, resetAt }
let failuresSweptAt = 0;

function tooManyFailures(key) {
  const entry = failures.get(key);
  if (!entry) return false;
  if (entry.resetAt <= Date.now()) {
    failures.delete(key);
    return false;
  }
  return entry.count >= ACCOUNT_MAX_FAILURES;
}
function countFailure(key) {
  const now = Date.now();
  const entry = failures.get(key);
  if (!entry || entry.resetAt <= now) failures.set(key, { count: 1, resetAt: now + ACCOUNT_WINDOW_MS });
  else entry.count += 1;
  if (failures.size > 50_000 && now - failuresSweptAt > 60_000) {
    failuresSweptAt = now;
    for (const [k, v] of failures) if (v.resetAt <= now) failures.delete(k);
  }
}

// Checking a password against this when there's no such account takes as long as a real
// check, so response times don't reveal which usernames exist.
let dummyHash = null;
const getDummyHash = async () => (dummyHash ??= await hashPassword(crypto.randomBytes(16).toString('hex')));

authRoutes.post('/login', limiter, async (req, res) => {
  const login = text(req.body.login, 'Username or email', { required: true, max: 200 });
  const password = typeof req.body.password === 'string' ? req.body.password.slice(0, 200) : '';
  const key = login.toLowerCase();
  if (tooManyFailures(key)) {
    throw new HttpError(429, 'Too many wrong passwords for this account. Wait 15 minutes, or reset your password.', 'RATE_LIMITED');
  }
  const user = await one(
    'SELECT id, username, email, role, password_hash, email_verified_at, suspended_at FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1)',
    [login],
  );
  const ok = await checkPassword(password, user ? user.password_hash : await getDummyHash());
  if (!user || !ok) {
    countFailure(key);
    throw new HttpError(401, 'Wrong username/email or password.', 'BAD_LOGIN');
  }
  failures.delete(key);
  if (user.suspended_at) throw suspended();
  if (user.role !== 'admin' && user.email_verified_at && accounts.isAdminEmail(user.email)) {
    await transaction((db) => accounts.promoteIfListed(db, user.id));
    user.role = 'admin';
  }
  // Two-step login: the password was right; now the code from their authenticator app.
  if (await twoStep.needsCode(user.id)) return res.json({ twoStep: true, ticket: await twoStep.createChallenge(user.id) });
  await startSession(res, user.id);
  res.json({ user: selfUser(user) });
});

authRoutes.post('/login/code', limiter, async (req, res) => {
  const userId = await twoStep.completeChallenge(req.body.ticket, req.body.code);
  const user = await one('SELECT id, username, email, role, email_verified_at, suspended_at FROM users WHERE id = $1', [userId]);
  if (!user) throw new HttpError(400, 'Please log in again.', 'BAD_TICKET');
  if (user.suspended_at) throw suspended();
  await startSession(res, user.id);
  res.json({ user: selfUser(user) });
});

authRoutes.post('/logout', async (req, res) => {
  await endSession(req, res);
  res.json({ ok: true });
});

// ── Confirming an email address ─────────────────────────────────────────
authRoutes.post('/verify-email', limiter, async (req, res) => {
  const { changed } = await accounts.confirmEmail(req.body.token);
  res.json({ ok: true, changed });
});

authRoutes.post('/resend-verification', mailLimiter, async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Please log in first.', 'AUTH_REQUIRED');
  if (req.user.emailVerified) return res.json({ ok: true, alreadyVerified: true });
  if (!emailEnabled()) throw new HttpError(503, 'Email is temporarily turned off, so there is nothing to confirm right now.', 'EMAIL_OFF');
  if (!(await accounts.sendVerification(req.user, req))) {
    throw new HttpError(503, `We couldn't send the email to ${req.user.email} right now. Please try again later.`, 'MAIL_FAILED');
  }
  res.json({ ok: true, sent: true });
});

// ── Forgotten password ──────────────────────────────────────────────────
authRoutes.post('/forgot-password', mailLimiter, async (req, res) => {
  const email = accounts.checkEmail(req.body.email);
  await accounts.requestPasswordReset(email, req);
  // The same answer whether or not there's an account, so this can't be used to look people up.
  res.json({ ok: true });
});

authRoutes.post('/reset-password', limiter, async (req, res) => {
  const userId = await accounts.resetPassword(req.body.token, req.body.password);
  const user = await one('SELECT id, username, email, role, email_verified_at, suspended_at FROM users WHERE id = $1', [userId]);
  if (user.suspended_at) throw suspended();
  // With two-step login on, the new password alone doesn't log in: the code is still asked.
  if (await twoStep.needsCode(userId)) return res.json({ twoStep: true, ticket: await twoStep.createChallenge(userId) });
  await startSession(res, userId);
  res.json({ user: selfUser(user) });
});

// ── Contact the team without an account (e.g. locked out) ────────────────
authRoutes.post('/contact', mailLimiter, async (req, res) => {
  const email = accounts.checkEmail(req.body.email);
  const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
  // A hidden field people can't see; bots fill it in.
  if (req.body.website) return res.status(201).json({ ok: true });
  await support.createGuestThread({ email, name, subject: req.body.subject, body: req.body.body });
  res.status(201).json({ ok: true });
});

