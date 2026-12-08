import { env } from '../config/env.js';

/**
 * Turns REDIS_URL into the connection options BullMQ expects.
 * Supports redis:// and rediss:// (TLS, used by most managed Redis providers).
 */
export function bullConnectionOptions(overrides = {}) {
  const url = new URL(env.REDIS_URL);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    tls: url.protocol === 'rediss:' ? {} : undefined,
    // Reconnect forever with a growing delay, capped at 10 seconds.
    retryStrategy: (attempt) => Math.min(attempt * 500, 10_000),
    ...overrides,
  };
}
