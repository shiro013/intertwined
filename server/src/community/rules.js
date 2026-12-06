// Small input rules shared by the community routes. Pure functions (easy to test).

/** Trimmed text between min and max characters, or null when it is not acceptable. */
export function cleanText(value, { min = 1, max = 2000 } = {}) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text.length >= min && text.length <= max ? text : null;
}

/** Club names: extra spaces are squeezed, 2-80 characters. */
export function cleanClubName(value) {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  return name.length >= 2 && name.length <= 80 ? name : null;
}

/** ?limit=... with a default and a maximum. */
export function parseLimit(value, fallback = 20, max = 50) {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

/**
 * ?before=<ISO time> for "older than this" paging.
 * Returns the text itself (its microseconds are kept), null when missing, false when it is not a time.
 */
export function parseBefore(value) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  if (text.length > 40 || Number.isNaN(Date.parse(text))) return false;
  return text;
}

/** % and _ are wildcards in LIKE; make them ordinary letters. */
export function escapeLike(term) {
  return String(term).replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}
