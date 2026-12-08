import assert from 'node:assert/strict';
import test from 'node:test';
import { signJwt, verifyJwt } from '../src/auth/jwt.js';

const secret = 'a-test-secret-that-is-long-enough-0123456789';

test('a signed token verifies and returns its payload', () => {
  const token = signJwt({ sub: 'user-1', typ: 'access' }, secret, 60);
  const payload = verifyJwt(token, secret);
  assert.equal(payload.sub, 'user-1');
  assert.equal(payload.typ, 'access');
});

test('a token signed with another secret is rejected', () => {
  const token = signJwt({ sub: 'user-1' }, secret, 60);
  assert.equal(verifyJwt(token, 'another-secret-another-secret-123456'), null);
});

test('a token whose payload was edited is rejected', () => {
  const [h, , s] = signJwt({ sub: 'user-1' }, secret, 60).split('.');
  const forged = Buffer.from(JSON.stringify({ sub: 'admin', exp: 9999999999 })).toString('base64url');
  assert.equal(verifyJwt(`${h}.${forged}.${s}`, secret), null);
});

test('an expired token is rejected', () => {
  const token = signJwt({ sub: 'user-1' }, secret, -10);
  assert.equal(verifyJwt(token, secret), null);
});

test('alg "none" tokens are rejected', () => {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ sub: 'user-1', exp: 9999999999 })).toString('base64url');
  assert.equal(verifyJwt(`${header}.${body}.`, secret), null);
});

test('garbage input never throws', () => {
  for (const bad of [undefined, null, '', 'abc', 'a.b', 'a.b.c', '....', 12345]) {
    assert.equal(verifyJwt(bad, secret), null);
  }
});
