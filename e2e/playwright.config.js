import { readFileSync, existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

/**
 * Browser tests against a RUNNING local stack:
 *   backend (4000) + AI service (8100) + frontend dev server (5174), seeded with `npm run db:seed`.
 *
 * The demo password is read from backend/.env (SEED_DEMO_PASSWORD) or the E2E_PASSWORD variable.
 */
if (!process.env.E2E_PASSWORD && existsSync('../backend/.env')) {
  const match = /^SEED_DEMO_PASSWORD=(.*)$/m.exec(readFileSync('../backend/.env', 'utf8'));
  if (match) process.env.E2E_PASSWORD = match[1].trim();
}

export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
  workers: 1, // tests share seeded demo accounts and slots
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5174',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
