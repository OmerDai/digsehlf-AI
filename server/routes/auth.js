// POST /api/auth/register, /login, /logout and GET /api/auth/me
import { Router } from 'express';
import { config } from '../config.js';
import { one, run } from '../db.js';
import { checkPassword, endSession, hashPassword, publicUser, startSession } from '../auth.js';
import { HttpError, badRequest, conflict } from '../lib/errors.js';
import { text } from '../lib/validate.js';
import { rateLimit } from '../lib/rate-limit.js';

export const authRoutes = Router();
const limiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 20, message: 'Too many attempts. Please wait a few minutes and try again.' });

const isAdminEmail = (email) => config.adminEmails.includes(email.toLowerCase());

authRoutes.get('/me', (req, res) => {
  res.json({ user: publicUser(req.user), sessionExpired: req.sessionExpired });
});

authRoutes.post('/register', limiter, async (req, res) => {
  const username = text(req.body.username, 'Username', { required: true, max: 24 });
  const email = text(req.body.email, 'Email', { required: true, max: 200 });
  const password = req.body.password;

  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
    throw badRequest('Usernames are 3–24 characters: letters, numbers and underscores.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('Please enter a valid email address.');
  if (typeof password !== 'string' || password.length < 8) throw badRequest('Passwords need at least 8 characters.');
  if (password.length > 200) throw badRequest('That password is too long.');

  const taken = await one(
    'SELECT lower(username) = lower($1) AS name_taken FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($2) LIMIT 1',
    [username, email],
  );
  if (taken) throw conflict(taken.name_taken ? 'That username is taken.' : 'An account with that email already exists.');

  const user = await one(
    `INSERT INTO users (username, email, password_hash, role) VALUES ($1, $2, $3, $4)
     RETURNING id, username, email, role`,
    [username, email, await hashPassword(password), isAdminEmail(email) ? 'admin' : 'user'],
  );
  await startSession(res, user.id);
  res.status(201).json({ user: publicUser(user) });
});

authRoutes.post('/login', limiter, async (req, res) => {
  const login = text(req.body.login, 'Username or email', { required: true, max: 200 });
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const user = await one(
    'SELECT id, username, email, role, password_hash FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1)',
    [login],
  );
  if (!user || !(await checkPassword(password, user.password_hash))) {
    throw new HttpError(401, 'Wrong username/email or password.', 'BAD_LOGIN');
  }
  if (user.role !== 'admin' && isAdminEmail(user.email)) {
    await run(`UPDATE users SET role = 'admin' WHERE id = $1`, [user.id]);
    user.role = 'admin';
  }
  await startSession(res, user.id);
  res.json({ user: publicUser(user) });
});

authRoutes.post('/logout', async (req, res) => {
  await endSession(req, res);
  res.json({ ok: true });
});
