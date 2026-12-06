import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BookServiceError,
  buildSearchQuery,
  createGoogleClient,
  googleProblem,
  looksAcademic,
  normalizeCoverUrl,
  parseVolume,
} from '../src/books/google.js';
import { genreQuery, interleave, recommendationQueries } from '../src/books/queries.js';

const volume = (id, info = {}) => ({ id, volumeInfo: { title: `Book ${id}`, ...info } });
const reply = (status, body) => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

test('normalizeCoverUrl forces https and removes the page-fold effect', () => {
  assert.equal(normalizeCoverUrl('http://x.com/a.jpg?id=1&edge=curl'), 'https://x.com/a.jpg?id=1');
  assert.equal(normalizeCoverUrl(null), '');
  assert.equal(normalizeCoverUrl('   '), '');
});

test('parseVolume fills the same fields as the Flutter BookModel', () => {
  const b = parseVolume(
    volume('abc', {
      authors: ['A', 'B'],
      categories: ['Fiction', 'Other'],
      imageLinks: { thumbnail: 'http://img/1.jpg' },
      industryIdentifiers: [{ identifier: '9780000000002' }],
      averageRating: 4.5,
      ratingsCount: 12,
      description: 'Nice',
    }),
  );
  assert.deepEqual(b, {
    id: 'abc',
    title: 'Book abc',
    author: 'A, B',
    coverUrl: 'https://img/1.jpg',
    category: 'Fiction',
    rating: 4.5,
    description: 'Nice',
    isbn: '9780000000002',
    averageRating: 4.5,
    totalReviews: 12,
  });
});

test('parseVolume uses defaults for missing data', () => {
  const b = parseVolume({ id: 'x', volumeInfo: {} });
  assert.equal(b.title, 'Unknown Title');
  assert.equal(b.author, 'Unknown Author');
  assert.equal(b.category, 'Unknown');
  assert.equal(b.description, 'No description available.');
  assert.equal(b.totalReviews, 0);
});

test('looksAcademic drops journals but keeps normal books that mention "journal"', () => {
  assert.equal(looksAcademic(volume('1', { title: 'Journal of Physics' })), true);
  assert.equal(looksAcademic(volume('2', { title: 'Proceedings of the 5th Congress' })), true);
  assert.equal(looksAcademic(volume('3', { categories: ['Periodicals'] })), true);
  assert.equal(looksAcademic(volume('4', { title: 'The Bullet Journal Method', description: 'journal' })), false);
});

test('buildSearchQuery turns an ISBN into an exact search', () => {
  assert.equal(buildSearchQuery(' 978-0-306-40615-7 '), 'isbn:9780306406157');
  assert.equal(buildSearchQuery('0 8044 2957 x'), 'isbn:080442957X');
  assert.equal(buildSearchQuery('harry potter'), 'harry potter');
});

test('googleProblem explains quota, key and permission problems', () => {
  assert.match(googleProblem(429, '', false), /GOOGLE_BOOKS_API_KEY/);
  assert.match(googleProblem(429, '', true), /limiting requests/);
  assert.match(googleProblem(400, '{"error":{"errors":[{"reason":"keyInvalid"}]}}', true), /not valid/);
  assert.match(googleProblem(403, '{}', true), /403/);
  assert.match(googleProblem(500, '', true), /HTTP 500/);
});

test('recommendationQueries: genres and authors take turns, at most 4', () => {
  const q = recommendationQueries(['Fantasy', 'Business', 'Mystery'], ['Tolkien', 'Orwell']);
  assert.deepEqual(q, ['subject:"Fantasy"', 'inauthor:"Tolkien"', 'subject:"Business & Economics"', 'inauthor:"Orwell"']);
  assert.deepEqual(recommendationQueries([], []), []);
  assert.equal(genreQuery('Non-Fiction'), 'nonfiction bestseller');
});

test('interleave alternates between lists and skips duplicates', () => {
  const a = [{ id: '1' }, { id: '2' }, { id: '3' }];
  const b = [{ id: '1' }, { id: '4' }];
  assert.deepEqual(interleave([a, b]).map((x) => x.id), ['1', '2', '4', '3']);
  assert.equal(interleave([a, b], 2).length, 2);
});

test('client: parses results, removes journals, and caches the answer', async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return reply(200, { items: [volume('1'), volume('2', { title: 'Journal of X' })] });
  };
  const client = createGoogleClient({ apiKey: 'k', fetchFn });
  const first = await client.fetchVolumes('dune');
  const second = await client.fetchVolumes('dune');
  assert.deepEqual(first.map((b) => b.id), ['1']);
  assert.equal(second, first);
  assert.equal(calls, 1);
});

test('client: puts the API key in the request, and leaves it out when there is none', async () => {
  const urls = [];
  const fetchFn = async (url) => (urls.push(url), reply(200, { items: [] }));
  await createGoogleClient({ apiKey: 'SECRET1', fetchFn }).fetchVolumes('a');
  await createGoogleClient({ fetchFn }).fetchVolumes('b');
  assert.match(urls[0], /&key=SECRET1/);
  assert.doesNotMatch(urls[1], /key=/);
});

test('client: retries once after 429, then gives a readable error', async () => {
  let calls = 0;
  const fetchFn = async () => (calls += 1, reply(429, '{}'));
  const client = createGoogleClient({ fetchFn, sleep: async () => {} });
  await assert.rejects(client.fetchVolumes('x'), (err) => err instanceof BookServiceError && /limiting/.test(err.message));
  assert.equal(calls, 2);
});

test('client: a network failure becomes a BookServiceError', async () => {
  const client = createGoogleClient({ fetchFn: async () => { throw new Error('offline'); } });
  await assert.rejects(client.fetchVolumes('x'), BookServiceError);
});

test('client: fetchVolume returns null for 404 and a book for 200', async () => {
  assert.equal(await createGoogleClient({ fetchFn: async () => reply(404, '{}') }).fetchVolume('nope'), null);
  const book = await createGoogleClient({ fetchFn: async () => reply(200, volume('ok')) }).fetchVolume('ok');
  assert.equal(book.id, 'ok');
});
