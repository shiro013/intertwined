// End-to-end check of profile photos, two-factor authentication (authenticator app + recovery codes)
// and account deletion against a RUNNING server. Uses two throw-away accounts and removes them at the end.
//   1. In server/.env keep DEV_EXPOSE_CODES=true and start the server:  npm start
//   2. In another terminal:  npm run smoke:account
// It has to wait once (up to 30 seconds): an authenticator code can only be used one time.
import { currentStep, generateTotp } from '../src/auth/totp.js';

const base = process.env.API_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;

let passed = 0;
let failed = 0;

async function send(method, path, { json, raw, contentType, token } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  let body;
  if (raw !== undefined) {
    headers['content-type'] = contentType;
    body = raw;
  } else if (json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(json);
  }
  let res;
  try {
    res = await fetch(base + path, { method, headers, body });
  } catch (err) {
    return { status: 0, json: { error: 'no_connection', message: `${err.message} (${err.cause?.code ?? 'no code'})` } };
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  return { status: res.status, json: data };
}
const call = (method, path, json, token) => send(method, path, { json, token });

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `   -> ${detail}` : ''}`);
  }
  return condition;
}
const show = (r) => `HTTP ${r.status} ${JSON.stringify(r.json)?.slice(0, 300)}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const suffix = Date.now().toString(36);
const PASSWORD = 'Smoke-test-9x';
const NEW_PASSWORD = 'Brand-new-7y';

async function signUp(letter) {
  const username = `smoke_${suffix}${letter}`;
  const email = `${username}@example.com`;
  let r = await call('POST', '/api/auth/register', { email, username, password: PASSWORD });
  if (r.status !== 201 || !r.json?.dev_code) throw new Error(`register ${letter} failed (${show(r)}). Is DEV_EXPOSE_CODES=true in server/.env?`);
  r = await call('POST', '/api/auth/verify-email', { email, code: r.json.dev_code });
  if (r.status !== 200) throw new Error(`verify ${letter} failed: ${show(r)}`);
  return { username, email, token: r.json.access_token, refresh: r.json.refresh_token, id: r.json.profile.id };
}

// An authenticator code can be used only once, and only a code of a LATER 30-second step than the
// last one is accepted. This picks the next usable step and waits when it is not valid yet.
const lastUsed = new Map();
async function freshCode(who, secret) {
  const wanted = Math.max((lastUsed.get(who) ?? -1) + 1, currentStep());
  if (wanted > currentStep() + 1) {
    console.log('  ...waiting for the next authenticator code (up to 30 seconds)');
    while (wanted > currentStep() + 1) await sleep(1000);
  }
  lastUsed.set(who, wanted);
  const nowMs = Date.now(); // one clock reading, so the step cannot change in between
  return generateTotp(secret, { nowMs, offsetSteps: wanted - currentStep(nowMs) });
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]);
const urlPath = (url) => new URL(url).pathname;

console.log(`Testing ${base}\n`);

