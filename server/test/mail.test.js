import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { config } from '../src/config.js';
import { parseFrom, sendCodeEmail } from '../src/mail.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  config.brevoApiKey = '';
});

test('parseFrom splits "Name <address>" and accepts a bare address', () => {
  assert.deepEqual(parseFrom('Intertwined <me@example.com>'), { name: 'Intertwined', email: 'me@example.com' });
  assert.deepEqual(parseFrom('"My App" <a@b.co>'), { name: 'My App', email: 'a@b.co' });
  assert.deepEqual(parseFrom('plain@example.com'), { name: 'Intertwined', email: 'plain@example.com' });
});

test('with BREVO_API_KEY the code goes out through the Brevo HTTPS API', async () => {
  config.brevoApiKey = 'test-key';
  config.smtp.from = 'Intertwined <me@example.com>';
  let seen;
  globalThis.fetch = async (url, init) => {
    seen = { url, init };
    return { ok: true, text: async () => '' };
  };
  await sendCodeEmail('reader@example.com', '123456', 'signup');
  assert.equal(seen.url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(seen.init.headers['api-key'], 'test-key');
  const body = JSON.parse(seen.init.body);
  assert.deepEqual(body.sender, { name: 'Intertwined', email: 'me@example.com' });
  assert.deepEqual(body.to, [{ email: 'reader@example.com' }]);
  assert.match(body.textContent, /123456/);
});

test('a Brevo error is thrown, so the API can answer "email_failed"', async () => {
  config.brevoApiKey = 'test-key';
  globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => 'unauthorized' });
  await assert.rejects(() => sendCodeEmail('reader@example.com', '123456', 'signup'), /Brevo answered 401/);
});
