import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import * as schema from './schema/index.js';

/**
 * A connection POOL, not a single connection.
 *
 * Opening a PostgreSQL connection is slow (TCP + authentication), so we keep a
 * small set open and lend one to each query. `max` caps how many we hold so a
 * traffic spike cannot exhaust the database's connection limit.
 */
export const pool = new pg.Pool({
  connectionString: env.databaseUrl,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

// An idle pooled connection can die (database restart, network drop).
// Without this handler that would crash the whole Node process.
pool.on('error', (err) => {
  logger.error({ err: err.message }, 'Unexpected error on idle PostgreSQL connection');
});

export const db = drizzle(pool, { schema });

export async function pingDatabase() {
  await pool.query('SELECT 1');
  return true;
}

export async function closeDatabase() {
  await pool.end();
}