try {
  let r = await call('GET', '/api/health');
  if (!check('server and database are reachable', r.status === 200, show(r))) throw new Error('Server not reachable. Is "npm start" running?');

  const U = await signUp('a');
  console.log(`  account: ${U.username}`);

  // ------------------------------------------------------------------ avatar
  console.log('\nProfile photo');
  r = await send('POST', '/api/profiles/me/avatar', { raw: PNG, contentType: 'image/png' });
  check('uploading without signing in is refused', r.status === 401, show(r));
  r = await send('POST', '/api/profiles/me/avatar', { raw: Buffer.from('hello world, not a picture'), contentType: 'text/plain', token: U.token });
  check('a text file is refused (415)', r.status === 415, show(r));
  r = await send('POST', '/api/profiles/me/avatar', { raw: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), contentType: 'image/svg+xml', token: U.token });
  check('an SVG is refused (415)', r.status === 415, show(r));
  r = await send('POST', '/api/profiles/me/avatar', { raw: Buffer.from('this is not really a png file at all'), contentType: 'image/png', token: U.token });
  check('a fake image is refused (400)', r.status === 400 && r.json?.error === 'invalid_image', show(r));

  r = await send('POST', '/api/profiles/me/avatar', { raw: PNG, contentType: 'image/png', token: U.token });
  const first = r.json?.avatar_url;
  check('a real PNG is accepted and gets a full web address', r.status === 200 && typeof first === 'string' && first.startsWith(`${base}/uploads/avatars/`) && first.endsWith('.png'), show(r));
  const file = await fetch(first).catch(() => null);
  const bytes = file ? Buffer.from(await file.arrayBuffer()) : null;
  check('the photo can be downloaded, as an image', file?.status === 200 && file.headers.get('content-type') === 'image/png' && bytes.equals(PNG));
  check('the photo is served with nosniff', file?.headers.get('x-content-type-options') === 'nosniff');
  r = await call('GET', '/api/profiles/me', undefined, U.token);
  check('the profile shows the new photo', r.json?.avatar_url === first, show(r));

  r = await send('POST', '/api/profiles/me/avatar', { raw: JPEG, contentType: 'image/jpeg', token: U.token });
  const second = r.json?.avatar_url;
  check('a new photo replaces the old one', r.status === 200 && second !== first && second?.endsWith('.jpg'), show(r));
  const oldFile = await fetch(first).catch(() => null);
  check('the old photo file is gone', oldFile?.status === 404, `HTTP ${oldFile?.status}`);
  check('the new photo is there', (await fetch(second).catch(() => null))?.status === 200);

  r = await send('POST', '/api/profiles/me/avatar', { raw: Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]), contentType: 'image/png', token: U.token });
  check('a 6 MB photo is refused (413)', r.status === 413 || r.status === 0, show(r));
  check('the server is still running after that', (await call('GET', '/api/health')).status === 200);

  r = await call('DELETE', '/api/profiles/me/avatar', undefined, U.token);
  check('removing the photo works', r.status === 200, show(r));
  r = await call('GET', '/api/profiles/me', undefined, U.token);
  check('the profile has no photo any more', r.json?.avatar_url === null, show(r));
  check('and the file is gone', (await fetch(second).catch(() => null))?.status === 404);

  // ------------------------------------------------------------------ two-factor: turn on
  console.log('\nTwo-factor authentication: turning it on');
  r = await call('GET', '/api/auth/mfa/status', undefined, U.token);
  check('2FA starts switched off', r.status === 200 && r.json?.enabled === false && r.json?.recovery_codes_remaining === 0, show(r));
  r = await call('POST', '/api/auth/mfa/enroll/start', undefined, U.token);
  const firstSecret = r.json?.secret;
  check('setup gives a secret and an otpauth link', r.status === 200 && /^[A-Z2-7]{32}$/.test(firstSecret ?? '') && r.json?.uri?.startsWith('otpauth://totp/Intertwined:'), show(r));
  r = await call('POST', '/api/auth/mfa/enroll/start', undefined, U.token);
  const secret = r.json?.secret;
  check('starting again replaces the secret', r.status === 200 && secret !== firstSecret, show(r));
  r = await call('POST', '/api/auth/mfa/enroll/confirm', { code: '000000' }, U.token);
  check('a wrong code does not turn it on', r.status === 400 && r.json?.error === 'invalid_mfa_code', show(r));
  r = await call('POST', '/api/auth/mfa/enroll/confirm', { code: await freshCode(U.id, secret) }, U.token);
  if (!check('the right code turns it on and gives a verified session', r.status === 200 && !!r.json?.access_token && r.json?.user?.two_factor_enabled === true, show(r))) throw new Error('could not turn 2FA on');
  const verified = r.json.access_token;
  r = await call('POST', '/api/auth/refresh', { refresh_token: U.refresh });
  check('older sessions were signed out', r.status === 401, show(r));
  r = await call('GET', '/api/auth/mfa/status', undefined, verified);
  check('status says 2FA is on', r.json?.enabled === true, show(r));
  r = await call('POST', '/api/auth/mfa/enroll/start', undefined, verified);
  check('setting it up twice is refused (409)', r.status === 409, show(r));
  r = await call('POST', '/api/auth/mfa/recovery-codes', undefined, verified);
  const codes = r.json?.codes ?? [];
  check('10 recovery codes are made', r.status === 200 && codes.length === 10 && codes.every((c) => /^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(c)), show(r));
  r = await call('GET', '/api/auth/mfa/status', undefined, verified);
  check('10 recovery codes are left', r.json?.recovery_codes_remaining === 10, show(r));

  // ------------------------------------------------------------------ two-factor: signing in
  console.log('\nTwo-factor authentication: signing in');
  r = await call('POST', '/api/auth/login', { identifier: U.username, password: PASSWORD });
  const limited = r.json;
  check('the password alone only gives a limited session', r.status === 200 && limited?.mfa_required === true && !!limited?.access_token, show(r));
  r = await call('GET', '/api/books/trending', undefined, limited?.access_token);
  check('the limited session cannot read data (401 mfa_required)', r.status === 401 && r.json?.error === 'mfa_required', show(r));
  r = await call('POST', '/api/auth/mfa/recovery-codes', undefined, limited?.access_token);
  check('the limited session cannot make recovery codes', r.status === 401, show(r));
  r = await call('POST', '/api/account/delete', { password: PASSWORD }, limited?.access_token);
  check('the limited session cannot delete the account', r.status === 401, show(r));
  r = await call('GET', '/api/auth/me', undefined, limited?.access_token);
  check('the limited session can ask who it is', r.status === 200 && r.json?.user?.two_factor_enabled === true, show(r));
  r = await call('POST', '/api/auth/refresh', { refresh_token: limited?.refresh_token });
  const stillLimited = r.json;
  r = await call('GET', '/api/books/trending', undefined, stillLimited?.access_token);
  check('a limited session stays limited after refreshing', r.status === 401 && r.json?.error === 'mfa_required', show(r));

  r = await call('POST', '/api/auth/login', { identifier: U.email, password: PASSWORD });
  const pending = r.json;
  r = await call('POST', '/api/auth/mfa/verify', { code: '000000' }, pending?.access_token);
  check('a wrong code is refused', r.status === 400 && r.json?.error === 'invalid_mfa_code', show(r));
  const loginCode = await freshCode(U.id, secret);
  r = await call('POST', '/api/auth/mfa/verify', { code: loginCode, refresh_token: pending?.refresh_token }, pending?.access_token);
  check('the right code gives a full session', r.status === 200 && !!r.json?.access_token, show(r));
  const full = r.json?.access_token;
  r = await call('GET', '/api/books/trending', undefined, full);
  check('the full session can read data', r.status === 200 && Array.isArray(r.json), show(r));
  r = await call('POST', '/api/auth/mfa/verify', { code: loginCode }, pending?.access_token);
  check('the same code cannot be used twice', r.status === 400, show(r));
  r = await call('POST', '/api/auth/refresh', { refresh_token: pending?.refresh_token });
  check('the limited refresh token was cancelled by the verification', r.status === 401, show(r));

  // ------------------------------------------------------------------ two-factor: forgotten password
  console.log('\nTwo-factor authentication: forgotten password');
  r = await call('POST', '/api/auth/forgot-password', { email: U.email });
  const resetCode = r.json?.dev_code;
  r = await call('POST', '/api/auth/verify-reset-code', { email: U.email, code: resetCode });
  const resetToken = r.json?.reset_token;
  check('the e-mail code gives a reset ticket and says the authenticator code is still needed', r.status === 200 && !!resetToken && r.json?.mfa_required === true, show(r));
  r = await call('POST', '/api/auth/reset-password', { reset_token: resetToken, new_password: NEW_PASSWORD });
  check('a reset without the authenticator step is refused (403)', r.status === 403 && r.json?.error === 'mfa_required', show(r));
  r = await call('POST', '/api/auth/reset-password/mfa', { reset_token: resetToken, code: '000000' });
  check('a wrong authenticator code is refused', r.status === 400 && r.json?.error === 'invalid_mfa_code', show(r));
  r = await call('POST', '/api/auth/reset-password/mfa', { reset_token: resetToken, code: await freshCode(U.id, secret) });
  const resetTicket = r.json?.reset_token;
  check('the right code gives a ticket that may change the password', r.status === 200 && !!resetTicket && resetTicket !== resetToken, show(r));
  r = await call('POST', '/api/auth/reset-password', { reset_token: resetTicket, new_password: NEW_PASSWORD });
  check('the reset with that ticket works', r.status === 200, show(r));
  r = await call('POST', '/api/auth/login', { identifier: U.username, password: PASSWORD });
  check('the old password no longer works', r.status === 401, show(r));
  r = await call('POST', '/api/auth/login', { identifier: U.username, password: NEW_PASSWORD });
  const afterReset = r.json;
  check('the new password works (and asks for the code)', r.status === 200 && afterReset?.mfa_required === true, show(r));

  // ------------------------------------------------------------------ two-factor: phone lost
  console.log('\nTwo-factor authentication: phone lost (recovery code)');
  r = await call('POST', '/api/auth/mfa/recover', { code: 'AAAAA-BBBBB' }, afterReset?.access_token);
  check('a wrong recovery code is refused', r.status === 400 && r.json?.error === 'invalid_recovery_code', show(r));
  r = await call('POST', '/api/auth/mfa/recover', { code: codes[0]?.toLowerCase() }, afterReset?.access_token);
  check('a right recovery code works (even in small letters) and turns 2FA off', r.status === 200 && r.json?.user?.two_factor_enabled === false && !!r.json?.access_token, show(r));
  const recovered = r.json?.access_token;
  r = await call('GET', '/api/books/trending', undefined, recovered);
  check('the new session is a full session', r.status === 200, show(r));
  r = await call('GET', '/api/auth/mfa/status', undefined, recovered);
  check('2FA is off and the codes are gone', r.json?.enabled === false && r.json?.recovery_codes_remaining === 0, show(r));
  r = await call('POST', '/api/auth/mfa/recover', { code: codes[1] }, recovered);
  check('with 2FA off a recovery code does nothing', r.status === 400 && r.json?.error === 'mfa_not_enabled', show(r));
  r = await call('POST', '/api/auth/login', { identifier: U.username, password: NEW_PASSWORD });
  check('signing in is normal again', r.status === 200 && !r.json?.mfa_required, show(r));

  // ------------------------------------------------------------------ second account
  const V = await signUp('b');
  let vPassword = PASSWORD;

  console.log('\nChanging the password while signed in (the app\'s steps)');
  r = await call('POST', '/api/auth/verify-password', { password: 'wrong-password-1' }, V.token);
  check('step 1: a wrong current password is refused', r.status === 401, show(r));
  r = await call('POST', '/api/auth/verify-password', { password: vPassword }, V.token);
  check('step 1: the right current password is accepted', r.status === 200, show(r));
  r = await call('POST', '/api/auth/change-password/start', { current_password: vPassword }, V.token);
  const changeCode = r.json?.dev_code;
  check('step 2: a code is e-mailed', r.status === 200 && !!changeCode, show(r));
  r = await call('POST', '/api/auth/change-password/verify', { code: '000000' }, V.token);
  check('step 3: a wrong code is refused before the new password is asked', r.status === 400, show(r));
  r = await call('POST', '/api/auth/change-password/verify', { code: changeCode }, V.token);
  const changeToken = r.json?.change_token;
  check('step 3: the right code gives a ticket', r.status === 200 && !!changeToken, show(r));
  r = await call('POST', '/api/auth/change-password/finish', { change_token: 'garbage', new_password: NEW_PASSWORD }, V.token);
  check('step 4: a made-up ticket is refused', r.status === 400, show(r));
  r = await call('POST', '/api/auth/change-password/finish', { change_token: changeToken, new_password: NEW_PASSWORD }, V.token);
  check('step 4: the new password is saved and this device stays signed in', r.status === 200 && !!r.json?.access_token, show(r));
  V.token = r.json?.access_token;
  r = await call('POST', '/api/auth/login', { identifier: V.username, password: vPassword });
  check('the old password no longer works', r.status === 401, show(r));
  vPassword = NEW_PASSWORD;

  console.log('\nTwo-factor authentication: turning it off');
  r = await call('POST', '/api/auth/mfa/enroll/start', undefined, V.token);
  const vSecret = r.json?.secret;
  r = await call('POST', '/api/auth/mfa/enroll/confirm', { code: await freshCode(V.id, vSecret) }, V.token);
  const vFull = r.json?.access_token;
  check('second account: 2FA is on', r.status === 200 && !!vFull, show(r));
  r = await call('POST', '/api/auth/login', { identifier: V.username, password: vPassword });
  r = await call('DELETE', '/api/auth/mfa', undefined, r.json?.access_token);
  check('a limited session cannot turn 2FA off', r.status === 401, show(r));
  r = await call('DELETE', '/api/auth/mfa', undefined, vFull);
  check('a verified session can turn 2FA off', r.status === 200 && r.json?.user?.two_factor_enabled === false, show(r));
  r = await call('POST', '/api/auth/login', { identifier: V.username, password: vPassword });
  check('and signing in no longer asks for a code', r.status === 200 && !r.json?.mfa_required, show(r));
  const vToken = r.json?.access_token;

  // ------------------------------------------------------------------ delete account
  console.log('\nDeleting an account');
  r = await call('POST', '/api/account/delete', { password: 'wrong-password-1' }, vToken);
  check('a wrong password is refused', r.status === 401, show(r));
  r = await call('POST', '/api/account/delete', {}, vToken);
  check('no password is refused', r.status === 401, show(r));
  r = await send('POST', '/api/profiles/me/avatar', { raw: PNG, contentType: 'image/png', token: vToken });
  const vAvatar = r.json?.avatar_url;
  r = await call('POST', '/api/account/delete', { password: vPassword }, vToken);
  check('the right password deletes the account', r.status === 200 && r.json?.ok === true, show(r));
  r = await call('POST', '/api/auth/login', { identifier: V.username, password: vPassword });
  check('that account can no longer sign in', r.status === 401, show(r));
  r = await call('GET', '/api/auth/me', undefined, vToken);
  check('its old token stopped working', r.status === 401, show(r));
  check('its photo file was removed', vAvatar ? (await fetch(vAvatar).catch(() => null))?.status === 404 : false, vAvatar);

  r = await call('POST', '/api/auth/login', { identifier: U.username, password: NEW_PASSWORD });
  r = await call('POST', '/api/account/delete', { password: NEW_PASSWORD }, r.json?.access_token);
  check('the first test account is deleted too', r.status === 200, show(r));
} catch (err) {
  failed += 1;
  console.log(`\n  STOPPED: ${err.message}`);
}

console.log(`\n${passed} passed, ${failed} failed.`);
console.log('The test accounts delete themselves. If the run stopped early, remove what is left in pgAdmin:');
console.log("  delete from users where email like 'smoke%@example.com';");
process.exit(failed === 0 ? 0 : 1);
