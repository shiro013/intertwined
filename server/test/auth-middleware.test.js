import assert from 'node:assert/strict';
import test from 'node:test';

// The middleware reads the secret from the environment when it is first loaded.
process.env.JWT_SECRET = 'unit-test-secret-unit-test-secret-1234';
process.env.DATABASE_URL = 'postgresql://nobody@localhost:5432/none';

const { signJwt } = await import('../src/auth/jwt.js');
const { requireAuth, requireAuthAllowPending } = await import('../src/middleware/auth.js');

const secret = process.env.JWT_SECRET;
const tokenWith = (payload) => signJwt({ typ: 'access', sub: 'user-1', ...payload }, secret, 60);

/** Runs a middleware with a fake request; returns { req, error }. */
function run(middleware, header) {
  const req = { get: (name) => (name.toLowerCase() === 'authorization' ? header : undefined) };
  let error = null;
  middleware(req, {}, (err) => {
    error = err ?? null;
  });
  return { req, error };
}

test('a normal token passes and tells whether it passed 2FA', () => {
  const plain = run(requireAuth, `Bearer ${tokenWith({ mfa: false })}`);
  assert.equal(plain.error, null);
  assert.deepEqual(plain.req.user, { id: 'user-1', mfa: false, pending: false });
  const verified = run(requireAuth, `Bearer ${tokenWith({ mfa: true })}`);
  assert.equal(verified.req.user.mfa, true);
});

test('a limited (pending) token is refused by normal endpoints with mfa_required', () => {
  const { error } = run(requireAuth, `Bearer ${tokenWith({ mfa: false, pend: true })}`);
  assert.equal(error.status, 401);
  assert.equal(error.code, 'mfa_required');
});

test('a limited (pending) token is accepted where the code is entered', () => {
  const { req, error } = run(requireAuthAllowPending, `Bearer ${tokenWith({ mfa: false, pend: true })}`);
  assert.equal(error, null);
  assert.deepEqual(req.user, { id: 'user-1', mfa: false, pending: true });
});

test('missing, malformed, wrong-type and foreign tokens are all 401 unauthorized', () => {
  const foreign = signJwt({ typ: 'access', sub: 'user-1' }, 'another-secret-another-secret-another', 60);
  const wrongType = signJwt({ typ: 'reset', sub: 'user-1' }, secret, 60);
  for (const header of [undefined, '', 'Bearer', 'Bearer nonsense', `Basic ${tokenWith({})}`, `Bearer ${foreign}`, `Bearer ${wrongType}`]) {
    for (const middleware of [requireAuth, requireAuthAllowPending]) {
      const { error } = run(middleware, header);
      assert.equal(error?.status, 401, String(header));
      assert.equal(error?.code, 'unauthorized', String(header));
    }
  }
});
