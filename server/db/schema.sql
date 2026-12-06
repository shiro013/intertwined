-- Intertwined database schema (plain PostgreSQL 13+, no Supabase).
--
-- Apply with:  npm run db:init      (safe to run again: everything is "if not exists")
--
-- What changed compared with the old Supabase database
--   * auth.users (Supabase) is replaced by our own table `users` + `email_codes` + `refresh_tokens`.
--   * There is no Row Level Security: the API server checks who may do what.
--   * Notification triggers and the account-deletion function now live here as normal SQL.
--   * Foreign keys use ON DELETE CASCADE where the child row is meaningless without its parent,
--     so deleting a user / discussion / review / quote cleans up after itself.

-- =====================================================================  accounts
create table if not exists users (
  id                uuid primary key default gen_random_uuid(),
  email             text not null,
  password_hash     text not null,                 -- bcrypt hash, never the password
  email_verified_at timestamptz,                   -- null = the e-mail code was never entered
  last_sign_in_at   timestamptz,
  totp_secret       text,                          -- authenticator secret (base32), set while enrolling
  totp_enabled_at   timestamptz,                   -- not null = two-factor authentication is ON
  created_at        timestamptz not null default now(),
  constraint users_email_format check (email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$')
);
create unique index if not exists users_email_lower_uniq on users (lower(email));

create table if not exists profiles (
  id                   uuid primary key references users (id) on delete cascade,
  username             text not null,
  full_name            text,
  bio                  text,
  avatar_url           text,
  favorite_genres      text[] not null default '{}',
  favorite_authors     text[] not null default '{}',
  onboarding_completed boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint profiles_username_format check (username ~ '^[A-Za-z0-9_.]{3,20}$')
);
create unique index if not exists profiles_username_lower_uniq on profiles (lower(username));

-- One-time codes sent by e-mail (sign-up verification, forgotten password).
-- Only a hash of the code is stored.
create table if not exists email_codes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users (id) on delete cascade,
  purpose    text not null check (purpose in ('signup', 'reset_password')),
  code_hash  text not null,
  expires_at timestamptz not null,
  attempts   integer not null default 0,           -- wrong guesses so far
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists email_codes_lookup_idx on email_codes (user_id, purpose, created_at desc);

-- Long-lived login sessions. The app keeps the random token, we keep only its SHA-256 hash.
create table if not exists refresh_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users (id) on delete cascade,
  token_hash   text not null,
  mfa_verified boolean not null default false,     -- this session passed the authenticator code
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);
create unique index if not exists refresh_tokens_hash_uniq on refresh_tokens (token_hash);
create index if not exists refresh_tokens_user_idx on refresh_tokens (user_id);

-- Two-factor recovery codes (10 per setup, hashed) and the brute-force counter.
create table if not exists mfa_recovery_codes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users (id) on delete cascade,
  code_hash  text not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists mfa_recovery_codes_user_idx on mfa_recovery_codes (user_id);

create table if not exists mfa_recovery_attempts (
  user_id      uuid primary key references users (id) on delete cascade,
  failed_count integer not null default 0,
  locked_until timestamptz
);

-- =====================================================================  books
create table if not exists books (
  id             uuid primary key default gen_random_uuid(),
  external_id    text not null unique,             -- Google Books volume id
  title          text not null,
  author         text not null,
  cover_url      text,
  genre          text,
  synopsis       text,
  page_count     integer,
  published_date date,
  created_at     timestamptz not null default now()
);

create table if not exists reviews (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references profiles (id) on delete cascade,
  book_id     uuid not null references books (id),
  rating      integer not null check (rating >= 1 and rating <= 5),
  review_text text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint reviews_user_book_uniq unique (user_id, book_id)
);

create table if not exists quotes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references profiles (id) on delete cascade,
  book_id     uuid not null references books (id),
  quote_text  text not null,
  page_number integer,
  tags        text[] not null default '{}',
  created_at  timestamptz not null default now()
);
create index if not exists quotes_user_idx on quotes (user_id, created_at desc);
create index if not exists quotes_book_idx on quotes (book_id);

create table if not exists bookmarks (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references profiles (id) on delete cascade,
  book_id    uuid not null references books (id),
  created_at timestamptz not null default now(),
  constraint bookmarks_user_book_uniq unique (user_id, book_id)
);

create table if not exists reading_status (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references profiles (id) on delete cascade,
  book_id      uuid not null references books (id),
  status       text not null check (status in ('Want to Read', 'Reading', 'Finished')),
  current_page integer default 0,
  updated_at   timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  constraint reading_status_user_book_uniq unique (user_id, book_id)
);

-- =====================================================================  community
create table if not exists groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text,
  book_id     uuid references books (id),          -- null = topic club, not tied to a book
  created_by  uuid references profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);
