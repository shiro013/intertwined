import assert from 'node:assert/strict';
import test from 'node:test';
import { generateCode, hashCode, hashesEqual, randomToken, sha256Hex } from '../src/auth/code-utils.js';

test('generateCode: always 6 digits', () => {
  for (let i = 0; i < 500; i++) assert.match(generateCode(), /^\d{6}$/);
});

test('generateCode: not constant', () => {
  const seen = new Set(Array.from({ length: 50 }, generateCode));
  assert.ok(seen.size > 30);
});

test('hashCode: deterministic, and bound to user, purpose and secret', () => {
  const base = hashCode('secret', 'user-1', 'signup', '123456');
  assert.equal(base, hashCode('secret', 'user-1', 'signup', '123456'));
  assert.notEqual(base, hashCode('secret', 'user-2', 'signup', '123456'));
  assert.notEqual(base, hashCode('secret', 'user-1', 'reset_password', '123456'));
  assert.notEqual(base, hashCode('other', 'user-1', 'signup', '123456'));
  assert.notEqual(base, hashCode('secret', 'user-1', 'signup', '123457'));
});

test('hashesEqual compares safely', () => {
  const a = hashCode('s', 'u', 'signup', '111111');
  assert.equal(hashesEqual(a, a), true);
  assert.equal(hashesEqual(a, hashCode('s', 'u', 'signup', '222222')), false);
  assert.equal(hashesEqual(a, 'abcd'), false);
  assert.equal(hashesEqual('', ''), false);
});

test('sha256Hex and randomToken', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.notEqual(randomToken(), randomToken());
  assert.ok(randomToken(48).length >= 60);
});
