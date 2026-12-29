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
    support.js        member ↔ team messages
    import-log.js     the import history
    people.js         fills in bio, nationality and awards in the background
    sources/          tmdb.js, igdb.js, wikidata.js: turn each API's answer into one common shape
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
- Changes must be same-origin JSON requests. Login and sign-up are rate-limited.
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
a length check that flags titles much longer than usual; genres, combined filters, filtered shelves and sortable profile lists.

**Not built (decided against for now):** a **Delete item** button. Deleting a title also deletes everyone's progress,
likes and ratings for it, so it needs a decision first.

**Known limits:**
- IGDB has no people credits, so imported games bring their studio and time-to-beat; admins add the game director from the editor.
- TV "Specials" (season 0) are skipped on import, to keep progress counts meaningful.
- Refreshing a title from its source replaces admin edits to its details (manually added cast/crew are kept).
- Profiles are public (except the watchlist). There is no private-profile option yet.
