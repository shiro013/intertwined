import assert from 'node:assert/strict';
import test from 'node:test';
import { dummyVerify, hashPassword, verifyPassword } from '../src/auth/password.js';

test('the right password verifies, a wrong one does not', async () => {
  const hash = await hashPassword('Correct-horse-9');
  assert.equal(await verifyPassword('Correct-horse-9', hash), true);
  assert.equal(await verifyPassword('correct-horse-9', hash), false);
  assert.equal(await verifyPassword('', hash), false);
});

test('the hash is salted: the same password gives different hashes', async () => {
  const a = await hashPassword('Same-password-1');
  const b = await hashPassword('Same-password-1');
  assert.notEqual(a, b);
  assert.equal(await verifyPassword('Same-password-1', a), true);
  assert.equal(await verifyPassword('Same-password-1', b), true);
});

test('the stored hash never contains the password', async () => {
  const hash = await hashPassword('Visible-secret-7');
  assert.equal(hash.includes('Visible-secret-7'), false);
  assert.ok(hash.startsWith('scrypt$'));
});

test('a malformed stored value is simply "not a match"', async () => {
  for (const stored of [undefined, null, '', 'plaintext', 'bcrypt$a$b', 'scrypt$1$2$3$4']) {
    assert.equal(await verifyPassword('x', stored), false);
  }
});

test('dummyVerify runs without throwing', async () => {
  await dummyVerify('anything');
});
