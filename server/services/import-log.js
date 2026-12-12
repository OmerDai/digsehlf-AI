// History of catalog imports and refreshes, for the admin "Import history" page.
import { many, one, run } from '../db.js';

/**
 * action: import | bulk | refresh | auto_refresh. adminId is null for the
 * automatic refresh. Logging never breaks the import itself.
 */
export async function logImport({ adminId = null, action, itemId = null, itemType = null, title = null, details = {} }) {
  try {
    await run(
      'INSERT INTO import_log (admin_id, action, item_id, item_type, title, details) VALUES ($1, $2, $3, $4, $5, $6)',
      [adminId, action, itemId, itemType, title, JSON.stringify(details)],
    );
  } catch (error) {
    console.error('Could not write the import history:', error.message);
  }
}

export async function listImportLog({ action = null, limit = 50, offset = 0 } = {}) {
  const rows = await many(
    `SELECT l.*, u.username AS admin_name, i.title AS current_title
       FROM import_log l LEFT JOIN users u ON u.id = l.admin_id LEFT JOIN items i ON i.id = l.item_id
      WHERE ($1::text IS NULL OR l.action = $1)
      ORDER BY l.created_at DESC, l.id DESC LIMIT $2 OFFSET $3`,
    [action, Math.min(Number(limit) || 50, 200), Math.max(Number(offset) || 0, 0)],
  );
  const { total } = await one('SELECT count(*)::int AS total FROM import_log WHERE ($1::text IS NULL OR action = $1)', [action]);
  return {
    total,
    entries: rows.map((r) => ({
      id: r.id,
      action: r.action,
      admin: r.admin_id ? { id: r.admin_id, username: r.admin_name } : null,
      itemId: r.current_title ? r.item_id : null,
      itemType: r.item_type,
      title: r.current_title ?? r.title,
      details: r.details,
      createdAt: r.created_at,
    })),
  };
}
