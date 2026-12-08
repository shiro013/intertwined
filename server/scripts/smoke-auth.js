// End-to-end check of the account API against a RUNNING server.
//   1. In server/.env set DEV_EXPOSE_CODES=true, then start the server: npm run dev
//   2. In another terminal:  npm run smoke
const base = process.env.API_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;

let passed = 0;
let failed = 0;

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, json };
}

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
const show = (r) => `HTTP ${r.status} ${JSON.stringify(r.json)}`;

const suffix = Date.now().toString(36);
const username = `smoke_${suffix}`;
const email = `smoke_${suffix}@example.com`;
const password = 'Smoke-test-9x';
const newPassword = 'Another-pass-7y';
const thirdPassword = 'Third-secret-5z';

console.log(`Testing ${base} with account ${username} <${email}>\n`);

try {
  console.log('Health');
  let r = await call('GET', '/api/health');
  if (!check('server and database are reachable', r.status === 200 && r.json?.status === 'ok', show(r))) {
    throw new Error('Server not reachable. Is "npm run dev" running, and is DATABASE_URL correct?');
  }

  console.log('\nSign-up');
  r = await call('GET', `/api/auth/username-available?username=${username}`);
  check('a new username is available', r.json?.available === true, show(r));

  r = await call('POST', '/api/auth/register', { email, username, password: 'short' });
  check('a weak password is refused', r.status === 400, show(r));

  r = await call('POST', '/api/auth/register', { email, username, password });
  if (!check('register succeeds', r.status === 201, show(r))) throw new Error('register failed');
  let code = r.json.dev_code;
  if (!code) throw new Error('No dev_code in the response. Set DEV_EXPOSE_CODES=true in server/.env and restart the server.');

  r = await call('POST', '/api/auth/login', { identifier: email, password });
  check('login before verifying the e-mail is refused', r.status === 403 && r.json?.error === 'email_not_verified', show(r));
  code = r.json?.dev_code ?? code; // the refusal sends a fresh code

  r = await call('POST', '/api/auth/verify-email', { email, code: code === '000000' ? '111111' : '000000' });
  check('a wrong code is refused', r.status === 400 && r.json?.error === 'invalid_code', show(r));

  r = await call('POST', '/api/auth/verify-email', { email, code });
  check('the right code verifies the account and signs in', r.status === 200 && !!r.json?.access_token, show(r));
  let tokens = r.json;
  check('the answer contains the profile', tokens?.profile?.username === username, show(r));

  r = await call('GET', `/api/auth/username-available?username=${username}`);
  check('the username is now taken', r.json?.available === false, show(r));

  console.log('\nSigned-in requests');
  r = await call('GET', '/api/auth/me', undefined, tokens.access_token);
  check('/me returns the account', r.status === 200 && r.json?.user?.email === email, show(r));
  r = await call('GET', '/api/auth/me');
  check('/me without a token is refused', r.status === 401, show(r));
  r = await call('GET', '/api/auth/me', undefined, 'not.a.token');
  check('/me with a bad token is refused', r.status === 401, show(r));

  console.log('\nLogin');
  r = await call('POST', '/api/auth/login', { identifier: email, password });
  check('login with e-mail works', r.status === 200 && !!r.json?.access_token, show(r));
  r = await call('POST', '/api/auth/login', { identifier: username.toUpperCase(), password });
  check('login with username works (any letter case)', r.status === 200 && !!r.json?.access_token, show(r));
  r = await call('POST', '/api/auth/login', { identifier: email, password: 'Wrong-password-1' });
  check('a wrong password is refused', r.status === 401 && r.json?.error === 'invalid_credentials', show(r));
  r = await call('POST', '/api/auth/login', { identifier: 'nobody_here', password });
  check('an unknown user gets the same refusal', r.status === 401 && r.json?.error === 'invalid_credentials', show(r));

  console.log('\nProfile');
  r = await call('PATCH', '/api/profiles/me', {
    full_name: 'Smoke Tester',
    bio: 'Testing the API',
    favorite_genres: ['Fantasy', 'Horror'],
    favorite_authors: ['Tolkien'],
    onboarding_completed: true,
  }, tokens.access_token);
  check('profile can be edited', r.status === 200 && r.json?.full_name === 'Smoke Tester' && r.json?.onboarding_completed === true, show(r));
  r = await call('GET', '/api/profiles/me', undefined, tokens.access_token);
  check('the changes are saved', r.json?.favorite_genres?.length === 2 && r.json?.bio === 'Testing the API', show(r));
  r = await call('PATCH', '/api/profiles/me', { favorite_genres: 'not a list' }, tokens.access_token);
  check('invalid profile data is refused', r.status === 400, show(r));
  const myId = tokens.user?.id;
  r = await call('GET', `/api/profiles/${myId}`, undefined, tokens.access_token);
  check("a profile can be opened by id", r.status === 200 && r.json?.username === username, show(r));
  r = await call('GET', '/api/profiles/not-a-uuid', undefined, tokens.access_token);
  check('a malformed id gives 404', r.status === 404, show(r));

  console.log('\nSessions');
  const oldRefresh = tokens.refresh_token;
  r = await call('POST', '/api/auth/refresh', { refresh_token: oldRefresh });
  check('refresh gives new tokens', r.status === 200 && !!r.json?.refresh_token, show(r));
  const newRefresh = r.json?.refresh_token;
  r = await call('POST', '/api/auth/refresh', { refresh_token: oldRefresh });
  check('an already-used refresh token is refused', r.status === 401, show(r));

  console.log('\nForgotten password');
  r = await call('POST', '/api/auth/forgot-password', { email });
  check('forgot-password accepts the e-mail', r.status === 200, show(r));
  code = r.json?.dev_code;
  r = await call('POST', '/api/auth/forgot-password', { email: 'nobody@example.com' });
  check('an unknown e-mail gets the same answer', r.status === 200 && !r.json?.dev_code, show(r));
  r = await call('POST', '/api/auth/verify-reset-code', { email, code: code === '000000' ? '111111' : '000000' });
  check('a wrong reset code is refused', r.status === 400, show(r));
  r = await call('POST', '/api/auth/verify-reset-code', { email, code });
  check('the right reset code gives a reset ticket', r.status === 200 && !!r.json?.reset_token, show(r));
  const resetToken = r.json?.reset_token;
  r = await call('POST', '/api/auth/reset-password', { reset_token: resetToken, new_password: 'weak' });
  check('a weak new password is refused', r.status === 400, show(r));
  r = await call('POST', '/api/auth/reset-password', { reset_token: resetToken, new_password: newPassword });
  check('the password is reset', r.status === 200, show(r));
  r = await call('POST', '/api/auth/reset-password', { reset_token: resetToken, new_password: thirdPassword });
  check('the same ticket cannot be used twice', r.status === 400, show(r));
  r = await call('POST', '/api/auth/refresh', { refresh_token: newRefresh });
  check('all sessions were signed out by the reset', r.status === 401, show(r));
  r = await call('POST', '/api/auth/login', { identifier: email, password });
  check('the old password no longer works', r.status === 401, show(r));
  r = await call('POST', '/api/auth/login', { identifier: email, password: newPassword });
  check('the new password works', r.status === 200 && !!r.json?.access_token, show(r));
  tokens = r.json;

  console.log('\nChange password (signed in)');
  r = await call('POST', '/api/auth/change-password/start', { current_password: 'Wrong-password-1' }, tokens.access_token);
  check('a wrong current password is refused', r.status === 401, show(r));
  r = await call('POST', '/api/auth/change-password/start', { current_password: newPassword }, tokens.access_token);
  check('the right current password sends a code', r.status === 200 && !!r.json?.dev_code, show(r));
  code = r.json?.dev_code;
  r = await call('POST', '/api/auth/change-password/finish', { code: code === '000000' ? '111111' : '000000', new_password: thirdPassword }, tokens.access_token);
  check('a wrong code is refused', r.status === 400, show(r));
  r = await call('POST', '/api/auth/change-password/finish', { code, new_password: thirdPassword }, tokens.access_token);
  check('the password is changed and a new session is returned', r.status === 200 && !!r.json?.access_token, show(r));
  tokens = r.json;

  console.log('\nLogout');
  r = await call('POST', '/api/auth/logout', { refresh_token: tokens.refresh_token });
  check('logout works', r.status === 200, show(r));
  r = await call('POST', '/api/auth/refresh', { refresh_token: tokens.refresh_token });
  check('the logged-out session cannot be renewed', r.status === 401, show(r));
} catch (err) {
  failed += 1;
  console.log(`\n  STOPPED: ${err.message}`);
}

console.log(`\n${passed} passed, ${failed} failed.`);
console.log(`Clean up the test account in psql/pgAdmin with:  delete from users where email = '${email}';`);
process.exit(failed === 0 ? 0 : 1);
