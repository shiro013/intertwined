// Database rows -> the JSON the app receives. Pure functions.
import { normalizeCoverUrl } from '../books/google.js';

export const clubJson = (r) => ({
  id: r.id,
  name: r.name || 'Untitled club',
  description: r.description ?? '',
  cover_url: normalizeCoverUrl(r.cover_url),
  member_count: Number(r.member_count) || 0,
  related_book_id: r.book_id ?? null, // uuid of the book (null = topic club)
});

export const discussionJson = (r) => ({
  id: r.id,
  group_id: r.group_id,
  group_name: r.group_name ?? null,
  user_id: r.user_id,
  username: r.username ?? 'Unknown',
  avatar_url: r.avatar_url ?? null,
  content: r.content ?? '',
  created_at: r.created_at,
  reply_count: Number(r.reply_count) || 0,
  like_count: Number(r.like_count) || 0,
  liked_by_me: Boolean(r.liked_by_me),
});

export const commentJson = (r) => ({
  id: r.id,
  discussion_id: r.discussion_id,
  user_id: r.user_id,
  username: r.username ?? 'Unknown',
  avatar_url: r.avatar_url ?? null,
  content: r.content ?? '',
  parent_comment_id: r.parent_comment_id ?? null,
  created_at: r.created_at,
});

export const userSummaryJson = (r) => ({
  id: r.id,
  username: r.username ?? 'Unknown',
  full_name: r.full_name ?? null,
  avatar_url: r.avatar_url ?? null,
  bio: r.bio ?? null,
});

export const notificationJson = (r) => ({
  id: r.id,
  user_id: r.user_id,
  type: r.type,
  content: r.content ?? '',
  target_id: r.reference_id ?? null,
  created_at: r.created_at,
  is_read: Boolean(r.is_read),
});

/** A row of feed_activities (+ joined names) -> one feed item. */
export const activityJson = (r) => ({
  id: r.id,
  user_id: r.user_id,
  username: r.username ?? 'Unknown',
  avatar_url: r.avatar_url ?? null,
  activity_type: r.activity_type,
  book_id: r.book_id ?? null,
  book_external_id: r.book_external_id ?? null,
  book_title: r.book_title ?? null,
  book_cover_url: r.book_cover_url ?? null,
  original_content_id: r.original_content_id ?? null,
  content_preview: r.content_preview ?? null,
  original_author: r.original_author ?? null, // only for reposts
  group_name: null,
  discussion: null,
  created_at: r.created_at,
});

/** A club discussion shown inside the feed. Its id gets a prefix so it cannot clash with feed_activities ids. */
export const discussionFeedItem = (d) => ({
  id: `discussion-${d.id}`,
  user_id: d.user_id,
  username: d.username,
  avatar_url: d.avatar_url,
  activity_type: 'post_discussion',
  book_id: null,
  book_external_id: null,
  book_title: null,
  book_cover_url: null,
  original_content_id: null,
  content_preview: d.content,
  original_author: null,
  group_name: d.group_name,
  discussion: d,
  created_at: d.created_at,
});

/** Newest first, at most `limit` items. All timestamps have the same text format, so text order = time order. */
export function mergeFeed(activities, discussionItems, limit) {
  return [...activities, ...discussionItems]
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
    .slice(0, limit);
}
