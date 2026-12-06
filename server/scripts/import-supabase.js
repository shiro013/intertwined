// Copies the data of the old Supabase database into the LOCAL PostgreSQL database.
//
//   source (read only)  SUPABASE_DB_URL   the Supabase "Session pooler" connection string
//   target              DATABASE_URL      your local database (from server/.env), must already have
//                                         the tables: run  npm run db:init  first
//
// Safe to run again: rows that already exist are skipped. Everything runs in ONE transaction, so if
// something unexpected happens nothing is changed. Easiest way to start it: import-supabase.ps1
import 'dotenv/config';
import pg from 'pg';

const sourceUrl = process.env.SUPABASE_DB_URL;
const targetUrl = process.env.DATABASE_URL;
if (!sourceUrl) {
  console.error('SUPABASE_DB_URL is missing. Start this with import-supabase.ps1 (it asks for it).');
  process.exit(1);
}
if (!targetUrl) {
  console.error('DATABASE_URL is missing. Run setup.ps1 first.');
  process.exit(1);
}

// Never write into a remote database by accident.
const targetHost = new URL(targetUrl).hostname;
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(targetHost) && process.env.ALLOW_REMOTE_TARGET !== 'true') {
  console.error(`DATABASE_URL points to "${targetHost}", not to this computer. Refusing to import.`);
  process.exit(1);
}

// Supabase needs TLS. Drop any ?sslmode=... from the URL and pass our own ssl option instead.
const src = new URL(sourceUrl);
src.search = '';
const source = new pg.Client({ connectionString: src.toString(), ssl: { rejectUnauthorized: false } });
const target = new pg.Client({ connectionString: targetUrl });

// Order matters: parents before children (foreign keys).
// "order" is needed for tables that point to themselves (a reply must come after its parent).
const TABLES = [
  { name: 'profiles' },
  { name: 'books' },
  { name: 'reviews' },
  { name: 'quotes' },
  { name: 'bookmarks' },
  { name: 'reading_status' },
  { name: 'groups' },
  { name: 'group_members' },
  { name: 'discussions', order: 'created_at' },
  { name: 'comments', order: 'created_at' },
  { name: 'reposts' },
  { name: 'follows' },
  { name: 'feed_activities' },
  { name: 'likes' },
  { name: 'notifications' },
];

// These triggers create notifications; the old notifications are copied as they are,
// so the triggers are switched off during the import (and back on at the end).
const TRIGGERS = [
  ['comments', 'trg_notify_on_comment'],
  ['discussions', 'trg_notify_on_discussion'],
  ['group_members', 'trg_notify_on_member_join'],
  ['follows', 'trg_notify_new_follower'],
];

// The first 5 failure messages per table are shown; the rest are only counted.
const SHOW_ERRORS = 5;
const BATCH = 500;
const report = [];
let stage = 'starting';
let inTransaction = false;

/** Reads a table as JSON text (so dates and arrays keep their exact Postgres format). */
async function readSource(sql) {
  const { rows } = await source.query(`select to_jsonb(t) as j from (${sql}) t`);
  return rows.map((r) => r.j);
}

/** For NOT NULL columns of the target that are empty in the source, put a sensible value. */
async function fixNulls(table, rows) {
  const { rows: cols } = await target.query(
    `select column_name, data_type from information_schema.columns
      where table_schema = 'public' and table_name = $1 and is_nullable = 'NO'`,
    [table],
  );
  const now = new Date().toISOString();
  for (const row of rows) {
    for (const { column_name: c, data_type: type } of cols) {
      if (row[c] !== null && row[c] !== undefined) continue;
      if (type === 'timestamp with time zone') row[c] = now;
      else if (type === 'ARRAY') row[c] = [];
      else if (type === 'boolean') row[c] = false;
    }
  }
}

