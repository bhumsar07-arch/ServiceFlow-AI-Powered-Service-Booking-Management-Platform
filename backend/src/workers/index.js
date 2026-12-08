/**
 * The background worker process:  npm run worker
 *
 * It runs separately from the API (its own Node process, possibly its own
 * server), pulls jobs from Redis and executes them. If it crashes, queued jobs
 * wait in Redis; nothing is lost and the API keeps answering requests.
 */
import { Worker } from 'bullmq';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { closeRedis } from '../config/redis.js';
import { closeDatabase } from '../db/client.js';
import { runHandler } from '../jobs/handlers.js';
import { bullConnectionOptions } from '../queues/connection.js';
import { QUEUES } from '../queues/definitions.js';

if (env.queueMode !== 'bullmq') {
  logger.error('QUEUE_MODE is "inline": jobs run inside the API process, so no worker is needed.');
  process.exit(1);
}

/** How many jobs each queue processes at the same time. AI calls are slow and rate-limited, so fewer. */
const CONCURRENCY = { [QUEUES.notifications]: 10, [QUEUES.reminders]: 5, [QUEUES.ai]: 2 };

const workers = Object.values(QUEUES).map((queueName) => {
  const worker = new Worker(queueName, (job) => runHandler(job), {
    connection: bullConnectionOptions(),
    concurrency: CONCURRENCY[queueName],
  });

  worker.on('ready', () => logger.info({ queue: queueName }, 'Worker connected'));
  worker.on('completed', (job, result) =>
    logger.info({ queue: queueName, job: job.name, jobId: job.id, attempts: job.attemptsMade, result }, 'Job completed'),
  );
  worker.on('failed', (job, err) => {
    const willRetry = job && job.attemptsMade < (job.opts.attempts ?? 1) && err.name !== 'UnrecoverableError';
    const log = willRetry ? logger.warn.bind(logger) : logger.error.bind(logger);
    log(
      { queue: queueName, job: job?.name, jobId: job?.id, attempt: job?.attemptsMade, willRetry, err: err.message },
      willRetry ? 'Job failed; will retry' : 'Job failed permanently',
    );
  });
  worker.on('error', (err) => logger.warn({ queue: queueName, err: err.message }, 'Worker connection error'));
  return worker;
});

logger.info({ queues: Object.values(QUEUES) }, 'ServiceFlow worker started');

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received; finishing active jobs`);
  setTimeout(() => process.exit(1), 30_000).unref();
  // close() waits for the jobs currently running, then stops taking new ones.
  await Promise.allSettled(workers.map((worker) => worker.close()));
  await Promise.allSettled([closeDatabase(), closeRedis()]);
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
