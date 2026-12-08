// End-to-end check of books, library, reviews and quotes against a RUNNING server.
//   1. In server/.env set DEV_EXPOSE_CODES=true, then start the server: npm run dev
//   2. In another terminal:  npm run smoke:books
// It creates a throw-away account (smoke_...) and uses the books you imported from Supabase.
const base = process.env.API_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;

let passed = 0;
let failed = 0;

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, json };
}

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `   -> ${detail}` : ''}`);
  }
  return condition;
}
const show = (r) => `HTTP ${r.status} ${JSON.stringify(r.json)?.slice(0, 300)}`;

const suffix = Date.now().toString(36);
const username = `smoke_${suffix}`;
const email = `smoke_${suffix}@example.com`;
const password = 'Smoke-test-9x';

console.log(`Testing ${base} with account ${username} <${email}>\n`);

try {
  let r = await call('GET', '/api/health');
  if (!check('server and database are reachable', r.status === 200 && r.json?.status === 'ok', show(r))) {
    throw new Error('Server not reachable. Is "npm run dev" running?');
  }

  console.log('\nAccount');
  r = await call('POST', '/api/auth/register', { email, username, password });
  if (!check('register succeeds', r.status === 201, show(r))) throw new Error('register failed');
  if (!r.json.dev_code) throw new Error('No dev_code. Set DEV_EXPOSE_CODES=true in server/.env and restart the server.');
  r = await call('POST', '/api/auth/verify-email', { email, code: r.json.dev_code });
  if (!check('verify and sign in', r.status === 200 && !!r.json?.access_token, show(r))) throw new Error('verify failed');
  const token = r.json.access_token;
  const myId = r.json.profile.id;

  console.log('\nProtection');
  r = await call('GET', '/api/books/trending');
  check('books need a login', r.status === 401, show(r));

  console.log('\nBooks');
  r = await call('GET', '/api/books/trending', undefined, token);
  if (!check('trending returns books from your database', r.status === 200 && Array.isArray(r.json) && r.json.length > 0, show(r))) {
    throw new Error('No books in the database. Did the Supabase import finish?');
  }
  const book = r.json[0];
  check('a book has the fields the app needs', !!book.id && !!book.uuid && !!book.title && 'coverUrl' in book, show(r));

  r = await call('GET', `/api/books/${encodeURIComponent(book.id)}`, undefined, token);
  check('open one book by its Google id', r.status === 200 && r.json?.title === book.title, show(r));
  r = await call('GET', `/api/books/${book.uuid}`, undefined, token);
  check('open one book by its uuid', r.status === 200 && r.json?.id === book.id, show(r));

  r = await call('GET', '/api/books/search?q=', undefined, token);
  check('an empty search is refused', r.status === 400, show(r));

  r = await call('GET', '/api/books/search?q=dune', undefined, token);
  if (r.status === 200) check('Google search returns books (with uuid)', Array.isArray(r.json) && r.json.length > 0 && !!r.json[0].uuid, show(r));
  else if (r.json?.error === 'book_service_error') console.log(`  INFO  Google Books problem (not a server bug): ${r.json.message}`);
  else check('Google search answers', false, show(r));

  r = await call('GET', '/api/books/recommended', undefined, token);
  check('recommendations answer (list, or a Google problem with partial books)', r.status === 200 || r.json?.error === 'book_service_error', show(r));

  console.log('\nReading status, rating, review, bookmark');
  const id = encodeURIComponent(book.id);
  r = await call('GET', `/api/books/${id}/interaction`, undefined, token);
  check('a new reader has no status, rating or bookmark', r.status === 200 && r.json.status === null && r.json.rating === 0 && r.json.is_bookmarked === false, show(r));

  r = await call('PUT', `/api/books/${id}/interaction`, { status: 'Reading' }, token);
  check('set the status to Reading', r.status === 200 && r.json.status === 'Reading', show(r));
  r = await call('PUT', `/api/books/${id}/interaction`, { status: 'Dreaming' }, token);
  check('an unknown status is refused', r.status === 400, show(r));
  r = await call('PUT', `/api/books/${id}/interaction`, { review: 'Text without stars' }, token);
  check('a review without a rating is refused', r.status === 400 && r.json?.error === 'rating_required', show(r));
  r = await call('PUT', `/api/books/${id}/interaction`, { rating: 6 }, token);
  check('rating 6 is refused', r.status === 400, show(r));
  r = await call('PUT', `/api/books/${id}/interaction`, { rating: 4, review: 'A smoke-test review' }, token);
  check('rating + review are saved', r.status === 200 && r.json.rating === 4 && r.json.review === 'A smoke-test review', show(r));
  r = await call('PUT', `/api/books/${id}/interaction`, { rating: 5 }, token);
  check('changing only the rating keeps the review', r.status === 200 && r.json.rating === 5 && r.json.review === 'A smoke-test review', show(r));
  r = await call('PUT', `/api/books/${id}/interaction`, { is_bookmarked: true }, token);
  check('bookmark the book', r.status === 200 && r.json.is_bookmarked === true && r.json.status === 'Reading', show(r));

  console.log('\nLibrary and reviews');
  r = await call('GET', '/api/library', undefined, token);
  const item = Array.isArray(r.json) ? r.json.find((i) => i.book?.id === book.id) : null;
  check('the book is in the library with status, bookmark and my rating', !!item && item.status === 'Reading' && item.is_bookmarked === true && item.book.rating === 5, show(r));
  r = await call('GET', `/api/books/${id}/reviews`, undefined, token);
  const mine = Array.isArray(r.json) ? r.json.find((x) => x.user_id === myId) : null;
  check('my review is listed with my username', !!mine && mine.username === username && mine.rating === 5 && mine.like_count === 0 && mine.liked_by_me === false, show(r));

  console.log('\nQuotes');
  r = await call('POST', '/api/quotes', { book_id: book.uuid, text: '   ' }, token);
  check('an empty quote is refused', r.status === 400, show(r));
  r = await call('POST', '/api/quotes', { book_id: book.uuid, text: 'A smoke-test quote', page_number: 12, tags: ['smoketag', 'Test'] }, token);
  if (!check('save a quote', r.status === 201 && !!r.json?.id, show(r))) throw new Error('quote not saved');
  const quoteId = r.json.id;
  r = await call('GET', `/api/quotes?user_id=${myId}`, undefined, token);
  check('my quotes include it, with the book title', Array.isArray(r.json) && r.json.some((q) => q.id === quoteId && q.book_title === book.title && q.page_number === 12), show(r));
  r = await call('GET', `/api/quotes?book_id=${book.uuid}`, undefined, token);
  check('the book\'s quotes include it', Array.isArray(r.json) && r.json.some((q) => q.id === quoteId), show(r));
  r = await call('GET', '/api/quotes/search?q=smoke-test', undefined, token);
  check('search finds it by words', Array.isArray(r.json) && r.json.some((q) => q.id === quoteId), show(r));
  r = await call('GET', '/api/quotes/search?q=SMOKETAG', undefined, token);
  check('search finds it by tag (any capitals)', Array.isArray(r.json) && r.json.some((q) => q.id === quoteId), show(r));
  r = await call('GET', '/api/quotes', undefined, token);
  check('listing without user_id or book_id is refused', r.status === 400, show(r));
  r = await call('DELETE', `/api/quotes/${quoteId}`, undefined, token);
  check('delete my quote', r.status === 200, show(r));
  r = await call('DELETE', `/api/quotes/${quoteId}`, undefined, token);
  check('deleting it again says not found', r.status === 404, show(r));

  console.log('\nRemove from library');
  r = await call('DELETE', `/api/books/${id}/library`, undefined, token);
  check('remove the reading status', r.status === 200, show(r));
  r = await call('GET', `/api/books/${id}/interaction`, undefined, token);
  check('status is gone, bookmark and rating stay', r.json?.status === null && r.json?.is_bookmarked === true && r.json?.rating === 5, show(r));
  r = await call('PUT', `/api/books/${id}/interaction`, { is_bookmarked: false }, token);
  check('remove the bookmark', r.status === 200 && r.json.is_bookmarked === false, show(r));
  r = await call('GET', '/api/library', undefined, token);
  check('the book left the library', Array.isArray(r.json) && !r.json.some((i) => i.book?.id === book.id), show(r));
} catch (err) {
  failed += 1;
  console.log(`\n  STOPPED: ${err.message}`);
}

console.log(`\n${passed} passed, ${failed} failed.`);
console.log(`Clean up the test account in psql/pgAdmin with:  delete from users where email = '${email}';`);
process.exit(failed === 0 ? 0 : 1);
