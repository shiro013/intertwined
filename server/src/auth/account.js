import { query } from '../db.js';

/** The profile columns the app may see. */
export const PROFILE_COLUMNS =
  'id, username, full_name, bio, avatar_url, favorite_genres, favorite_authors, onboarding_completed, created_at, updated_at';

/** The signed-in person: the login account plus their profile. Null if the account is gone. */
export async function loadAccount(userId) {
  const { rows } = await query(
    `select u.email, u.email_verified_at, u.totp_enabled_at,
            p.id, p.username, p.full_name, p.bio, p.avatar_url, p.favorite_genres,
            p.favorite_authors, p.onboarding_completed, p.created_at, p.updated_at
       from users u
       join profiles p on p.id = u.id
      where u.id = $1`,
    [userId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    user: {
      id: r.id,
      email: r.email,
      email_verified: r.email_verified_at != null,
      two_factor_enabled: r.totp_enabled_at != null,
    },
    profile: {
      id: r.id,
      username: r.username,
      full_name: r.full_name,
      bio: r.bio,
      avatar_url: r.avatar_url,
      favorite_genres: r.favorite_genres,
      favorite_authors: r.favorite_authors,
      onboarding_completed: r.onboarding_completed,
      created_at: r.created_at,
      updated_at: r.updated_at,
    },
  };
}
