import crypto from 'node:crypto';

/** A 6-digit code, drawn with a cryptographically secure generator. */
export function generateCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Keyed hash, so a leaked database does not reveal codes that are still valid. */
export function hashCode(secret, userId, purpose, code) {
  return crypto.createHmac('sha256', secret).update(`${userId}:${purpose}:${code}`).digest('hex');
}

export function hashesEqual(aHex, bHex) {
  const a = Buffer.from(String(aHex), 'hex');
  const b = Buffer.from(String(bHex), 'hex');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

export const sha256Hex = (value) => crypto.createHash('sha256').update(value).digest('hex');
export const randomToken = (bytes = 48) => crypto.randomBytes(bytes).toString('base64url');
