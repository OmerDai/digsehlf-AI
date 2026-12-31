// A tiny wrapper around the Postgres connection pool.
import pg from 'pg';
import { config } from './config.js';

// Return DATE columns as plain "YYYY-MM-DD" strings (no timezone surprises)
// and COUNT(*) (bigint) as normal numbers.
pg.types.setTypeParser(1082, (value) => value);
pg.types.setTypeParser(20, (value) => Number(value));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 10,
  // Cloud databases (Neon included) close idle connections; recycle ours before they do.
  idleTimeoutMillis: 30_000,
  keepAlive: true,
});

// When the database drops an idle connection, pg reports it here. Without a handler
// Node treats it as an uncaught error and the whole server stops. The pool already
// throws the broken connection away and opens a new one on the next query.
pool.on('error', (error) => {
  console.warn(`Database connection dropped (${error.code || error.message}); a new one opens on the next query.`);
});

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
  const onError = (error) => console.warn(`Database connection dropped during a transaction: ${error.message}`);
  client.on('error', onError);
  const db = {
    many: async (text, params = []) => (await client.query(text, params)).rows,
    one: async (text, params = []) => (await client.query(text, params)).rows[0] ?? null,
    run: async (text, params = []) => (await client.query(text, params)).rowCount,
  };
  let result;
  try {
    await client.query('BEGIN');
    result = await fn(db);
    await client.query('COMMIT');
  } catch (error) {
    let broken = false;
    await client.query('ROLLBACK').catch(() => (broken = true));
    client.removeListener('error', onError);
    client.release(broken || undefined); // a broken connection is thrown away, not reused
    throw error;
  }
  client.removeListener('error', onError);
  client.release();
  return result;
}
