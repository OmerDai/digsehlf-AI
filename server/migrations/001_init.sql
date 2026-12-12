-- DigShelf schema, version 1.
-- One catalog (items) for all three types; type-specific extras live in
-- their own columns (studio) or tables (episodes).

-- ── Accounts ────────────────────────────────────────────────────────────
CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL,
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_key ON users (lower(username));
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

-- We store a hash of the session token, never the token itself.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

-- ── Catalog ─────────────────────────────────────────────────────────────
CREATE TABLE items (
  id                SERIAL PRIMARY KEY,
  type              TEXT NOT NULL CHECK (type IN ('movie', 'show', 'game')),
  title             TEXT NOT NULL,
  release_date      DATE,
  runtime_minutes   INT CHECK (runtime_minutes >= 0),   -- movie length, typical episode length, or game time-to-beat
  description       TEXT NOT NULL DEFAULT '',
  poster_url        TEXT,
  studio            TEXT,                               -- games: developer studio(s)
  source            TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('tmdb', 'igdb', 'manual')),
  source_id         TEXT,
  source_url        TEXT,
  source_status     TEXT,                               -- e.g. "Returning Series", "Ended", "Released"
  last_refreshed_at TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- TMDB movie and TV ids overlap, so the type is part of the key.
CREATE UNIQUE INDEX items_source_key ON items (source, type, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX items_type_release_idx ON items (type, release_date DESC NULLS LAST);

CREATE TABLE people (
  id                 SERIAL PRIMARY KEY,
  name               TEXT NOT NULL,
  photo_url          TEXT,
  birthday           DATE,
  country            TEXT,
  source             TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('tmdb', 'igdb', 'manual')),
  source_id          TEXT,
  details_fetched_at TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX people_source_key ON people (source, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX people_name_idx ON people (lower(name));

-- Cast rows have kind = 'cast' and a character; crew rows have kind = 'crew' and a role.
CREATE TABLE credits (
  id         SERIAL PRIMARY KEY,
  item_id    INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  person_id  INT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('cast', 'crew')),
  character  TEXT NOT NULL DEFAULT '',
  role       TEXT NOT NULL DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0,
  source     TEXT NOT NULL DEFAULT 'manual',          -- 'manual' credits survive a refresh from source
  UNIQUE (item_id, person_id, kind, role)
);
CREATE INDEX credits_person_idx ON credits (person_id);

CREATE TABLE episodes (
  id              SERIAL PRIMARY KEY,
  item_id         INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  season_number   INT NOT NULL CHECK (season_number >= 1),
  episode_number  INT NOT NULL CHECK (episode_number >= 1),
  title           TEXT NOT NULL DEFAULT '',
  runtime_minutes INT CHECK (runtime_minutes >= 0),
  air_date        DATE,
  UNIQUE (item_id, season_number, episode_number)
);

-- ── Personal data (never touched by imports or refreshes) ───────────────
CREATE TABLE user_items (
  user_id            INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id            INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  status             TEXT NOT NULL DEFAULT 'not_started'
                     CHECK (status IN ('not_started', 'in_progress', 'completed')),  -- shows derive status from episodes instead
  liked              BOOLEAN NOT NULL DEFAULT false,
  rating             SMALLINT CHECK (rating BETWEEN 0 AND 100),
  in_watchlist       BOOLEAN NOT NULL DEFAULT false,
  watchlist_added_at TIMESTAMPTZ,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_id)
);
CREATE INDEX user_items_rating_idx ON user_items (item_id) WHERE rating IS NOT NULL;

CREATE TABLE user_episodes (
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  episode_id INT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  watched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, episode_id)
);
CREATE INDEX user_episodes_episode_idx ON user_episodes (episode_id);

-- Small key/value table for things like "last automatic update".
CREATE TABLE app_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
