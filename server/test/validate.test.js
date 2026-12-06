import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanStringList,
  isUuid,
  normalizeEmail,
  validateEmail,
  validatePassword,
  validateUsername,
} from '../src/validate.js';

test('email: accepts normal addresses and rejects broken ones', () => {
  assert.equal(validateEmail('anna@example.com'), null);
  assert.equal(validateEmail('  anna@example.com  '), null);
  assert.ok(validateEmail(''));
  assert.ok(validateEmail('anna'));
  assert.ok(validateEmail('anna@example'));
  assert.ok(validateEmail('an na@example.com'));
});

test('normalizeEmail trims and lower-cases', () => {
  assert.equal(normalizeEmail('  Anna@Example.COM '), 'anna@example.com');
  assert.equal(normalizeEmail(undefined), '');
});

test('username: 3-20 letters, digits, underscore or dot', () => {
  for (const ok of ['abc', 'john_doe', 'anna.k', 'A1_b2.c3', 'a'.repeat(20)]) {
    assert.equal(validateUsername(ok), null, ok);
  }
  for (const bad of ['', 'ab', 'a'.repeat(21), 'has space', 'a@b', 'tilde~', 'emoji\u{1F600}x']) {
    assert.ok(validateUsername(bad), bad);
  }
});

test('password: same rules as the Flutter app', () => {
  assert.equal(validatePassword('Correct-horse-9'), null);
  assert.ok(validatePassword('short1'));
  assert.ok(validatePassword('a'.repeat(73) + '1'));
  assert.ok(validatePassword('onlyletters'));
  assert.ok(validatePassword('12345678'));
  assert.ok(validatePassword('Password123')); // contains a common password only if exact
  assert.equal(validatePassword('Password123x'), null);
  assert.ok(validatePassword('password123')); // exactly a common password
  assert.ok(validatePassword('johndoe-2024', { username: 'JohnDoe' }));
  assert.equal(validatePassword('johndoe-2024', { username: 'jo' }), null);
});

test('cleanStringList trims, drops blanks and duplicates, and rejects bad input', () => {
  assert.deepEqual(cleanStringList([' Fantasy ', 'Horror', '', 'Fantasy']), ['Fantasy', 'Horror']);
  assert.equal(cleanStringList('Fantasy'), null);
  assert.equal(cleanStringList([1, 2]), null);
  assert.equal(cleanStringList(Array(21).fill('x')), null);
  assert.equal(cleanStringList(['x'.repeat(61)]), null);
  assert.deepEqual(cleanStringList([]), []);
});

test('isUuid', () => {
  assert.equal(isUuid('3f2c9a64-5b1e-4c7a-9d3e-0a1b2c3d4e5f'), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(isUuid(undefined), false);
});
