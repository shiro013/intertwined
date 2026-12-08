// Input rules. They mirror lib/core/utils/validators.dart in the Flutter app, so the app and the
// server always agree. The server is the one that really enforces them.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-zA-Z0-9_.]{3,20}$/;
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789',
  '1234567890', 'qwertyui', 'qwerty123', 'iloveyou', 'abc12345',
  'letmein1', 'admin123', 'welcome1', '11111111', 'asdfghjk',
]);

export const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase();

export function validateEmail(value) {
  const v = String(value ?? '').trim();
  if (!v) return 'Enter your email';
  if (!EMAIL_RE.test(v)) return 'Enter a valid email address';
  return null;
}

export function validateUsername(value) {
  const v = String(value ?? '').trim();
  if (!v) return 'Choose a username';
  if (!USERNAME_RE.test(v)) return 'Use 3-20 characters: letters, numbers, "_" or "."';
  return null;
}

export function validatePassword(value, { username = '' } = {}) {
  const v = String(value ?? '');
  if (v.length < 8) return 'Use at least 8 characters';
  if (v.length > 72) return 'Use at most 72 characters';
  if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) return 'Include at least one letter and one number';
  if (COMMON_PASSWORDS.has(v.toLowerCase())) return 'That password is too common';
  const u = String(username).trim().toLowerCase();
  if (u.length >= 3 && v.toLowerCase().includes(u)) return 'Your password should not contain your username';
  return null;
}

/** A list of short strings (genres, authors). Returns the cleaned list, or null if it is invalid. */
export function cleanStringList(value, { maxItems = 20, maxLength = 60 } = {}) {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    const s = item.trim();
    if (s.length === 0) continue;
    if (s.length > maxLength) return null;
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

export const isUuid = (value) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value ?? ''));
