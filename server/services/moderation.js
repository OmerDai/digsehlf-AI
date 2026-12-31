// Keeping things friendly: members report reviews and block other members;
// admins remove reviews (the author is told why) or dismiss reports.
import { many, one, run, transaction } from '../db.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { removeActivity } from './activity.js';
import { findUser } from './social.js';

export const REPORT_REASONS = {
  spam: 'Spam or advertising',
  abuse: 'Harassment or hate',
  spoilers: 'Spoilers without warning',
  offtopic: "Not about this title",
  other: 'Something else',
};

// ── Reports ─────────────────────────────────────────────────────────────
export async function reportReview(reporterId, reviewId, { reason, note }) {
  if (!REPORT_REASONS[reason]) throw badRequest('Pick a reason.');
  const review = await one('SELECT user_id FROM reviews WHERE id = $1', [reviewId]);
  if (!review) throw notFound('That review was already removed.');
  if (review.user_id === reporterId) throw badRequest("You can't report your own review.");
  const cleanNote = typeof note === 'string' ? note.trim().slice(0, 500) || null : null;
  await run(
    `INSERT INTO review_reports (review_id, reporter_id, reason, note) VALUES ($1, $2, $3, $4)
     ON CONFLICT (review_id, reporter_id) DO UPDATE SET reason = EXCLUDED.reason, note = EXCLUDED.note, dismissed_at = NULL, created_at = now()`,
    [reviewId, reporterId, reason, cleanNote],
  );
}

/** Reported reviews waiting for an admin, the most reported first. */
export async function openReports() {
  const rows = await many(
    `SELECT r.id AS review_id, r.body, r.created_at AS review_created_at, r.item_id, i.title AS item_title, i.type AS item_type,
            u.id AS author_id, u.username AS author,
            json_agg(json_build_object('reason', rr.reason, 'note', rr.note, 'by', ru.username, 'at', rr.created_at) ORDER BY rr.created_at) AS reports,
            max(rr.created_at) AS last_report
       FROM review_reports rr
       JOIN reviews r ON r.id = rr.review_id
       JOIN items i ON i.id = r.item_id
       JOIN users u ON u.id = r.user_id
       JOIN users ru ON ru.id = rr.reporter_id
      WHERE rr.dismissed_at IS NULL
      GROUP BY r.id, i.id, u.id
      ORDER BY count(*) DESC, max(rr.created_at) DESC
      LIMIT 200`,
  );
  return rows.map((r) => ({
    reviewId: r.review_id,
    body: r.body,
    createdAt: r.review_created_at,
    item: { id: r.item_id, title: r.item_title, type: r.item_type },
    author: { id: r.author_id, username: r.author },
    reports: r.reports.map((x) => ({ ...x, reasonLabel: REPORT_REASONS[x.reason] ?? x.reason })),
  }));
}

export async function dismissReports(reviewId) {
  if (!(await run('UPDATE review_reports SET dismissed_at = now() WHERE review_id = $1 AND dismissed_at IS NULL', [reviewId]))) {
    throw notFound('No open reports for that review.');
  }
}

/**
 * An admin removes a review. The author gets a message from the team saying which
 * review and why, so it doesn't just vanish.
 */
export async function removeReview(admin, reviewId, { reason } = {}) {
  const why = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
  return transaction(async (db) => {
    const review = await db.one(
      'SELECT r.id, r.user_id, r.item_id, r.body, i.title, u.username FROM reviews r JOIN items i ON i.id = r.item_id JOIN users u ON u.id = r.user_id WHERE r.id = $1',
      [reviewId],
    );
    if (!review) throw notFound('That review was already removed.');
    await db.run('DELETE FROM reviews WHERE id = $1', [reviewId]); // its reports go with it
    await removeActivity(db, { userId: review.user_id, itemId: review.item_id, kinds: ['reviewed'] });
    if (review.user_id !== admin.id) {
      const thread = await db.one(`INSERT INTO support_threads (user_id, subject, status, user_read_at) VALUES ($1, $2, 'closed', 'epoch') RETURNING id`, [
        review.user_id,
        `Your review of ${review.title} was removed`,
      ]);
      const quote = review.body.length > 300 ? `${review.body.slice(0, 300)}…` : review.body;
      await db.run('INSERT INTO support_messages (thread_id, sender_id, from_admin, body) VALUES ($1, $2, true, $3)', [
        thread.id,
        admin.id,
        `We removed your review of ${review.title}${why ? ` because: ${why}` : ' because it broke the community rules'}.\n\nYour review was:\n“${quote}”\n\nYour ratings and everything else are untouched. If you think this was a mistake, reply here.`,
      ]);
    }
    return { itemId: review.item_id, author: review.username, title: review.title };
  });
}

// ── Blocking ────────────────────────────────────────────────────────────
/** Block or unblock a member. Blocking also ends follows in both directions. */
export async function setBlocked(blockerId, username, blocked) {
  const target = await findUser(username);
  if (target.id === blockerId) throw badRequest("You can't block yourself.");
  if (target.role === 'admin' && blocked) throw new HttpError(409, "Admins can't be blocked. If an admin is a problem, contact the team.", 'CANT_BLOCK_ADMIN');
  await transaction(async (db) => {
    if (blocked) {
      await db.run('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [blockerId, target.id]);
      await db.run('DELETE FROM follows WHERE (follower_id = $1 AND followee_id = $2) OR (follower_id = $2 AND followee_id = $1)', [blockerId, target.id]);
    } else {
      await db.run('DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2', [blockerId, target.id]);
    }
  });
  return { blocked };
}

/** True when either member has blocked the other. */
export async function blockedEitherWay(a, b) {
  if (!a || !b) return false;
  return Boolean(await one('SELECT 1 AS x FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)', [a, b]));
}
