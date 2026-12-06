// Which Google Books searches belong to which Home chip / recommendation. Pure functions.
// Copied from the Flutter app (book_repository_impl.dart) so the Home screen behaves the same.

// App genre -> Google Books category name (used in `subject:`). Others are used as they are.
export const GENRE_SUBJECTS = {
  'Comics & Manga': 'Comics & Graphic Novels',
  'Young Adult': 'Young Adult Fiction',
  Technology: 'Technology & Engineering',
  Business: 'Business & Economics',
};

// Home chip -> searches. "subject:" first; if that gives NOTHING, the keyword searches are used.
export const CATEGORY_QUERIES = {
  Fiction: ['subject:fiction'],
  'Non-Fiction': ['subject:history', 'subject:science', 'subject:business', 'subject:"self-help"'],
  Fantasy: ['subject:fantasy'],
  Mystery: ['subject:mystery'],
  Biography: ['subject:biography'],
  Textbook: ['subject:education', 'intitle:textbook'],
  Philosophy: ['subject:philosophy'],
};
export const CATEGORY_FALLBACK_QUERIES = {
  Fiction: ['fiction novel'],
  'Non-Fiction': ['nonfiction bestseller', 'popular science', 'history', 'self improvement'],
  Fantasy: ['fantasy novel'],
  Mystery: ['mystery novel'],
  Biography: ['biography memoir'],
  Textbook: ['textbook'],
  Philosophy: ['philosophy'],
};

export const CATEGORY_LIMIT = 40; // the most Google gives per request
export const MAX_RECOMMENDATION_SOURCES = 4;
export const PER_SOURCE_RESULTS = 10;
export const RECOMMENDATION_LIMIT = 20;

const clean = (s) => String(s).replaceAll('"', '').trim();

export function genreQuery(genre) {
  // "Non-Fiction" is not a Google category, so it is searched as keywords.
  if (genre === 'Non-Fiction') return 'nonfiction bestseller';
  return `subject:"${GENRE_SUBJECTS[genre] ?? clean(genre)}"`;
}

/** Genres and authors take turns: genre1, author1, genre2, author2 ... (at most 4 searches). */
export function recommendationQueries(genres, authors, max = MAX_RECOMMENDATION_SOURCES) {
  const genreQueries = (genres ?? []).filter((g) => clean(g)).map(genreQuery);
  const authorQueries = (authors ?? []).filter((a) => clean(a)).map((a) => `inauthor:"${clean(a)}"`);
  const out = [];
  for (let i = 0; out.length < max && (i < genreQueries.length || i < authorQueries.length); i += 1) {
    if (i < genreQueries.length && out.length < max) out.push(genreQueries[i]);
    if (i < authorQueries.length && out.length < max) out.push(authorQueries[i]);
  }
  return out;
}

/** Take one from each list in turn, skipping duplicates (same book id). */
export function interleave(lists, limit = 20) {
  const seen = new Set();
  const out = [];
  const longest = lists.reduce((m, l) => Math.max(m, l.length), 0);
  for (let i = 0; i < longest && out.length < limit; i += 1) {
    for (const list of lists) {
      if (i >= list.length || out.length >= limit) continue;
      if (!seen.has(list[i].id)) {
        seen.add(list[i].id);
        out.push(list[i]);
      }
    }
  }
  return out;
}
