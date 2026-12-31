// Accounts and sessions.
//
// A session is a random token stored in an httpOnly cookie. The database only
// keeps a SHA-256 hash of it, so a leaked database cannot be used to log in.
// Sessions expire after SESSION_DAYS of inactivity; when a request arrives with
// an expired session we say so explicitly (code SESSION_EXPIRED) so the
// browser can tell the user instead of silently failing.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';
import { one, run } from './db.js';
import { HttpError } from './lib/errors.js';

const scrypt = promisify(crypto.scrypt);
export const COOKIE_NAME = 'digshelf_session';
const DAY_MS = 24 * 60 * 60 * 1000;

// ── Passwords ───────────────────────────────────────────────────────────
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function checkPassword(password, stored) {
  const [scheme, saltB64, keyB64] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

// ── Sessions ────────────────────────────────────────────────────────────
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const raw = part.slice(index + 1).trim();
    try {
      cookies[part.slice(0, index).trim()] = decodeURIComponent(raw);
    } catch {
      cookies[part.slice(0, index).trim()] = raw; // a malformed cookie is just treated as unknown
    }
  }
  return cookies;
}

function setSessionCookie(res, token, expiresAt) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    expires: expiresAt,
    path: '/',
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, sameSite: 'lax', secure: config.isProduction, path: '/' });
}

export async function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + config.sessionDays * DAY_MS);
  await run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), userId, expiresAt]);
  // Housekeeping: forget long-expired sessions now and then.
  if (Math.random() < 0.05) await run(`DELETE FROM sessions WHERE expires_at < now() - interval '30 days'`);
  setSessionCookie(res, token, expiresAt);
}

export async function endSession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (token) await run('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  clearSessionCookie(res);
}

/**
 * Middleware: reads the session cookie and sets
 *   req.user           — { id, username, email, role, emailVerified } or null
 *   req.sessionExpired — true when a cookie was sent but its session is over
 */
export async function loadSession(req, res, next) {
  req.user = null;
  req.sessionExpired = false;
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!token) return next();

  const row = await one(
    `SELECT s.token_hash, s.expires_at, u.id, u.username, u.email, u.role, u.email_verified_at, u.suspended_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1`,
    [hashToken(token)],
  );
  if (!row || row.expires_at <= new Date() || row.suspended_at) {
    req.sessionExpired = true;
    clearSessionCookie(res);
    return next();
  }

  req.user = { id: row.id, username: row.username, email: row.email, role: row.role, emailVerified: Boolean(row.email_verified_at) };
  req.sessionHash = row.token_hash;

  // Sliding expiry: once half the session has passed, extend it.
  const remaining = row.expires_at.getTime() - Date.now();
  if (remaining < (config.sessionDays * DAY_MS) / 2) {
    const expiresAt = new Date(Date.now() + config.sessionDays * DAY_MS);
    await run('UPDATE sessions SET expires_at = $1 WHERE token_hash = $2', [expiresAt, row.token_hash]);
    setSessionCookie(res, token, expiresAt);
  }
  next();
}

/** Route guard: only logged-in users get through. */
export function requireUser(req, res, next) {
  if (req.user) return next();
  if (req.sessionExpired) {
    throw new HttpError(401, 'Your session has expired. Please log in again.', 'SESSION_EXPIRED');
  }
  throw new HttpError(401, 'Please log in to do that.', 'AUTH_REQUIRED');
}

/** Route guard: only admins get through. */
export function requireAdmin(req, res, next) {
  requireUser(req, res, () => {});
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only admins can do that.', 'FORBIDDEN');
  next();
}

export function publicUser(user) {
  return user ? { id: user.id, username: user.username, role: user.role } : null;
}

/** What members see about themselves (never sent about anyone else). */
export function selfUser(user) {
  return user ? { ...publicUser(user), email: user.email, emailVerified: Boolean(user.emailVerified ?? user.email_verified_at) } : null;
}
