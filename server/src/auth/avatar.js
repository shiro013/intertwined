// Profile photos: what is allowed, how files are named, and how the stored path becomes a full URL.

/** Looks at the first bytes (not at what the client claims). Returns 'jpg', 'png', 'webp' or null. */
export function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

export const AVATAR_URL_PREFIX = '/uploads/avatars/';

/** A new name for every upload, so browsers never show an old photo from their cache. */
export const avatarFileName = (userId, randomHex, type) => `${userId}-${randomHex}.${type}`;

const OWN_FILE = /^\/uploads\/avatars\/[0-9a-f-]{36}-[0-9a-f]{16}\.(jpg|png|webp)$/;

/** True only for a path this server created itself (so a stored value can never point to another file). */
export const isOwnAvatarPath = (value) => typeof value === 'string' && OWN_FILE.test(value);

/**
 * The database keeps "/uploads/avatars/xyz.png". Before an answer leaves the server, every
 * `avatar_url` that starts with /uploads/ gets the server's address in front, so the app can show it.
 * Only fields named avatar_url are touched (a quote that happens to start with "/uploads/" is not).
 */
export function absolutizeAvatars(value, base) {
  if (Array.isArray(value)) return value.map((item) => absolutizeAvatars(item, base));
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] =
        key === 'avatar_url' && typeof item === 'string' && item.startsWith('/uploads/')
          ? base + item
          : absolutizeAvatars(item, base);
    }
    return out;
  }
  return value;
}
