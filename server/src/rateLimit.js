/**
 * Remembers failed attempts per key (for example "ip|username"). After `max` failures within
 * `windowMs` the key is locked for `lockMs`. In memory: it resets when the server restarts.
 */
export class FailureTracker {
  constructor({ max = 5, windowMs = 15 * 60_000, lockMs = 15 * 60_000, now = () => Date.now() } = {}) {
    this.max = max;
    this.windowMs = windowMs;
    this.lockMs = lockMs;
    this.now = now;
    this.entries = new Map();
  }

  /** Milliseconds left until the key may try again (0 = not locked). */
  lockedFor(key) {
    const entry = this.entries.get(key);
    if (!entry || !entry.lockedUntil) return 0;
    const left = entry.lockedUntil - this.now();
    if (left <= 0) {
      this.entries.delete(key);
      return 0;
    }
    return left;
  }

  recordFailure(key) {
    const t = this.now();
    let entry = this.entries.get(key);
    if (!entry || t - entry.firstAt > this.windowMs) {
      entry = { count: 0, firstAt: t, lockedUntil: 0 };
      this.entries.set(key, entry);
    }
    entry.count += 1;
    if (entry.count >= this.max) entry.lockedUntil = t + this.lockMs;
    if (this.entries.size > 10_000) this._prune();
  }

  reset(key) {
    this.entries.delete(key);
  }

  _prune() {
    const t = this.now();
    for (const [key, entry] of this.entries) {
      if (t - entry.firstAt > this.windowMs && entry.lockedUntil <= t) this.entries.delete(key);
    }
  }
}

/**
 * Express middleware: at most `max` requests per `windowMs` for each key
 * (the client IP by default). Answers 429 when the limit is exceeded.
 */
export function rateLimit({
  windowMs,
  max,
  keyFn = (req) => req.ip,
  message = 'Too many requests. Please slow down and try again shortly.',
  now = () => Date.now(),
}) {
  const hits = new Map();
  return (req, res, next) => {
    const t = now();
    const key = keyFn(req);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= t) {
      entry = { count: 0, resetAt: t + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (hits.size > 10_000) {
      for (const [k, e] of hits) if (e.resetAt <= t) hits.delete(k);
    }
    if (entry.count > max) {
      const retryAfter = Math.ceil((entry.resetAt - t) / 1000);
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ error: 'rate_limited', message, retry_after_seconds: retryAfter });
    }
    next();
  };
}
