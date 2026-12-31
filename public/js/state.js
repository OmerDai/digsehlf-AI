// The tiny bit of global state the browser keeps: who is logged in.
// emailEnabled: false while the site can't send email (no confirmations, resets via the team).
export const state = { user: null, emailEnabled: true };

const listeners = new Set();

export function setUser(user) {
  state.user = user;
  for (const listener of listeners) listener(user);
}

export function onUserChange(listener) {
  listeners.add(listener);
}

export const isAdmin = () => state.user?.role === 'admin';
