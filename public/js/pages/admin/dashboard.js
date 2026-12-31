// /admin — clickable section cards plus a little status.
import { api } from '../../api.js';
import { h, icon } from '../../dom.js';
import { setTitle } from '../../router.js';
import { busy, toast } from '../../ui.js';
import { adminHead } from './common.js';

/** Can the site send account emails (confirmations, password resets)? */
function mailLine(mail) {
  if (!mail) return null;
  const line = (ok, text) => h('li', { class: ok ? 'ok' : 'missing' }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), text);
  // While email can't reach members, its features are off for them (no confirmation asked,
  // "forgot password" sends a message to you). Make reset links for them in Users.
  const offNote = mail.enabled
    ? null
    : line(false, h('span', {}, h('b', {}, 'Email features are off for members: '), 'nobody is asked to confirm their email, and “Forgot password” sends you a message instead. Answer with a reset link from Users → Manage.'));
  if (!mail.configured) return [line(false, [h('b', {}, 'Not set up. '), 'Add RESEND_API_KEY on the server to send email.']), offNote];
  if (mail.testSender) {
    return [offNote, line(false, [
      h('b', {}, 'Test sender only. '),
      `Sending from ${mail.from}, which delivers only to your own Resend account's address — other members get nothing. Verify your domain in Resend and set MAIL_FROM (e.g. DigShelf <hello@yourdomain.com>).`,
    ])];
  }
  return [
    offNote,
    line(true, [h('b', {}, 'Working: '), `sending from ${mail.from}.`]),
    mail.siteUrl ? null : line(false, [h('b', {}, 'SITE_URL is not set: '), 'links in emails need it. Set it to the site address on the server.']),
  ];
}

