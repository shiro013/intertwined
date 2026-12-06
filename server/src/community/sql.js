// SQL pieces used by several community routes. Only text, no database access here.

/**
 * A timestamp as ISO text WITH microseconds ("2026-12-02T12:00:00.123456Z").
 * JavaScript dates only keep milliseconds, which would make "load older items" repeat the last item.
 */
export const iso = (column) => `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export const CLUB_SELECT = `
  select g.id, g.name, g.description, g.book_id, b.cover_url,
         (select count(*)::int from group_members gm where gm.group_id = g.id) as member_count
    from groups g
    left join books b on b.id = g.book_id`;

/** `meParam` = the number of the $-parameter that holds the signed-in user's id (for liked_by_me). */
export const discussionSelect = (meParam) => `
  select d.id, d.group_id, g.name as group_name, d.user_id, p.username, p.avatar_url, d.content,
         ${iso('d.created_at')} as created_at,
         (select count(*)::int from comments c where c.discussion_id = d.id) as reply_count,
         (select count(*)::int from likes l where l.discussion_id = d.id) as like_count,
         exists (select 1 from likes l where l.discussion_id = d.id and l.user_id = $${meParam}) as liked_by_me
    from discussions d
    join groups g on g.id = d.group_id
    join profiles p on p.id = d.user_id`;
