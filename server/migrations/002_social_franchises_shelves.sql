-- DigShelf schema, version 2: episode ratings, favorites, social (follows,
-- reviews, activity), franchises, tags + configurable shelves, richer people,
-- support messages and an import history.

-- ── Personal extras ─────────────────────────────────────────────────────
-- Episode ratings are 1–10, and only on episodes you've watched.
ALTER TABLE user_episodes ADD COLUMN rating SMALLINT CHECK (rating BETWEEN 1 AND 10);
-- A title is a favorite when favorite_at is set.
ALTER TABLE user_items ADD COLUMN favorite_at TIMESTAMPTZ;
CREATE INDEX user_items_favorite_idx ON user_items (user_id) WHERE favorite_at IS NOT NULL;

-- ── Social ──────────────────────────────────────────────────────────────
CREATE TABLE follows (
  follower_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
);
CREATE INDEX follows_followee_idx ON follows (followee_id);

CREATE TABLE reviews (
  id         SERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, item_id)
);
CREATE INDEX reviews_item_idx ON reviews (item_id, created_at DESC);

-- What people did, for the feed. kind: watched, started, completed, episodes,
-- liked, rated, reviewed, favorited.
CREATE TABLE activities (
  id            SERIAL PRIMARY KEY,
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  item_id       INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  review_id     INT REFERENCES reviews(id) ON DELETE CASCADE,
  rating        SMALLINT,
  episode_count INT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX activities_user_idx ON activities (user_id, created_at DESC);

-- ── People ──────────────────────────────────────────────────────────────
ALTER TABLE people
  ADD COLUMN biography          TEXT,
  ADD COLUMN deathday           DATE,
  ADD COLUMN place_of_birth     TEXT,
  ADD COLUMN known_for          TEXT,
  ADD COLUMN wikidata_id        TEXT,
  ADD COLUMN awards_won         INT,
  ADD COLUMN award_nominations  INT,
  ADD COLUMN wikidata_fetched_at TIMESTAMPTZ;
-- "country" used to be the birthplace's country, which isn't nationality
-- (born in Italy ≠ Italian). Clear it for imported people; it is refilled
-- from Wikidata's "country of citizenship".
UPDATE people SET country = NULL, details_fetched_at = NULL WHERE source = 'tmdb';

-- ── Franchises (e.g. MCU, inside Marvel) ────────────────────────────────
CREATE TABLE franchises (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  parent_id   INT REFERENCES franchises(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX franchises_name_key ON franchises (lower(name));

CREATE TABLE franchise_items (
  franchise_id INT NOT NULL REFERENCES franchises(id) ON DELETE CASCADE,
  item_id      INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position     INT NOT NULL DEFAULT 0,  -- watch order
  PRIMARY KEY (franchise_id, item_id)
);
CREATE INDEX franchise_items_item_idx ON franchise_items (item_id);

-- ── Tags and the shelves shown on the home / browse pages ───────────────
CREATE TABLE tags (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tags_name_key ON tags (lower(name));

CREATE TABLE item_tags (
  tag_id  INT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  item_id INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  PRIMARY KEY (tag_id, item_id)
);
CREATE INDEX item_tags_item_idx ON item_tags (item_id);

-- page: home | movie | show | game.  kind: see server/services/shelves.js
CREATE TABLE shelves (
  id           SERIAL PRIMARY KEY,
  page         TEXT NOT NULL CHECK (page IN ('home', 'movie', 'show', 'game')),
  position     INT NOT NULL DEFAULT 0,
  title        TEXT NOT NULL,
  kind         TEXT NOT NULL,
  item_type    TEXT CHECK (item_type IN ('movie', 'show', 'game')),
  tag_id       INT REFERENCES tags(id) ON DELETE CASCADE,
  franchise_id INT REFERENCES franchises(id) ON DELETE CASCADE
);
CREATE INDEX shelves_page_idx ON shelves (page, position);

INSERT INTO shelves (page, position, title, kind, item_type) VALUES
  ('home', 0, 'Continue watching', 'continue', NULL),
  ('home', 1, 'From people you follow', 'feed', NULL),
  ('home', 2, 'New releases', 'new', NULL),
  ('home', 3, 'Coming soon', 'upcoming', NULL),
  ('home', 4, 'Top rated on DigShelf', 'top_rated', NULL),
  ('home', 5, 'Movies', 'recent', 'movie'),
  ('home', 6, 'TV Shows', 'recent', 'show'),
  ('home', 7, 'Video Games', 'recent', 'game'),
  ('movie', 0, 'New releases', 'new', 'movie'),
  ('movie', 1, 'Coming soon', 'upcoming', 'movie'),
  ('movie', 2, 'Top rated', 'top_rated', 'movie'),
  ('movie', 3, 'All movies', 'all', 'movie'),
  ('show', 0, 'Continue watching', 'continue', 'show'),
  ('show', 1, 'New releases', 'new', 'show'),
  ('show', 2, 'Coming soon', 'upcoming', 'show'),
  ('show', 3, 'All TV shows', 'all', 'show'),
  ('game', 0, 'New releases', 'new', 'game'),
  ('game', 1, 'Coming soon', 'upcoming', 'game'),
  ('game', 2, 'Top rated', 'top_rated', 'game'),
  ('game', 3, 'All video games', 'all', 'game');

-- ── Support messages between users and admins ───────────────────────────
CREATE TABLE support_threads (
  id                 SERIAL PRIMARY KEY,
  user_id            INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject            TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_read_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  admin_read_at      TIMESTAMPTZ NOT NULL DEFAULT 'epoch'
);
CREATE INDEX support_threads_user_idx ON support_threads (user_id);

CREATE TABLE support_messages (
  id         SERIAL PRIMARY KEY,
  thread_id  INT NOT NULL REFERENCES support_threads(id) ON DELETE CASCADE,
  sender_id  INT REFERENCES users(id) ON DELETE SET NULL,
  from_admin BOOLEAN NOT NULL DEFAULT false,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX support_messages_thread_idx ON support_messages (thread_id, created_at);

-- ── Import history ──────────────────────────────────────────────────────
-- action: import | bulk | refresh | auto_refresh
CREATE TABLE import_log (
  id         SERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  admin_id   INT REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  item_id    INT REFERENCES items(id) ON DELETE SET NULL,
  item_type  TEXT,
  title      TEXT,
  details    JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX import_log_created_idx ON import_log (created_at DESC);

-- ── Sharper game covers (IGDB's 2x size) ────────────────────────────────
UPDATE items SET poster_url = replace(poster_url, '/t_cover_big/', '/t_cover_big_2x/')
 WHERE source = 'igdb' AND poster_url LIKE '%/t_cover_big/%';