export async function adminDashboard() {
  setTitle('Admin');
  const [overview, badges] = await Promise.all([api('/admin/overview'), api('/me/badges')]);
  const { counts, sources, lastAutoRefresh } = overview;

  const section = (href, iconName, title, text) =>
    h('a', { class: 'admin-card glass', href }, h('span', { class: 'admin-card-icon' }, icon(iconName)), h('h2', {}, title), h('p', { class: 'muted' }, text), h('span', { class: 'admin-card-go', 'aria-hidden': 'true' }, icon('arrow')));

  const sourceLine = (name, ok, what) =>
    h('li', { class: ok ? 'ok' : 'missing' }, h('span', { class: 'status-dot', 'aria-hidden': 'true' }), h('b', {}, name), ` — ${what}: `, ok ? 'connected' : 'not configured (add the API keys on the server)');

  const lastRun = h(
    'p',
    { class: 'muted' },
    lastAutoRefresh
      ? `Last automatic update: ${new Date(lastAutoRefresh.at).toLocaleString()} — refreshed ${lastAutoRefresh.refreshed} of ${lastAutoRefresh.checked} titles, ${lastAutoRefresh.newEpisodes} new episodes.`
      : 'Automatic updates have not run yet.',
  );
  const runNow = h('button', { type: 'button', class: 'btn btn--ghost btn--small' }, icon('refresh'), 'Run updates now');
  runNow.addEventListener('click', () =>
    busy(runNow, async () => {
      try {
        const r = await api('/admin/auto-refresh', { method: 'POST' });
        if (r.skipped) toast('Updates are already running.', 'info');
        else toast(`Checked ${r.checked} titles · ${r.newEpisodes} new episodes`);
        lastRun.textContent = `Last automatic update: just now — refreshed ${r.refreshed ?? 0} of ${r.checked ?? 0} titles, ${r.newEpisodes ?? 0} new episodes.`;
      } catch (error) {
        toast(error.message, 'error');
      }
    }),
  );

  return h(
    'div',
    { class: 'admin-page' },
    adminHead('Admin', 'Manage the DigShelf catalog.', null),
    overview.operatorSet === false
      ? h(
          'div',
          { class: 'admin-warning glass' },
          icon('lock'),
          h('p', {}, h('b', {}, 'Add your details to the privacy policy. '), 'Privacy laws ask the policy to say who runs the site and how to reach them. Set OPERATOR_NAME (your name or company) and CONTACT_EMAIL on the server; ', h('a', { href: '/privacy' }, 'the privacy policy'), ' shows them.'),
        )
      : null,
    overview.unclaimedAdminEmails?.length && overview.mail?.enabled
      ? h(
          'div',
          { class: 'admin-warning glass' },
          icon('lock'),
          h(
            'p',
            {},
            h('b', {}, 'Claim your admin emails. '),
            `These addresses are on the server's ADMIN_EMAILS list but no confirmed account uses them yet: ${overview.unclaimedAdminEmails.join(', ')}. `,
            'Whoever signs up with one and confirms it becomes an admin. Sign up with each (and confirm it), or remove it from ADMIN_EMAILS on the server.',
          ),
        )
      : null,
    h(
      'div',
      { class: 'stat-tiles' },
      [
        ['Movies', counts.movies, 'movie'],
        ['TV Shows', counts.shows, 'show'],
        ['Games', counts.games, 'game'],
        ['People', counts.people],
        ['Users', counts.users],
      ].map(([label, value, type]) => h('div', { class: `stat-tile glass${type ? ` type-${type}` : ''}` }, h('div', { class: 'stat-value' }, value), h('div', { class: 'stat-label' }, label))),
    ),
    h(
      'div',
      { class: 'admin-grid' },
      section('/admin/import', 'download', 'Import a title', 'Search TMDB and IGDB and add movies, shows and games in one click.'),
      section('/admin/bulk-import', 'list', 'Bulk import', 'Add hundreds at once from lists like Popular, Top rated or Upcoming.'),
      section('/admin/items', 'edit', 'Edit items', 'Find any title to fix details, cast, crew and episodes.'),
      section('/admin/new-item', 'plus', 'Add manually', "For titles the online sources don't have."),
      section('/admin/new-person', 'user', 'Add a person', 'Add someone to credit in a cast or crew.'),
      section('/admin/shelves', 'grid', 'Pages & shelves', 'Choose which rows appear on Home, Movies, TV Shows and Games — and their order. How long “New” and “Soon” badges last. Tags.'),
      section('/admin/checks', 'clock', overview.lengthFlags ? `Length check · ${overview.lengthFlags} to look at` : 'Length check', 'Titles much longer than usual for their type — often a wrong import, like a game listed at 900 hours.'),
      section('/admin/franchises', 'layers', 'Franchises', 'Group titles into franchises (like the MCU inside Marvel) in watch order.'),
      section('/admin/users', 'users', 'Users', 'See every member, add, suspend or remove accounts, choose who is an admin, and make a password-reset link for someone locked out.'),
      section('/admin/support', 'mail', badges.adminInbox - (badges.reports ?? 0) ? `Messages · ${badges.adminInbox - (badges.reports ?? 0)} new` : 'Messages', 'Problems and questions from members and visitors. Reply as the DigShelf team.'),
      section('/admin/reports', 'flag', badges.reports ? `Reported reviews · ${badges.reports}` : 'Reported reviews', 'Reviews members flagged. Remove them (the author is told why) or dismiss the report.'),
      section('/admin/history', 'history', 'Import history', 'Who imported, bulk-imported or refreshed what, and when.'),
      section('/admin/log', 'list', 'Admin log', 'Every admin action on members and titles: roles, suspensions, deletions, removed reviews, hidden titles.'),
    ),
    h(
      'section',
      { class: 'glass admin-status' },
      h('h2', {}, 'Data sources'),
      h('ul', { class: 'source-list' }, sourceLine('TMDB', sources.tmdb, 'movies & TV'), sourceLine('IGDB', sources.igdb, 'video games'), sourceLine('Claude (Anthropic)', sources.ai, 'AI helper for franchises — optional')),
      h('h2', {}, 'Email'),
      h('ul', { class: 'source-list' }, mailLine(overview.mail)),
      h('div', { class: 'section-head' }, h('h2', {}, 'Automatic updates'), runNow),
      h('p', {}, 'Ongoing shows and upcoming titles are refreshed automatically, so new episodes and release dates appear on their own.'),
      lastRun,
      h('h2', {}, 'Your connection'),
      h('p', { class: 'muted' }, `The server sees your address as ${overview.yourIp}. Sign-in limits are counted per address, so this should be your own internet address (search "what is my IP" to compare). If every visitor shows the same address, the server is reading the wrong proxy header: set TRUST_PROXY on the server.`),
    ),
  );
}
