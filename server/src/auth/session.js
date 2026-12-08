import { config } from '../config.js';
import { query } from '../db.js';
import { randomToken, sha256Hex } from './code-utils.js';
import { signJwt } from './jwt.js';

export const ACCESS_TTL_SECONDS = 15 * 60; // short: the app silently renews it
export const REFRESH_TTL_DAYS = 30;

/**
 * Starts a login session: a short-lived access token plus a long-lived refresh token.
 * `pending` = the account has 2FA and the code was not entered yet (a limited session).
 */
export async function createSession(userId, { mfaVerified = false, pending = false } = {}) {
  const refreshToken = randomToken(48);
  await query(
    `insert into refresh_tokens (user_id, token_hash, mfa_verified, expires_at)
     values ($1, $2, $3, now() + make_interval(days => $4))`,
    [userId, sha256Hex(refreshToken), mfaVerified, REFRESH_TTL_DAYS],
  );
  const accessToken = signJwt(
    { sub: userId, typ: 'access', mfa: mfaVerified, ...(pending ? { pend: true } : {}) },
    config.jwtSecret,
    ACCESS_TTL_SECONDS,
  );
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_SECONDS,
  };
}

/**
 * Trades a refresh token for a new session. The old token is used up (rotation).
 * Returns { userId, session } or null when the token is unknown, expired or already used.
 */
export async function rotateSession(refreshToken) {
  const hash = sha256Hex(String(refreshToken ?? ''));
  const { rows } = await query(
    'select id, user_id, mfa_verified, revoked_at, expires_at from refresh_tokens where token_hash = $1',
    [hash],
  );
  const row = rows[0];
  if (!row) return null;

  if (row.revoked_at) {
    // Using a token that was already used a while ago looks like theft: end every session of
    // that user. A second request a moment later is just two app calls racing, so it is ignored.
    if (Date.now() - new Date(row.revoked_at).getTime() > 10_000) await revokeAllSessions(row.user_id);
    return null;
  }
  if (new Date(row.expires_at) <= new Date()) return null;

  const used = await query(
    'update refresh_tokens set revoked_at = now() where id = $1 and revoked_at is null returning id',
    [row.id],
  );
  if (used.rowCount === 0) return null;

  // A session that never passed the authenticator code stays limited as long as the account has 2FA.
  const owner = (await query('select totp_enabled_at from users where id = $1', [row.user_id])).rows[0];
  if (!owner) return null;
  const pending = !row.mfa_verified && owner.totp_enabled_at != null;
  const session = await createSession(row.user_id, { mfaVerified: row.mfa_verified, pending });
  return { userId: row.user_id, session };
}

export async function revokeSession(refreshToken) {
  await query(
    'update refresh_tokens set revoked_at = now() where token_hash = $1 and revoked_at is null',
    [sha256Hex(String(refreshToken ?? ''))],
  );
}

export async function revokeAllSessions(userId) {
  await query(
    'update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null',
    [userId],
  );
}
