# DigShelf

Track the movies, TV shows and video games you've watched or played, all in one place.
Browse a catalog, open a rich page for any title, track progress, like, rate and keep a watchlist.
Admins import titles from TMDB (movies and TV) and IGDB (games) from inside the site.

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

Sign up with an email listed in `ADMIN_EMAILS` and you're an admin. To promote someone later:
`npm run make-admin -- <username or email>`.

### API keys

| Source | What for | Where to get it | Setting |
|---|---|---|---|
| TMDB | Movies, TV shows, episodes, people | themoviedb.org → Settings → API → *API Read Access Token* (or the *API Key*) | `TMDB_READ_TOKEN` |
| IGDB | Video games | dev.twitch.tv/console/apps → register an app → Client ID + secret | `IGDB_CLIENT_ID`, `IGDB_CLIENT_SECRET` |

Keys only ever live on the server. The browser never sees them; it only talks to DigShelf's own `/api`.
Both sources are credited in the footer and on each item page, as their terms ask.

### Tests

```bash
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/digshelf_test npm test
```

The tests **wipe the test database**, so never point them at real data. They run the real server against
Postgres, with a fake TMDB/IGDB (`tests/fixtures/fake-sources.js`, fictional titles) so no keys or network are needed.

---

## Put it online

1. **Database:** create a free Postgres on Neon (or Supabase / Render / Railway) and copy its connection string
   (keep `?sslmode=require` on the end).
2. **App:** push this repo to GitHub, then on [Render](https://render.com) choose *New → Blueprint* and pick the repo.
   `render.yaml` sets everything up; Render asks for `DATABASE_URL`, the API keys and `ADMIN_EMAILS`.
   (Any Node host works; there is also a `Dockerfile`.)
3. Open the site, sign up with your admin email, and fill the catalog from **Admin → Bulk import**
   (e.g. the 200 most popular movies), or add single titles from **Admin → Import a title**.

**Automatic updates** run inside the server every 6 hours (`AUTO_REFRESH_HOURS`). Free hosts that sleep when idle
won't run them reliably, so you can also schedule `npm run refresh` (a Render Cron Job, or any scheduler).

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
    auth.js           /api/auth      sign up, log in, log out, who am I
    catalog.js        /api           home shelves, browse, item page, person page   (public)
    tracking.js       /api/me        status, likes, ratings, watchlist, episodes   (logged in)
    admin.js          /api/admin     import, edit, cast/crew, episodes, people     (admins)
  services/
    catalog.js        reading the catalog (one shared "poster card" query)
    tracking.js       the tracking rules (see below)
    importer.js       import + refresh from TMDB/IGDB; never touches personal data
    bulk-import.js    imports a whole list (Popular, Top rated…) in the background
    auto-refresh.js   keeps ongoing shows and upcoming titles fresh
    sources/          tmdb.js, igdb.js: turn each API's answer into one common shape
public/
  index.html          the single page shell (top bar, footer)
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
- Every change returns fresh data from the server, and the page re-draws from that ("the server is the truth").

### Security in short

- Passwords are hashed with scrypt. Sessions are random tokens in an httpOnly, SameSite cookie;
  only a SHA-256 hash is stored. Sessions expire after 7 idle days, and the site says so when it happens.
- Changes must be same-origin JSON requests. Login and sign-up are rate-limited.
- Everything under `/api/me` uses the logged-in user's id, so users can only change their own data.
  `/api/admin` is admins-only.
- The frontend builds the page with `h()`, which always inserts text as text, so database content can't inject HTML.
  A strict Content-Security-Policy is set.

---

## Status

**Built:** everything in the brief's "already built" list, plus the "next up" items: online import from TMDB/IGDB,
the editor's Episodes section, your rating and status on hovering any poster card, and automatic updates.
Also built: an admin **Edit items** search page and a simple **Profile** page with totals.

**Not built (decided against for now):** a **Delete item** button. Deleting a title also deletes everyone's progress,
likes and ratings for it, so it needs a decision first.

**Known limits:**
- IGDB has no people credits, so imported games bring their studio and time-to-beat; admins add the game director from the editor.
- TV "Specials" (season 0) are skipped on import, to keep progress counts meaningful.
- Refreshing a title from its source replaces admin edits to its details (manually added cast/crew are kept).

**Roadmap:** see the brief (Discover / Track / Social / Admin / Polish).
