import { Router } from 'express';
import { loadAccount } from '../auth/account.js';
import { checkUserTotp } from '../auth/mfa.js';
import { sha256Hex } from '../auth/code-utils.js';
import { checkCode, issueCode } from '../auth/codes.js';
import { signJwt, verifyJwt } from '../auth/jwt.js';
import { dummyVerify, hashPassword, verifyPassword } from '../auth/password.js';
import {
  createSession,
  revokeAllSessions,
  revokeSession,
  rotateSession,
} from '../auth/session.js';
import { config } from '../config.js';
import { query, transaction } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { sendCodeEmail } from '../mail.js';
import { requireAuth, requireAuthAllowPending } from '../middleware/auth.js';
import { FailureTracker, rateLimit } from '../rateLimit.js';
import {
  normalizeEmail,
  validateEmail,
  validatePassword,
  validateUsername,
} from '../validate.js';

const router = Router();

// 5 wrong passwords for the same person from the same address -> locked for 15 minutes.
const loginFailures = new FailureTracker({ max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 });

router.use(rateLimit({ windowMs: 60_000, max: 120 }));

// Endpoints that send an e-mail get a tighter limit, so nobody can use us to spam an address.
const sendLimiter = rateLimit({
  windowMs: 10 * 60_000,
  max: 6,
  keyFn: (req) => `${req.ip}|${normalizeEmail(req.body?.email)}`,
  message: 'Too many codes requested. Please wait a few minutes.',
});
const sendLimiterSignedIn = rateLimit({
  windowMs: 10 * 60_000,
  max: 6,
  keyFn: (req) => req.user.id,
  message: 'Too many codes requested. Please wait a few minutes.',
});

// ---------------------------------------------------------------- helpers

const resetFingerprint = (passwordHash) => sha256Hex(passwordHash).slice(0, 16);

function userByEmail(email) {
  return query(
    'select id, email, password_hash, email_verified_at, totp_enabled_at from users where lower(email) = $1',
    [email],
  ).then((r) => r.rows[0] ?? null);
}

function userByUsername(username) {
  return query(
    `select u.id, u.email, u.password_hash, u.email_verified_at, u.totp_enabled_at
       from users u join profiles p on p.id = u.id
      where lower(p.username) = lower($1)`,
    [username],
  ).then((r) => r.rows[0] ?? null);
}

/** Creates a code and e-mails it. In dev mode the code is also returned to the caller. */
async function sendCode(userId, email, purpose) {
  const code = await issueCode(userId, purpose);
  try {
    await sendCodeEmail(email, code, purpose);
  } catch (err) {
    console.error('[mail] sending failed:', err.message);
    throw httpError(502, 'email_failed', 'We could not send the e-mail. Please try again in a moment.');
  }
  return config.devExposeCodes ? { dev_code: code } : {};
}

function throwForCode(result) {
  if (result === 'ok') return;
  if (result === 'code_expired') throw httpError(400, 'code_expired', 'That code has expired. Request a new one.');
  if (result === 'too_many_attempts') {
    throw httpError(429, 'too_many_attempts', 'Too many wrong codes. Request a new code.');
  }
  throw httpError(400, 'invalid_code', 'That code is not correct.');
}

async function usernameOf(userId) {
  const r = await query('select username from profiles where id = $1', [userId]);
  return r.rows[0]?.username ?? '';
}

async function sessionResponse(userId, { mfaVerified = false } = {}) {
  const session = await createSession(userId, { mfaVerified });
  const account = await loadAccount(userId);
  return { ...session, ...account };
}

// ---------------------------------------------------------------- sign-up

