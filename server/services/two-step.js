// Two-step login: after the password, a 6-digit code from an authenticator app
// (or one of ten single-use backup codes, for a lost phone).
//
// Admins can also be asked to confirm risky actions on OTHER admins (demoting,
// suspending, deleting) with their password and, when two-step is on, a code — so
// a stolen admin session alone can't lock the other admins out.
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { checkPassword } from '../auth.js';
import { one, run, transaction } from '../db.js';
import { HttpError, badRequest } from '../lib/errors.js';
import { newSecret, otpauthUri, verifyCode } from '../lib/totp.js';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const CHALLENGE_MINUTES = 5;
const MAX_ATTEMPTS = 5;

const wrongCode = () => new HttpError(400, "That code isn't right. Check the time on your phone and try the newest code.", 'BAD_CODE');

async function requirePassword(userId, password) {
  const row = await one('SELECT password_hash FROM users WHERE id = $1', [userId]);
  if (!row || typeof password !== 'string' || !(await checkPassword(password, row.password_hash))) {
    throw new HttpError(403, 'That password is not right.', 'BAD_PASSWORD');
  }
}

export async function status(userId) {
  const u = await one('SELECT totp_enabled_at, cardinality(totp_backup_codes) AS backups FROM users WHERE id = $1', [userId]);
  return { enabled: Boolean(u?.totp_enabled_at), backupCodesLeft: u?.backups ?? 0 };
}

/** Step 1 of turning it on: a new secret (not active until a code proves the app has it). */
export async function startSetup(user) {
  const u = await one('SELECT totp_enabled_at FROM users WHERE id = $1', [user.id]);
  if (u.totp_enabled_at) throw badRequest('Two-step login is already on.');
  const secret = newSecret();
  await run('UPDATE users SET totp_secret = $2 WHERE id = $1', [user.id, secret]);
  const uri = otpauthUri(secret, user.username);
  const qrSvg = await QRCode.toString(uri, { type: 'svg', margin: 1, color: { dark: '#000000', light: '#ffffff' } });
  return { secret: secret.replace(/(.{4})/g, '$1 ').trim(), uri, qr: `data:image/svg+xml;base64,${Buffer.from(qrSvg).toString('base64')}` };
}

/** Step 2: a code from the app turns it on. Returns ten backup codes, shown once. */
export async function confirmSetup(userId, { password, code }) {
  await requirePassword(userId, password);
  const u = await one('SELECT totp_secret, totp_enabled_at FROM users WHERE id = $1', [userId]);
  if (u.totp_enabled_at) throw badRequest('Two-step login is already on.');
  if (!u.totp_secret) throw badRequest('Start the setup first.');
  const step = verifyCode(u.totp_secret, code);
  if (step === null) throw wrongCode();
  const backupCodes = Array.from({ length: 10 }, () => crypto.randomBytes(5).toString('hex').replace(/(.{5})/, '$1-'));
  await run('UPDATE users SET totp_enabled_at = now(), totp_last_step = $2, totp_backup_codes = $3 WHERE id = $1', [
    userId,
    step,
    backupCodes.map((c) => sha(c.replace('-', ''))),
  ]);
  return { backupCodes };
}

export async function disable(userId, { password, code }) {
  await requirePassword(userId, password);
  await checkCode(userId, code);
  await run('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_backup_codes = $2, totp_last_step = NULL WHERE id = $1', [userId, []]);
}

/** A code from the app, or a backup code (which is then used up). Throws when wrong. */
export async function checkCode(userId, code) {
  const clean = String(code ?? '').trim().toLowerCase().replace(/[\s-]/g, '');
  if (!clean) throw new HttpError(400, 'Enter the 6-digit code from your authenticator app.', 'CODE_REQUIRED');
  return transaction(async (db) => {
    const u = await db.one('SELECT totp_secret, totp_enabled_at, totp_last_step, totp_backup_codes FROM users WHERE id = $1 FOR UPDATE', [userId]);
    if (!u?.totp_enabled_at) return true; // not on: nothing to check
    if (/^\d{6}$/.test(clean)) {
      const step = verifyCode(u.totp_secret, clean, u.totp_last_step === null ? null : Number(u.totp_last_step));
      if (step === null) throw wrongCode();
      await db.run('UPDATE users SET totp_last_step = $2 WHERE id = $1', [userId, step]);
      return true;
    }
    const hashed = sha(clean);
    if (!u.totp_backup_codes.includes(hashed)) throw wrongCode();
    await db.run('UPDATE users SET totp_backup_codes = array_remove(totp_backup_codes, $2) WHERE id = $1', [userId, hashed]);
    return true;
  });
}

// ── Logging in ──────────────────────────────────────────────────────────
export async function needsCode(userId) {
  return Boolean((await one('SELECT totp_enabled_at FROM users WHERE id = $1', [userId]))?.totp_enabled_at);
}

/** The password was right; the browser gets a short-lived ticket to send with the code. */
export async function createChallenge(userId) {
  const ticket = crypto.randomBytes(24).toString('base64url');
  if (Math.random() < 0.1) await run('DELETE FROM login_challenges WHERE expires_at < now()');
  await run(`INSERT INTO login_challenges (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))`, [sha(ticket), userId, CHALLENGE_MINUTES]);
  return ticket;
}

/** Returns the user id once the code is right. Five wrong codes end the ticket. */
export async function completeChallenge(ticket, code) {
  if (typeof ticket !== 'string' || ticket.length > 100) throw new HttpError(400, 'Please log in again.', 'BAD_TICKET');
  const row = await one('UPDATE login_challenges SET attempts = attempts + 1 WHERE token_hash = $1 RETURNING user_id, attempts, expires_at', [sha(ticket)]);
  if (!row || row.expires_at <= new Date() || row.attempts > MAX_ATTEMPTS) {
    if (row) await run('DELETE FROM login_challenges WHERE token_hash = $1', [sha(ticket)]);
    throw new HttpError(400, 'That took too long or had too many tries. Please log in again.', 'BAD_TICKET');
  }
  await checkCode(row.user_id, code);
  await run('DELETE FROM login_challenges WHERE token_hash = $1', [sha(ticket)]);
  return row.user_id;
}

/**
 * Before an admin demotes, suspends or deletes ANOTHER admin: their own password,
 * plus a code when they use two-step login.
 */
export async function confirmAdminAction(adminId, { password, code }) {
  if (typeof password !== 'string' || !password) {
    throw new HttpError(403, 'This changes another admin, so please confirm with your password.', 'CONFIRM_REQUIRED', { needsCode: await needsCode(adminId) });
  }
  await requirePassword(adminId, password);
  if (await needsCode(adminId)) await checkCode(adminId, code);
}
