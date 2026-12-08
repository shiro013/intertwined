import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { isUuid } from '../validate.js';
import { parseBefore, parseLimit } from '../community/rules.js';
import { iso } from '../community/sql.js';
import { notificationJson } from '../community/shape.js';

const router = Router();
router.use(requireAuth);

// My notifications, newest first. ?limit=20 and ?before=<created_at of the last one> load the next page.
router.get('/', asyncHandler(async (req, res) => {
  const limit = parseLimit(req.query.limit, 20, 50);
  const before = parseBefore(req.query.before);
  if (before === false) throw httpError(400, 'validation_error', 'before must be a date and time.');
  const { rows } = await query(
    `select n.id, n.user_id, n.type, n.reference_id, n.content, n.is_read, ${iso('n.created_at')} as created_at
       from notifications n
      where n.user_id = $1 and ($2::timestamptz is null or n.created_at < $2::timestamptz)
      order by n.created_at desc limit $3`,
    [req.user.id, before, limit],
  );
  res.json(rows.map(notificationJson));
}));

// How many are unread (stops counting at 100: enough for a "99+" badge).
router.get('/unread-count', asyncHandler(async (req, res) => {
  const { rows } = await query(
    'select count(*)::int as count from (select 1 from notifications where user_id = $1 and not is_read limit 100) t',
    [req.user.id],
  );
  res.json({ count: rows[0].count });
}));

router.post('/read-all', asyncHandler(async (req, res) => {
  await query('update notifications set is_read = true where user_id = $1 and not is_read', [req.user.id]);
  res.json({ ok: true });
}));

router.post('/:id/read', asyncHandler(async (req, res) => {
  if (!isUuid(req.params.id)) throw httpError(404, 'not_found', 'Notification not found.');
  const { rowCount } = await query('update notifications set is_read = true where id = $1 and user_id = $2', [
    req.params.id,
    req.user.id,
  ]);
  if (rowCount === 0) throw httpError(404, 'not_found', 'Notification not found.');
  res.json({ ok: true });
}));

export default router;
