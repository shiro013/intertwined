import pg from 'pg';
import { config } from './config.js';
import { pgOptions } from './dbOptions.js';

export const pool = new pg.Pool({
  ...pgOptions(config.databaseUrl, config.databaseSsl),
  max: config.dbPoolMax,
});

// A broken idle connection must not crash the whole server.
pool.on('error', (err) => console.error('[db] idle client error:', err.message));

/** Run one query. Returns the pg result ({ rows, rowCount }). */
export function query(text, params) {
  return pool.query(text, params);
}

/** Run several queries atomically: everything is committed, or nothing is. */
export async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