async function insertRows(table, rows) {
  const sql = `insert into public.${table}
               select * from jsonb_populate_recordset(null::public.${table}, $1::jsonb)
               on conflict do nothing`;
  let inserted = 0;
  const errors = [];

  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    await target.query('savepoint batch');
    try {
      const r = await target.query(sql, [JSON.stringify(chunk)]);
      inserted += r.rowCount;
      await target.query('release savepoint batch');
    } catch {
      // One bad row spoils the batch: go back and insert the rows one by one.
      await target.query('rollback to savepoint batch');
      for (const row of chunk) {
        await target.query('savepoint one');
        try {
          const r = await target.query(sql, [JSON.stringify([row])]);
          inserted += r.rowCount;
          await target.query('release savepoint one');
        } catch (err) {
          await target.query('rollback to savepoint one');
          errors.push(`${row.id ?? JSON.stringify(row).slice(0, 60)}: ${err.message}`);
        }
      }
    }
  }
  return { inserted, errors };
}

async function copyTable(table, rows) {
  await fixNulls(table, rows);
  const { inserted, errors } = await insertRows(table, rows);
  report.push({ table, source: rows.length, copied: inserted, already_there: rows.length - inserted - errors.length, failed: errors.length });
  for (const e of errors.slice(0, SHOW_ERRORS)) console.log(`    ! ${table}: ${e}`);
  if (errors.length > SHOW_ERRORS) console.log(`    ! ${table}: ... and ${errors.length - SHOW_ERRORS} more`);
}

try {
  console.log('Connecting to Supabase (read only) and to the local database...');
  stage = 'connecting to Supabase';
  await source.connect();
  await source.query('set session characteristics as transaction read only');
  stage = 'connecting to the local PostgreSQL';
  await target.connect();
  stage = 'importing';

  const ready = await target.query("select to_regclass('public.users') as t");
  if (!ready.rows[0].t) {
    throw new Error('The local database has no tables yet. Run setup.ps1 (or: npm run db:init) first.');
  }

  await target.query('begin');
  inTransaction = true;
  for (const [table, trigger] of TRIGGERS) await target.query(`alter table public.${table} disable trigger ${trigger}`);

  // 1. Login accounts. Supabase keeps passwords as bcrypt hashes; this server uses scrypt, so the
  //    hashes cannot be reused. Every imported person signs in once with "Forgot password".
  //    Accounts are marked verified: the server deletes unverified accounts after 24 hours.
  console.log('Copying accounts...');
  const authUsers = await readSource(
    `select id, email, email_confirmed_at, last_sign_in_at, created_at
       from auth.users where id in (select id from public.profiles)`,
  );
  const users = authUsers.map((u) => ({
    id: u.id,
    email: u.email,
    password_hash: 'imported-from-supabase-reset-required',
    email_verified_at: u.email_confirmed_at ?? new Date().toISOString(),
    last_sign_in_at: u.last_sign_in_at,
    created_at: u.created_at,
  }));
  await copyTable('users', users);

  // 2. Everything in the public schema.
  for (const { name, order } of TABLES) {
    console.log(`Copying ${name}...`);
    const rows = await readSource(`select * from public.${name}${order ? ` order by ${order}` : ''}`);
    await copyTable(name, rows);
  }

  for (const [table, trigger] of TRIGGERS) await target.query(`alter table public.${table} enable trigger ${trigger}`);
  await target.query('commit');

  console.log('\nDone. Result per table:');
  console.table(report);
  const failed = report.reduce((n, r) => n + r.failed, 0);
  if (failed > 0) console.log(`${failed} row(s) could not be copied (see the "!" lines above). Everything else was imported.`);
  console.log('Imported people must use "Forgot password" once to set a password for the new server.');
} catch (err) {
  // Only roll back if a transaction was really started (a client that never connected would wait forever).
  if (inTransaction) {
    try { await target.query('rollback'); } catch { /* ignore */ }
  }
  console.error(`\nImport stopped while ${stage}. Nothing was changed in your local database.`);
  console.error('Reason:', err.message);
  if (/password authentication failed/i.test(err.message)) {
    console.error(
      stage === 'connecting to Supabase'
        ? 'Hint: the Supabase DATABASE password is wrong (not the API key, not the local one), or it contains [ ] brackets.'
        : 'Hint: the local PostgreSQL password in server/.env is wrong. Run setup.ps1 -NoStart -Reset.',
    );
  }
  process.exitCode = 1;
} finally {
  await source.end().catch(() => {});
  await target.end().catch(() => {});
}
