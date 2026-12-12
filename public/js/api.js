// All calls to the DigShelf server go through api().
// It turns error responses into ApiError (with the server's friendly message)
// and notices when a session has expired.
import { setUser, state } from './state.js';
import { showSessionExpired } from './ui.js';

export class ApiError extends Error {
  constructor(message, status, data = {}) {
    super(message);
    this.status = status;
    this.code = data.code;
    this.data = data;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("Couldn't reach DigShelf. Check your connection and try again.", 0);
  }

  const data = await response.json().catch(() => ({}));

  if (response.status === 401 && data.code !== 'BAD_LOGIN') {
    // We thought we were logged in, but the server disagrees: the session is over.
    if (state.user || data.code === 'SESSION_EXPIRED') {
      setUser(null);
      showSessionExpired();
    }
  }
  if (!response.ok) throw new ApiError(data.error || 'Something went wrong. Please try again.', response.status, data);
  return data;
}
