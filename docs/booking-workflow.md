# Booking workflow

This document explains how a booking is created, how it moves between states, and how the system guarantees that a slot is never booked twice. The code is in `backend/src/modules/bookings/`.

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> PENDING: customer books a slot
    PENDING --> CONFIRMED: provider accepts
    PENDING --> REJECTED: provider declines
    PENDING --> CANCELLED: customer withdraws
    CONFIRMED --> IN_PROGRESS: provider starts the job
    CONFIRMED --> CANCELLED: customer or provider cancels
    IN_PROGRESS --> COMPLETED: provider finishes
    REJECTED --> [*]
    CANCELLED --> [*]
    COMPLETED --> [*]
```

| From | To | Who may do it |
|---|---|---|
| `PENDING` | `CONFIRMED` | Provider |
| `PENDING` | `REJECTED` | Provider (a reason is required) |
| `PENDING` | `CANCELLED` | Customer |
| `CONFIRMED` | `IN_PROGRESS` | Provider |
| `CONFIRMED` | `CANCELLED` | Customer (subject to the cancellation policy) or provider |
| `IN_PROGRESS` | `COMPLETED` | Provider |

Rules:

- Any move not in this table is refused with 409 `INVALID_TRANSITION`.
- A move that exists but is attempted by the wrong role is refused with 403.
- An administrator may make any move in the table, and each such override is written to `audit_logs`. An administrator cannot make a move that is not in the table.
- `REJECTED`, `CANCELLED` and `COMPLETED` are final.
- Every change adds a row to `booking_events` with the old status, new status, who made the change and an optional note.

The table lives in one file, `bookings.stateMachine.js`, as plain data. A unit test checks all 72 combinations of from, to and role.

### Cancellation policy

- A customer can withdraw a `PENDING` request at any time.
- A customer can cancel a `CONFIRMED` booking only until `CANCELLATION_CUTOFF_HOURS` (default 2) before the scheduled start. After that the API answers 409 `CANCELLATION_WINDOW_PASSED`.
- A provider or administrator can cancel a `CONFIRMED` booking at any time.
- A booking that is `IN_PROGRESS` or finished cannot be cancelled.

### Slot release

When a booking becomes `REJECTED` or `CANCELLED`, its slot is set back to `AVAILABLE` in the same transaction, and another customer can book it. The old booking stays in the database as history.

## The double-booking problem

A provider has one slot at 10:00. Two customers press "Book" at the same moment.

Without protection, this happens:

| Time | Request A | Request B |
|---|---|---|
| 1 | Reads slot: `AVAILABLE` | |
| 2 | | Reads slot: `AVAILABLE` |
| 3 | Inserts booking | |
| 4 | | Inserts booking |
| 5 | Marks slot `BOOKED` | Marks slot `BOOKED` |

Each request did the right thing with the information it had. Together they double-booked the provider. This is a *check-then-act* race: the check (step 1 or 2) is out of date by the time the action (step 3 or 4) happens.

## How it is prevented

Three layers, each of which would be enough for this case, are used together.

### Layer 1: a row lock

The first statement of the booking transaction is:

```sql
SELECT * FROM availability_slots WHERE id = $1 FOR UPDATE;
```

`FOR UPDATE` locks that one row until the transaction commits or rolls back. A second transaction running the same statement for the same slot waits.

| Time | Request A | Request B |
|---|---|---|
| 1 | Locks the slot row, reads `AVAILABLE` | |
| 2 | | Tries to lock the same row: **waits** |
| 3 | Inserts booking, marks slot `BOOKED` | (waiting) |
| 4 | Commits. The lock is released. | |
| 5 | | Gets the lock, reads `BOOKED`, answers 409 `SLOT_UNAVAILABLE` |

The lock is on a single row, so bookings for different slots never wait for each other.

### Layer 2: one transaction

Inserting the booking, marking the slot `BOOKED` and writing the first event happen in one transaction. They are all saved or none are. A failure halfway cannot leave a booking without a booked slot, or a booked slot without a booking.

### Layer 3: a database constraint

```sql
CREATE UNIQUE INDEX bookings_one_active_per_slot_idx
  ON bookings (availability_slot_id)
  WHERE status IN ('PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED');
```

This partial unique index allows at most one *active* booking per slot. If the application code were ever wrong, the second insert would be refused by PostgreSQL itself. Cancelled and rejected bookings are outside the index, which is why a released slot can be booked again.

### Evidence

`backend/tests/bookings.concurrency.test.js` sends simultaneous requests and checks the final database state:

- 2 customers, same slot: one 201, one 409, one booking row.
- 10 customers, same slot: one 201, nine 409, no server errors.
- The 2-customer race repeated 15 times.
- A direct insert that bypasses the service is still refused by the index.

To check that these tests can actually fail, both protections were temporarily removed in the test database:

| Row lock | Unique index | Result |
|---|---|---|
| Present | Present | All tests pass |
| Removed | Present | All tests pass: the index alone prevented every double booking |
| Removed | Removed | Tests fail: two bookings were created for one slot |

## Trusted and untrusted input

The request body for creating a booking contains only `slotId`, `serviceId` and an optional `description`. Everything else is decided by the server inside the transaction:

| Value | Source |
|---|---|
| Customer | The logged-in session |
| Provider | The slot's owner |
| Start and end time | Copied from the slot |
| Price | Read from `provider_services` for that provider and service |
| Status | Always `PENDING` |

Extra fields in the request, such as `price`, are discarded by validation.

## Idempotency

A customer's phone sends "create booking". The server creates it, but the response is lost on a bad connection. The app retries. Without protection the retry is refused as "slot already booked", and the customer does not know they have a booking.

The client sends a unique `Idempotency-Key` header with each booking attempt, and reuses the same key when retrying that attempt.

| Situation | Response |
|---|---|
| First request with a key | 201, booking created |
| Same key again, same slot and service | 200, the original booking, with header `Idempotent-Replayed: true` |
| Same key with a different slot or service | 422 `IDEMPOTENCY_KEY_REUSED` |
| No key | No replay protection; a repeat is treated as a new attempt |

The key is stored on the booking row, with a unique index on `(customer_id, idempotency_key)`. Keys are scoped to the customer, so two customers can use the same key without affecting each other.

The key is checked at three points so that retries are handled whenever they arrive:

1. Before the transaction, for a retry that arrives after the original finished.
2. After taking the slot lock, for a retry that was waiting while the original was still running.
3. Through the unique index, as the final guarantee.

A test sends five copies of one request at once and confirms that one booking is created and all five responses return it.

## Concurrent status changes

Changing a booking's status also starts by locking the row (`SELECT ... FOR UPDATE` on the booking). If a provider confirms while the customer cancels, one of them goes first; the other then sees the new status and is judged by the state machine against that. The system cannot end up with a confirmed booking on a released slot.

## Authorization

Role checks decide which endpoints a user may call. Ownership checks decide which bookings:

- A customer can see and cancel only bookings they made.
- A provider can see and act on only bookings made with them.
- An administrator can see all bookings.

A booking that exists but belongs to someone else answers 404, the same as one that does not exist, so booking ids cannot be probed. List queries include the owner in the `WHERE` clause.
