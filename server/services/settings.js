// Site settings an admin can change, kept in app_meta as JSON and cached in
// memory (they are read for every poster card).
import { one, run } from '../db.js';
import { badRequest } from '../lib/errors.js';

// The "New" and "Soon" badges on poster cards (and the matching shelves).
export const BADGE_DEFAULTS = Object.freeze({
  newEnabled: true,
  newDays: 60, // a title is "New" for this many days after release
  newLabel: 'New',
  soonEnabled: true,
  soonDays: 0, // "Soon" up to this many days before release; 0 = any future date
  soonLabel: 'Soon',
});

const CACHE_MS = 30_000;
let cached = { value: BADGE_DEFAULTS, at: 0 };

function clean(raw) {
  const s = { ...BADGE_DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  return {
    newEnabled: s.newEnabled !== false,
    newDays: Math.min(Math.max(Math.round(Number(s.newDays)) || BADGE_DEFAULTS.newDays, 1), 730),
    newLabel: String(s.newLabel || BADGE_DEFAULTS.newLabel).trim().slice(0, 16) || BADGE_DEFAULTS.newLabel,
    soonEnabled: s.soonEnabled !== false,
    soonDays: Math.min(Math.max(Math.round(Number(s.soonDays)) || 0, 0), 3650),
    soonLabel: String(s.soonLabel || BADGE_DEFAULTS.soonLabel).trim().slice(0, 16) || BADGE_DEFAULTS.soonLabel,
  };
}

/** The current badge settings (cached for a few seconds). */
export async function badgeSettings() {
  if (Date.now() - cached.at < CACHE_MS) return cached.value;
  const row = await one(`SELECT value FROM app_meta WHERE key = 'badges'`);
  let parsed = null;
  try {
    parsed = row ? JSON.parse(row.value) : null;
  } catch {
    parsed = null;
  }
  cached = { value: clean(parsed), at: Date.now() };
  return cached.value;
}

/** The last loaded settings, for code that can't wait (falls back to the defaults). */
export const currentBadgeSettings = () => cached.value;

export async function saveBadgeSettings(body) {
  const days = (v, min, max, what) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw badRequest(`${what} must be a whole number from ${min} to ${max}.`);
    return n;
  };
  const value = clean({
    newEnabled: Boolean(body.newEnabled),
    newDays: days(body.newDays, 1, 730, '"New" days'),
    newLabel: body.newLabel,
    soonEnabled: Boolean(body.soonEnabled),
    soonDays: days(body.soonDays, 0, 3650, '"Soon" days'),
    soonLabel: body.soonLabel,
  });
  await run(
    `INSERT INTO app_meta (key, value) VALUES ('badges', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(value)],
  );
  cached = { value, at: Date.now() };
  return value;
}

/** Forget the cache (tests reset the database between suites). */
export function clearSettingsCache() {
  cached = { value: BADGE_DEFAULTS, at: 0 };
}
