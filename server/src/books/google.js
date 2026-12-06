// Talks to the Google Books API. The API key stays on the server, never in the app.
// Pure helpers + a small client with a 10-minute cache (Google's free quota is small).

const BASE = 'https://www.googleapis.com/books/v1/volumes';

/** Google Books (or the network to it) has a problem. `partial` = books we can still show. */
export class BookServiceError extends Error {
  constructor(message, { partial = [] } = {}) {
    super(message);
    this.partial = partial;
  }
}

/** Google returns http:// and an "edge=curl" page-fold effect. Force https, drop the fold. */
export function normalizeCoverUrl(url) {
  if (url == null || String(url).trim() === '') return '';
  return String(url).trim().replace('http://', 'https://').replaceAll('&edge=curl', '');
}

/** Drops journals and proceedings. Only title, publisher and categories are checked (not the description). */
export function looksAcademic(item) {
  const info = item?.volumeInfo ?? {};
  const title = String(info.title ?? '').toLowerCase();
  const publisher = String(info.publisher ?? '').toLowerCase();
  const categories = (Array.isArray(info.categories) ? info.categories : []).join(' ').toLowerCase();
  return (
    title.startsWith('journal of') ||
    title.startsWith('proceedings') ||
    title.includes('proceedings of') ||
    title.includes('lecture notes in') ||
    publisher.includes('academic press') ||
    categories.includes('periodicals') ||
    categories.includes('conference')
  );
}

/** One Google "volume" -> the JSON shape the Flutter BookModel.fromJson already understands. */
export function parseVolume(item) {
  const info = item?.volumeInfo ?? {};
  const categories = Array.isArray(info.categories) ? info.categories : [];
  const identifiers = Array.isArray(info.industryIdentifiers) ? info.industryIdentifiers : [];
  const images = info.imageLinks ?? {};
  const average = Number(info.averageRating ?? 0) || 0;
  const authors = Array.isArray(info.authors) && info.authors.length > 0 ? info.authors : ['Unknown Author'];
  return {
    id: String(item.id),
    title: info.title ?? 'Unknown Title',
    author: authors.join(', '),
    coverUrl: normalizeCoverUrl(images.thumbnail ?? images.smallThumbnail ?? ''),
    category: categories.length > 0 ? String(categories[0]) : 'Unknown',
    rating: average,
    description: info.description ?? 'No description available.',
    isbn: identifiers[0]?.identifier ?? '',
    averageRating: average,
    totalReviews: Number.isInteger(info.ratingsCount) ? info.ratingsCount : 0,
  };
}

const ISBN_RE = /^(\d{9}[\dXx]|\d{13})$/;

/** Search by title, author or ISBN. An ISBN (10 or 13 digits, spaces/dashes allowed) is searched exactly. */
export function buildSearchQuery(raw) {
  const query = String(raw ?? '').trim();
  const compact = query.replace(/[\s-]/g, '');
  return ISBN_RE.test(compact) ? `isbn:${compact.toUpperCase()}` : query;
}

function googleReason(body) {
  try {
    const error = JSON.parse(body)?.error;
    if (error && typeof error === 'object') {
      const first = Array.isArray(error.errors) ? error.errors[0] : null;
      if (first?.reason) return String(first.reason).toLowerCase();
      return String(error.status ?? '').toLowerCase();
    }
  } catch {
    /* not JSON */
  }
  return '';
}

/** A readable message for a failed Google answer. */
export function googleProblem(status, body, hasKey) {
  const reason = googleReason(body);
  if (status === 429 || reason.includes('ratelimit') || reason.includes('quota') || reason.includes('dailylimit')) {
    return hasKey
      ? 'Google Books is limiting requests for this API key right now. Wait a minute and try again.'
      : 'Google Books is limiting anonymous requests. Put GOOGLE_BOOKS_API_KEY in server/.env.';
  }
  if (reason.includes('keyinvalid') || String(body).includes('API key not valid')) {
    return 'The Google Books API key is not valid. Check GOOGLE_BOOKS_API_KEY in server/.env.';
  }
  if (status === 403) {
    return 'Google Books rejected the request (403). Make sure the Books API is enabled for your key.';
  }
  return `Google Books is not responding (HTTP ${status}). Try again in a moment.`;
}

export function createGoogleClient({
  apiKey = '',
  fetchFn = globalThis.fetch,
  timeoutMs = 15_000,
  cacheTtlMs = 10 * 60_000,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
} = {}) {
  const cache = new Map();
  const keyParam = apiKey ? `&key=${encodeURIComponent(apiKey)}` : '';

  async function request(url) {
    try {
      let res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 429 || res.status === 503) {
        await sleep(800); // often just a short spike: one more try
        res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
      }
      return { status: res.status, body: await res.text() };
    } catch {
      throw new BookServiceError("The server can't reach Google Books. Check its internet connection.");
    }
  }

  /** One request to Google. Returns an array of books (journals removed). */
  async function fetchVolumes(query, { maxResults = 20, startIndex = 0 } = {}) {
    const cacheKey = `${maxResults}|${startIndex}|${query}`;
    const hit = cache.get(cacheKey);
    if (hit && now() - hit.at < cacheTtlMs) return hit.books;

    const url =
      `${BASE}?q=${encodeURIComponent(query)}&printType=books&orderBy=relevance` +
      `&maxResults=${maxResults}&startIndex=${startIndex}${keyParam}`;
    const { status, body } = await request(url);
    if (status !== 200) throw new BookServiceError(googleProblem(status, body, Boolean(apiKey)));

    let data;
    try {
      data = JSON.parse(body);
    } catch {
      throw new BookServiceError('Google Books sent an answer that could not be read.');
    }
    const items = Array.isArray(data.items) ? data.items : [];
    const books = items.filter((i) => i && typeof i === 'object' && i.id && !looksAcademic(i)).map(parseVolume);
    if (books.length > 0) {
      if (cache.size > 500) cache.clear();
      cache.set(cacheKey, { at: now(), books });
    }
    return books;
  }

  /** One book by its Google volume id. Returns null when Google does not know it. */
  async function fetchVolume(id) {
    const url = `${BASE}/${encodeURIComponent(id)}${keyParam ? `?${keyParam.slice(1)}` : ''}`;
    const { status, body } = await request(url);
    if (status === 404) return null;
    if (status !== 200) throw new BookServiceError(googleProblem(status, body, Boolean(apiKey)));
    try {
      return parseVolume(JSON.parse(body));
    } catch {
      throw new BookServiceError('Google Books sent an answer that could not be read.');
    }
  }

  return { fetchVolumes, fetchVolume, hasKey: Boolean(apiKey) };
}
