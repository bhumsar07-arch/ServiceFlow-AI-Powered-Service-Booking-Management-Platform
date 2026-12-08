/**
 * Every background job type, in one place.
 *
 * queue      Which BullMQ queue it goes to. Separate queues mean slow AI work
 *            never delays notifications, and each can be scaled on its own.
 * attempts   How many times a failing job is tried in total.
 * backoff    Exponential: waits 2s, 4s, 8s, 16s... between attempts, so a
 *            struggling dependency gets time to recover instead of being hammered.
 * inlineFallback  Whether the job may run inside the API process when Redis
 *            is down. Delayed jobs (reminders) cannot: nothing would hold
 *            them until their time comes.
 */
export const QUEUES = Object.freeze({
  notifications: 'notifications',
  reminders: 'reminders',
  ai: 'ai-tasks',
});

export const JOBS = Object.freeze({
  'booking-event': {
    queue: QUEUES.notifications,
    attempts: 5,
    backoff: { type: 'exponential', delay: 2000 },
    inlineFallback: true,
  },
  notify: {
    queue: QUEUES.notifications,
    attempts: 5,
    backoff: { type: 'exponential', delay: 2000 },
    inlineFallback: true,
  },
  'booking-reminder': {
    queue: QUEUES.reminders,
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    inlineFallback: false,
  },
  'review-analysis': {
    queue: QUEUES.ai,
    attempts: 4,
    backoff: { type: 'exponential', delay: 10_000 },
    inlineFallback: true,
  },
});

/** Keep finished jobs for inspection, but not forever. */
export const RETENTION = Object.freeze({
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600, count: 5000 },
});