router.post('/register', sendLimiter, asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');

  const problem =
    validateEmail(email) ?? validateUsername(username) ?? validatePassword(password, { username });
  if (problem) throw httpError(400, 'validation_error', problem);

  const passwordHash = await hashPassword(password);

  let userId;
  try {
    userId = await transaction(async (db) => {
      const existing = (
        await db.query('select id, email_verified_at from users where lower(email) = $1 for update', [email])
      ).rows[0];
      if (existing?.email_verified_at) {
        throw httpError(409, 'email_taken', 'An account with this e-mail already exists.');
      }

      const holder = (
        await db.query('select id from profiles where lower(username) = lower($1)', [username])
      ).rows[0];
      if (holder && holder.id !== existing?.id) {
        throw httpError(409, 'username_taken', 'That username is already taken. Please pick another one.');
      }

      if (existing) {
        // Signing up again before verifying: keep the account, refresh password and username.
        await db.query('update users set password_hash = $2 where id = $1', [existing.id, passwordHash]);
        await db.query('update profiles set username = $2, updated_at = now() where id = $1', [existing.id, username]);
        return existing.id;
      }
      const created = await db.query(
        'insert into users (email, password_hash) values ($1, $2) returning id',
        [email, passwordHash],
      );
      const id = created.rows[0].id;
      await db.query('insert into profiles (id, username) values ($1, $2)', [id, username]);
      return id;
    });
  } catch (err) {
    // Two people registering the same thing at the same instant: the unique index decides.
    if (err?.code === '23505') {
      if (String(err.constraint).includes('username')) {
        throw httpError(409, 'username_taken', 'That username is already taken. Please pick another one.');
      }
      throw httpError(409, 'email_taken', 'An account with this e-mail already exists.');
    }
    throw err;
  }

  const extra = await sendCode(userId, email, 'signup');
  res.status(201).json({ verification_required: true, email, ...extra });
}));

router.post('/verify-email', asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const user = email ? await userByEmail(email) : null;
  if (!user || user.email_verified_at) throw httpError(400, 'invalid_code', 'That code is not correct.');

  throwForCode(await checkCode(user.id, 'signup', req.body?.code));

  await query('update users set email_verified_at = now(), last_sign_in_at = now() where id = $1', [user.id]);
  res.json(await sessionResponse(user.id));
}));

router.post('/resend-code', sendLimiter, asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const user = email ? await userByEmail(email) : null;
  // The answer is the same whether or not the account exists.
  const extra = user && !user.email_verified_at ? await sendCode(user.id, user.email, 'signup') : {};
  res.json({ ok: true, ...extra });
}));

// ---------------------------------------------------------------- sign-in / sessions

router.post('/login', asyncHandler(async (req, res) => {
  const identifier = String(req.body?.identifier ?? '').trim();
  const password = String(req.body?.password ?? '');
  if (!identifier || !password) {
    throw httpError(400, 'validation_error', 'Enter your username or email and your password.');
  }

  const key = `${req.ip}|${identifier.toLowerCase()}`;
  const lockedMs = loginFailures.lockedFor(key);
  if (lockedMs > 0) {
    const seconds = Math.ceil(lockedMs / 1000);
    res.set('Retry-After', String(seconds));
    throw httpError(
      429,
      'too_many_attempts',
      `Too many failed attempts. Try again in ${Math.ceil(seconds / 60)} minute(s).`,
      { retry_after_seconds: seconds },
    );
  }

  const user = identifier.includes('@')
    ? await userByEmail(normalizeEmail(identifier))
    : await userByUsername(identifier);

  // Same message and similar timing for "no such account" and "wrong password".
  const passwordOk = user ? await verifyPassword(password, user.password_hash) : (await dummyVerify(password), false);
  if (!passwordOk) {
    loginFailures.recordFailure(key);
    throw httpError(401, 'invalid_credentials', 'Incorrect username/email or password.');
  }
  loginFailures.reset(key);

  if (!user.email_verified_at) {
    const extra = await sendCode(user.id, user.email, 'signup');
    throw httpError(403, 'email_not_verified', 'Please verify your e-mail first. We sent you a new code.', {
      email: user.email,
      ...extra,
    });
  }

  // Accounts with 2FA get a LIMITED session until the authenticator code is entered
  // (POST /api/auth/mfa/verify). Every other endpoint refuses the limited token.
  if (user.totp_enabled_at) {
    await query('update users set last_sign_in_at = now() where id = $1', [user.id]);
    const limited = await createSession(user.id, { mfaVerified: false, pending: true });
    return res.json({ ...limited, ...(await loadAccount(user.id)), mfa_required: true });
  }

  await query('update users set last_sign_in_at = now() where id = $1', [user.id]);
  res.json(await sessionResponse(user.id));
}));

