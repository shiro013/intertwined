// Database access for books.
import { query } from '../db.js';
import { normalizeCoverUrl } from './google.js';
import { isUuid } from '../validate.js';

/** A row of the `books` table -> the JSON the Flutter BookModel understands (+ the database uuid). */
export function bookJson(row, rating = 0) {
  return {
    uuid: row.id,
    id: row.external_id, // the app uses the Google volume id everywhere
    title: row.title ?? 'Unknown Title',
    author: row.author ?? 'Unknown Author',
    coverUrl: normalizeCoverUrl(row.cover_url),
    category: row.genre ?? 'Unknown',
    rating,
    description: row.synopsis ?? 'No description available.',
    isbn: '',
    averageRating: 0,
    totalReviews: 0,
  };
}

/**
 * Saves books from Google into our table (new ones are added, known ones are refreshed).
 * Returns a Map: Google volume id -> database uuid.
 */
export async function upsertBooks(books) {
  const unique = [...new Map(books.filter((b) => b.id).map((b) => [b.id, b])).values()];
  const map = new Map();
  if (unique.length === 0) return map;
  const { rows } = await query(
    `insert into books (external_id, title, author, cover_url, genre, synopsis)
     select * from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
     on conflict (external_id) do update
       set title = excluded.title, author = excluded.author, cover_url = excluded.cover_url,
           genre = excluded.genre, synopsis = excluded.synopsis
     returning id, external_id`,
    [
      unique.map((b) => b.id),
      unique.map((b) => b.title),
      unique.map((b) => b.author),
      unique.map((b) => b.coverUrl),
      unique.map((b) => b.category),
      unique.map((b) => b.description),
    ],
  );
  for (const r of rows) map.set(r.external_id, r.id);
  return map;
}

/** Saves the books and adds `uuid` to each. A database problem must not break a search, so it is only logged. */
export async function withUuids(books) {
  try {
    const map = await upsertBooks(books);
    return books.map((b) => ({ ...b, uuid: map.get(b.id) ?? null }));
  } catch (err) {
    console.error('[books] saving books failed:', err.message);
    return books;
  }
}

/** Accepts a Google volume id OR a database uuid. Returns the database row, or null. */
export async function findBook(idOrExternal) {
  const value = String(idOrExternal ?? '');
  if (!value) return null;
  const { rows } = isUuid(value)
    ? await query('select * from books where id = $1', [value])
    : await query('select * from books where external_id = $1', [value]);
  return rows[0] ?? null;
}

/** Books with the best average rating in the community (needs at least one review). */
export async function topRatedBooks(limit = 10) {
  const { rows } = await query(
    `select b.*, avg(r.rating)::float8 as avg_rating, count(*)::int as n
       from reviews r join books b on b.id = r.book_id
      group by b.id
      order by avg_rating desc, n desc
      limit $1`,
    [limit],
  );
  return rows.filter((r) => r.external_id).map((r) => bookJson(r, Number(r.avg_rating) || 0));
}

export async function latestBooks(limit = 10) {
  const { rows } = await query('select * from books order by created_at desc limit $1', [limit]);
  return rows.filter((r) => r.external_id).map((r) => bookJson(r));
}
