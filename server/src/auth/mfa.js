// Two-factor checks that need the database: authenticator codes and recovery codes.
import { config } from '../config.js';
import { query, transaction } from '../db.js';
import { FailureTracker } from '../rateLimit.js';
import { hashCode, hashesEqual } from './code-utils.js';
import { normalizeRecoveryCode } from './recovery.js';
import { verifyTotp } from './totp.js';

// 5 wrong authenticator codes in 15 minutes -> locked for 15 minutes (per account).
export const mfaFailures = new FailureTracker({ max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 });
const RECOVERY_MAX_FAILURES = 5;
const RECOVERY_LOCK_MINUTES = 15;

// The newest 30-second step each account has used. A code can only be used once.
// Kept in memory: it is forgotten when the server restarts (the 90-second window is tiny).
const lastStep = new Map();
export function rememberStep(userId, step) {
  if (lastStep.size > 10_000) lastStep.clear();
  lastStep.set(userId, step);
}

/** 'ok' | 'invalid' | 'locked' | 'unavailable' (the account has no 2FA turned on). */
export async function checkUserTotp(userId, code) {
  const key = `mfa|${userId}`;
  if (mfaFailures.lockedFor(key) > 0) return 'locked';
  const { rows } = await query('select totp_secret, totp_enabled_at from users where id = $1', [userId]);
  const row = rows[0];
  if (!row?.totp_enabled_at || !row.totp_secret) return 'unavailable';

  const step = verifyTotp(row.totp_secret, code, { minStep: lastStep.get(userId) ?? -1 });
  if (step === null) {
    mfaFailures.recordFailure(key);
    return 'invalid';
  }
  rememberStep(userId, step);
  mfaFailures.reset(key);
  return 'ok';
}

/**
 * Uses one recovery code (phone lost). A correct code turns 2FA OFF for the account and removes the
 * remaining codes; the person can set up 2FA again afterwards.
 * 'ok' | 'invalid' | 'locked' | 'unavailable'
 */
export async function useRecoveryCode(userId, rawCode) {
  return transaction(async (db) => {
    const user = (await db.query('select totp_enabled_at from users where id = $1 for update', [userId])).rows[0];
    if (!user?.totp_enabled_at) return 'unavailable';

    const attempts = (await db.query('select failed_count, locked_until from mfa_recovery_attempts where user_id = $1', [userId])).rows[0];
    if (attempts?.locked_until && new Date(attempts.locked_until) > new Date()) return 'locked';

    const code = normalizeRecoveryCode(rawCode);
    const wanted = code ? hashCode(config.jwtSecret, userId, 'recovery', code) : null;
    const codes = (await db.query('select id, code_hash from mfa_recovery_codes where user_id = $1 and used_at is null', [userId])).rows;
    const match = wanted ? codes.find((c) => hashesEqual(c.code_hash, wanted)) : null;

    if (!match) {
      const failed = (attempts?.failed_count ?? 0) + 1;
      const lock = failed >= RECOVERY_MAX_FAILURES;
      await db.query(
        `insert into mfa_recovery_attempts (user_id, failed_count, locked_until)
         values ($1, $2, case when $3 then now() + make_interval(mins => $4) else null end)
         on conflict (user_id) do update
           set failed_count = excluded.failed_count, locked_until = excluded.locked_until`,
        [userId, lock ? 0 : failed, lock, RECOVERY_LOCK_MINUTES],
      );
      return 'invalid';
    }

    await db.query('update mfa_recovery_codes set used_at = now() where id = $1', [match.id]);
    await disableTwoFactor(db, userId);
    return 'ok';
  });
}

/** Turns 2FA off and removes everything that belongs to it. `db` = a transaction or the query helper. */
export async function disableTwoFactor(db, userId) {
  await db.query('update users set totp_secret = null, totp_enabled_at = null where id = $1', [userId]);
  await db.query('delete from mfa_recovery_codes where user_id = $1', [userId]);
  await db.query('delete from mfa_recovery_attempts where user_id = $1', [userId]);
}
