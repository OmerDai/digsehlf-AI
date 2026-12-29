-- Genres, shelves with several filters, and "date added" on a member's list.

-- Genres are tags too (so they can drive shelves and filters), marked as genres.
-- They come from TMDB / IGDB on import; admins can add or remove them like any tag.
ALTER TABLE tags ADD COLUMN is_genre BOOLEAN NOT NULL DEFAULT false;

-- When the item's genres were last taken from its source. NULL = not yet:
-- titles imported before genres existed get theirs in the background.
ALTER TABLE items ADD COLUMN genres_checked_at TIMESTAMPTZ;

-- A shelf can be narrowed by tags/genres: "New releases" + Comedy = new comedies.
-- An item must have every one of these tags.
ALTER TABLE shelves ADD COLUMN filter_tag_ids INT[] NOT NULL DEFAULT '{}';

-- When a member first added a title to their lists (for "Date added" sorting).
ALTER TABLE user_items ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now();
UPDATE user_items ui SET created_at = least(
  ui.updated_at,
  ui.watchlist_added_at,
  (SELECT min(a.created_at) FROM activities a WHERE a.user_id = ui.user_id AND a.item_id = ui.item_id)
);
