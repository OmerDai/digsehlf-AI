// A small client-side router: maps URLs like /item/42 to page functions.
// Pages are async functions that receive { params, query } and return a DOM node.
import { h, replace } from './dom.js';
import { isAdmin, state } from './state.js';
import { spinner } from './ui.js';

const routes = [];
let renderToken = 0;
let notFoundPage = () => h('p', {}, 'Not found');

export function route(pattern, page, options = {}) {
  const keys = [];
  const regex = new RegExp(
    '^' + pattern.replace(/\/:(\w+)/g, (_, key) => (keys.push(key), '/([^/]+)')) + '/?$',
  );
  routes.push({ regex, keys, page, ...options });
}

export function setNotFound(page) {
  notFoundPage = page;
}

export function navigate(url, { replace: replaceState = false, scroll = true } = {}) {
  if (replaceState) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  render({ scroll });
}

export function loginUrl() {
  return `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
}

/** Send a logged-out visitor to sign in, then bring them back here. */
export function goToLogin() {
  navigate(loginUrl());
}

export function setTitle(title) {
  document.title = title ? `${title} · DigShelf` : 'DigShelf — movies, shows & games in one place';
}

export async function render({ scroll = true } = {}) {
  const token = ++renderToken;
  const app = document.getElementById('app');
  const path = location.pathname;
  const query = new URLSearchParams(location.search);

  let match = null;
  let params = {};
  for (const r of routes) {
    const m = path.match(r.regex);
    if (m) {
      try {
        r.keys.forEach((key, i) => (params[key] = decodeURIComponent(m[i + 1])));
        match = r;
      } catch {
        params = {}; // a malformed address (e.g. a cut-off "%E0%A4") is simply "not found"
      }
      break;
    }
  }

  // Highlight the current section in the top bar.
  for (const link of document.querySelectorAll('[data-nav]')) {
    link.classList.toggle('is-active', path.startsWith(link.dataset.nav));
    if (path.startsWith(link.dataset.nav)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }

  if (match?.auth && !state.user) return navigate(loginUrl(), { replace: true });
  if (match?.admin && !isAdmin()) match = null;

  const slow = setTimeout(() => token === renderToken && replace(app, spinner()), 150);
  let node;
  try {
    node = await (match ? match.page({ params, query }) : notFoundPage());
  } catch (error) {
    node = error.status === 404 ? await notFoundPage(error.message) : errorPage(error);
  }
  clearTimeout(slow);
  if (token !== renderToken) return; // the user already moved on

  replace(app, h('div', { class: 'page-enter' }, node));
  if (scroll) window.scrollTo({ top: 0 });
  if (!match) setTitle('Not found');
}

function errorPage(error) {
  setTitle('Error');
  return h(
    'section',
    { class: 'empty-state glass' },
    h('div', { class: 'empty-emoji', 'aria-hidden': 'true' }, '🛰️'),
    h('h1', {}, 'Something went wrong'),
    h('p', {}, error.message || 'Please try again.'),
    h('button', { class: 'btn btn--accent', type: 'button', onclick: () => render() }, 'Try again'),
  );
}

/** Make normal <a href="/…"> links use the router instead of full page loads. */
export function startRouter() {
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (link.target === '_blank' || link.hasAttribute('download')) return;
    const url = new URL(link.href);
    if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
    event.preventDefault();
    if (url.pathname + url.search === location.pathname + location.search && !url.hash) return;
    navigate(url.pathname + url.search + url.hash);
  });
  window.addEventListener('popstate', () => render({ scroll: false }));
}
