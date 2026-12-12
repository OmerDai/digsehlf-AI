// DigShelf in the browser: sets up the routes and the top bar, then starts.
import { api } from './api.js';
import { h, icon, replace } from './dom.js';
import { adminNewItem, adminNewPerson } from './pages/admin/add.js';
import { adminBulkImport } from './pages/admin/bulk.js';
import { adminDashboard } from './pages/admin/dashboard.js';
import { adminEditor } from './pages/admin/editor.js';
import { adminImport } from './pages/admin/import.js';
import { adminItems } from './pages/admin/items.js';
import { loginPage, registerPage } from './pages/auth.js';
import { browsePage } from './pages/browse.js';
import { homePage } from './pages/home.js';
import { itemPage } from './pages/item.js';
import { notFoundPage, profilePage } from './pages/misc.js';
import { personPage } from './pages/person.js';
import { watchlistPage } from './pages/watchlist.js';
import { navigate, render, route, setNotFound, startRouter } from './router.js';
import { isAdmin, onUserChange, setUser, state } from './state.js';
import { showSessionExpired, toast } from './ui.js';

// ── Routes ──
route('/', homePage);
route('/movies', browsePage('movie'));
route('/shows', browsePage('show'));
route('/games', browsePage('game'));
route('/item/:id', itemPage);
route('/person/:id', personPage);
route('/login', loginPage);
route('/register', registerPage);
route('/watchlist', watchlistPage, { auth: true });
route('/profile', profilePage, { auth: true });
route('/admin', adminDashboard, { auth: true, admin: true });
route('/admin/import', adminImport, { auth: true, admin: true });
route('/admin/bulk-import', adminBulkImport, { auth: true, admin: true });
route('/admin/items', adminItems, { auth: true, admin: true });
route('/admin/items/:id', adminEditor, { auth: true, admin: true });
route('/admin/new-item', adminNewItem, { auth: true, admin: true });
route('/admin/new-person', adminNewPerson, { auth: true, admin: true });
setNotFound(notFoundPage);

// ── Top bar: "Log in", or an avatar with a menu ──
let closeMenuOnOutsideClick = () => {};
document.addEventListener('click', (e) => closeMenuOnOutsideClick(e.target));

function drawAccount() {
  const slot = document.getElementById('nav-account');
  if (!state.user) {
    const next = location.pathname.startsWith('/login') || location.pathname.startsWith('/register') ? '' : `?next=${encodeURIComponent(location.pathname)}`;
    return replace(slot, h('a', { class: 'btn btn--accent btn--small', href: `/login${next}` }, 'Log in'));
  }

  const menu = h(
    'div',
    { class: 'account-menu glass', role: 'menu' },
    h('div', { class: 'account-name' }, h('b', {}, state.user.username), isAdmin() ? h('span', { class: 'badge' }, 'Admin') : null),
    h('a', { href: '/profile', role: 'menuitem' }, icon('user'), 'Profile'),
    h('a', { href: '/watchlist', role: 'menuitem' }, icon('bookmark'), 'Watchlist'),
    isAdmin() ? h('a', { href: '/admin', role: 'menuitem' }, icon('edit'), 'Admin') : null,
    h('button', { type: 'button', role: 'menuitem', onclick: logout }, icon('arrow'), 'Log out'),
  );
  const avatar = h(
    'button',
    { type: 'button', class: 'avatar', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': `Account menu for ${state.user.username}` },
    state.user.username[0].toUpperCase(),
  );
  const wrap = h('div', { class: 'account' }, avatar, menu);

  // Opens on hover (CSS) and on click/keyboard (here), closes on Escape or clicking elsewhere.
  const setOpen = (open) => {
    wrap.classList.toggle('is-open', open);
    avatar.setAttribute('aria-expanded', String(open));
  };
  avatar.addEventListener('click', () => setOpen(!wrap.classList.contains('is-open')));
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      setOpen(false);
      avatar.focus();
    }
  });
  wrap.addEventListener('focusout', (e) => !wrap.contains(e.relatedTarget) && setOpen(false));
  menu.addEventListener('click', (e) => e.target.closest('a') && setOpen(false));
  closeMenuOnOutsideClick = (target) => !wrap.contains(target) && setOpen(false);
  replace(slot, wrap);
}

async function logout() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch {
    /* logged out either way */
  }
  setUser(null);
  toast('You are logged out. See you soon!');
  navigate('/');
}

// ── Start ──
onUserChange((user) => {
  drawAccount();
  // Logged out (or the session expired): redraw the page so it shows the logged-out view.
  if (!user) render({ scroll: false });
});

startRouter();
try {
  const me = await api('/auth/me');
  state.user = me.user;
  if (me.sessionExpired) showSessionExpired();
} catch {
  /* the page still works logged out */
}
drawAccount();
render();
