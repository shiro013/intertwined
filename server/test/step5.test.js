import assert from 'node:assert/strict';
import test from 'node:test';
import {
  base32Decode,
  base32Encode,
  currentStep,
  generateSecret,
  generateTotp,
  hotp,
  otpauthUri,
  verifyTotp,
} from '../src/auth/totp.js';
import { RECOVERY_CODE_COUNT, formatRecoveryCode, generateRecoveryCodes, normalizeRecoveryCode } from '../src/auth/recovery.js';
import { absolutizeAvatars, avatarFileName, detectImageType, isOwnAvatarPath } from '../src/auth/avatar.js';

// RFC 6238 test secret: the ASCII text "12345678901234567890"
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

test('base32 matches the RFC 4648 examples and round-trips', () => {
  assert.equal(base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI');
  assert.equal(base32Decode('MZXW6YTBOI').toString(), 'foobar');
  assert.equal(base32Decode('mzxw 6ytb-oi==').toString(), 'foobar');
  assert.throws(() => base32Decode('abc1'));
  const random = Buffer.from([0, 255, 17, 3, 200, 9, 9]);
  assert.deepEqual(base32Decode(base32Encode(random)), random);
});

test('HOTP matches the RFC 4226 test values', () => {
  const secret = Buffer.from('12345678901234567890');
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  expected.forEach((code, counter) => assert.equal(hotp(secret, counter), code));
});

test('TOTP matches the RFC 6238 test values (last 6 digits)', () => {
  const at = (seconds) => generateTotp(RFC_SECRET, { nowMs: seconds * 1000 });
  assert.equal(at(59), '287082');
  assert.equal(at(1111111109), '081804');
  assert.equal(at(1111111111), '050471');
  assert.equal(at(1234567890), '005924');
  assert.equal(at(2000000000), '279037');
});

test('verifyTotp accepts one window either side and nothing further', () => {
  const nowMs = 1_700_000_000_000;
  const code = (offset) => generateTotp(RFC_SECRET, { nowMs, offsetSteps: offset });
  const now = currentStep(nowMs);
  assert.equal(verifyTotp(RFC_SECRET, code(0), { nowMs }), now);
  assert.equal(verifyTotp(RFC_SECRET, code(-1), { nowMs }), now - 1);
  assert.equal(verifyTotp(RFC_SECRET, code(1), { nowMs }), now + 1);
  assert.equal(verifyTotp(RFC_SECRET, code(2), { nowMs }), null);
  assert.equal(verifyTotp(RFC_SECRET, code(-2), { nowMs }), null);
});

test('verifyTotp refuses a code that was already used (minStep)', () => {
  const nowMs = 1_700_000_000_000;
  const code = generateTotp(RFC_SECRET, { nowMs });
  const step = verifyTotp(RFC_SECRET, code, { nowMs });
  assert.equal(verifyTotp(RFC_SECRET, code, { nowMs, minStep: step }), null);
  assert.equal(verifyTotp(RFC_SECRET, generateTotp(RFC_SECRET, { nowMs, offsetSteps: 1 }), { nowMs, minStep: step }), step + 1);
});

test('verifyTotp refuses malformed input', () => {
  for (const bad of ['', '12345', '1234567', 'abcdef', null, undefined, 123456.5]) {
    assert.equal(verifyTotp(RFC_SECRET, bad), null);
  }
  assert.equal(verifyTotp('not base32 !!', '123456'), null);
  const nowMs = 1_700_000_000_000;
  const spaced = generateTotp(RFC_SECRET, { nowMs });
  assert.equal(verifyTotp(RFC_SECRET, `${spaced.slice(0, 3)} ${spaced.slice(3)}`, { nowMs }), currentStep(nowMs));
});

test('generateSecret gives 32 base32 characters, always different', () => {
  const a = generateSecret();
  assert.match(a, /^[A-Z2-7]{32}$/);
  assert.notEqual(a, generateSecret());
});

test('otpauthUri has what authenticator apps need', () => {
  const uri = otpauthUri({ secret: 'ABCDEFGH', account: 'me@example.com' });
  assert.ok(uri.startsWith('otpauth://totp/Intertwined:me%40example.com?'));
  for (const part of ['secret=ABCDEFGH', 'issuer=Intertwined', 'digits=6', 'period=30']) assert.ok(uri.includes(part), part);
});

test('recovery codes: 10 unique, readable, and typed-in forms are understood', () => {
  const codes = generateRecoveryCodes();
  assert.equal(codes.length, RECOVERY_CODE_COUNT);
  assert.equal(new Set(codes).size, RECOVERY_CODE_COUNT);
  for (const code of codes) assert.match(code, /^[A-HJ-NP-Z2-9]{10}$/);
  const shown = formatRecoveryCode(codes[0]);
  assert.match(shown, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.equal(normalizeRecoveryCode(shown.toLowerCase()), codes[0]);
  assert.equal(normalizeRecoveryCode(` ${shown.replace('-', ' ')} `), codes[0]);
  for (const bad of ['', 'SHORT', 'ABCDE-FGHI0', 'ABCDE-FGHIO', null, 12345678901]) assert.equal(normalizeRecoveryCode(bad), null);
});

test('detectImageType trusts the bytes, not the label', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)]);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(12)]);
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(4)]);
  assert.equal(detectImageType(png), 'png');
  assert.equal(detectImageType(jpg), 'jpg');
  assert.equal(detectImageType(webp), 'webp');
  assert.equal(detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(detectImageType(Buffer.from('GIF89a......')), null);
  assert.equal(detectImageType(Buffer.alloc(3)), null);
  assert.equal(detectImageType('png'), null);
});

test('avatar paths: only files the server made itself are accepted', () => {
  const id = '2da61b17-f420-46e8-9636-b18ae66c8120';
  const name = avatarFileName(id, 'a1b2c3d4e5f60718', 'png');
  assert.equal(isOwnAvatarPath(`/uploads/avatars/${name}`), true);
  for (const bad of [
    null,
    'https://x.supabase.co/storage/v1/object/public/avatars/a.png',
    '/uploads/avatars/../../.env',
    `/uploads/avatars/${id}-short.png`,
    `/uploads/avatars/${id}-a1b2c3d4e5f60718.svg`,
    `/uploads/other/${name}`,
  ]) {
    assert.equal(isOwnAvatarPath(bad), false, String(bad));
  }
});

test('absolutizeAvatars only touches avatar_url fields that start with /uploads/', () => {
  const when = new Date('2026-01-01T00:00:00Z');
  const body = {
    avatar_url: '/uploads/avatars/a.png',
    created_at: when,
    items: [
      { avatar_url: 'https://old.example/pic.png', text: '/uploads/avatars/not-an-avatar.png' },
      { profile: { avatar_url: '/uploads/avatars/b.webp' } },
      { avatar_url: null },
    ],
  };
  const out = absolutizeAvatars(body, 'http://localhost:3000');
  assert.equal(out.avatar_url, 'http://localhost:3000/uploads/avatars/a.png');
  assert.equal(out.created_at, when);
  assert.equal(out.items[0].avatar_url, 'https://old.example/pic.png');
  assert.equal(out.items[0].text, '/uploads/avatars/not-an-avatar.png');
  assert.equal(out.items[1].profile.avatar_url, 'http://localhost:3000/uploads/avatars/b.webp');
  assert.equal(out.items[2].avatar_url, null);
  assert.equal(body.avatar_url, '/uploads/avatars/a.png'); // the original is not changed
  assert.equal(absolutizeAvatars('text', 'x'), 'text');
});
