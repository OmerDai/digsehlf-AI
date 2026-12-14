-- Franchise lists (release order, top rated, phases…), franchise artwork,
-- and award names for people.

-- A franchise's look: a short tagline and a wide background picture.
ALTER TABLE franchises
  ADD COLUMN tagline            TEXT NOT NULL DEFAULT '',
  ADD COLUMN backdrop_url       TEXT,
  ADD COLUMN tmdb_collection_id TEXT;

-- Extra ways to order a franchise, next to the built-in watch order.
--   manual  : titles picked and ordered by an admin, optionally split into sections ("Phase One")
--   release : every title in the franchise, oldest first (automatic)
--   rating  : every rated title in the franchise, best DigShelf average first (automatic)
CREATE TABLE franchise_lists (
  id           SERIAL PRIMARY KEY,
  franchise_id INT NOT NULL REFERENCES franchises(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  kind         TEXT NOT NULL CHECK (kind IN ('manual', 'release', 'rating')),
  position     INT NOT NULL DEFAULT 0
);
CREATE INDEX franchise_lists_franchise_idx ON franchise_lists (franchise_id, position);

CREATE TABLE franchise_list_items (
  list_id  INT NOT NULL REFERENCES franchise_lists(id) ON DELETE CASCADE,
  item_id  INT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INT NOT NULL,
  section  TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (list_id, item_id)
);

-- Existing franchises get the two automatic lists.
INSERT INTO franchise_lists (franchise_id, name, kind, position)
SELECT id, 'Release order', 'release', 1 FROM franchises
UNION ALL
SELECT id, 'Top rated', 'rating', 2 FROM franchises;

-- Award names with years: {"won": [{"name": "...", "year": 2004}], "nominated": [...]}.
ALTER TABLE people ADD COLUMN award_list JSONB;
-- Re-read everyone from Wikidata so the names get filled in.
UPDATE people SET wikidata_fetched_at = NULL;
