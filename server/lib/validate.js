// Small input checkers. Each returns a clean value or throws a 400 with a
// message that is safe to show to the user.
import { badRequest, notFound } from './errors.js';

const isEmpty = (v) => v === undefined || v === null || v === '';

export function text(value, label, { required = false, max = 500 } = {}) {
  if (isEmpty(value)) {
    if (required) throw badRequest(`${label} is required.`);
    return null;
  }
  if (typeof value !== 'string') throw badRequest(`${label} must be text.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw badRequest(`${label} is required.`);
  if (trimmed.length > max) throw badRequest(`${label} is too long (max ${max} characters).`);
  return trimmed || null;
}

export function integer(value, label, { required = false, min = -Infinity, max = Infinity } = {}) {
  if (isEmpty(value)) {
    if (required) throw badRequest(`${label} is required.`);
    return null;
  }
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  if (!Number.isInteger(n)) throw badRequest(`${label} must be a whole number.`);
  if (n < min || n > max) throw badRequest(`${label} must be between ${min} and ${max}.`);
  return n;
}

export function date(value, label, { required = false } = {}) {
  if (isEmpty(value)) {
    if (required) throw badRequest(`${label} is required.`);
    return null;
  }
  const ok = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
  if (!ok) throw badRequest(`${label} must be a date like 2024-05-31.`);
  return value;
}

export function url(value, label, { required = false } = {}) {
  const v = text(value, label, { required, max: 1000 });
  if (v === null) return null;
  let parsed;
  try {
    parsed = new URL(v);
  } catch {
    throw badRequest(`${label} must be a full web address (https://…).`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw badRequest(`${label} must start with https://.`);
  return parsed.toString();
}

export function oneOf(value, label, options) {
  if (!options.includes(value)) throw badRequest(`${label} must be one of: ${options.join(', ')}.`);
  return value;
}

export function boolean(value, label) {
  if (typeof value !== 'boolean') throw badRequest(`${label} must be true or false.`);
  return value;
}

/** Parse an id from the URL; anything that is not a positive integer is "not found". */
export function idParam(value, what = 'Item') {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw notFound(`${what} not found.`);
  return n;
}
