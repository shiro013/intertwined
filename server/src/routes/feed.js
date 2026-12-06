import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { isUuid } from '../validate.js';
import { parseBefore, parseLimit } from '../community/rules.js';
import { discussionSelect, iso } from '../community/sql.js';
import { activityJson, discussionFeedItem, discussionJson, mergeFeed } from '../community/shape.js';

const router = Router();
router.use(requireAuth);

// The feed: what I, the people I follow and the other members of my clubs did (quotes, reviews, reposts),
// plus the discussions of my clubs. Newest first. ?limit=20, ?before=<created_at of the last item>.
router.get('/', asyncHandler(async (req, res) => {
  const limit = parseLimit(req.query.limit, 20, 50);
  const before = parseBefore(req.query.before);
  if (before === false) throw httpError(400, 'validation_error', 'before must be a date and time.');

  const [activities, discussions] = await Promise.all([
    query(
      `with authors as (
         select $1::uuid as id
         union select following_id from follows where follower_id = $1
         union select gm.user_id from group_members gm
                where gm.group_id in (select group_id from group_members where user_id = $1)
       )
       select fa.id, fa.user_id, fa.activity_type, fa.book_id, fa.original_content_id, fa.content_preview,
              ${iso('fa.created_at')} as created_at,
              p.username, p.avatar_url,
              b.title as book_title, b.cover_url as book_cover_url, b.external_id as book_external_id,
              coalesce(pq.username, pr.username) as original_author
         from feed_activities fa
         join profiles p on p.id = fa.user_id
         left join books b on b.id = fa.book_id
         left join quotes  oq on fa.activity_type = 'repost_quote'  and oq.id  = fa.original_content_id
         left join profiles pq on pq.id = oq.user_id
         left join reviews orv on fa.activity_type = 'repost_review' and orv.id = fa.original_content_id
         left join profiles pr on pr.id = orv.user_id
        where fa.user_id in (select id from authors)
          and ($2::timestamptz is null or fa.created_at < $2::timestamptz)
        order by fa.created_at desc
        limit $3`,
      [req.user.id, before, limit],
    ),
    query(
      `${discussionSelect(1)}
        where d.group_id in (select group_id from group_members where user_id = $1)
          and ($2::timestamptz is null or d.created_at < $2::timestamptz)
        order by d.created_at desc
        limit $3`,
      [req.user.id, before, limit],
    ),
  ]);

  res.json(
    mergeFeed(
      activities.rows.map(activityJson),
      discussions.rows.map((r) => discussionFeedItem(discussionJson(r))),
      limit,
    ),
  );
}));

const previewOf = (value) => {
  const text = String(value ?? '').trim().slice(0, 1000);
  return text || null;
};

/** Each reader can share / repost / post the same item only once (a unique index guarantees it). */
async function insertOnce({ userId, type, originalId, bookId, preview }) {
  const { rowCount } = await query(
    `insert into feed_activities (user_id, activity_type, book_id, original_content_id, content_preview)
     values ($1, $2, $3, $4, $5) on conflict do nothing`,
    [userId, type, bookId ?? null, originalId, previewOf(preview)],
  );
  return rowCount === 1;
}

// Announce a review of mine in the feed.   body: { activity_type: 'post_review', original_content_id: <review id>, preview }
router.post('/', asyncHandler(async (req, res) => {
  const { activity_type: type, original_content_id: reviewId, preview } = req.body ?? {};
  if (type !== 'post_review') throw httpError(400, 'validation_error', 'Only post_review can be posted this way.');
  if (!isUuid(reviewId)) throw httpError(400, 'validation_error', 'original_content_id must be a review id.');
  const review = (await query('select book_id from reviews where id = $1 and user_id = $2', [reviewId, req.user.id])).rows[0];
  if (!review) throw httpError(404, 'not_found', 'Review not found.');
  const created = await insertOnce({ userId: req.user.id, type, originalId: reviewId, bookId: review.book_id, preview });
  res.status(created ? 201 : 200).json({ created });
}));

// Share one of MY quotes.   body: { quote_id, preview }  ->  { created: false } when already shared
router.post('/share-quote', asyncHandler(async (req, res) => {
  const { quote_id: quoteId, preview } = req.body ?? {};
  if (!isUuid(quoteId)) throw httpError(400, 'validation_error', 'quote_id is not valid.');
  const quote = (await query('select book_id from quotes where id = $1 and user_id = $2', [quoteId, req.user.id])).rows[0];
  if (!quote) throw httpError(404, 'not_found', 'Quote not found.');
  const created = await insertOnce({ userId: req.user.id, type: 'share_quote', originalId: quoteId, bookId: quote.book_id, preview });
  res.status(created ? 201 : 200).json({ created });
}));

// Repost somebody's quote or review.   body: { type: 'quote' | 'review', original_id, preview }
router.post('/repost', asyncHandler(async (req, res) => {
  const { type, original_id: originalId, preview } = req.body ?? {};
  if (type !== 'quote' && type !== 'review') throw httpError(400, 'validation_error', 'type must be quote or review.');
  if (!isUuid(originalId)) throw httpError(400, 'validation_error', 'original_id is not valid.');
  const table = type === 'quote' ? 'quotes' : 'reviews';
  const original = (await query(`select book_id from ${table} where id = $1`, [originalId])).rows[0];
  if (!original) throw httpError(404, 'not_found', 'That item does not exist (any more).');
  const created = await insertOnce({ userId: req.user.id, type: `repost_${type}`, originalId, bookId: original.book_id, preview });
  res.status(created ? 201 : 200).json({ created });
}));

export default router;
