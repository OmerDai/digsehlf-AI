// DigShelf in the browser: sets up the routes and the top bar, then starts.
import { api } from './api.js';
import { h, icon, replace } from './dom.js';
import { adminNewItem, adminNewPerson } from './pages/admin/add.js';
import { adminBulkImport } from './pages/admin/bulk.js';
import { adminDashboard } from './pages/admin/dashboard.js';
import { adminEditor } from './pages/admin/editor.js';
import { adminImport } from './pages/admin/import.js';
import { adminItems } from './pages/admin/items.js';
import { contactPage, forgotPasswordPage, loginPage, registerPage, resetPasswordPage, verifyEmailPage } from './pages/auth.js';
import { privacyPage, termsPage } from './pages/legal.js';
import { settingsPage, verifyBanner } from './pages/settings.js';
import { adminReports } from './pages/admin/reports.js';
import { browsePage } from './pages/browse.js';
import { homePage } from './pages/home.js';
import { itemPage } from './pages/item.js';
import { adminFranchiseEditor, adminFranchises } from './pages/admin/franchises.js';
import { adminChecks } from './pages/admin/checks.js';
import { importPage } from './pages/import.js';
import { adminHistory } from './pages/admin/history.js';
import { adminLog } from './pages/admin/log.js';
import { adminShelves } from './pages/admin/shelves.js';
import { adminUsers } from './pages/admin/users.js';
import { searchBox } from './components/search-box.js';
import { feedPage } from './pages/feed.js';
import { franchisePage, franchisesPage } from './pages/franchise.js';
import { notFoundPage } from './pages/misc.js';
import { personPage } from './pages/person.js';
import { myProfileRedirect, profilePage } from './pages/profile.js';
import { searchPage } from './pages/search.js';
import { adminSupportPage, adminSupportThreadPage, supportPage, supportThreadPage } from './pages/support.js';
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
route('/forgot-password', forgotPasswordPage);
route('/reset-password', resetPasswordPage);
route('/verify-email', verifyEmailPage);
route('/contact', contactPage);
route('/privacy', privacyPage);
route('/terms', termsPage);
route('/settings', settingsPage, { auth: true });
route('/search', searchPage);
route('/franchises', franchisesPage);
route('/franchise/:id', franchisePage);
route('/u/:username', profilePage);
route('/u/:username/:tab', profilePage);
route('/feed', feedPage, { auth: true });
route('/support', supportPage, { auth: true });
route('/support/:id', supportThreadPage, { auth: true });
route('/watchlist', myProfileRedirect('watchlist'), { auth: true });
route('/profile', myProfileRedirect(null), { auth: true });
route('/admin', adminDashboard, { auth: true, admin: true });
route('/admin/import', adminImport, { auth: true, admin: true });
route('/admin/bulk-import', adminBulkImport, { auth: true, admin: true });
route('/admin/items', adminItems, { auth: true, admin: true });
route('/admin/items/:id', adminEditor, { auth: true, admin: true });
route('/admin/new-item', adminNewItem, { auth: true, admin: true });
route('/admin/new-person', adminNewPerson, { auth: true, admin: true });
route('/admin/shelves', adminShelves, { auth: true, admin: true });
route('/admin/franchises', adminFranchises, { auth: true, admin: true });
route('/admin/franchises/:id', adminFranchiseEditor, { auth: true, admin: true });
route('/admin/users', adminUsers, { auth: true, admin: true });
route('/admin/support', adminSupportPage, { auth: true, admin: true });
route('/admin/support/:id', adminSupportThreadPage, { auth: true, admin: true });
route('/admin/history', adminHistory, { auth: true, admin: true });
route('/admin/log', adminLog, { auth: true, admin: true });
route('/admin/reports', adminReports, { auth: true, admin: true });
route('/admin/checks', adminChecks, { auth: true, admin: true });
route('/import', importPage, { auth: true });
setNotFound(notFoundPage);

// ── Top bar: search, then "Log in" or an avatar with a menu ──
const search = searchBox();
document.getElementById('nav-search').append(search.el);

