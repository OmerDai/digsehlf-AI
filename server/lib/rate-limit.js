// A very small in-memory rate limiter (per IP), used on login and sign-up.
// Good enough for a single server instance.
import { HttpError } from './errors.js';

export function rateLimit({ windowMs, max, message }) {
  // The API tests sign in and out far more often than any person could.
  if (process.env.NODE_ENV === 'test') max *= 100;
  const hits = new Map(); // ip -> { count, resetAt }
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip;
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    if (entry.count > max) throw new HttpError(429, message, 'RATE_LIMITED');
    next();
  };
}
