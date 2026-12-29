-- Data checks: titles whose length looks wrong (much longer than usual for their type).

-- A length fixed by an admin stays fixed: refreshes from TMDB/IGDB no longer overwrite it.
ALTER TABLE items ADD COLUMN runtime_locked BOOLEAN NOT NULL DEFAULT false;

-- Titles an admin looked at and said "this is right". Remembered with the length they
-- approved, so the title comes back to the list if its length changes later.
CREATE TABLE data_check_ok (
  item_id         INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  check_name      TEXT NOT NULL,
  runtime_minutes INT,
  checked_by      INT REFERENCES users(id) ON DELETE SET NULL,
  checked_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, check_name)
);
