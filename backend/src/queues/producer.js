import { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { runHandler } from '../jobs/handlers.js';
import { bullConnectionOptions } from './connection.js';
import { JOBS, QUEUES, RETENTION } from './definitions.js';

/**
 * PRODUCER side of the job system. The API process only DESCRIBES work
 * ("tell the provider about booking X") and hands it off; a separate worker
 * process does it. The HTTP response does not wait.
 *
 *   Synchronous:  the user waits for the work to finish.     (create the booking)
 *   Asynchronous: the user gets an answer now; work follows. (tell people about it)
 */

const ENQUEUE_TIMEOUT_MS = 2000;
const queues = new Map();

function getQueue(name) {
  if (!queues.has(name)) {
    const queue = new Queue(name, {
      // Fail fast when Redis is down instead of buffering commands in memory forever.
      connection: bullConnectionOptions({ enableOfflineQueue: false, maxRetriesPerRequest: 1 }),
      defaultJobOptions: RETENTION,
    });
    queue.on('error', (err) => logger.debug({ queue: name, err: err.message }, 'Queue connection error'));
    queues.set(name, queue);
  }
  return queues.get(name);
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// ---------- Inline mode ----------

const pendingInline = new Set();

/**
 * Runs a job inside this process, after the current request has been answered
 * (setImmediate). Errors are logged; inline mode does not retry.
 */
function runInline(name, data, jobId) {
  const job = { id: jobId ?? `inline-${Date.now()}`, name, data, attemptsMade: 0 };
  const promise = new Promise((resolve) => setImmediate(resolve))
    .then(() => runHandler(job))
    .then((result) => logger.debug({ job: name, jobId: job.id, result }, 'Inline job completed'))
    .catch((err) => logger.error({ job: name, jobId: job.id, err: err.message }, 'Inline job failed'))
    .finally(() => pendingInline.delete(promise));
  pendingInline.add(promise);
}

/** Waits for every inline job started so far, including jobs they start. Used by tests. */
export async function drainInlineJobs() {
  while (pendingInline.size > 0) await Promise.all([...pendingInline]);
}

// ---------- Public API ----------

/**
 * Queues a background job. Never throws: background work must never break the
 * request that triggered it.
 *
 * `jobId` makes enqueueing idempotent: BullMQ ignores a second job with an id
 * it already holds, so calling this twice does not create duplicate work.
 */
export async function enqueue(name, data, { jobId, delay } = {}) {
  const definition = JOBS[name];
  if (!definition) throw new Error(`Unknown job type: ${name}`);

  if (env.queueMode === 'inline') {
    if (delay) {
      logger.debug({ job: name, jobId }, 'Delayed job skipped in inline mode');
      return { mode: 'skipped' };
    }
    runInline(name, data, jobId);
    return { mode: 'inline' };
  }

  try {
    await withTimeout(
      getQueue(definition.queue).add(name, data, {
        jobId,
        delay,
        attempts: definition.attempts,
        backoff: definition.backoff,
      }),
      ENQUEUE_TIMEOUT_MS,
    );
    return { mode: 'queued' };
  } catch (err) {
    if (definition.inlineFallback && !delay) {
      logger.warn({ job: name, jobId, err: err.message }, 'Redis unavailable; running job inline instead');
      runInline(name, data, jobId);
      return { mode: 'inline' };
    }
    logger.error({ job: name, jobId, err: err.message }, 'Could not enqueue job; it will not run');
    return { mode: 'failed' };
  }
}

/** Removes a queued (for example delayed) job. Best effort: handlers re-check state anyway. */
export async function cancelJob(name, jobId) {
  if (env.queueMode === 'inline') return;
  try {
    await withTimeout(getQueue(JOBS[name].queue).remove(jobId), ENQUEUE_TIMEOUT_MS);
  } catch (err) {
    logger.warn({ job: name, jobId, err: err.message }, 'Could not remove job');
  }
}

/** Job counts and recent failures per queue, for the admin dashboard. */
export async function getQueueOverview() {
  if (env.queueMode === 'inline') return { mode: 'inline', queues: [] };
  const overview = [];
  for (const name of Object.values(QUEUES)) {
    try {
      const queue = getQueue(name);
      const [counts, failed] = await withTimeout(
        Promise.all([queue.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'), queue.getFailed(0, 9)]),
        ENQUEUE_TIMEOUT_MS,
      );
      overview.push({
        name,
        counts,
        recentFailures: failed.map((job) => ({
          id: job.id,
          name: job.name,
          attemptsMade: job.attemptsMade,
          failedReason: job.failedReason,
          finishedOn: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
        })),
      });
    } catch {
      overview.push({ name, error: 'Redis unavailable' });
    }
  }
  return { mode: 'bullmq', queues: overview };
}

export async function closeQueues() {
  await Promise.allSettled([...queues.values()].map((queue) => queue.close()));
  queues.clear();
}
