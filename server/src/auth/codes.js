import { config } from '../config.js';
import { query } from '../db.js';
import { generateCode, hashCode, hashesEqual } from './code-utils.js';

const CODE_TTL_MINUTES = 15;
const MAX_ATTEMPTS = 5;

/** Creates a fresh code (older unused ones stop working) and returns it in plain text. */
export async function issueCode(userId, purpose) {
  await query(
    'update email_codes set used_at = now() where user_id = $1 and purpose = $2 and used_at is null',
    [userId, purpose],
  );
  const code = generateCode();
  await query(
    `insert into email_codes (user_id, purpose, code_hash, expires_at)
     values ($1, $2, $3, now() + make_interval(mins => $4))`,
    [userId, purpose, hashCode(config.jwtSecret, userId, purpose, code), CODE_TTL_MINUTES],
  );
  return code;
}

/** Returns 'ok' | 'invalid_code' | 'code_expired' | 'too_many_attempts'. A correct code works once. */
export async function checkCode(userId, purpose, code) {
  const { rows } = await query(
    `select id, code_hash, expires_at, attempts
       from email_codes
      where user_id = $1 and purpose = $2 and used_at is null
      order by created_at desc
      limit 1`,
    [userId, purpose],
  );
  const row = rows[0];
  if (!row) return 'invalid_code';
  if (new Date(row.expires_at) <= new Date()) return 'code_expired';
  if (row.attempts >= MAX_ATTEMPTS) return 'too_many_attempts';

  const given = hashCode(config.jwtSecret, userId, purpose, String(code ?? '').trim());
  if (!hashesEqual(row.code_hash, given)) {
    await query('update email_codes set attempts = attempts + 1 where id = $1', [row.id]);
    return 'invalid_code';
  }

  // single use, even if two requests arrive together
  const used = await query(
    'update email_codes set used_at = now() where id = $1 and used_at is null returning id',
    [row.id],
  );
  return used.rowCount === 1 ? 'ok' : 'invalid_code';
}
