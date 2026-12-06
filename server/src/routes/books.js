import { Router } from 'express';
import { config } from '../config.js';
import { query, transaction } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { BookServiceError, buildSearchQuery, createGoogleClient } from '../books/google.js';
import {
  CATEGORY_FALLBACK_QUERIES,
  CATEGORY_LIMIT,
  CATEGORY_QUERIES,
  PER_SOURCE_RESULTS,
  RECOMMENDATION_LIMIT,
  genreQuery,
  interleave,
  recommendationQueries,
} from '../books/queries.js';
import { bookJson, findBook, latestBooks, topRatedBooks, withUuids } from '../books/store.js';

const google = createGoogleClient({ apiKey: config.googleBooksKey });

const STATUSES = ['Want to Read', 'Reading', 'Finished'];
const router = Router();
router.use(requireAuth);

// ------------------------------------------------------------------ helpers

/** Google problems become HTTP 502 with a readable message (+ books that can still be shown). */
function serviceProblem(err) {
  return httpError(502, 'book_service_error', err.message, { partial: err.partial ?? [] });
}
const guard = (handler) =>
  asyncHandler(async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (err) {
      throw err instanceof BookServiceError ? serviceProblem(err) : err;
    }
  });

/** Without an API key the free anonymous quota is tiny, so ask one at a time. With a key: all at once. */
async function fetchSources(queries, failures, options) {
  const one = async (q) => {
    try {
      return await google.fetchVolumes(q, options);
    } catch (err) {
      console.error(`[books] source "${q}" failed: ${err.message}`);
      failures.push(err);
      return [];
    }
  };
  if (!google.hasKey) {
    const out = [];
    for (const q of queries) out.push(await one(q));
    return out;
  }
  return Promise.all(queries.map(one));
}

async function defaultRecommendations() {
  const topRated = await topRatedBooks(10);
  let popular = [];
  let failure = null;
  try {
    popular = await google.fetchVolumes('best sellers', { maxResults: 20 });
  } catch (err) {
    failure = err;
  }
  const merged = interleave([topRated, popular], RECOMMENDATION_LIMIT);
  if (failure && popular.length === 0) throw new BookServiceError(failure.message, { partial: merged });
  return withUuids(merged);
}

// Categories whose "subject:" search came back empty switch to keyword search from then on.
const categoryUsesFallback = new Set();

async function categoryPage(queries, page) {
  const perSource = queries.length === 1 ? CATEGORY_LIMIT : Math.floor(CATEGORY_LIMIT / queries.length);
  const failures = [];
  const results = await fetchSources(queries, failures, { maxResults: perSource, startIndex: page * perSource });
  const merged = interleave(results, CATEGORY_LIMIT);
  if (merged.length === 0 && failures.length > 0) throw new BookServiceError(failures[0].message);
  return withUuids(merged);
}

// ------------------------------------------------------------------ lists for the Home screen

router.get('/trending', asyncHandler(async (_req, res) => {
  res.json(await latestBooks(10));
}));

router.get('/recommended', guard(async (req, res) => {
  const profile = (
    await query('select favorite_genres, favorite_authors from profiles where id = $1', [req.user.id])
  ).rows[0];
  const queries = recommendationQueries(profile?.favorite_genres, profile?.favorite_authors);
  if (queries.length === 0) return res.json(await defaultRecommendations());

  const failures = [];
  const results = await fetchSources(queries, failures, { maxResults: PER_SOURCE_RESULTS });
  const merged = interleave(results, RECOMMENDATION_LIMIT);
  if (merged.length === 0) {
    if (failures.length === queries.length) {
      // every source failed: show the community's best books together with the problem
      throw new BookServiceError(failures[0].message, { partial: await topRatedBooks(RECOMMENDATION_LIMIT) });
    }
    return res.json(await defaultRecommendations());
  }
  res.json(await withUuids(merged));
}));

