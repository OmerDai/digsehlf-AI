// The activity log behind the social feed ("Dana watched Dune", "Sam rated…").
//
// Activities are written in the same transaction as the change they describe,
// and removed again when the change is undone (unlike, back to not started…),
// so the feed never shows something that isn't true any more.

/** Record one activity. `db` is a transaction client from db.transaction(). */
export async function logActivity(db, { userId, kind, itemId, rating = null, reviewId = null }) {
  // One "rated"/"liked"/… entry per title: replace an older one of the same kind.
  await db.run('DELETE FROM activities WHERE user_id = $1 AND item_id = $2 AND kind = $3', [userId, itemId, kind]);
  await db.run('INSERT INTO activities (user_id, kind, item_id, rating, review_id) VALUES ($1, $2, $3, $4, $5)', [
    userId,
    kind,
    itemId,
    rating,
    reviewId,
  ]);
}

/**
 * Watching episodes: several episodes of one show within 12 hours become one
 * entry ("watched 5 episodes of …") instead of flooding the feed.
 */
export async function logEpisodes(db, { userId, itemId, count }) {
  if (count <= 0) return;
  const merged = await db.run(
    `UPDATE activities SET episode_count = episode_count + $3, created_at = now()
      WHERE id = (SELECT id FROM activities WHERE user_id = $1 AND item_id = $2 AND kind = 'episodes'
                    AND created_at > now() - interval '12 hours' ORDER BY created_at DESC LIMIT 1)`,
    [userId, itemId, count],
  );
  if (!merged) {
    await db.run(`INSERT INTO activities (user_id, kind, item_id, episode_count) VALUES ($1, 'episodes', $2, $3)`, [userId, itemId, count]);
  }
}

/** Remove activities of the given kinds for one title (e.g. after "unlike"). */
export async function removeActivity(db, { userId, itemId, kinds }) {
  await db.run('DELETE FROM activities WHERE user_id = $1 AND item_id = $2 AND kind = ANY($3::text[])', [userId, itemId, kinds]);
}

// Everything that stops being true when a title goes back to "not started".
export const STARTED_KINDS = ['watched', 'started', 'completed', 'episodes', 'liked', 'rated', 'favorited'];
