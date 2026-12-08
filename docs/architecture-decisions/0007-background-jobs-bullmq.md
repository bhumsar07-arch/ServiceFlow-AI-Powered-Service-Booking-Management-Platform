# ADR 0007: Background jobs with Redis and BullMQ, with an inline fallback

**Status:** Accepted

## Context

Some work triggered by a request does not need to finish before the user gets an answer:

- telling the provider about a new booking request;
- reminders 24 hours and 1 hour before a confirmed booking;
- AI analysis of a new review (an LLM call takes seconds and can fail).

Doing this work inside the request makes the request slow and makes it fail when an unrelated system (email, LLM) fails.

## Decision

- The API **enqueues** jobs in Redis with BullMQ. A separate **worker process** (`npm run worker`) runs them.
- Jobs are enqueued **after the database transaction commits**, never inside it, so nobody is notified about a change that was rolled back.
- Each job type has retry settings with **exponential backoff** (`src/queues/definitions.js`). Jobs that can never succeed (unknown type, missing LLM key) throw `UnrecoverableError` and are not retried.
- **Idempotency** at two levels:
  - enqueue: a deterministic `jobId` (`booking-<id>-CONFIRMED`, `reminder-<id>-24h`), so BullMQ ignores duplicates;
  - execution: notifications have a `dedupe_key` with a unique index `(user_id, dedupe_key)`, so a retried job inserts nothing the second time.
- Handlers **re-read current state** instead of trusting job data (a reminder for a booking cancelled since then does nothing).
- `QUEUE_MODE=inline` runs jobs inside the API process. It is used by the test suite, for local development without Redis, and as an automatic fallback for notification jobs when Redis is unreachable. Inline mode has no retries and skips delayed jobs (reminders).

## Consequences

- Booking requests stay fast; LLM or email outages do not break bookings or reviews.
- Redis becomes a dependency for full functionality (reminders, retries). Without it, the platform still works in inline mode.
- **Known gap:** the window between "transaction committed" and "job enqueued". If the process dies exactly there, a notification is lost (the booking itself is safe). The standard fix is a transactional outbox table; it is documented as future work.
- In development without Redis, live BullMQ behaviour is not exercised. The handlers are tested directly (`tests/notifications.test.js`).
