import assert from 'node:assert/strict';
import test from 'node:test';
import { FailureTracker, rateLimit } from '../src/rateLimit.js';

test('FailureTracker locks a key after max failures and unlocks after lockMs', () => {
  let t = 1_000_000;
  const tracker = new FailureTracker({ max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000, now: () => t });

  for (let i = 0; i < 4; i++) tracker.recordFailure('ip|anna');
  assert.equal(tracker.lockedFor('ip|anna'), 0); // 4 failures: still allowed

  tracker.recordFailure('ip|anna'); // 5th
  assert.equal(tracker.lockedFor('ip|anna'), 15 * 60_000);
  assert.equal(tracker.lockedFor('ip|someone-else'), 0); // other keys unaffected

  t += 14 * 60_000;
  assert.ok(tracker.lockedFor('ip|anna') > 0);
  t += 2 * 60_000;
  assert.equal(tracker.lockedFor('ip|anna'), 0); // lock expired
});

test('FailureTracker: a success (reset) clears the counter', () => {
  const tracker = new FailureTracker({ max: 3 });
  tracker.recordFailure('k');
  tracker.recordFailure('k');
  tracker.reset('k');
  tracker.recordFailure('k');
  tracker.recordFailure('k');
  assert.equal(tracker.lockedFor('k'), 0);
});

test('FailureTracker: old failures fall out of the window', () => {
  let t = 0;
  const tracker = new FailureTracker({ max: 3, windowMs: 1000, now: () => t });
  tracker.recordFailure('k');
  tracker.recordFailure('k');
  t += 2000; // window passed
  tracker.recordFailure('k');
  assert.equal(tracker.lockedFor('k'), 0);
});

function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    set(k, v) { this.headers[k] = v; return this; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

test('rateLimit: allows max requests per window, then answers 429, then recovers', () => {
  let t = 0;
  const mw = rateLimit({ windowMs: 60_000, max: 3, now: () => t });
  const req = { ip: '1.2.3.4' };
  let passed = 0;
  for (let i = 0; i < 3; i++) mw(req, fakeRes(), () => passed++);
  assert.equal(passed, 3);

  const blocked = fakeRes();
  mw(req, blocked, () => assert.fail('should have been blocked'));
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.body.error, 'rate_limited');
  assert.ok(blocked.headers['Retry-After']);

  t += 61_000;
  mw(req, fakeRes(), () => passed++);
  assert.equal(passed, 4);
});

test('rateLimit counts each key separately', () => {
  const mw = rateLimit({ windowMs: 60_000, max: 1 });
  let passed = 0;
  mw({ ip: 'a' }, fakeRes(), () => passed++);
  mw({ ip: 'b' }, fakeRes(), () => passed++);
  assert.equal(passed, 2);
});