create unique index if not exists groups_one_per_book on groups (book_id) where book_id is not null;
create unique index if not exists groups_topic_name_uniq on groups (lower(name)) where book_id is null;

create table if not exists group_members (
  group_id  uuid not null references groups (id) on delete cascade,
  user_id   uuid not null references profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  role      text not null default 'member' check (role in ('admin', 'member')),
  primary key (group_id, user_id)
);

create table if not exists discussions (
  id                     uuid primary key default gen_random_uuid(),
  group_id               uuid not null references groups (id) on delete cascade,
  user_id                uuid not null references profiles (id) on delete cascade,
  content                text not null,
  is_repost              boolean not null default false,
  original_discussion_id uuid references discussions (id) on delete set null,
  created_at             timestamptz not null default now()
);
create index if not exists discussions_group_idx on discussions (group_id, created_at desc);

create table if not exists comments (
  id                uuid primary key default gen_random_uuid(),
  discussion_id     uuid not null references discussions (id) on delete cascade,
  user_id           uuid not null references profiles (id) on delete cascade,
  content           text not null,
  parent_comment_id uuid references comments (id) on delete cascade,
  created_at        timestamptz not null default now()
);
create index if not exists comments_discussion_idx on comments (discussion_id, created_at);

-- Not used by the app (reposts live in feed_activities); kept so the old design stays complete.
create table if not exists reposts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references profiles (id) on delete cascade,
  original_type text not null,
  original_id   uuid not null,
  created_at    timestamptz not null default now()
);

