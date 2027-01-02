-- Indexes for questions asked per title: "how much activity lately" (Popular shelf),
-- "how many likes / what average" (Most liked, Top rated), and the grid sort by
-- date added. Without them each question reads the whole table.
CREATE INDEX IF NOT EXISTS activities_item_idx ON activities (item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS user_items_item_idx ON user_items (item_id);
CREATE INDEX IF NOT EXISTS items_type_created_idx ON items (type, created_at DESC, id DESC);
