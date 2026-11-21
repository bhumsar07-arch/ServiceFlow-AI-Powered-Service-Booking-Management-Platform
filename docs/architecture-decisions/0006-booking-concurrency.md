# ADR 0006: Row locks and a partial unique index for booking concurrency

**Status:** Accepted

## Context

Two customers can try to book the same slot at the same moment. The system must never create two active bookings for one slot. It must also let a slot be booked again after a cancellation, and must not create duplicates when a client retries a request.

## Decision

1. Create each booking in a single PostgreSQL transaction that first locks the slot row with `SELECT ... FOR UPDATE`.
2. Add a partial unique index on `bookings(availability_slot_id)` covering only active statuses, as a guarantee that does not depend on application code.
3. Support an `Idempotency-Key` header, stored on the booking with a unique index on `(customer_id, idempotency_key)`.
4. Lock the booking row with `SELECT ... FOR UPDATE` before any status change.

## Alternatives considered

| Alternative | Why it was not chosen |
|---|---|
| Check availability in code, then insert | This is the race itself: two requests can both pass the check. |
| Unique index only, no lock | Correct, and the tests confirm it. But every losing request would do all its work and then fail on insert. The lock makes the loser wait and then fail early with a clear reason. Both are kept. |
| Optimistic locking with a version column | Works, but needs retry logic in the application and gives no benefit over a row lock when contention is on a single row for a few milliseconds. |
| `SERIALIZABLE` isolation | Prevents the anomaly, but any transaction can then fail with a serialization error and must be retried. More complex than locking the one row that matters. |
| A distributed lock in Redis | Adds a second system that can disagree with the database (lock expiry, Redis restart). The database already offers a lock that is tied to the transaction. |
| A separate `idempotency_keys` table storing responses | The general solution when many endpoints need idempotency. Only booking creation needs it here, so a column on the booking is simpler and is written atomically with the booking. |

## Consequences

- Requests for the same slot are processed one at a time. Requests for different slots do not affect each other, because the lock is on one row.
- A waiting request holds a database connection while it waits. The wait lasts for one short transaction. A lock timeout can be added if this ever matters.
- Lock order is consistent: creating a booking locks the slot; changing a status locks the booking and then updates the slot. Creating a booking never locks an existing booking, so the two paths cannot deadlock.
- Idempotency covers booking creation only. Requests without a key get no replay protection.
- Failed attempts are not remembered. A retry of a failed request runs again, which is safe because a failed attempt changed nothing.
