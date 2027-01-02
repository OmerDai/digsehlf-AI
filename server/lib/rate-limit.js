// A very small in-memory rate limiter (per IP), used on login and sign-up.
// Good enough for a single server instance.
import { HttpError } from './errors.js';

/**
 * key(req) picks what is counted: the visitor's IP by default, or e.g. the logged-in
 * member, so switching networks doesn't reset the count.
 */
export function rateLimit({ windowMs, max, message, key }) {
  // The API tests sign in and out from one address far more often than any person could.
  if (process.env.NODE_ENV === 'test' && !key) max *= 100;
  const keyOf = key ?? ((req) => req.ip);
  const hits = new Map(); // ip -> { count, resetAt }
  let sweptAt = 0;
  return (req, res, next) => {
    const now = Date.now();
    const key = keyOf(req);
    if (key === null || key === undefined) return next();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    // Forget finished windows now and then (at most once a minute, so a busy server doesn't
    // walk the whole list on every request).
    if (hits.size > 10_000 && now - sweptAt > 60_000) {
      sweptAt = now;
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }
    if (entry.count > max) throw new HttpError(429, message, 'RATE_LIMITED');
    next();
  };
}
