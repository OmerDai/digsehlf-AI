// /api/me/account: a member's own account settings.
// Changing the password, email or username, blocking, downloading your data, deleting your account.
import { Router } from 'express';
import { endSession, requireUser } from '../auth.js';
import { rateLimit } from '../lib/rate-limit.js';
import * as accounts from '../services/accounts.js';

export const accountRoutes = Router();
accountRoutes.use(requireUser);
const limiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 15, message: 'Too many attempts. Please wait a few minutes and try again.' });
const mailLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 6, message: 'Too many emails asked for. Please wait an hour and try again.' });

accountRoutes.get('/', async (req, res) => {
  res.json(await accounts.accountInfo(req.user.id));
});

accountRoutes.put('/password', limiter, async (req, res) => {
  await accounts.changePassword(req.user.id, { current: req.body.current, password: req.body.password }, req.sessionHash);
  res.json({ ok: true });
});

accountRoutes.put('/email', mailLimiter, async (req, res) => {
  await accounts.changeEmail(req.user, { password: req.body.password, email: req.body.email }, req);
  res.json(await accounts.accountInfo(req.user.id));
});

accountRoutes.put('/username', limiter, async (req, res) => {
  await accounts.changeUsername(req.user.id, req.body.username);
  res.json(await accounts.accountInfo(req.user.id));
});

/** Everything about you, as a JSON file download. */
accountRoutes.get('/export', async (req, res) => {
  const data = await accounts.exportData(req.user.id);
  res.set('Content-Disposition', `attachment; filename="digshelf-${req.user.username}-${new Date().toISOString().slice(0, 10)}.json"`);
  res.type('application/json').send(JSON.stringify(data, null, 2));
});

accountRoutes.delete('/', limiter, async (req, res) => {
  await accounts.deleteAccount(req.user.id, { password: req.body.password });
  await endSession(req, res);
  res.json({ ok: true });
});
