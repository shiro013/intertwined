import { Router } from 'express';
import { verifyPassword } from '../auth/password.js';
import { query } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { FailureTracker, rateLimit } from '../rateLimit.js';
import { removeAvatarFile } from '../uploads.js';

const router = Router();
router.use(requireAuth);
router.use(rateLimit({ windowMs: 60_000, max: 20, keyFn: (req) => req.user.id }));

const wrongPasswords = new FailureTracker({ max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 });

// Delete my account and everything that belongs to it, for good.
//   body: { password }   (accounts with 2FA must also be signed in with the authenticator code)
router.post('/delete', asyncHandler(async (req, res) => {
  const user = (await query('select password_hash, totp_enabled_at from users where id = $1', [req.user.id])).rows[0];
  if (!user) throw httpError(401, 'unauthorized', 'Please sign in again.');
  if (user.totp_enabled_at && !req.user.mfa) {
    throw httpError(403, 'mfa_required', 'Please sign in again, enter your authenticator code, then retry.');
  }

  const key = `delete|${req.user.id}`;
  const lockedMs = wrongPasswords.lockedFor(key);
  if (lockedMs > 0) {
    throw httpError(429, 'too_many_attempts', 'Too many wrong passwords. Try again later.', {
      retry_after_seconds: Math.ceil(lockedMs / 1000),
    });
  }
  if (!(await verifyPassword(String(req.body?.password ?? ''), user.password_hash))) {
    wrongPasswords.recordFailure(key);
    throw httpError(401, 'invalid_credentials', 'Incorrect password.');
  }
  wrongPasswords.reset(key);

  const avatar = (await query('select avatar_url from profiles where id = $1', [req.user.id])).rows[0]?.avatar_url;
  await query('select delete_user_account($1)', [req.user.id]); // one transaction: all or nothing
  await removeAvatarFile(avatar); // after the database succeeded
  res.json({ ok: true });
}));

export default router;
