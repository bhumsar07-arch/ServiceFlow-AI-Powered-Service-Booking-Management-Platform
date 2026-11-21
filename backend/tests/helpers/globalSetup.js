import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

/**
 * Runs once before the whole test suite: brings the TEST database up to the
 * latest migration, so tests always run against the current schema.
 */
export default async function globalSetup() {
  process.env.NODE_ENV = 'test';
  const { env } = await import('../../src/config/env.js');

  const databaseName = new URL(env.databaseUrl).pathname.slice(1);
  if (!databaseName.endsWith('_test')) {
    // Tests delete every row. Refuse to run against anything that is not clearly a test database.
    throw new Error(`Refusing to run tests against database "${databaseName}". Its name must end with "_test".`);
  }

  const pool = new pg.Pool({ connectionString: env.databaseUrl, max: 1 });
  try {
    const migrationsFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
    await migrate(drizzle(pool), { migrationsFolder });
  } finally {
    await pool.end();
  }
}
