// The tiny bit of global state the browser keeps: who is logged in.
export const state = { user: null };

const listeners = new Set();

export function setUser(user) {
  state.user = user;
  for (const listener of listeners) listener(user);
}

export function onUserChange(listener) {
  listeners.add(listener);
}

export const isAdmin = () => state.user?.role === 'admin';
