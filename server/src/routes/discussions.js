import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { isUuid } from '../validate.js';
import { cleanText } from '../community/rules.js';
import { discussionSelect, iso } from '../community/sql.js';
import { commentJson, discussionJson } from '../community/shape.js';

const router = Router();
router.use(requireAuth);

// The latest 20 discussions written by one reader (?user_id=).
router.get('/', asyncHandler(async (req, res) => {
  const userId = String(req.query.user_id ?? '');
  if (!isUuid(userId)) throw httpError(400, 'validation_error', 'Send user_id.');
  const { rows } = await query(
    `${discussionSelect(2)} where d.user_id = $1 order by d.created_at desc limit 20`,
    [userId, req.user.id],
  );
  res.json(rows.map(discussionJson));
}));

router.get('/:id', asyncHandler(async (req, res) => {
  if (!isUuid(req.params.id)) throw httpError(404, 'not_found', 'Discussion not found.');
  const { rows } = await query(`${discussionSelect(2)} where d.id = $1`, [req.params.id, req.user.id]);
  if (!rows[0]) throw httpError(404, 'not_found', 'Discussion not found.');
  res.json(discussionJson(rows[0]));
}));

router.get('/:id/comments', asyncHandler(async (req, res) => {
  if (!isUuid(req.params.id)) throw httpError(404, 'not_found', 'Discussion not found.');
  const { rows } = await query(
    `select c.id, c.discussion_id, c.user_id, c.content, c.parent_comment_id, ${iso('c.created_at')} as created_at,
            p.username, p.avatar_url
       from comments c join profiles p on p.id = c.user_id
      where c.discussion_id = $1
      order by c.created_at asc`,
    [req.params.id],
  );
  res.json(rows.map(commentJson));
}));

// Comment on a discussion, or reply to a comment (parent_comment_id). The other person is notified (trigger).
router.post('/:id/comments', asyncHandler(async (req, res) => {
  if (!isUuid(req.params.id)) throw httpError(404, 'not_found', 'Discussion not found.');
  const content = cleanText(req.body?.content, { min: 1, max: 2000 });
  if (!content) throw httpError(400, 'validation_error', 'Write something (up to 2000 characters).');
  const parent = req.body?.parent_comment_id ?? null;
  if (parent !== null && !isUuid(parent)) throw httpError(400, 'validation_error', 'parent_comment_id is not valid.');

  const found = await query('select 1 from discussions where id = $1', [req.params.id]);
  if (found.rowCount === 0) throw httpError(404, 'not_found', 'Discussion not found.');
  if (parent) {
    const ok = await query('select 1 from comments where id = $1 and discussion_id = $2', [parent, req.params.id]);
    if (ok.rowCount === 0) throw httpError(400, 'validation_error', 'The comment you reply to is not in this discussion.');
  }
  const { rows } = await query(
    'insert into comments (discussion_id, user_id, content, parent_comment_id) values ($1, $2, $3, $4) returning id',
    [req.params.id, req.user.id, content, parent],
  );
  res.status(201).json({ id: rows[0].id });
}));

export default router;
