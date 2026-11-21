import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { pingDatabase } from '../../db/client.js';
import { pingRedis } from '../../config/redis.js';

const CHECK_TIMEOUT_MS = 2500;

/** Rejects if `promise` takes longer than the timeout, so one hung dependency cannot hang the health check. */
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function pingAiService() {
  const response = await fetch(`${env.AI_SERVICE_URL}/health`, {
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`AI service responded with ${response.status}`);
  return true;
}

async function runCheck(name, check) {
  const startedAt = Date.now();
  try {
    await withTimeout(check(), CHECK_TIMEOUT_MS);
    return { status: 'up', latencyMs: Date.now() - startedAt };
  } catch (err) {
    // The reason goes to the server log only. Health endpoints are public,
    // so they must not reveal hostnames, ports or driver errors.
    logger.warn({ dependency: name, err: err.message }, 'Health check failed');
    return { status: 'down', latencyMs: Date.now() - startedAt };
  }
}

/**
 * Checks every dependency in parallel.
 *
 * - PostgreSQL is critical: without it nothing works        -> overall "down"
 * - Redis / AI service are optional: core booking still works -> overall "degraded"
 */
export async function checkReadiness() {
  const [database, redis, aiService] = await Promise.all([
    runCheck('database', pingDatabase),
    runCheck('redis', pingRedis),
    runCheck('aiService', pingAiService),
  ]);

  let status = 'ok';
  if (database.status === 'down') status = 'down';
  else if (redis.status === 'down' || aiService.status === 'down') status = 'degraded';

  return { status, checks: { database, redis, aiService } };
}
