# DigShelf

Track the movies, TV shows and video games you've watched or played, all in one place.
Browse a catalog, open a rich page for any title, track progress, like, rate, review and keep a watchlist.
Follow other members and see what they watch and play in a feed. Admins import titles from TMDB (movies and TV)
and IGDB (games), group them into franchises and choose which shelves appear on each page.

**Stack:** Node.js + Express 5 · PostgreSQL · plain HTML/CSS/JavaScript modules (no frontend framework, no build step).
Only three dependencies: `express`, `pg`, `dotenv`.

---

## Run it locally

You need Node 20+ and a Postgres database (local, or a free cloud one such as [Neon](https://neon.tech)).

```bash
npm install
cp .env.example .env      # then fill in DATABASE_URL, the API keys and ADMIN_EMAILS
npm run dev               # http://localhost:3000 (tables are created automatically)
```

Sign up with an email listed in `ADMIN_EMAILS` and confirm it from the email DigShelf sends you: you're then an admin.
(Admin is only granted once the address is confirmed, so nobody can claim it by typing your email.) Locally, without
an email key, the confirmation link is printed in the server's console. To promote someone later:
`npm run make-admin -- <username or email>`.

### API keys

| Source | What for | Where to get it | Setting |
|---|---|---|---|
| TMDB | Movies, TV shows, episodes, people | themoviedb.org → Settings → API → *API Read Access Token* (or the *API Key*) | `TMDB_READ_TOKEN` |
| IGDB | Video games | dev.twitch.tv/console/apps → register an app → Client ID + secret | `IGDB_CLIENT_ID`, `IGDB_CLIENT_SECRET` |

| Resend | Account emails: confirm address, password reset, replies to visitors | resend.com → API Keys (free plan: 3,000 emails/month). Verify your own domain there to send from it | `RESEND_API_KEY`, `MAIL_FROM` |

Also set `SITE_URL` (e.g. `https://digshelf.com`) so links in emails, shared links and the sitemap use your real address.

Keys only ever live on the server. The browser never sees them; it only talks to DigShelf's own `/api`.
Both sources are credited in the footer (with TMDB's official logo, `public/tmdb-logo.svg`) and on each item page, as their terms ask.

### Tests

```bash
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/digshelf_test npm test
```

The tests **wipe the test database**, so never point them at real data. They run the real server against
Postgres, with a fake TMDB/IGDB (`tests/fixtures/fake-sources.js`, fictional titles) so no keys or network are needed.

GitHub runs them on every push (`.github/workflows/test.yml`, the *Actions* tab). Render deploys `main` on its own;
to make it wait for green tests, set the service's *Auto-Deploy* to **After CI checks pass** in Render.

---

## Put it online

1. **Database:** create a free Postgres on Neon (or Supabase / Render / Railway) and copy its connection string
   (keep `?sslmode=require` on the end).
2. **App:** push this repo to GitHub, then on [Render](https://render.com) choose *New → Blueprint* and pick the repo.
   `render.yaml` sets everything up; Render asks for `DATABASE_URL`, the API keys, `ADMIN_EMAILS`, `SITE_URL`
   and `RESEND_API_KEY`. (Any Node host works; there is also a `Dockerfile`.)
3. Open the site, sign up with **every** email in `ADMIN_EMAILS` and confirm each one. Until an address on the list
   is claimed, whoever confirms it first becomes an admin; **Admin** shows a warning while any is unclaimed.
   (While email is off — see below — nobody can confirm, so nobody is promoted this way; use `npm run make-admin`.)
   Then turn on **Settings → Two-step login** for every admin.
4. Set `OPERATOR_NAME` (your name or company) and `CONTACT_EMAIL`: the privacy policy shows who runs the site.
5. Fill the catalog from **Admin → Bulk import** (e.g. the 200 most popular movies), or add single titles from
   **Admin → Import a title**.

**Hosting plan.** `render.yaml` uses Render's *Starter* plan (about $7/month). The free plan sleeps after 15 idle
minutes, so the next visitor waits up to a minute, and automatic updates can't run while it sleeps.

**Automatic updates** run inside the server every 6 hours (`AUTO_REFRESH_HOURS`). If the server was asleep or
restarted and missed one, the next visit starts it (at most once every 10 minutes). You can also schedule
`npm run refresh` (a Render Cron Job, or any scheduler).

**Email.** Until you own a domain, leave email "off": with Resend's shared test sender (`…@resend.dev`) mail only
reaches your own inbox, so DigShelf turns email features off for members automatically. Nobody is asked to confirm
their address, and *Forgot password* sends you a ready-made message instead; answer it with **Admin → Users → Manage →
Reset link**. Once your domain is verified in Resend and `MAIL_FROM` uses it, everything turns on by itself
(`EMAIL_FEATURES=off` keeps it off).

**Visitor addresses.** Sign-in limits count per visitor address. Render puts one proxy in front of the app, so
`TRUST_PROXY=1` (the default) reads the real address. **Admin** shows the address the server sees for you: if it's
not your own (compare with "what is my IP"), or every visitor shows the same one, adjust `TRUST_PROXY`.

### Backups, alerts and uptime

- **Backups.** Neon keeps a restore history (point-in-time restore; 1 day on the free plan, 7+ on paid plans).
  Also take your own copy now and then — and test that it restores:
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --file=digshelf-$(date +%F).dump
  createdb digshelf_restore_test && pg_restore --dbname=digshelf_restore_test --no-owner digshelf-$(date +%F).dump
  psql digshelf_restore_test -c "SELECT count(*) FROM users; SELECT count(*) FROM items;"
  ```
  A backup you've never restored isn't a backup: try it once a month. Keep the files somewhere private (they hold
  members' emails and password hashes).
- **Errors.** In Render: *Settings → Notifications* → email on failed deploys and on the service going down.
  Server errors are written to Render's *Logs* (search for "Unexpected error").
- **Uptime.** Point a free monitor (e.g. UptimeRobot or Better Stack) at `https://your-site/api/health` every
  5 minutes; it answers `{"ok":true}` when the server and database are up.

### Before you earn money from the site

- **TMDB:** the free API is for non-commercial use. Ads, subscriptions or paid features need a commercial agreement:
  ask TMDB through themoviedb.org → Settings → API (or their sales contact).
- **IGDB / Twitch:** IGDB's API is free for non-commercial use; commercial use needs a partnership agreement with
  Twitch. Check the current Twitch Developer Agreement and IGDB terms before monetising.
- **Wikidata** data is CC0 (free for any use).
- Ad networks (e.g. Google AdSense) require a privacy policy (DigShelf has one at `/privacy`); if you add ads or
  analytics, update `/privacy` (`public/js/pages/legal.js`), and in the EU/UK you'll need a cookie-consent banner.

This is practical guidance, not legal advice: have the privacy policy and terms checked before launch.

---

## How the code is organized

```
server/
  index.js            start: migrate the database, then listen
  app.js              Express setup: security headers, routes, error handler
  config.js           every setting, read from environment variables
  db.js               Postgres pool + small helpers (many/one/run/transaction)
  auth.js             passwords, sessions (cookie + hashed token), route guards
  migrate.js          applies server/migrations/*.sql in order, once each
  migrations/         the database schema
  routes/
    auth.js           /api/auth      sign up, log in, log out, who am I, confirm email, password reset, visitor contact
    account.js        /api/me/account  change username/email/password, download data, delete account (logged in)
    catalog.js        /api           browse, item page, person page                 (public)
    social.js         /api           search, profiles, reviews, franchises, shelves (public reads)
    tracking.js       /api/me        status, likes, ratings, favorites, episodes, reviews, feed, support (logged in)
    admin.js          /api/admin     import, edit, tags, shelves, franchises, users, support inbox, history (admins)
  services/
    catalog.js        reading the catalog (one shared "poster card" query)
    tracking.js       the tracking rules (see below)
    importer.js       import + refresh from TMDB/IGDB; never touches personal data
    bulk-import.js    imports a whole list (Popular, Top rated…) in the background
    auto-refresh.js   keeps ongoing shows and upcoming titles fresh
    activity.js       the activity log behind the feed (kept in step with every change)
    social.js         profiles, follows, reviews, feed
    shelves.js        tags + the admin-configurable shelves of each page
    franchises.js     franchises with parents (the MCU inside Marvel), their lists, TMDB collection fill
    ai.js             optional AI helper (Claude) that drafts a franchise for an admin to review
    settings.js       admin settings, e.g. how long the "New" / "Soon" badges last
    data-checks.js    finds imported data that looks wrong (titles far longer than usual)
    genres.js         genres from TMDB/IGDB (stored as tags marked as genres), filled in for older titles
    filters.js        the filters grids and shelves share: "has all these genres/tags", new, coming soon
    search.js         site-wide search
    support.js        member ↔ team messages (and visitors without an account, answered by email)
    accounts.js       email confirmation, password reset, account settings, data export, who becomes admin
    mailer.js         sends account emails through Resend (prints them to the console in development)
    moderation.js     review reports, admin removal (the author is told why), blocking
    seo.js            per-page title/description/picture for shared links, sitemap.xml, robots.txt
    import-log.js     the import history
    people.js         fills in bio, nationality and awards in the background
    sources/          tmdb.js, igdb.js, wikidata.js: turn each API's answer into one common shape
public/
  index.html          the single page shell (top bar, footer); the server fills in each page's title and share tags
  manifest.webmanifest, icon-*.png, apple-touch-icon.png, og-image.jpg   home-screen icons and the default share picture
  css/app.css         all styles, organized in numbered sections
  js/app.js           routes + top bar
  js/router.js        tiny client-side router
  js/api.js           every request to the server goes through here
  js/dom.js           h() to build elements safely, plus icons
  js/components/      poster cards, rating box, rolling number, people rows
  js/pages/           one file per screen (admin screens in pages/admin/)
```

### The data model

One `items` table holds every movie, show and game; type-specific extras sit beside it
(`studio` for games, the `episodes` table for shows). `people` + `credits` hold cast and crew.
Personal data lives in two separate tables: `user_items` (status, like, rating, watchlist) and
`user_episodes` (watched episodes). Imports and refreshes only write to the catalog tables, and episodes are
updated in place (matched by season + episode number), so nobody's progress is ever lost.

### Tracking rules

- **Movies:** Watched / Not watched. **Games:** Not started / In progress / Completed.
- **Shows:** status is never stored. It is worked out from the episodes you've watched, counting only aired episodes,
  so a finished show becomes "in progress" again when a new episode airs.
- You can like or rate only after starting something. Going back to *not started* removes your like and rating.
- Ratings are 0–100. Clicking an emoji saves the middle of its range (🤩 95, 😍 82, 😊 67, 😐 50, 😕 30, 😡 10).
- Titles that aren't out yet can't be rated or reviewed; that opens on release day.
- Episodes you've watched can be rated 1–10. Up to 5 favorites per type show on your profile.
- "New" and "Soon" badges come from the release date. How long each lasts (60 days / any future date by default)
  and their text are set in **Admin → Pages & shelves**; the New releases and Coming soon shelves follow the same settings.
- Nationality is "country of citizenship" from Wikidata — not the birthplace. Awards and nominations come from there too,
  with names and years (hover the counters on a person page). They're fetched in the background as soon as someone
  opens a title, so a person's page is usually complete on the first visit.
- A franchise page shows the **watch order** plus the admin's **lists**: automatic *Release order* and *Top rated*,
  and hand-picked lists split into sections (e.g. MCU phases).
- **Filling a franchise:** from a TMDB collection (imports the movies, overview and background picture), or with the
  optional **AI helper**: with `ANTHROPIC_API_KEY` set, Claude drafts a description, tagline, watch order and lists.
  Nothing is saved until an admin reviews the draft and applies the parts they want. Each draft is one paid API call.
- **Genres** come from TMDB and IGDB (IGDB themes like Horror and Comedy count too) and are stored as tags marked
  as genres, with names tidied so all three types share them ("Sci-Fi & Fantasy" → Science Fiction + Fantasy).
  A title gets its genres once, on import; titles imported earlier get theirs in the background when the server
  starts. After that, admins own them: a genre removed in the editor doesn't come back on refresh.
- **Filters combine.** The full grid on Movies / TV Shows / Games filters by New, Coming soon and any genres or tags
  (a title must have all of them), e.g. `/movies?when=new&tags=12`. Any shelf can be narrowed the same way in
  Admin → Pages & shelves ("Only with"), so *New releases* + *Comedy* is a "New comedies" shelf; its "See all"
  opens the grid with the same filters. Genres on a title page link to the grid filtered by that genre.
- **Profiles:** stats and favorites are always on top (no Overview tab; Movies opens first). Title lists sort by
  date added, last activity, release date, title, rating or length, and each sort can be reversed.
- **Length check** (Admin → Length check): imports aren't reviewed by a person, so a wrong time to beat or runtime
  can slip in. The page lists titles longer than 3× (or 2×, 5×, 10×) the *usual* length of their type, the median,
  which a few broken titles can't pull up. For shows the length is the typical episode. Fix a title in the editor or
  mark it as correct; a title marked correct comes back if its length changes. A length an admin changes by hand is
  kept when the title is refreshed, until they choose "Use IGDB's/TMDB's length again".
- **Import your history** (account menu → Import history, or the button on your own profile): members bring their
  history from any other site, or from their own spreadsheet. Nothing is tied to one site: the browser reads the
  export (a ZIP, CSV or JSON file, or several) by what its columns mean — title, year, type, your rating on any scale
  (5 stars, 10 or 100, worked out per file), watched/finished date, liked, status (finished / in progress / want to),
  and database links or IDs — and by file names like *watchlist* or *likes/*. Only the list of titles is sent.
  The server matches each title in the background: by ID when the export has one, then the catalog, then a TMDB
  (movies, shows) or IGDB (games) search; titles without a type are tried as a movie, then as a show. Unclear ones
  are shown with a few options to pick from. Applying only **adds**: a higher status, an existing rating or like
  always wins, and importing the same file twice changes nothing. A finished show gets every aired episode marked;
  a show in progress goes on the watchlist (the export doesn't say which episodes). Titles not out yet go on the
  watchlist. Up to 5,000 titles per import; each import shows up in Admin → Import history.
- Every change returns fresh data from the server, and the page re-draws from that ("the server is the truth").

### Security in short

- Passwords are hashed with scrypt. Sessions are random tokens in an httpOnly, SameSite cookie;
  only a SHA-256 hash is stored. Sessions expire after 7 idle days, and the site says so when it happens.
- Changes must be same-origin JSON requests. Login, sign-up, password reset and emails are rate-limited per visitor
  address; wrong passwords are also limited per account (10 per 15 minutes), and a login for an unknown account
  takes as long as a real one. Very common passwords (and ones that are just the username) are refused.
- Two-step login (authenticator app codes, RFC 6238, plus ten single-use backup codes). Demoting, suspending,
  deleting or making a reset link for **another admin** asks for the acting admin's password (and code).
- Admin actions on members and titles are written to **Admin → Admin log**.
- HTTPS is enforced in production (HSTS).
- Email links (confirm, reset, change of email) are single-use random tokens; only their hash is stored. Reset links
  last an hour, end every other session, and confirm the address. The reset form never says whether an email exists.
- Changing the password, email or deleting the account asks for the current password.
- Everything under `/api/me` uses the logged-in user's id, so users can only change their own data.
  `/api/admin` is admins-only.
- The frontend builds the page with `h()`, which always inserts text as text, so database content can't inject HTML.
  A strict Content-Security-Policy is set.

---

## Status

**Built:** catalog import (single and bulk) from TMDB/IGDB, item pages, tracking, ratings, watchlist, automatic updates;
public profiles with stats (time per type), favorites and tabs; follows, reviews and a feed; site-wide search;
franchises; tags and admin-chosen shelves for Home / Movies / TV Shows / Games; episode ratings 1–10;
richer people pages; admin user management, support messages and import history; franchise lists (release order,
top rated, phases), franchise artwork, TMDB collection fill and the AI draft helper; editable release badges;
a length check that flags titles much longer than usual; genres, combined filters, filtered shelves and sortable profile lists;
importing history from other sites; email confirmation, password reset (by email or an admin-made link) and a contact form
for visitors; account settings (username, email, password, blocked members, data download, account deletion);
privacy policy and terms with consent at sign-up; review reports, admin removal with a note to the author, blocking;
per-page titles/descriptions/pictures for shared links, a sitemap, robots.txt, and home-screen icons.

**Not built (decided against for now):** a **Delete item** button. Deleting a title also deletes everyone's progress,
likes and ratings for it, so it needs a decision first.

**Known limits:**
- IGDB has no people credits, so imported games bring their studio and time-to-beat; admins add the game director from the editor.
- TV "Specials" (season 0) are skipped on import, to keep progress counts meaningful.
- Refreshing a title from its source replaces admin edits to its details (manually added cast/crew are kept).
- Profiles are public (except the watchlist); the sign-up page and Settings say so. There is no private-profile option yet.
