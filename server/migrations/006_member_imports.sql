-- Members import their history from another site or their own spreadsheet.
-- One row per upload: the parsed titles, how each was matched, and the outcome.
-- A member keeps only their latest import; starting a new one replaces it.
CREATE TABLE member_imports (
  id          SERIAL PRIMARY KEY,
  user_id     INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source      TEXT NOT NULL,                       -- where it came from, e.g. 'file'
  status      TEXT NOT NULL DEFAULT 'matching'     -- matching → ready → applying → done (or failed)
              CHECK (status IN ('matching', 'ready', 'applying', 'done', 'failed')),
  entries     JSONB NOT NULL,                      -- [{ title, year, watchedAt, rating, liked, watchlist, rewatches, match }]
  summary     JSONB NOT NULL DEFAULT '{}',
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX member_imports_user_idx ON member_imports (user_id, created_at DESC);
