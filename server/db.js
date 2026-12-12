// A tiny wrapper around the Postgres connection pool.
import pg from 'pg';
import { config } from './config.js';

// Return DATE columns as plain "YYYY-MM-DD" strings (no timezone surprises)
// and COUNT(*) (bigint) as normal numbers.
pg.types.setTypeParser(1082, (value) => value);
pg.types.setTypeParser(20, (value) => Number(value));

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

/** Run a query and return all rows. */
export async function many(text, params = []) {
  const result = await pool.query(text, params);
  return result.rows;
}

/** Run a query and return the first row, or null. */
export async function one(text, params = []) {
  const result = await pool.query(text, params);
  return result.rows[0] ?? null;
}

/** Run a query and return the number of affected rows. */
export async function run(text, params = []) {
  const result = await pool.query(text, params);
  return result.rowCount;
}

/**
 * Run several queries in one transaction: all of them happen, or none.
 * `fn` receives a client with the same many/one/run helpers.
 */
export async function transaction(fn) {
  const client = await pool.connect();
  const db = {
    many: async (text, params = []) => (await client.query(text, params)).rows,
    one: async (text, params = []) => (await client.query(text, params)).rows[0] ?? null,
    run: async (text, params = []) => (await client.query(text, params)).rowCount,
  };
  try {
    await client.query('BEGIN');
    const result = await fn(db);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