router.post('/refresh', asyncHandler(async (req, res) => {
  const result = await rotateSession(req.body?.refresh_token);
  if (!result) throw httpError(401, 'invalid_refresh_token', 'Your session has ended. Please sign in again.');
  res.json(result.session);
}));

router.post('/logout', asyncHandler(async (req, res) => {
  if (req.body?.refresh_token) await revokeSession(req.body.refresh_token);
  res.json({ ok: true });
}));

router.get('/me', requireAuthAllowPending, asyncHandler(async (req, res) => {
  const account = await loadAccount(req.user.id);
  if (!account) throw httpError(401, 'unauthorized', 'Please sign in again.');
  res.json(account);
}));

router.get('/username-available', asyncHandler(async (req, res) => {
  const username = String(req.query.username ?? '').trim();
  const problem = validateUsername(username);
  if (problem) return res.json({ valid: false, available: false, message: problem });
  const taken = await query('select 1 from profiles where lower(username) = lower($1)', [username]);
  res.json({ valid: true, available: taken.rowCount === 0 });
}));

// ---------------------------------------------------------------- forgotten password (3 steps)

router.post('/forgot-password', sendLimiter, asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const user = email ? await userByEmail(email) : null;
  const extra = user?.email_verified_at ? await sendCode(user.id, user.email, 'reset_password') : {};
  res.json({ ok: true, ...extra }); // never reveals whether the e-mail has an account
}));

router.post('/verify-reset-code', asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const user = email ? await userByEmail(email) : null;
  if (!user?.email_verified_at) throw httpError(400, 'invalid_code', 'That code is not correct.');

  throwForCode(await checkCode(user.id, 'reset_password', req.body?.code));

  // The ticket stops working as soon as the password changes (it embeds a fingerprint of the old hash).
  const resetToken = signJwt(
    { sub: user.id, typ: 'reset', pwv: resetFingerprint(user.password_hash) },
    config.jwtSecret,
    10 * 60,
  );
  res.json({ reset_token: resetToken, mfa_required: user.totp_enabled_at != null });
}));

// Accounts with 2FA: trade the reset ticket plus a valid authenticator code for a ticket that may change the password.
router.post('/reset-password/mfa', asyncHandler(async (req, res) => {
  const payload = verifyJwt(req.body?.reset_token, config.jwtSecret);
  const expired = httpError(400, 'invalid_token', 'This reset has expired. Please start again.');
  if (!payload || payload.typ !== 'reset') throw expired;
  const user = (await query('select id, password_hash from users where id = $1', [payload.sub])).rows[0];
  if (!user || resetFingerprint(user.password_hash) !== payload.pwv) throw expired;

  const result = await checkUserTotp(user.id, req.body?.code);
  if (result === 'locked') throw httpError(429, 'too_many_attempts', 'Too many wrong codes. Try again in 15 minutes.');
  if (result === 'unavailable') throw httpError(400, 'mfa_not_enabled', 'Two-factor authentication is not turned on.');
  if (result !== 'ok') throw httpError(400, 'invalid_mfa_code', 'That code is not correct. Check the app and try again.');

  const ticket = signJwt({ sub: user.id, typ: 'reset', pwv: payload.pwv, mfa: true }, config.jwtSecret, 10 * 60);
  res.json({ reset_token: ticket });
}));

