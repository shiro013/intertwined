// Applies db/schema.sql to the database in DATABASE_URL. Safe to run again.
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { pgOptions } from '../src/dbOptions.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is missing. Copy .env.example to .env first.');
  process.exit(1);
}

const schemaPath = fileURLToPath(new URL('../db/schema.sql', import.meta.url));
const sql = await readFile(schemaPath, 'utf8');
const client = new pg.Client(pgOptions(url, process.env.DATABASE_SSL === 'true'));

try {
  await client.connect();
  await client.query(sql); // the whole file runs as one batch
  const { rows } = await client.query(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public'",
  );
  console.log(`Schema applied. The database now has ${rows[0].n} tables.`);
} catch (err) {
  console.error('Could not apply the schema:', err.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