router.get('/search', guard(async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (!q) throw httpError(400, 'validation_error', 'Enter something to search for.');
  if (q.length > 200) throw httpError(400, 'validation_error', 'The search text is too long.');
  const books = await google.fetchVolumes(buildSearchQuery(q), { maxResults: 20 });
  res.json(await withUuids(books));
}));

router.get('/category/:name', guard(async (req, res) => {
  const name = String(req.params.name);
  const page = Math.max(0, Number.parseInt(String(req.query.page ?? '0'), 10) || 0);
  const primary = CATEGORY_QUERIES[name] ?? [genreQuery(name)];
  const fallback = CATEGORY_FALLBACK_QUERIES[name] ?? [genreQuery(name)];

  if (!categoryUsesFallback.has(name)) {
    const books = await categoryPage(primary, page);
    // an empty LATER page just means the list is finished
    if (books.length > 0 || page > 0) return res.json(books);
    categoryUsesFallback.add(name);
  }
  res.json(await categoryPage(fallback, page));
}));

// ------------------------------------------------------------------ one book

router.get('/:id', guard(async (req, res) => {
  const row = await findBook(req.params.id);
  if (row) return res.json(bookJson(row));

  // Not in our database yet: ask Google, and save it (later steps need the row to exist).
  const book = await google.fetchVolume(req.params.id);
  if (!book) throw httpError(404, 'not_found', 'Book not found.');
  const [saved] = await withUuids([book]);
  res.json(saved);
}));

async function requireBook(idOrExternal) {
  const row = await findBook(idOrExternal);
  if (!row) throw httpError(404, 'not_found', 'This book is not saved yet. Open it from search first.');
  return row;
}

async function loadInteraction(userId, bookUuid) {
  const { rows } = await query(
    `select
       (select status       from reading_status where user_id = $1 and book_id = $2) as status,
       (select current_page from reading_status where user_id = $1 and book_id = $2) as current_page,
       (select rating       from reviews        where user_id = $1 and book_id = $2) as rating,
       (select review_text  from reviews        where user_id = $1 and book_id = $2) as review_text,
       exists (select 1 from bookmarks where user_id = $1 and book_id = $2) as is_bookmarked`,
    [userId, bookUuid],
  );
  const r = rows[0];
  return {
    user_id: userId,
    book_id: bookUuid,
    rating: r.rating ?? 0,
    review: r.review_text ?? '',
    status: r.status ?? null, // null = the book is not in the library
    is_bookmarked: r.is_bookmarked,
    current_page: r.current_page ?? 0,
  };
}

// What this user did with a book: rating, review, reading status, bookmark.
router.get('/:id/interaction', asyncHandler(async (req, res) => {
  const book = await requireBook(req.params.id);
  res.json(await loadInteraction(req.user.id, book.id));
}));

