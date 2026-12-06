// Creates the database named in DATABASE_URL if it does not exist yet.
import 'dotenv/config';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is missing. Copy .env.example to .env first.');
  process.exit(1);
}

const target = new URL(url);
const dbName = decodeURIComponent(target.pathname.slice(1));
if (!/^[A-Za-z0-9_]+$/.test(dbName)) {
  console.error(`Database name "${dbName}" must only contain letters, digits and underscore.`);
  process.exit(1);
}

// Connect to the built-in "postgres" database to be allowed to create another one.
const admin = new URL(url);
admin.pathname = '/postgres';
const client = new pg.Client({ connectionString: admin.toString() });

try {
  await client.connect();
  const exists = await client.query('select 1 from pg_database where datname = $1', [dbName]);
  if (exists.rowCount > 0) {
    console.log(`Database "${dbName}" already exists. Nothing to do.`);
  } else {
    await client.query(`create database "${dbName}"`);
    console.log(`Database "${dbName}" created.`);
  }
} catch (err) {
  console.error('Could not create the database:', err.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
