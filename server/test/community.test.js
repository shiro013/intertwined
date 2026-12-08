import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanClubName, cleanText, escapeLike, parseBefore, parseLimit } from '../src/community/rules.js';
import {
  activityJson,
  clubJson,
  commentJson,
  discussionFeedItem,
  discussionJson,
  mergeFeed,
  notificationJson,
  userSummaryJson,
} from '../src/community/shape.js';
import { CLUB_SELECT, discussionSelect, iso } from '../src/community/sql.js';

test('cleanText trims and enforces the length limits', () => {
  assert.equal(cleanText('  hello  '), 'hello');
  assert.equal(cleanText('   '), null);
  assert.equal(cleanText(42), null);
  assert.equal(cleanText('a'.repeat(6), { max: 5 }), null);
  assert.equal(cleanText('', { min: 0, max: 5 }), '');
});

test('cleanClubName squeezes spaces and wants 2 to 80 characters', () => {
  assert.equal(cleanClubName('  Sci   Fi   Fans '), 'Sci Fi Fans');
  assert.equal(cleanClubName('a'), null);
  assert.equal(cleanClubName('x'.repeat(81)), null);
  assert.equal(cleanClubName(undefined), null);
});

test('parseLimit uses the default and the maximum', () => {
  assert.equal(parseLimit(undefined), 20);
  assert.equal(parseLimit('abc'), 20);
  assert.equal(parseLimit('0'), 20);
  assert.equal(parseLimit('5'), 5);
  assert.equal(parseLimit('999'), 50);
});

test('parseBefore keeps the microseconds, and refuses nonsense', () => {
  assert.equal(parseBefore(undefined), null);
  assert.equal(parseBefore(''), null);
  assert.equal(parseBefore('2026-12-02T12:00:00.123456Z'), '2026-12-02T12:00:00.123456Z');
  assert.equal(parseBefore('yesterday-ish'), false);
  assert.equal(parseBefore('2026-12-02T12:00:00Z'.padEnd(60, '0')), false);
});

test('escapeLike turns % _ and backslash into ordinary letters', () => {
  assert.equal(escapeLike('100%_a\\b'), '100\\%\\_a\\\\b');
  assert.equal(escapeLike('john_doe'), 'john\\_doe');
});

test('sql helpers build what the routes expect', () => {
  assert.match(iso('d.created_at'), /to_char\(d\.created_at at time zone 'UTC'/);
  assert.match(iso('x'), /\.US/);
  assert.match(discussionSelect(2), /l\.user_id = \$2\)/);
  assert.match(discussionSelect(1), /l\.user_id = \$1\)/);
  assert.match(CLUB_SELECT, /member_count/);
});

test('clubJson: defaults, https cover and member count', () => {
  const club = clubJson({ id: 'g1', name: '', description: null, book_id: 'b1', cover_url: 'http://c/x.jpg&edge=curl', member_count: '3' });
  assert.deepEqual(club, {
    id: 'g1',
    name: 'Untitled club',
    description: '',
    cover_url: 'https://c/x.jpg',
    member_count: 3,
    related_book_id: 'b1',
  });
  assert.equal(clubJson({ id: 'g2', name: 'Topic' }).related_book_id, null);
});

test('discussionJson, commentJson, notificationJson and userSummaryJson fill in defaults', () => {
  const d = discussionJson({ id: 'd', group_id: 'g', user_id: 'u', content: 'hi', created_at: 't', reply_count: 2, like_count: '1', liked_by_me: 1 });
  assert.equal(d.username, 'Unknown');
  assert.equal(d.reply_count, 2);
  assert.equal(d.like_count, 1);
  assert.equal(d.liked_by_me, true);
  assert.equal(commentJson({ id: 'c', discussion_id: 'd', user_id: 'u', content: 'x', created_at: 't' }).parent_comment_id, null);
  const n = notificationJson({ id: 'n', user_id: 'u', type: 'newFollower', reference_id: 'r', content: 'Bob started following you', created_at: 't', is_read: false });
  assert.deepEqual([n.type, n.target_id, n.is_read], ['newFollower', 'r', false]);
  assert.equal(userSummaryJson({ id: 'u', username: 'bob' }).full_name, null);
});

test('feed items: activities and discussions have the same fields', () => {
  const a = activityJson({ id: 'a1', user_id: 'u', username: 'bob', activity_type: 'repost_quote', created_at: '2026-01-01T00:00:00.000002Z', original_author: 'amy' });
  const disc = discussionJson({ id: 'd1', group_id: 'g', group_name: 'Club', user_id: 'u', username: 'bob', content: 'hello', created_at: '2026-01-01T00:00:00.000003Z' });
  const di = discussionFeedItem(disc);
  assert.deepEqual(Object.keys(a).sort(), Object.keys(di).sort());
  assert.equal(di.id, 'discussion-d1');
  assert.equal(di.activity_type, 'post_discussion');
  assert.equal(di.group_name, 'Club');
  assert.equal(di.discussion.id, 'd1');
  assert.equal(a.original_author, 'amy');
});

test('mergeFeed sorts newest first (down to the microsecond) and cuts at the limit', () => {
  const items = [
    { id: 'old', created_at: '2026-01-01T00:00:00.000001Z' },
    { id: 'new', created_at: '2026-01-01T00:00:00.000009Z' },
  ];
  const more = [{ id: 'mid', created_at: '2026-01-01T00:00:00.000005Z' }];
  assert.deepEqual(mergeFeed(items, more, 10).map((x) => x.id), ['new', 'mid', 'old']);
  assert.deepEqual(mergeFeed(items, more, 2).map((x) => x.id), ['new', 'mid']);
});
