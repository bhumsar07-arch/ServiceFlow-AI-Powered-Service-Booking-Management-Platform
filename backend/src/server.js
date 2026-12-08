import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { closeDatabase } from './db/client.js';
import { closeRedis, getRedis } from './config/redis.js';
import { closeQueues } from './queues/producer.js';
import { startRealtimeRelay, stopRealtimeRelay } from './realtime/bus.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info(`ServiceFlow API listening on http://localhost:${env.PORT} (${env.NODE_ENV}, queue mode: ${env.queueMode})`);
  getRedis(); // start connecting in the background; failure is logged, not fatal
  startRealtimeRelay(); // receive notifications created by the worker process
});

server.on('error', (err) => {
  logger.fatal({ err: err.message }, 'HTTP server failed to start');
  process.exit(1);
});

/**
 * Graceful shutdown: stop accepting new requests, let in-flight ones finish,
 * then close database and Redis connections. Hosting platforms send SIGTERM
 * on every deploy, so without this users would see dropped requests.
 */
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down`);

  // Safety net: never hang forever on a stuck connection.
  setTimeout(() => process.exit(1), 10_000).unref();

  server.close(async () => {
    await Promise.allSettled([stopRealtimeRelay(), closeQueues(), closeDatabase(), closeRedis()]);
    process.exit(0);
  });
  // SSE streams never finish on their own; end them after normal requests had a moment to complete.
  setTimeout(() => server.closeAllConnections(), 3_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