// Change any of: rating (1-5), review (text), status, is_bookmarked. Only the fields you send change.
router.put('/:id/interaction', asyncHandler(async (req, res) => {
  const book = await requireBook(req.params.id);
  const { rating, review, status, is_bookmarked: isBookmarked } = req.body ?? {};

  if (rating !== undefined && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
    throw httpError(400, 'validation_error', 'The rating must be a whole number from 1 to 5.');
  }
  if (review != null && (typeof review !== 'string' || review.length > 5000)) {
    throw httpError(400, 'validation_error', 'The review must be text of at most 5000 characters.');
  }
  if (status !== undefined && !STATUSES.includes(status)) {
    throw httpError(400, 'validation_error', `The status must be one of: ${STATUSES.join(', ')}.`);
  }
  if (isBookmarked !== undefined && typeof isBookmarked !== 'boolean') {
    throw httpError(400, 'validation_error', 'is_bookmarked must be true or false.');
  }
  if ([rating, review, status, isBookmarked].every((v) => v === undefined)) {
    throw httpError(400, 'validation_error', 'Nothing to update.');
  }

  await transaction(async (db) => {
    if (status !== undefined) {
      await db.query(
        `insert into reading_status (user_id, book_id, status, updated_at, last_read_at)
         values ($1, $2, $3, now(), now())
         on conflict (user_id, book_id) do update
           set status = excluded.status, updated_at = now(), last_read_at = now()`,
        [req.user.id, book.id, status],
      );
    }

    if (rating !== undefined || review != null) {
      const existing = (
        await db.query('select rating, review_text from reviews where user_id = $1 and book_id = $2 for update', [
          req.user.id,
          book.id,
        ])
      ).rows[0];
      const finalRating = rating ?? existing?.rating;
      if (!finalRating || finalRating < 1) {
        throw httpError(400, 'rating_required', 'Please give a star rating before writing a review.');
      }
      const text = review != null ? review.trim() : (existing?.review_text ?? null);
      await db.query(
        `insert into reviews (user_id, book_id, rating, review_text, updated_at)
         values ($1, $2, $3, $4, now())
         on conflict (user_id, book_id) do update
           set rating = excluded.rating, review_text = excluded.review_text, updated_at = now()`,
        [req.user.id, book.id, finalRating, text],
      );
    }

    if (isBookmarked === true) {
      await db.query(
        'insert into bookmarks (user_id, book_id) values ($1, $2) on conflict (user_id, book_id) do nothing',
        [req.user.id, book.id],
      );
    } else if (isBookmarked === false) {
      await db.query('delete from bookmarks where user_id = $1 and book_id = $2', [req.user.id, book.id]);
    }
  });

  res.json(await loadInteraction(req.user.id, book.id));
}));

// Remove the book from the library (the reading status). A bookmark stays.
router.delete('/:id/library', asyncHandler(async (req, res) => {
  const book = await findBook(req.params.id);
  if (book) await query('delete from reading_status where user_id = $1 and book_id = $2', [req.user.id, book.id]);
  res.json({ ok: true });
}));

// Everybody's reviews of one book, newest first, with like counts.
router.get('/:id/reviews', asyncHandler(async (req, res) => {
  const book = await requireBook(req.params.id);
  const { rows } = await query(
    `select r.id, r.user_id, r.rating, r.review_text, r.created_at, p.username, p.avatar_url,
            (select count(*)::int from likes l where l.review_id = r.id) as like_count,
            exists (select 1 from likes l where l.review_id = r.id and l.user_id = $2) as liked_by_me
       from reviews r join profiles p on p.id = r.user_id
      where r.book_id = $1
      order by r.created_at desc`,
    [book.id, req.user.id],
  );
  res.json(
    rows.map((r) => ({
      id: r.id,
      user_id: r.user_id,
      username: r.username,
      avatar_url: r.avatar_url,
      rating: r.rating,
      text: (r.review_text ?? '').trim(),
      created_at: r.created_at,
      like_count: r.like_count,
      liked_by_me: r.liked_by_me,
    })),
  );
}));

// ------------------------------------------------------------------ the user's library

export const libraryRouter = Router();
libraryRouter.use(requireAuth);

// Every book the user has a reading status for and/or bookmarked. book.rating = the user's own rating.
libraryRouter.get('/', asyncHandler(async (req, res) => {
  const { rows } = await query(
    `select b.*, rs.status, (bm.id is not null) as is_bookmarked, coalesce(rv.rating, 0) as my_rating,
            greatest(rs.updated_at, bm.created_at) as sort_key
       from books b
       left join reading_status rs on rs.book_id = b.id and rs.user_id = $1
       left join bookmarks      bm on bm.book_id = b.id and bm.user_id = $1
       left join reviews        rv on rv.book_id = b.id and rv.user_id = $1
      where rs.id is not null or bm.id is not null
      order by sort_key desc`,
    [req.user.id],
  );
  res.json(
    rows
      .filter((r) => r.external_id)
      .map((r) => ({ book: bookJson(r, Number(r.my_rating) || 0), status: r.status ?? null, is_bookmarked: r.is_bookmarked })),
  );
}));

export default router;
