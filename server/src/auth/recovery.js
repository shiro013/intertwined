// Recovery codes: for the day the phone with the authenticator app is lost.
import crypto from 'node:crypto';

// No I, O, 0 or 1: they are easy to mix up when copied by hand.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const RECOVERY_CODE_COUNT = 10;
const LENGTH = 10;

function randomCode() {
  let out = '';
  for (let i = 0; i < LENGTH; i += 1) out += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return out;
}

/** Shown to the person as XXXXX-XXXXX. */
export const formatRecoveryCode = (code) => `${code.slice(0, 5)}-${code.slice(5)}`;

/** The plain (unformatted) codes. Only their hashes are stored. */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT) {
  const codes = new Set();
  while (codes.size < count) codes.add(randomCode());
  return [...codes];
}

/** "abcde-23456" / "ABCDE 23456" -> "ABCDE23456". Returns null when it cannot be a code. */
export function normalizeRecoveryCode(input) {
  const code = String(input ?? '').toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== LENGTH) return null;
  for (const ch of code) if (!ALPHABET.includes(ch)) return null;
  return code;
}
