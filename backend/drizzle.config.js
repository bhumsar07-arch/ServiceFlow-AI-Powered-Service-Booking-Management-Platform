import { defineConfig } from 'drizzle-kit';
import { env } from './src/config/env.js';

// Drizzle Kit reads the table definitions in `schema`, compares them with the
// previous snapshot, and writes SQL migration files into `out`.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.js',
  out: './drizzle',
  // env.databaseUrl is the test database when NODE_ENV=test, otherwise the development one.
  dbCredentials: { url: env.databaseUrl },
  strict: true,
  verbose: true,
});
