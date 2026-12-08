import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load backend/.env no matter which folder the process was started from.
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: path.join(backendRoot, '.env'), quiet: true });

/**
 * Every environment variable the backend needs is declared here.
 * If one is missing or malformed the app refuses to start, which is much
 * easier to debug than a crash deep inside a request an hour later.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  // A separate database for automated tests, which wipe tables between runs.
  DATABASE_URL_TEST: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

  // Comma-separated list of browser origins allowed to call the API.
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),

  AI_SERVICE_URL: z.string().url().default('http://localhost:8100'),
  AI_SERVICE_API_KEY: z.string().min(16, 'AI_SERVICE_API_KEY must be at least 16 characters'),
  // How long the backend waits for one AI call before giving up.
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),

  /**
   * bullmq: jobs go to Redis and are run by the separate worker process (npm run worker).
   * inline: jobs run inside the API process. Used by tests, and as a fallback
   *         when Redis is unreachable so in-app notifications are not lost.
   */
  QUEUE_MODE: z.enum(['bullmq', 'inline']).optional(),

  // Timezone used to write dates inside notification text. The UI formats dates in the viewer's own timezone.
  DISPLAY_TIMEZONE: z.string().min(1).default('Asia/Kolkata'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),

  // Cancellation policy: a customer may cancel a CONFIRMED booking only up to this many hours before it starts.
  CANCELLATION_CUTOFF_HOURS: z.coerce.number().min(0).max(168).default(2),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  throw new Error(
    `Invalid environment configuration. Copy backend/.env.example to backend/.env and fix:\n${problems}`,
  );
}

const isTest = parsed.data.NODE_ENV === 'test';

// Safety rule: tests delete data, so under NODE_ENV=test the app must never
// fall back to the development database.
if (isTest && !parsed.data.DATABASE_URL_TEST) {
  throw new Error('DATABASE_URL_TEST must be set in backend/.env to run tests.');
}

export const env = Object.freeze({
  ...parsed.data,
  /** The database this process should actually use. */
  databaseUrl: isTest ? parsed.data.DATABASE_URL_TEST : parsed.data.DATABASE_URL,
  queueMode: parsed.data.QUEUE_MODE ?? (isTest ? 'inline' : 'bullmq'),
  corsOrigins: parsed.data.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean),
  isProduction: parsed.data.NODE_ENV === 'production',
  isTest,
});