// Unread support replies (members) and new messages (admins) show as a dot.
let badges = {};
async function refreshBadges() {
  if (!state.user) return (badges = {});
  try {
    const next = await api('/me/badges');
    const changed = JSON.stringify(next) !== JSON.stringify(badges);
    badges = next;
    if (changed) drawAccount();
  } catch {
    /* not important */
  }
}
// Once a minute, but not while the tab is in the background (and at once when it comes back).
setInterval(() => !document.hidden && refreshBadges(), 60_000);
document.addEventListener('visibilitychange', () => !document.hidden && refreshBadges());
addEventListener('popstate', refreshBadges);
document.addEventListener('click', (e) => e.target.closest('a[href^="/support"], a[href^="/admin/support"], a[href^="/admin/reports"]') && setTimeout(refreshBadges, 800));

let closeMenuOnOutsideClick = () => {};
document.addEventListener('click', (e) => closeMenuOnOutsideClick(e.target));

// "My profile" sits with Movies / TV Shows / Video Games in the middle of the top bar.
function drawProfileLink() {
  document.querySelector('.nav-links .nav-profile')?.remove();
  if (!state.user) return;
  const href = `/u/${encodeURIComponent(state.user.username)}`;
  const link = h('a', { class: 'nav-profile', href, 'data-nav': href }, icon('user'), 'Profile');
  if (location.pathname.startsWith(href)) {
    link.classList.add('is-active');
    link.setAttribute('aria-current', 'page');
  }
  document.querySelector('.nav-links').append(link);
}

function drawAccount() {
  drawProfileLink();
  verifyBanner();
  const slot = document.getElementById('nav-account');
  if (!state.user) {
    const next = location.pathname.startsWith('/login') || location.pathname.startsWith('/register') ? '' : `?next=${encodeURIComponent(location.pathname)}`;
    return replace(slot, h('a', { class: 'btn btn--accent btn--small', href: `/login${next}` }, 'Log in'));
  }

  const menu = h(
    'div',
    { class: 'account-menu glass', role: 'menu' },
    h('div', { class: 'account-name' }, h('b', {}, state.user.username), isAdmin() ? h('span', { class: 'badge' }, 'Admin') : null),
    h('a', { href: `/u/${encodeURIComponent(state.user.username)}`, role: 'menuitem' }, icon('user'), 'Profile'),
    h('a', { href: `/u/${encodeURIComponent(state.user.username)}/watchlist`, role: 'menuitem' }, icon('bookmark'), 'Watchlist'),
    h('a', { href: '/feed', role: 'menuitem' }, icon('users'), 'Feed'),
    h('a', { href: '/import', role: 'menuitem' }, icon('download'), 'Import history'),
    h('a', { href: '/settings', role: 'menuitem' }, icon('gear'), 'Settings'),
    h('a', { href: '/support', role: 'menuitem' }, icon('mail'), 'Contact the team', badges.support ? h('span', { class: 'menu-count' }, String(badges.support)) : null),
    isAdmin() ? h('a', { href: '/admin', role: 'menuitem' }, icon('edit'), 'Admin', badges.adminInbox ? h('span', { class: 'menu-count' }, String(badges.adminInbox)) : null) : null,
    h('button', { type: 'button', role: 'menuitem', onclick: logout }, icon('arrow'), 'Log out'),
  );
  const avatar = h(
    'button',
    { type: 'button', class: 'avatar', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': `Account menu for ${state.user.username}` },
    state.user.username[0].toUpperCase(),
    badges.support || badges.adminInbox ? h('span', { class: 'avatar-dot', 'aria-label': 'New messages' }) : null,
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
  badges = {};
  drawAccount();
  refreshBadges();
  // Logged out (or the session expired): redraw the page so it shows the logged-out view.
  if (!user) render({ scroll: false });
});

startRouter();
try {
  const me = await api('/auth/me');
  state.user = me.user;
  state.emailEnabled = me.emailEnabled !== false;
  // Franchises appear in the menu only once one has enough titles (admins always see it).
  api('/site')
    .then((site) => {
      if (site.franchises || state.user?.role === 'admin') return;
      document.querySelectorAll('a[href="/franchises"]').forEach((a) => (a.hidden = true));
    })
    .catch(() => {});
  if (me.sessionExpired) showSessionExpired();
} catch {
  /* the page still works logged out */
}
drawAccount();
refreshBadges();
render();
