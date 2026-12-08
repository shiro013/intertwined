// Authenticator-app codes (TOTP, RFC 6238) built on Node's own crypto: no extra package needed.
// Works with Google Authenticator, Microsoft Authenticator, Authy, 1Password ... (SHA-1, 6 digits, 30 seconds).
import crypto from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_SECONDS = 30;
export const DIGITS = 6;

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Spaces, dashes, "=" padding and lower case are accepted. Throws on any other character. */
export function base32Decode(text) {
  const clean = String(text).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of clean) {
    const index = ALPHABET.indexOf(ch);
    if (index === -1) throw new Error('Not a valid base32 text.');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** A new random secret: 20 bytes = 160 bits, written as 32 letters/digits (what the QR code carries). */
export const generateSecret = () => base32Encode(crypto.randomBytes(20));

export function hotp(secretBuffer, counter, digits = DIGITS) {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', secretBuffer).update(message).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export const currentStep = (nowMs = Date.now()) => Math.floor(nowMs / 1000 / STEP_SECONDS);

/** The code the authenticator app shows right now (offsetSteps = a neighbouring 30-second window). */
export function generateTotp(secretBase32, { nowMs = Date.now(), offsetSteps = 0 } = {}) {
  return hotp(base32Decode(secretBase32), currentStep(nowMs) + offsetSteps);
}

/**
 * Checks a 6-digit code. Accepts the current 30-second window and one on each side (clock drift).
 * Only steps AFTER `minStep` count, so a code that was already used cannot be used again.
 * Returns the step number that matched, or null.
 */
export function verifyTotp(secretBase32, code, { nowMs = Date.now(), window = 1, minStep = -1 } = {}) {
  const text = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(text)) return null;
  let secret;
  try {
    secret = base32Decode(secretBase32);
  } catch {
    return null;
  }
  const given = Buffer.from(text);
  const now = currentStep(nowMs);
  let matched = null;
  for (let step = now - window; step <= now + window; step += 1) {
    if (step <= minStep) continue;
    // every window is compared in constant time; the first match is kept
    const same = crypto.timingSafeEqual(given, Buffer.from(hotp(secret, step)));
    if (same && matched === null) matched = step;
  }
  return matched;
}

/** The text inside the QR code. Authenticator apps read it and add the account. */
export function otpauthUri({ secret, account, issuer = 'Intertwined' }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}
