import { EventEmitter } from 'node:events';
import Redis from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { getRedis } from '../config/redis.js';

/**
 * Real-time event bus: "tell user X that something happened, right now".
 *
 * The problem: a notification can be created in the WORKER process, but the
 * user's open SSE connection lives in an API process. With several API
 * instances behind a load balancer, it could be any of them.
 *
 * The solution: Redis pub/sub. Whoever creates an event PUBLISHES it to one
 * Redis channel. Every API process SUBSCRIBES to that channel and forwards
 * each event to the matching local SSE connections.
 *
 * In inline mode (tests, or no Redis) everything runs in one process, so a
 * plain in-memory EventEmitter is enough.
 */

const CHANNEL = 'serviceflow:user-events';
const local = new EventEmitter();
local.setMaxListeners(0); // one listener per open SSE connection

let subscriber = null;

/** Registers a listener for one user's events. Returns a function that removes it. */
export function subscribeToUser(userId, listener) {
  local.on(userId, listener);
  return () => local.off(userId, listener);
}

export function listenerCount(userId) {
  return local.listenerCount(userId);
}

export async function publishToUser(userId, event) {
  if (env.queueMode === 'bullmq') {
    try {
      const redis = getRedis();
      if (redis.status === 'ready') {
        await redis.publish(CHANNEL, JSON.stringify({ userId, event }));
        return;
      }
    } catch (err) {
      logger.warn({ err: err.message }, 'Realtime publish via Redis failed; delivering locally');
    }
  }
  local.emit(userId, event);
}

/** Called once by the API process at startup. */
export function startRealtimeRelay() {
  if (env.queueMode !== 'bullmq' || subscriber) return;

  let lastState = 'unknown';
  subscriber = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    retryStrategy: (attempt) => Math.min(attempt * 500, 10_000),
  });
  subscriber.on('ready', () => {
    if (lastState !== 'up') logger.info('Realtime relay subscribed to Redis');
    lastState = 'up';
  });
  subscriber.on('error', (err) => {
    if (lastState !== 'down') logger.warn({ err: err.message }, 'Realtime relay cannot reach Redis; will keep retrying');
    lastState = 'down';
  });
  subscriber.on('message', (_channel, raw) => {
    try {
      const { userId, event } = JSON.parse(raw);
      local.emit(userId, event);
    } catch (err) {
      logger.warn({ err: err.message }, 'Ignored malformed realtime message');
    }
  });
  subscriber.subscribe(CHANNEL).catch(() => {
    // Subscription is retried automatically after reconnecting.
  });
}

export async function stopRealtimeRelay() {
  if (!subscriber) return;
  const closing = subscriber;
  subscriber = null;
  closing.disconnect();
}
