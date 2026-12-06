import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { isUuid } from '../validate.js';

const router = Router();
router.use(requireAuth);

// One column per kind of target (the table allows exactly one of them per row).
const COLUMNS = { quote: 'quote_id', review: 'review_id', discussion: 'discussion_id' };

// Set a like on or off. Safe to repeat. Answer: the new like count and whether I like it.
//   body: { target_type: 'quote' | 'review' | 'discussion', target_id: <uuid>, liked: true | false }
router.put('/', asyncHandler(async (req, res) => {
  const { target_type: type, target_id: targetId, liked } = req.body ?? {};
  const column = COLUMNS[type];
  if (!column) throw httpError(400, 'validation_error', 'target_type must be quote, review or discussion.');
  if (!isUuid(targetId)) throw httpError(400, 'validation_error', 'target_id is not valid.');
  if (typeof liked !== 'boolean') throw httpError(400, 'validation_error', 'liked must be true or false.');

  if (liked) {
    try {
      await query(`insert into likes (user_id, ${column}) values ($1, $2) on conflict do nothing`, [req.user.id, targetId]);
    } catch (err) {
      if (err.code === '23503') throw httpError(404, 'not_found', 'That item does not exist (any more).');
      throw err;
    }
  } else {
    await query(`delete from likes where user_id = $1 and ${column} = $2`, [req.user.id, targetId]);
  }

  const { rows } = await query(
    `select count(*)::int as count, bool_or(user_id = $2) as mine from likes where ${column} = $1`,
    [targetId, req.user.id],
  );
  res.json({ count: rows[0].count, liked_by_me: rows[0].mine === true });
}));

export default router;
