import Redis from 'ioredis';
import { env } from './env.js';
import { logger } from './logger.js';

/**
 * General-purpose Redis connection (health checks, caching).
 *
 * Design choice: Redis is NOT allowed to take the API down. If Redis is
 * unreachable, commands fail fast instead of queueing forever, and the health
 * endpoint reports the app as "degraded". BullMQ gets its own dedicated
 * connections in Milestone 4 because it needs different retry settings.
 */
let client = null;
let lastState = 'unknown';

function createClient() {
  const redis = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    enableOfflineQueue: false, // fail immediately when disconnected
    maxRetriesPerRequest: 1,
    connectTimeout: 3000,
    disconnectTimeout: 200, // on shutdown, force-close a half-open socket quickly
    // Reconnect with a growing delay, capped at 10 seconds.
    retryStrategy: (attempt) => Math.min(attempt * 500, 10_000),
  });

  // Log only when the state changes, so a missing Redis does not flood the logs.
  redis.on('ready', () => {
    if (lastState !== 'up') logger.info('Redis connection ready');
    lastState = 'up';
  });
  redis.on('error', (err) => {
    if (lastState !== 'down') logger.warn({ err: err.message }, 'Redis unavailable; will keep retrying');
    lastState = 'down';
  });

  redis.connect().catch(() => {
    // The 'error' handler above already logged it; reconnection continues in the background.
  });

  return redis;
}

export function getRedis() {
  if (!client) client = createClient();
  return client;
}

export async function pingRedis() {
  const reply = await getRedis().ping();
  return reply === 'PONG';
}

export async function closeRedis() {
  if (!client) return;
  const closing = client;
  client = null;
  closing.disconnect();
}
