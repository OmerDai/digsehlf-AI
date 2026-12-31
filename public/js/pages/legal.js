// /privacy and /terms. Plain language, written from what DigShelf actually does.
// If the site changes what it collects (e.g. adds ads or analytics), update these pages
// and the "Last updated" date.
import { api } from '../api.js';
import { h } from '../dom.js';
import { setTitle } from '../router.js';

const UPDATED = '31 December 2026';

function page(title, intro, sections) {
  return h(
    'article',
    { class: 'legal-page glass' },
    h('h1', {}, title),
    h('p', { class: 'muted' }, `Last updated ${UPDATED}`),
    h('p', { class: 'legal-intro' }, intro),
    sections.map(([heading, ...paras]) => h('section', {}, h('h2', {}, heading), paras.map((p) => (p instanceof Node ? p : Array.isArray(p) ? h('ul', {}, p.map((li) => h('li', {}, li))) : h('p', {}, p))))),
  );
}

const link = (href, text) => h('a', { href }, text);

/** Who runs the site (set on the server as OPERATOR_NAME / CONTACT_EMAIL). */
async function operator() {
  const site = await api('/site').catch(() => ({}));
  const contact = site.contactEmail ? h('a', { href: `mailto:${site.contactEmail}` }, site.contactEmail) : null;
  return h(
    'p',
    {},
    site.operatorName ? ['DigShelf is run by ', h('b', {}, site.operatorName), ', who is responsible for your data (the "data controller"). '] : 'DigShelf is run by its owner, who is responsible for your data. ',
    'For anything about your data, write ',
    contact ? ['to ', contact, ' or '] : '',
    'through ',
    link('/contact', 'Contact the team'),
    '.',
  );
}

export async function privacyPage() {
  setTitle('Privacy policy');
  return page('Privacy policy', 'DigShelf is a place to keep track of the movies, TV shows and video games you watch and play. This page explains what we keep about you, why, who else is involved, and what you can do about it.', [
    ['Who we are', await operator()],
    [
      'What we collect',
      [
        [h('b', {}, 'Your account: '), 'username, email address and password. Passwords are stored only as a one-way hash; nobody, including us, can read them.'],
        [h('b', {}, 'What you track: '), 'statuses, episodes, ratings, likes, favorites, your watchlist, reviews, who you follow and who you block, and history you import from other sites.'],
        [h('b', {}, 'Messages '), 'you send the team, and reports you make about reviews.'],
        [h('b', {}, 'Technical: '), 'a session cookie that keeps you logged in, and your IP address, held briefly in memory to stop password-guessing and spam. Our host keeps standard server logs.'],
      ],
      'We don’t use advertising or tracking cookies, and we don’t sell your data.',
    ],
    [
      'What is public',
      'Your profile is public: anyone can see your username, what you’ve watched and played, your ratings, likes, favorites, reviews, and who you follow. Your email, watchlist, imports, blocks and messages with the team are private.',
    ],
    [
      'Why we use it',
      'To run your account and show your shelf; to email you about your account (confirming your address, resetting your password, answering your messages); to keep the community safe (reports, blocking, stopping abuse); and to fix problems. We don’t send newsletters or marketing.',
    ],
    [
      'Who else is involved',
      [
        [h('b', {}, 'Render'), ' (Render Services, Inc., USA) hosts the website and keeps its server logs.'],
        [h('b', {}, 'Neon'), ' (Neon, Inc., USA) hosts the database that stores your account and everything you track.'],
        [h('b', {}, 'Resend'), ' (Resend, Inc., USA) sends account emails, when email is turned on.'],
        [h('b', {}, 'TMDB'), ' (The Movie Database) and ', h('b', {}, 'IGDB'), ' (owned by Twitch / Amazon): posters and photos load straight from them, so they see your IP address when you view one. We send them no personal data.'],
        'Some of these companies are in the United States; they protect the data under their own data-processing terms (including the EU Standard Contractual Clauses).',
        'Nobody else gets your personal data, unless the law requires it. We never sell it.',
      ],
    ],
    ['How long we keep it', 'As long as you have an account. When you delete it, your account and everything in it are deleted straight away; backups held by our providers roll over within about 30 days.'],
    [
      'Your choices and rights',
      [
        ['See and download everything: ', link('/settings', 'Settings'), ' → Download my data.'],
        ['Correct it: change your username, email or password in ', link('/settings', 'Settings'), '; edit or delete anything you’ve tracked or written.'],
        ['Delete your account at any time in ', link('/settings', 'Settings'), '.'],
        ['Ask us anything, or object to how we use your data, through ', link('/contact', 'Contact the team'), '. Depending on where you live (for example under the GDPR), you can also complain to your data protection authority.'],
      ],
    ],
    ['Children', 'DigShelf is not meant for children under 13 (or under 16 where the law requires it). If you think a child has an account, tell us and we will remove it.'],
    ['Changes', 'If we change this policy in a way that matters, we’ll say so on the site before it takes effect.'],
  ]);
}

export async function termsPage() {
  setTitle('Terms of use');
  return page('Terms of use', 'By using DigShelf you agree to these terms. They’re short; please read them.', [
    ['Your account', 'You need to be at least 13 to sign up. Keep your password to yourself; you’re responsible for what happens on your account. One person, one account.'],
    [
      'Be decent',
      'Reviews and anything else you post must not be hateful, harassing, sexually explicit, illegal, spam, or someone else’s work. Mark big spoilers. Don’t impersonate people, scrape the site, or try to break it.',
      'Members can report reviews and block each other. Admins may remove content that breaks these rules, and may suspend or delete accounts that keep breaking them.',
    ],
    ['Your content', 'You keep the rights to what you write. You let DigShelf show it on the site (for example on title pages, your profile and in feeds) for as long as it’s up. Delete it and it’s gone.'],
    [
      'Movie, show and game data',
      'Details, posters and photos come from TMDB, IGDB and Wikidata and belong to their owners. They can be wrong; tell us and we’ll fix it. This product uses the TMDB API but is not endorsed or certified by TMDB.',
    ],
    ['No guarantees', 'DigShelf is provided as it is. We do our best to keep it running and your data safe, but we can’t promise it will always be available or error-free. Download your data from Settings whenever you like.'],
    ['Leaving', 'You can delete your account at any time in Settings. We may close DigShelf; if we do, we’ll give notice so you can download your data.'],
    ['Changes', 'We may update these terms. If a change matters, we’ll say so on the site first; using DigShelf afterwards means you accept the new terms.'],
    ['Contact', h('p', {}, 'Questions? ', link('/contact', 'Contact the team'), '.')],
  ]);
}
