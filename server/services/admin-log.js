// A record of every admin action that changes members or the catalog, for
// Admin → Admin log. Writing it never breaks the action itself.
import { many, one, run } from '../db.js';

export const ACTIONS = {
  user_role: 'Changed a role',
  user_add: 'Added a member',
  user_delete: 'Deleted a member',
  user_suspend: 'Suspended a member',
  user_unsuspend: 'Lifted a suspension',
  reset_link: 'Made a password reset link',
  review_remove: 'Removed a review',
  reports_dismiss: 'Dismissed reports',
  item_hide: 'Hid a title',
  item_unhide: 'Showed a title again',
  item_delete: 'Deleted a title',
  item_edit: 'Edited a title',
};

export async function logAdmin(admin, action, { targetType = null, targetId = null, targetLabel = null, details = {} } = {}) {
  try {
    await run(
      'INSERT INTO admin_log (admin_id, admin_name, action, target_type, target_id, target_label, details) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [admin?.id ?? null, admin?.username ?? 'system', action, targetType, targetId, targetLabel, JSON.stringify(details)],
    );
  } catch (error) {
    console.error('Could not write the admin log:', error.message);
  }
}

export async function listAdminLog({ limit = 100, offset = 0 } = {}) {
  const rows = await many('SELECT * FROM admin_log ORDER BY created_at DESC, id DESC LIMIT $1 OFFSET $2', [
    Math.min(Math.max(Number(limit) || 100, 1), 200),
    Math.max(Number(offset) || 0, 0),
  ]);
  const { total } = await one('SELECT count(*)::int AS total FROM admin_log');
  return {
    total,
    entries: rows.map((r) => ({
      id: r.id,
      at: r.created_at,
      admin: r.admin_name,
      action: r.action,
      label: ACTIONS[r.action] ?? r.action,
      target: r.target_type ? { type: r.target_type, id: r.target_id, label: r.target_label } : null,
      details: r.details,
    })),
  };
}
