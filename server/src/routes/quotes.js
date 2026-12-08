import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { cleanStringList, isUuid } from '../validate.js';

const router = Router();
router.use(requireAuth);

const SELECT = `
  select q.id, q.user_id, q.book_id, q.quote_text, q.page_number, q.tags, q.created_at,
         b.title as book_title, b.external_id as book_external_id, p.username
    from quotes q
    join books b on b.id = q.book_id
    join profiles p on p.id = q.user_id`;

const quoteJson = (r) => ({
  id: r.id,
  user_id: r.user_id,
  book_id: r.book_id,
  book_title: r.book_title ?? 'Unknown Book',
  book_external_id: r.book_external_id,
  username: r.username,
  text: r.quote_text,
  page_number: r.page_number,
  tags: r.tags ?? [],
  created_at: r.created_at,
});

// Quotes of one reader (?user_id=) or of one book (?book_id=, a uuid), newest first.
router.get('/', asyncHandler(async (req, res) => {
  const { user_id: userId, book_id: bookId } = req.query;
  if (!userId === !bookId) throw httpError(400, 'validation_error', 'Send exactly one of user_id or book_id.');
  const value = String(userId ?? bookId);
  if (!isUuid(value)) throw httpError(400, 'validation_error', 'That id is not valid.');

  const { rows } = userId
    ? await query(`${SELECT} where q.user_id = $1 order by q.created_at desc`, [value])
    : await query(`${SELECT} where q.book_id = $1 order by q.created_at desc limit 50`, [value]);
  res.json(rows.map(quoteJson));
}));

// Search every reader's quotes by words in the quote, the book title or a tag.
router.get('/search', asyncHandler(async (req, res) => {
  const term = String(req.query.q ?? '').trim();
  if (!term) return res.json([]);
  if (term.length > 100) throw httpError(400, 'validation_error', 'The search text is too long.');
  const like = `%${term.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
  const { rows } = await query(
    `${SELECT}
      where q.quote_text ilike $1 escape '\\'
         or b.title ilike $1 escape '\\'
         or exists (select 1 from unnest(q.tags) t where lower(t) = lower($2))
      order by q.created_at desc
      limit 50`,
    [like, term],
  );
  res.json(rows.map(quoteJson));
}));

// Save a quote for the signed-in reader. book_id = the book's database uuid (books have it as `uuid`).
router.post('/', asyncHandler(async (req, res) => {
  const { book_id: bookId, text, page_number: page, tags } = req.body ?? {};
  if (!isUuid(bookId)) throw httpError(400, 'validation_error', 'book_id must be the uuid of a saved book.');
  const quoteText = typeof text === 'string' ? text.trim() : '';
  if (!quoteText) throw httpError(400, 'validation_error', 'The quote cannot be empty.');
  if (quoteText.length > 2000) throw httpError(400, 'validation_error', 'The quote is too long (2000 characters at most).');
  if (page != null && (!Number.isInteger(page) || page < 0 || page > 100000)) {
    throw httpError(400, 'validation_error', 'The page number is not valid.');
  }
  const cleanTags = tags === undefined ? [] : cleanStringList(tags, { maxItems: 10, maxLength: 30 });
  if (cleanTags === null) throw httpError(400, 'validation_error', 'The tags are not valid.');

  const book = await query('select 1 from books where id = $1', [bookId]);
  if (book.rowCount === 0) throw httpError(404, 'not_found', 'Book not found.');

  const { rows } = await query(
    `insert into quotes (user_id, book_id, quote_text, page_number, tags)
     values ($1, $2, $3, $4, $5) returning id`,
    [req.user.id, bookId, quoteText, page > 0 ? page : null, cleanTags],
  );
  res.status(201).json({ id: rows[0].id });
}));

// Only the author can delete a quote. Feed items that point to it are removed too.
router.delete('/:id', asyncHandler(async (req, res) => {
  if (!isUuid(req.params.id)) throw httpError(404, 'not_found', 'Quote not found.');
  const { rowCount } = await query('delete from quotes where id = $1 and user_id = $2', [req.params.id, req.user.id]);
  if (rowCount === 0) throw httpError(404, 'not_found', 'Quote not found.');
  await query(
    `delete from feed_activities
      where original_content_id = $1 and activity_type in ('share_quote', 'repost_quote')`,
    [req.params.id],
  );
  res.json({ ok: true });
}));

export default router;
