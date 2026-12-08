// End-to-end check of clubs, discussions, comments, likes, follows, feed and notifications
// against a RUNNING server. Uses two throw-away accounts (A and B) and the books you imported.
//   1. In server/.env keep DEV_EXPOSE_CODES=true and start the server:  npm start
//   2. In another terminal:  npm run smoke:community
const base = process.env.API_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;

let passed = 0;
let failed = 0;

async function call(method, path, body, token) {
  let res;
  try {
    res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    return { status: 0, json: { error: 'no_connection', message: `${err.message} (${err.cause?.code ?? 'no code'})` } };
  }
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
const has = (list, fn) => Array.isArray(list) && list.some(fn);
const RANDOM_UUID = '00000000-0000-4000-8000-000000000000';

const suffix = Date.now().toString(36);
const clubName = `Smoke Club ${suffix}`;

async function signUp(letter) {
  const username = `smoke_${suffix}${letter}`;
  const email = `${username}@example.com`;
  let r = await call('POST', '/api/auth/register', { email, username, password: 'Smoke-test-9x' });
  if (r.status !== 201 || !r.json?.dev_code) {
    throw new Error(`register ${letter} failed (${show(r)}). Is DEV_EXPOSE_CODES=true in server/.env?`);
  }
  r = await call('POST', '/api/auth/verify-email', { email, code: r.json.dev_code });
  if (r.status !== 200) throw new Error(`verify ${letter} failed: ${show(r)}`);
  return { username, email, token: r.json.access_token, id: r.json.profile.id };
}

console.log(`Testing ${base}\n`);

try {
  let r = await call('GET', '/api/health');
  if (!check('server and database are reachable', r.status === 200, show(r))) throw new Error('Server not reachable. Is "npm start" running?');

  const A = await signUp('a');
  const B = await signUp('b');
  console.log(`  accounts: ${A.username} (A) and ${B.username} (B)`);

  r = await call('GET', '/api/books/trending', undefined, A.token);
  if (!Array.isArray(r.json) || r.json.length === 0) throw new Error('No books in the database. Did the Supabase import finish?');
  const book = r.json[0];

  // ------------------------------------------------------------------ clubs
  console.log('\nClubs');
  r = await call('POST', '/api/clubs', { name: 'x' }, A.token);
  check('a one-letter club name is refused', r.status === 400, show(r));
  r = await call('POST', '/api/clubs', { name: `  ${clubName}  `, description: 'Made by the smoke test' }, A.token);
  if (!check('A creates a club', r.status === 201 && r.json?.name === clubName && r.json.member_count === 1 && r.json.related_book_id === null, show(r))) throw new Error('club not created');
  const club = r.json;
  r = await call('POST', '/api/clubs', { name: clubName.toUpperCase() }, B.token);
  check('the same name with other capitals is refused (409)', r.status === 409 && r.json?.error === 'club_name_taken', show(r));
  r = await call('GET', '/api/clubs', undefined, B.token);
  check('the club is in the list of clubs', has(r.json, (c) => c.id === club.id), show(r));
  r = await call('GET', `/api/clubs/${club.id}`, undefined, B.token);
  check('open one club', r.status === 200 && r.json?.id === club.id, show(r));
  r = await call('GET', `/api/clubs/${RANDOM_UUID}`, undefined, B.token);
  check('an unknown club is 404', r.status === 404, show(r));
  r = await call('GET', '/api/clubs/joined', undefined, A.token);
  check('A has joined it (as creator)', Array.isArray(r.json) && r.json.includes(club.id), show(r));
  r = await call('GET', '/api/clubs/joined', undefined, B.token);
  check('B has not joined it yet', Array.isArray(r.json) && !r.json.includes(club.id), show(r));
  r = await call('POST', `/api/clubs/${club.id}/discussions`, { content: 'Hello' }, B.token);
  check('a non-member cannot post (403)', r.status === 403 && r.json?.error === 'not_a_member', show(r));
  r = await call('POST', `/api/clubs/${club.id}/join`, undefined, B.token);
  check('B joins', r.status === 200 && r.json?.member_count === 2, show(r));
  r = await call('POST', `/api/clubs/${club.id}/join`, undefined, B.token);
  check('joining twice changes nothing', r.status === 200 && r.json?.member_count === 2, show(r));

  // ------------------------------------------------------------------ discussions + comments
  console.log('\nDiscussions and comments');
  r = await call('POST', `/api/clubs/${club.id}/discussions`, { content: '   ' }, B.token);
  check('an empty post is refused', r.status === 400, show(r));
  r = await call('POST', `/api/clubs/${club.id}/discussions`, { content: 'What did you think of the ending?' }, B.token);
  if (!check('B posts a discussion', r.status === 201 && !!r.json?.id, show(r))) throw new Error('discussion not created');
  const disc = r.json.id;
  r = await call('GET', `/api/clubs/${club.id}/discussions`, undefined, A.token);
  const listed = Array.isArray(r.json) ? r.json.find((d) => d.id === disc) : null;
  check('A sees it in the club (author B, no replies, no likes)', !!listed && listed.username === B.username && listed.reply_count === 0 && listed.like_count === 0 && listed.liked_by_me === false, show(r));
  r = await call('GET', `/api/discussions?user_id=${B.id}`, undefined, A.token);
  check("B's recent discussions include it", has(r.json, (d) => d.id === disc), show(r));

  r = await call('POST', `/api/discussions/${disc}/comments`, { content: '' }, A.token);
  check('an empty comment is refused', r.status === 400, show(r));
  r = await call('POST', `/api/discussions/${disc}/comments`, { content: 'Loved it!' }, A.token);
  if (!check('A comments', r.status === 201 && !!r.json?.id, show(r))) throw new Error('comment not created');
  const comment = r.json.id;
  r = await call('POST', `/api/discussions/${disc}/comments`, { content: 'Me too', parent_comment_id: comment }, B.token);
  check('B replies to the comment', r.status === 201, show(r));
  r = await call('POST', `/api/discussions/${disc}/comments`, { content: 'Lost', parent_comment_id: RANDOM_UUID }, B.token);
  check('a reply to a comment that does not exist is refused', r.status === 400, show(r));
  r = await call('POST', `/api/discussions/${RANDOM_UUID}/comments`, { content: 'Hi' }, B.token);
  check('commenting on an unknown discussion is 404', r.status === 404, show(r));
  r = await call('GET', `/api/discussions/${disc}/comments`, undefined, A.token);
  check('comments come oldest first, and the reply points to its parent', Array.isArray(r.json) && r.json.length === 2 && r.json[0].id === comment && r.json[1].parent_comment_id === comment && r.json[0].username === A.username, show(r));
  r = await call('GET', `/api/discussions/${disc}`, undefined, A.token);
  check('the discussion now counts 2 replies', r.status === 200 && r.json?.reply_count === 2, show(r));

  // ------------------------------------------------------------------ likes
  console.log('\nLikes');
  r = await call('PUT', '/api/likes', { target_type: 'discussion', target_id: disc, liked: true }, A.token);
  check('A likes the discussion', r.status === 200 && r.json?.count === 1 && r.json?.liked_by_me === true, show(r));
  r = await call('PUT', '/api/likes', { target_type: 'discussion', target_id: disc, liked: true }, A.token);
  check('liking twice still counts 1', r.json?.count === 1, show(r));
  r = await call('GET', `/api/discussions/${disc}`, undefined, B.token);
  check('B sees 1 like, not liked by B', r.json?.like_count === 1 && r.json?.liked_by_me === false, show(r));
  r = await call('PUT', '/api/likes', { target_type: 'discussion', target_id: disc, liked: false }, A.token);
  check('A removes the like', r.json?.count === 0 && r.json?.liked_by_me === false, show(r));
  r = await call('PUT', '/api/likes', { target_type: 'discussion', target_id: RANDOM_UUID, liked: true }, A.token);
  check('liking something that does not exist is 404', r.status === 404, show(r));
  r = await call('PUT', '/api/likes', { target_type: 'photo', target_id: disc, liked: true }, A.token);
  check('an unknown target type is refused', r.status === 400, show(r));

  const bid = encodeURIComponent(book.id);
  r = await call('PUT', `/api/books/${bid}/interaction`, { rating: 5, review: 'Smoke review' }, A.token);
  check('A reviews a book', r.status === 200 && r.json?.rating === 5, show(r));
  r = await call('GET', `/api/books/${bid}/reviews`, undefined, B.token);
  const review = Array.isArray(r.json) ? r.json.find((x) => x.user_id === A.id) : null;
  if (check("B finds A's review", !!review, show(r))) {
    r = await call('PUT', '/api/likes', { target_type: 'review', target_id: review.id, liked: true }, B.token);
    check('B likes the review', r.json?.count === 1 && r.json?.liked_by_me === true, show(r));
    r = await call('GET', `/api/books/${bid}/reviews`, undefined, B.token);
    const again = Array.isArray(r.json) ? r.json.find((x) => x.user_id === A.id) : null;
    check('the review list shows the like', again?.like_count === 1 && again?.liked_by_me === true, show(r));
  }
  r = await call('POST', '/api/quotes', { book_id: book.uuid, text: 'A smoke quote about endings', tags: ['smoke'] }, A.token);
  if (!check('A saves a quote', r.status === 201, show(r))) throw new Error('quote not saved');
  const quote = r.json.id;
  r = await call('PUT', '/api/likes', { target_type: 'quote', target_id: quote, liked: true }, B.token);
  check('B likes the quote', r.json?.count === 1 && r.json?.liked_by_me === true, show(r));

  // ------------------------------------------------------------------ follows + users
  console.log('\nFollows and readers');
  r = await call('PUT', `/api/users/${B.id}/follow`, undefined, B.token);
  check('following yourself is refused', r.status === 400, show(r));
  r = await call('PUT', `/api/users/${RANDOM_UUID}/follow`, undefined, B.token);
  check('following an unknown reader is 404', r.status === 404, show(r));
  r = await call('PUT', `/api/users/${A.id}/follow`, undefined, B.token);
  check('B follows A', r.status === 200, show(r));
  r = await call('PUT', `/api/users/${A.id}/follow`, undefined, B.token);
  check('following twice is fine', r.status === 200, show(r));
  r = await call('GET', `/api/users/${A.id}/follow-status`, undefined, B.token);
  check('B follows A, A does not follow B', r.json?.following === true && r.json?.follows_me === false, show(r));
  r = await call('GET', `/api/users/${B.id}/follow-status`, undefined, A.token);
  check('seen from A: B follows me', r.json?.following === false && r.json?.follows_me === true, show(r));
  r = await call('GET', `/api/users/${A.id}/stats`, undefined, B.token);
  check("A's numbers: 1 follower, 0 following, 1 club, 1 rating, 1 quote", r.json?.followers === 1 && r.json?.following === 0 && r.json?.clubs_joined === 1 && r.json?.books_rated === 1 && r.json?.quotes_saved === 1, show(r));
  r = await call('GET', `/api/users/${A.id}/followers`, undefined, B.token);
  check("A's followers include B", has(r.json, (u) => u.id === B.id && u.username === B.username), show(r));
  r = await call('GET', `/api/users/${B.id}/following`, undefined, A.token);
  check("B's following include A", has(r.json, (u) => u.id === A.id), show(r));
  r = await call('GET', `/api/users/search?q=${encodeURIComponent(A.username)}`, undefined, B.token);
  check('B finds A by username', has(r.json, (u) => u.id === A.id), show(r));
  check('the search leaves out the searcher', !has(r.json, (u) => u.id === B.id));
  r = await call('GET', '/api/users/search?q=a', undefined, B.token);
  check('a one-letter search gives nothing', Array.isArray(r.json) && r.json.length === 0, show(r));

  // ------------------------------------------------------------------ feed
  console.log('\nFeed');
  r = await call('POST', '/api/feed/share-quote', { quote_id: quote, preview: 'A smoke quote about endings' }, B.token);
  check("B cannot share A's quote (404)", r.status === 404, show(r));
  r = await call('POST', '/api/feed/share-quote', { quote_id: quote, preview: 'A smoke quote about endings' }, A.token);
  check('A shares the quote', r.status === 201 && r.json?.created === true, show(r));
  r = await call('POST', '/api/feed/share-quote', { quote_id: quote, preview: 'again' }, A.token);
  check('sharing it again does nothing', r.status === 200 && r.json?.created === false, show(r));
  r = await call('POST', '/api/feed', { activity_type: 'post_review', original_content_id: review?.id ?? RANDOM_UUID, preview: 'Smoke review' }, A.token);
  check('A announces the review', r.status === 201 && r.json?.created === true, show(r));
  r = await call('POST', '/api/feed', { activity_type: 'share_quote', original_content_id: quote }, A.token);
  check('other activity types cannot be posted this way', r.status === 400, show(r));
  r = await call('POST', '/api/feed/repost', { type: 'quote', original_id: quote, preview: 'A smoke quote about endings' }, B.token);
  check("B reposts A's quote", r.status === 201 && r.json?.created === true, show(r));
  r = await call('POST', '/api/feed/repost', { type: 'quote', original_id: quote }, B.token);
  check('reposting twice does nothing', r.json?.created === false, show(r));
  r = await call('POST', '/api/feed/repost', { type: 'quote', original_id: RANDOM_UUID }, B.token);
  check('reposting something that does not exist is 404', r.status === 404, show(r));
  r = await call('POST', '/api/feed/repost', { type: 'photo', original_id: quote }, B.token);
  check('a bad repost type is refused', r.status === 400, show(r));

  r = await call('GET', '/api/feed?limit=50', undefined, B.token);
  const feedB = Array.isArray(r.json) ? r.json : [];
  check("B's feed has A's shared quote", has(feedB, (i) => i.activity_type === 'share_quote' && i.username === A.username && i.book_title === book.title), show(r));
  check("B's feed has the club discussion, with its data", has(feedB, (i) => i.id === `discussion-${disc}` && i.activity_type === 'post_discussion' && i.group_name === clubName && i.discussion?.id === disc));
  check("B's feed has B's own repost naming the original author", has(feedB, (i) => i.activity_type === 'repost_quote' && i.username === B.username && i.original_author === A.username));
  r = await call('GET', '/api/feed?limit=50', undefined, A.token);
  check("A's feed has B's repost too (same club)", has(r.json, (i) => i.activity_type === 'repost_quote' && i.username === B.username), show(r));

  r = await call('GET', '/api/feed?limit=1', undefined, B.token);
  const first = Array.isArray(r.json) ? r.json[0] : null;
  if (check('limit=1 gives one item', Array.isArray(r.json) && r.json.length === 1, show(r))) {
    r = await call('GET', `/api/feed?limit=50&before=${encodeURIComponent(first.created_at)}`, undefined, B.token);
    check('"before" loads older items without repeating the first', Array.isArray(r.json) && r.json.length > 0 && !r.json.some((i) => i.id === first.id), show(r));
  }
  r = await call('GET', '/api/feed?before=not-a-date', undefined, B.token);
  check('a bad "before" is refused', r.status === 400, show(r));

  // ------------------------------------------------------------------ club of a book
  console.log('\nClub of a book');
  r = await call('POST', '/api/clubs/by-book', { book_id: RANDOM_UUID }, A.token);
  check('a club for an unknown book is 404', r.status === 404, show(r));
  r = await call('POST', '/api/clubs/by-book', { book_id: book.uuid }, A.token);
  const bookClub = r.json;
  check('A opens the club of a book', (r.status === 200 || r.status === 201) && bookClub?.related_book_id === book.uuid && /Club$/.test(bookClub?.name ?? ''), show(r));
  r = await call('POST', '/api/clubs/by-book', { book_id: book.uuid }, B.token);
  check('B gets the same club (no duplicate)', r.status === 200 && r.json?.id === bookClub?.id, show(r));
  r = await call('GET', `/api/clubs/by-book/${book.uuid}`, undefined, B.token);
  check('look up a book club by the book', r.status === 200 && r.json?.id === bookClub?.id, show(r));

  // ------------------------------------------------------------------ leave
  console.log('\nLeaving and unfollowing');
  r = await call('DELETE', `/api/clubs/${club.id}/join`, undefined, B.token);
  check('B leaves the club', r.status === 200, show(r));
  r = await call('GET', `/api/clubs/${club.id}`, undefined, A.token);
  check('the club is back to 1 member', r.json?.member_count === 1, show(r));
  r = await call('POST', `/api/clubs/${club.id}/discussions`, { content: 'Still here?' }, B.token);
  check('B can no longer post there', r.status === 403, show(r));
  r = await call('DELETE', `/api/users/${A.id}/follow`, undefined, B.token);
  check('B unfollows A', r.status === 200, show(r));
  r = await call('GET', `/api/users/${A.id}/follow-status`, undefined, B.token);
  check('the follow is gone', r.json?.following === false, show(r));

  // ------------------------------------------------------------------ notifications
  console.log('\nNotifications');
  r = await call('GET', '/api/notifications?limit=50', undefined, A.token);
  const notes = Array.isArray(r.json) ? r.json : [];
  check('A was told that B joined the club', has(notes, (n) => n.type === 'communityJoin' && n.target_id === club.id && n.content.includes(B.username)), show(r));
  check('A was told that B posted in the club', has(notes, (n) => n.type === 'clubActivity' && n.target_id === disc));
  check('A was told about the reply to the comment', has(notes, (n) => n.type === 'reply' && n.content.includes('replied to your comment')));
  check('A was told about the new follower (once)', notes.filter((n) => n.type === 'newFollower' && n.target_id === B.id).length === 1);
  r = await call('GET', '/api/notifications?limit=50', undefined, B.token);
  check('B was told about the comment on the post', has(r.json, (n) => n.type === 'reply' && n.content.includes('replied to your post') && n.target_id === disc), show(r));

  r = await call('GET', '/api/notifications/unread-count', undefined, A.token);
  check('A has unread notifications', r.status === 200 && r.json?.count >= 4, show(r));
  r = await call('GET', '/api/notifications?limit=1', undefined, A.token);
  const firstNote = Array.isArray(r.json) ? r.json[0] : null;
  if (check('limit=1 gives one notification', Array.isArray(r.json) && r.json.length === 1, show(r))) {
    r = await call('GET', `/api/notifications?limit=50&before=${encodeURIComponent(firstNote.created_at)}`, undefined, A.token);
    check('"before" loads older notifications', Array.isArray(r.json) && r.json.length > 0 && !r.json.some((n) => n.id === firstNote.id), show(r));
    r = await call('POST', `/api/notifications/${firstNote.id}/read`, undefined, B.token);
    check("B cannot mark A's notification (404)", r.status === 404, show(r));
    r = await call('POST', `/api/notifications/${firstNote.id}/read`, undefined, A.token);
    check('A marks one as read', r.status === 200, show(r));
    r = await call('GET', '/api/notifications?limit=1', undefined, A.token);
    check('it is now read', r.json?.[0]?.id === firstNote.id && r.json[0].is_read === true, show(r));
  }
  r = await call('POST', '/api/notifications/read-all', undefined, A.token);
  check('A marks all as read', r.status === 200, show(r));
  r = await call('GET', '/api/notifications/unread-count', undefined, A.token);
  check('unread count is 0', r.json?.count === 0, show(r));
} catch (err) {
  failed += 1;
  console.log(`\n  STOPPED: ${err.message}`);
}

console.log(`\n${passed} passed, ${failed} failed.`);
console.log('Clean up the test accounts and their clubs in pgAdmin (Query Tool on the intertwined database), in this order:');
console.log("  delete from groups where created_by in (select id from users where email like 'smoke%@example.com');");
console.log("  delete from users where email like 'smoke%@example.com';");
process.exit(failed === 0 ? 0 : 1);