-- =====================================================================  social
create table if not exists follows (
  follower_id  uuid not null references profiles (id) on delete cascade,
  following_id uuid not null references profiles (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_no_self_follow check (follower_id <> following_id)
);
create index if not exists follows_following_idx on follows (following_id);

create table if not exists feed_activities (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references profiles (id) on delete cascade,
  activity_type       text not null,               -- share_quote, repost_quote, repost_review, post_review
  book_id             uuid references books (id) on delete set null,
  original_content_id uuid,                        -- the quote / review this activity points to
  content_preview     text,
  created_at          timestamptz not null default now()
);
create index if not exists feed_activities_user_idx on feed_activities (user_id, created_at desc);
-- A user can share / repost / review-post the same item only once.
create unique index if not exists feed_activities_once_per_item
  on feed_activities (user_id, activity_type, original_content_id)
  where original_content_id is not null;

-- One typed column per kind of target; exactly one of them is filled in each row.
create table if not exists likes (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references profiles (id) on delete cascade,
  quote_id      uuid references quotes (id) on delete cascade,
  review_id     uuid references reviews (id) on delete cascade,
  discussion_id uuid references discussions (id) on delete cascade,
  created_at    timestamptz not null default now(),
  constraint exact_one_like_target check (num_nonnulls(quote_id, review_id, discussion_id) = 1)
);
create unique index if not exists idx_likes_user_quote      on likes (user_id, quote_id)      where quote_id is not null;
create unique index if not exists idx_likes_user_review     on likes (user_id, review_id)     where review_id is not null;
create unique index if not exists idx_likes_user_discussion on likes (user_id, discussion_id) where discussion_id is not null;
create index if not exists idx_likes_user_id       on likes (user_id);
create index if not exists idx_likes_quote_id      on likes (quote_id)      where quote_id is not null;
create index if not exists idx_likes_review_id     on likes (review_id)     where review_id is not null;
create index if not exists idx_likes_discussion_id on likes (discussion_id) where discussion_id is not null;

create table if not exists notifications (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references profiles (id) on delete cascade,
  type         text not null,                      -- reply, clubActivity, communityJoin, newFollower, ...
  reference_id uuid,                               -- discussion / group / follower the notification opens
  content      text,
  is_read      boolean not null default false,
  created_at   timestamptz not null default now()
);
create index if not exists notifications_user_idx on notifications (user_id, created_at desc);

-- =====================================================================  notification triggers
-- (Same behaviour as before, minus Supabase specifics. The names are the type strings
--  that the Flutter app already understands.)

create or replace function notify_new_comment() returns trigger language plpgsql as $$
declare
  v_actor     text;
  v_recipient uuid;
begin
  select username into v_actor from profiles where id = new.user_id;
  v_actor := coalesce(v_actor, 'Someone');

  if new.parent_comment_id is not null then
    select user_id into v_recipient from comments where id = new.parent_comment_id;
  else
    select user_id into v_recipient from discussions where id = new.discussion_id;
  end if;

  if v_recipient is not null and v_recipient <> new.user_id then
    insert into notifications (user_id, type, reference_id, content, is_read)
    values (
      v_recipient, 'reply', new.discussion_id,
      v_actor || case when new.parent_comment_id is not null
                      then ' replied to your comment'
                      else ' replied to your post' end,
      false
    );
  end if;
  return new;
end;
$$;
drop trigger if exists trg_notify_on_comment on comments;
create trigger trg_notify_on_comment after insert on comments
  for each row execute function notify_new_comment();

create or replace function notify_new_discussion() returns trigger language plpgsql as $$
declare
  v_actor text;
  v_group text;
begin
  select username into v_actor from profiles where id = new.user_id;
  select name     into v_group from groups   where id = new.group_id;
  v_actor := coalesce(v_actor, 'Someone');
  v_group := coalesce(v_group, 'your club');

  insert into notifications (user_id, type, reference_id, content, is_read)
  select gm.user_id, 'clubActivity', new.id, v_actor || ' posted in ' || v_group, false
    from group_members gm
   where gm.group_id = new.group_id and gm.user_id <> new.user_id;
  return new;
end;
$$;
drop trigger if exists trg_notify_on_discussion on discussions;
create trigger trg_notify_on_discussion after insert on discussions
  for each row execute function notify_new_discussion();

create or replace function notify_new_member() returns trigger language plpgsql as $$
declare
  v_actor text;
  v_group text;
begin
  select username into v_actor from profiles where id = new.user_id;
  select name     into v_group from groups   where id = new.group_id;
  v_actor := coalesce(v_actor, 'Someone');
  v_group := coalesce(v_group, 'your club');

  insert into notifications (user_id, type, reference_id, content, is_read)
  select gm.user_id, 'communityJoin', new.group_id, v_actor || ' joined ' || v_group, false
    from group_members gm
   where gm.group_id = new.group_id and gm.role = 'admin' and gm.user_id <> new.user_id;
  return new;
end;
$$;
drop trigger if exists trg_notify_on_member_join on group_members;
create trigger trg_notify_on_member_join after insert on group_members
  for each row execute function notify_new_member();

create or replace function notify_new_follower() returns trigger language plpgsql as $$
declare
  v_actor text;
begin
  select username into v_actor from profiles where id = new.follower_id;
  insert into notifications (user_id, type, reference_id, content, is_read)
  values (new.following_id, 'newFollower', new.follower_id,
          coalesce(v_actor, 'Someone') || ' started following you', false);
  return new;
end;
$$;
drop trigger if exists trg_notify_new_follower on follows;
create trigger trg_notify_new_follower after insert on follows
  for each row execute function notify_new_follower();

-- =====================================================================  account deletion
-- Called by the API after it has checked the password (and the 2FA code when 2FA is on).
-- Foreign keys already remove the user's own rows; this function handles what they cannot:
--   * feed items, notifications and reposts that merely point at the user's content
--   * clubs where the user was the only admin (the oldest member is promoted)
--   * topic clubs that end up empty
create or replace function delete_user_account(p_uid uuid) returns void language plpgsql as $$
declare
  v_groups uuid[];
begin
  select coalesce(array_agg(distinct group_id), '{}') into v_groups
    from group_members where user_id = p_uid;

  delete from feed_activities
   where original_content_id in (select id from quotes  where user_id = p_uid)
      or original_content_id in (select id from reviews where user_id = p_uid);

  delete from notifications
   where reference_id = p_uid
      or reference_id in (select id from discussions where user_id = p_uid)
      or reference_id in (select id from comments    where user_id = p_uid);

  delete from reposts
   where original_id in (
           select id from quotes      where user_id = p_uid
           union all select id from reviews     where user_id = p_uid
           union all select id from discussions where user_id = p_uid
         );

  -- clubs: if the user is the only admin, the oldest other member becomes admin
  update group_members gm
     set role = 'admin'
   where (gm.group_id, gm.user_id) in (
           select distinct on (m.group_id) m.group_id, m.user_id
             from group_members m
            where m.user_id <> p_uid
              and m.group_id in (
                    select group_id from group_members where user_id = p_uid and role = 'admin')
              and not exists (
                    select 1 from group_members a
                     where a.group_id = m.group_id and a.role = 'admin' and a.user_id <> p_uid)
            order by m.group_id, m.joined_at nulls last, m.user_id
         );

  -- Everything owned by the user (profile, reviews, quotes, bookmarks, reading status,
  -- discussions, comments, likes, follows, notifications, sessions, 2FA data) goes with it.
  delete from users where id = p_uid;

  -- topic clubs that are now empty and have no discussions (book clubs are kept)
  delete from groups g
   where g.id = any (v_groups)
     and g.book_id is null
     and not exists (select 1 from group_members m where m.group_id = g.id)
     and not exists (select 1 from discussions   d where d.group_id = g.id);
end;
$$;
