import { query } from './db.js';

/** Removes sign-ups that never entered their e-mail code (frees their username again). */
export async function purgeUnverifiedAccounts() {
  const { rowCount } = await query(
    "delete from users where email_verified_at is null and created_at < now() - interval '24 hours'",
  );
  if (rowCount > 0) console.log(`[maintenance] removed ${rowCount} unverified sign-up(s)`);
}

/** Deletes old, finished one-time codes and expired sessions. */
export async function purgeStaleTokens() {
  await query("delete from email_codes where created_at < now() - interval '2 days'");
  await query("delete from refresh_tokens where expires_at < now() - interval '7 days'");
}

export function startMaintenance() {
  const run = () =>
    Promise.all([purgeUnverifiedAccounts(), purgeStaleTokens()]).catch((err) =>
      console.error('[maintenance] failed:', err.message),
    );
  run();
  setInterval(run, 60 * 60_000).unref();
}
