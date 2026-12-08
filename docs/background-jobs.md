# Background jobs and notifications

## Synchronous vs asynchronous

| Synchronous (user waits) | Asynchronous (user gets an answer now, work follows) |
|---|---|
| Create the booking, lock the slot, save the review | Tell the provider, send reminders, run AI review analysis |
| Must succeed or fail as one unit | May be retried, may fail without undoing the main action |

Rule of thumb: if the user's request is not *about* the side effect, the side effect is a job.

## Job types

| Job | Queue | Trigger | Attempts / backoff | Idempotency |
|---|---|---|---|---|
| `booking-event` | notifications | booking created or status changed | 5, exponential from 2 s | jobId `booking-<id>-<status>`; dedupe key `booking:<id>:<status>` per recipient |
| `booking-reminder` | reminders | booking CONFIRMED (delayed to 24 h and 1 h before) | 3, from 5 s | jobId `reminder-<id>-<offset>`; handler skips unless still CONFIRMED and in the future |
| `notify` | notifications | review received, complaint updated | 5, from 2 s | caller-provided dedupe key |
| `review-analysis` | ai-tasks | review created; admin "re-analyse" | 4, from 10 s | jobId `review-<id>`; skips if already analysed |

Completed jobs are kept 24 h, failed jobs 7 days (`RETENTION` in `src/queues/definitions.js`). Admins see counts and recent failures at `GET /api/v1/admin/jobs` and on the dashboard.

## Flow

```mermaid
sequenceDiagram
    participant C as Customer
    participant API as Express API
    participant DB as PostgreSQL
    participant R as Redis
    participant W as Worker
    participant P as Provider browser
    C->>API: POST /bookings
    API->>DB: transaction (lock slot, insert booking)
    DB-->>API: commit
    API->>R: enqueue booking-event
    API-->>C: 201 Created
    W->>R: take job
    W->>DB: re-read booking, insert notifications (dedupe)
    W->>R: publish to user channel
    R-->>API: message
    API-->>P: SSE "notification"
```

## Running

```bash
# Redis must be running and REDIS_URL set
cd backend
npm run worker       # in its own terminal, alongside npm run dev
```

Without Redis set `QUEUE_MODE=inline` in `backend/.env`: jobs run inside the API process, without retries and without reminders.

Getting Redis on Windows without Docker: [Memurai](https://www.memurai.com/) (Redis-compatible Windows service), Redis inside WSL, or a free hosted Redis (e.g. Upstash) via `REDIS_URL=rediss://...`.

## Email and other channels

`src/modules/notifications/channels.js` defines a channel interface (`{ name, send(notification) }`). The default channel only logs that an email would be sent. Adding a real provider means adding one object to that list.