router.post('/reset-password', asyncHandler(async (req, res) => {
  const payload = verifyJwt(req.body?.reset_token, config.jwtSecret);
  const expired = httpError(400, 'invalid_token', 'This reset has expired. Please start again.');
  if (!payload || payload.typ !== 'reset') throw expired;

  const user = (await query('select id, password_hash, totp_enabled_at from users where id = $1', [payload.sub])).rows[0];
  if (!user || resetFingerprint(user.password_hash) !== payload.pwv) throw expired;

  const problem = validatePassword(req.body?.new_password, { username: await usernameOf(user.id) });
  if (problem) throw httpError(400, 'weak_password', problem);

  // With 2FA on, the ticket must have passed the authenticator step (POST /reset-password/mfa).
  if (user.totp_enabled_at && payload.mfa !== true) {
    throw httpError(403, 'mfa_required', 'Enter the code from your authenticator app to continue.');
  }

  await query('update users set password_hash = $2 where id = $1', [user.id, await hashPassword(req.body.new_password)]);
  await revokeAllSessions(user.id); // every device has to sign in again
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- change password while signed in

/** Checks the signed-in person's current password (5 wrong tries lock it for 15 minutes). */
async function requireCurrentPassword(req, passwordHash) {
  const key = `${req.ip}|change|${req.user.id}`;
  const lockedMs = loginFailures.lockedFor(key);
  if (lockedMs > 0) {
    throw httpError(429, 'too_many_attempts', 'Too many wrong passwords. Try again later.', {
      retry_after_seconds: Math.ceil(lockedMs / 1000),
    });
  }
  const given = String(req.body?.current_password ?? req.body?.password ?? '');
  if (!(await verifyPassword(given, passwordHash))) {
    loginFailures.recordFailure(key);
    throw httpError(401, 'invalid_credentials', 'Incorrect password.');
  }
  loginFailures.reset(key);
}

// Is this my password? (the app asks before it sends the change-password code)   body: { password }
router.post('/verify-password', requireAuth, asyncHandler(async (req, res) => {
  const user = (await query('select password_hash from users where id = $1', [req.user.id])).rows[0];
  if (!user) throw httpError(401, 'unauthorized', 'Please sign in again.');
  await requireCurrentPassword(req, user.password_hash);
  res.json({ ok: true });
}));

router.post('/change-password/start', requireAuth, sendLimiterSignedIn, asyncHandler(async (req, res) => {
  const user = (await query('select id, email, password_hash from users where id = $1', [req.user.id])).rows[0];
  if (!user) throw httpError(401, 'unauthorized', 'Please sign in again.');
  await requireCurrentPassword(req, user.password_hash);

  const extra = await sendCode(user.id, user.email, 'reset_password');
  res.json({ ok: true, ...extra });
}));

// Check the e-mailed code BEFORE asking for the new password.   body: { code }  ->  { change_token }
router.post('/change-password/verify', requireAuth, asyncHandler(async (req, res) => {
  const user = (await query('select password_hash from users where id = $1', [req.user.id])).rows[0];
  if (!user) throw httpError(401, 'unauthorized', 'Please sign in again.');
  throwForCode(await checkCode(req.user.id, 'reset_password', req.body?.code));
  const changeToken = signJwt(
    { sub: req.user.id, typ: 'change', pwv: resetFingerprint(user.password_hash) },
    config.jwtSecret,
    10 * 60,
  );
  res.json({ change_token: changeToken });
}));

// body: { change_token, new_password }   (or the older form { code, new_password })
router.post('/change-password/finish', requireAuth, asyncHandler(async (req, res) => {
  if (req.body?.change_token) {
    const payload = verifyJwt(req.body.change_token, config.jwtSecret);
    const expired = httpError(400, 'invalid_token', 'This step has expired. Please start again.');
    if (!payload || payload.typ !== 'change' || payload.sub !== req.user.id) throw expired;
    const current = (await query('select password_hash from users where id = $1', [req.user.id])).rows[0];
    if (!current || resetFingerprint(current.password_hash) !== payload.pwv) throw expired;
  } else {
    throwForCode(await checkCode(req.user.id, 'reset_password', req.body?.code));
  }

  const problem = validatePassword(req.body?.new_password, { username: await usernameOf(req.user.id) });
  if (problem) throw httpError(400, 'weak_password', problem);

  await query('update users set password_hash = $2 where id = $1', [req.user.id, await hashPassword(req.body.new_password)]);
  await revokeAllSessions(req.user.id);
  // Other devices are signed out; this one gets a fresh session so the user stays logged in.
  res.json(await sessionResponse(req.user.id, { mfaVerified: req.user.mfa }));
}));

export default router;
