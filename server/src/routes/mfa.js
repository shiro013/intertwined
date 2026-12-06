import { Router } from 'express';
import { loadAccount } from '../auth/account.js';
import { hashCode } from '../auth/code-utils.js';
import { checkUserTotp, disableTwoFactor, mfaFailures, rememberStep, useRecoveryCode } from '../auth/mfa.js';
import { formatRecoveryCode, generateRecoveryCodes } from '../auth/recovery.js';
import { createSession, revokeAllSessions, revokeSession } from '../auth/session.js';
import { generateSecret, otpauthUri, verifyTotp } from '../auth/totp.js';
import { config } from '../config.js';
import { query, transaction } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth, requireAuthAllowPending } from '../middleware/auth.js';
import { rateLimit } from '../rateLimit.js';

// Two-factor authentication (authenticator app). Mounted at /api/auth/mfa.
const router = Router();
router.use(rateLimit({ windowMs: 60_000, max: 60 }));

const sessionResponse = async (userId, options) => ({ ...(await createSession(userId, options)), ...(await loadAccount(userId)) });

async function userRow(userId) {
  const { rows } = await query('select email, totp_secret, totp_enabled_at from users where id = $1', [userId]);
  if (!rows[0]) throw httpError(401, 'unauthorized', 'Please sign in again.');
  return rows[0];
}

/** Sensitive actions: 2FA must be on, and this session must have passed the authenticator code. */
async function requireVerifiedTwoFactor(req) {
  const user = await userRow(req.user.id);
  if (!user.totp_enabled_at) throw httpError(400, 'mfa_not_enabled', 'Two-factor authentication is not turned on.');
  if (!req.user.mfa) throw httpError(403, 'mfa_required', 'Enter the code from your authenticator app first.');
  return user;
}

function throwForCheck(result) {
  if (result === 'ok') return;
  if (result === 'locked') throw httpError(429, 'too_many_attempts', 'Too many wrong codes. Please wait 15 minutes and try again.');
  if (result === 'unavailable') throw httpError(400, 'mfa_not_enabled', 'Two-factor authentication is not turned on.');
  throw httpError(400, 'invalid_mfa_code', 'That code is not correct. Check the app and try again.');
}

// Is 2FA on, and how many recovery codes are left?
router.get('/status', requireAuth, asyncHandler(async (req, res) => {
  const user = await userRow(req.user.id);
  const remaining = user.totp_enabled_at
    ? (await query('select count(*)::int as n from mfa_recovery_codes where user_id = $1 and used_at is null', [req.user.id])).rows[0].n
    : 0;
  res.json({ enabled: user.totp_enabled_at != null, recovery_codes_remaining: remaining });
}));

// ---- turning it on: start (secret + QR text), then confirm with the first code from the app

router.post('/enroll/start', requireAuth, asyncHandler(async (req, res) => {
  const user = await userRow(req.user.id);
  if (user.totp_enabled_at) throw httpError(409, 'mfa_already_enabled', 'Two-factor authentication is already on.');
  const secret = generateSecret();
  await query('update users set totp_secret = $2 where id = $1 and totp_enabled_at is null', [req.user.id, secret]);
  res.json({ factor_id: req.user.id, secret, uri: otpauthUri({ secret, account: user.email }) });
}));

router.post('/enroll/cancel', requireAuth, asyncHandler(async (req, res) => {
  await query('update users set totp_secret = null where id = $1 and totp_enabled_at is null', [req.user.id]);
  res.json({ ok: true });
}));

router.post('/enroll/confirm', requireAuth, asyncHandler(async (req, res) => {
  const user = await userRow(req.user.id);
  if (user.totp_enabled_at) throw httpError(409, 'mfa_already_enabled', 'Two-factor authentication is already on.');
  if (!user.totp_secret) throw httpError(400, 'enroll_not_started', 'Start the setup first.');

  const key = `mfa|${req.user.id}`;
  if (mfaFailures.lockedFor(key) > 0) throwForCheck('locked');
  const step = verifyTotp(user.totp_secret, req.body?.code);
  if (step === null) {
    mfaFailures.recordFailure(key);
    throwForCheck('invalid');
  }
  mfaFailures.reset(key);

  await query('update users set totp_enabled_at = now() where id = $1 and totp_enabled_at is null', [req.user.id]);
  rememberStep(req.user.id, step);
  // Every other device must now sign in with the code. This device continues with a verified session.
  await revokeAllSessions(req.user.id);
  res.json(await sessionResponse(req.user.id, { mfaVerified: true }));
}));

// ---- signing in: the second step

router.post('/verify', requireAuthAllowPending, asyncHandler(async (req, res) => {
  throwForCheck(await checkUserTotp(req.user.id, req.body?.code));
  if (req.body?.refresh_token) await revokeSession(req.body.refresh_token); // the limited session is finished
  res.json(await sessionResponse(req.user.id, { mfaVerified: true }));
}));

// Phone lost: a recovery code. A correct code turns 2FA OFF for the account.
router.post('/recover', requireAuthAllowPending, asyncHandler(async (req, res) => {
  const result = await useRecoveryCode(req.user.id, req.body?.code);
  if (result === 'locked') throw httpError(429, 'too_many_attempts', 'Too many incorrect recovery codes. Please wait 15 minutes and try again.');
  if (result === 'unavailable') throw httpError(400, 'mfa_not_enabled', 'This account does not have two-factor authentication turned on.');
  if (result !== 'ok') throw httpError(400, 'invalid_recovery_code', 'That recovery code is not valid. Check it and try again.');
  await revokeAllSessions(req.user.id);
  res.json(await sessionResponse(req.user.id, { mfaVerified: false }));
}));

// ---- while signed in with 2FA

// 10 new recovery codes (the old ones stop working). The codes are shown ONLY in this answer.
router.post('/recovery-codes', requireAuth, asyncHandler(async (req, res) => {
  await requireVerifiedTwoFactor(req);
  const codes = generateRecoveryCodes();
  await transaction(async (db) => {
    await db.query('delete from mfa_recovery_codes where user_id = $1', [req.user.id]);
    for (const code of codes) {
      await db.query('insert into mfa_recovery_codes (user_id, code_hash) values ($1, $2)', [
        req.user.id,
        hashCode(config.jwtSecret, req.user.id, 'recovery', code),
      ]);
    }
    await db.query('delete from mfa_recovery_attempts where user_id = $1', [req.user.id]);
  });
  res.json({ codes: codes.map(formatRecoveryCode) });
}));

// Turn 2FA off. Only from a session that passed the authenticator code.
router.delete('/', requireAuth, asyncHandler(async (req, res) => {
  await requireVerifiedTwoFactor(req);
  await transaction((db) => disableTwoFactor(db, req.user.id));
  await revokeAllSessions(req.user.id);
  res.json(await sessionResponse(req.user.id, { mfaVerified: false }));
}));

export default router;
