-- Shows with no episode length (TMDB often leaves it empty): use the typical length of
-- their own episodes, or else a rough estimate by genre, so watch time adds up.
-- New imports and refreshes do the same in code (see sources/tmdb.js showEpisodeLength).
UPDATE items i
   SET runtime_minutes = e.median
  FROM (SELECT item_id, percentile_disc(0.5) WITHIN GROUP (ORDER BY runtime_minutes) AS median
          FROM episodes WHERE runtime_minutes > 0 GROUP BY item_id) e
 WHERE i.id = e.item_id AND i.type = 'show' AND coalesce(i.runtime_minutes, 0) = 0 AND NOT i.runtime_locked;

UPDATE items i
   SET runtime_minutes = CASE
         WHEN g.light AND NOT g.serious THEN 25
         WHEN g.factual THEN 40
         ELSE 45 END
  FROM (SELECT i2.id,
               coalesce(bool_or(t.name ~* 'comedy|animation|kids'), false) AS light,
               coalesce(bool_or(t.name ~* 'drama|crime|mystery'), false) AS serious,
               coalesce(bool_or(t.name ~* 'documentary|reality|talk|news'), false) AS factual
          FROM items i2
          LEFT JOIN item_tags it ON it.item_id = i2.id
          LEFT JOIN tags t ON t.id = it.tag_id AND t.is_genre
         WHERE i2.type = 'show'
         GROUP BY i2.id) g
 WHERE i.id = g.id AND i.type = 'show' AND coalesce(i.runtime_minutes, 0) = 0 AND NOT i.runtime_locked;
