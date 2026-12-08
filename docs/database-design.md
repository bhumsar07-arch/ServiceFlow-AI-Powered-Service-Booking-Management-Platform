# Database design

ServiceFlow uses PostgreSQL. Tables are defined with Drizzle ORM in `backend/src/db/schema/`, and Drizzle Kit turns those definitions into SQL migration files in `backend/drizzle/`.

There are 17 tables. `complaints` and `review_analyses` (migration 0003) and the open-complaint index (migration 0004) are described in [Reviews, complaints and notifications](#reviews-complaints-and-notifications) below.

## Entity relationship diagram

```mermaid
erDiagram
    users ||--o| provider_profiles : "has profile"
    users ||--o{ refresh_tokens : "has sessions"
    users ||--o{ bookings : "books as customer"
    users ||--o{ notifications : receives
    users ||--o{ conversations : owns
    conversations ||--o{ messages : contains
    users ||--o{ ai_interactions : triggers
    users ||--o{ audit_logs : "acts in"

    service_categories ||--o{ services : groups
    services ||--o{ provider_services : "offered as"
    provider_profiles ||--o{ provider_services : offers
    provider_profiles ||--o{ availability_slots : opens

    provider_profiles ||--o{ bookings : fulfils
    services ||--o{ bookings : "is for"
    availability_slots ||--o{ bookings : "reserved by"
    bookings ||--o{ booking_events : "has history"
    bookings ||--o| reviews : "reviewed by"
    provider_profiles ||--o{ reviews : receives
    reviews ||--o| review_analyses : "analysed as"
    bookings ||--o{ complaints : "disputed in"
    users ||--o{ complaints : raises
```

## Conventions

| Convention | Reason |
|---|---|
| UUID primary keys | IDs cannot be guessed by counting, which removes an easy way to probe other users' records. |
| `timestamptz` columns | PostgreSQL stores the instant in UTC. The frontend converts to the user's timezone. |
| `numeric(10,2)` for money | Floating-point numbers cannot represent values such as 0.10 exactly. |
| PostgreSQL enum types for statuses | The database rejects any value outside the allowed list. |
| `snake_case` in SQL, `camelCase` in JavaScript | Each side follows its own convention; Drizzle maps between them. |

## Tables

### Identity

**`users`**: one row per account. `email` is unique and always stored in lower case. `role` is `CUSTOMER`, `PROVIDER` or `ADMIN`. `status` is `ACTIVE` or `SUSPENDED`.

**`refresh_tokens`**: one row per issued refresh token. Only a SHA-256 hash of the token is stored. `family_id` links all tokens that descend from one login, so if an already-used token is presented again the whole family can be revoked.

### Catalogue

**`service_categories`**: for example "AC Repair". The name is unique.

**`services`**: a service within a category. The name is unique within its category.

### Providers

**`provider_profiles`**: professional details for a provider. `user_id` is unique, which makes this one-to-one with `users`. `approval_status` starts as `PENDING` until an administrator approves it.

**`provider_services`**: the price and duration a provider sets for a catalogue service. `(provider_id, service_id)` is unique, so a provider cannot list the same service twice.

**`availability_slots`**: a block of time a provider has opened. `status` is `AVAILABLE` or `BOOKED`.

### Bookings

**`bookings`**: links a customer, a provider, a service and a slot.

**`booking_events`**: append-only history. One row for the creation and one for every status change, with who made it.

**`reviews`**: `booking_id` is unique, so a booking can be reviewed only once.

### Supporting tables

**`notifications`**, **`conversations`**, **`messages`**, **`ai_interactions`**, **`audit_logs`**. `ai_interactions` stores token counts and latency only, never prompt or reply text.

## Constraints that protect data

| Rule | How the database enforces it |
|---|---|
| A slot has at most one active booking | Partial unique index on `bookings(availability_slot_id)` covering only `PENDING`, `CONFIRMED`, `IN_PROGRESS` and `COMPLETED` rows |
| One provider's slots never overlap | Exclusion constraint on `availability_slots` over `provider_id` and the time range |
| A retried booking request does not create a second booking | Unique index on `bookings(customer_id, idempotency_key)` |
| One review per booking | Unique constraint on `reviews.booking_id` |
| No duplicate service listing per provider | Unique constraint on `provider_services(provider_id, service_id)` |
| One account per email | Unique constraint on `users.email` |
| Rating is 1 to 5 | Check constraint |
| Price and duration are positive | Check constraints |
| A slot or booking ends after it starts | Check constraints |

These rules are also checked in application code, which gives friendlier error messages. The database constraints are the safety net: they hold even if application code has a bug or two requests race each other.

### Why the partial unique index allows rebooking

A normal unique index on `availability_slot_id` would allow only one booking per slot, ever. The partial index only covers bookings in an active state. When a booking becomes `CANCELLED` or `REJECTED` it leaves the index, so a new booking for the same slot is accepted.

## Deliberately duplicated data

Normalisation says to store each fact once. These columns break that rule on purpose:

| Column | Could be derived from | Why it is stored |
|---|---|---|
| `provider_profiles.average_rating`, `review_count` | `reviews` | Provider search sorts and filters by rating. Recalculating it for every provider on every search would be slow. Updated in the same transaction that inserts a review. |
| `bookings.price` | `provider_services.price` | A snapshot. Later price changes must not alter past bookings. |
| `bookings.scheduled_start`, `scheduled_end` | `availability_slots` | A snapshot, for the same reason, and it avoids a join when listing bookings. |
| `availability_slots.status` | Whether an active booking references the slot | It is the row the booking transaction locks, and it keeps "list free slots" a simple query. Updated in the same transaction as the booking. |

## Indexes

Each index exists for a specific query:

| Index | Query it serves |
|---|---|
| `provider_profiles(approval_status, city)` | Customer search for approved providers in a city |
| `provider_services(service_id)` | Which providers offer a given service |
| `availability_slots(provider_id, start_time)` | A provider's upcoming slots |
| `bookings(customer_id, created_at)` | A customer's bookings, newest first |
| `bookings(provider_id, status, scheduled_start)` | A provider's pending requests and upcoming jobs |
| `booking_events(booking_id, created_at)` | A booking's timeline |
| `reviews(provider_id, created_at)` | A provider's reviews |
| `notifications(user_id, is_read, created_at)` | A user's unread notifications |
| `audit_logs(entity_type, entity_id)` | History of one record |

Unique constraints create their own indexes, so `users.email` and `reviews.booking_id` need no extra index.

## Deletion rules

| Relationship | On delete | Reason |
|---|---|---|
| Bookings to customer, provider, service, slot | `RESTRICT` | Booking history must never disappear as a side effect. Accounts are suspended, not deleted. |
| Services to category; provider services to service | `RESTRICT` | Deactivate with `is_active` instead. |
| Profile, tokens, notifications, conversations to user | `CASCADE` | They have no meaning without the user. |
| Audit log actor; booking event `changed_by` | `SET NULL` | Keep the record even if the account is removed. |

## Migrations

| File | Contents |
|---|---|
| `0000_initial_schema.sql` | Generated by Drizzle Kit: enum types, 15 tables, foreign keys, indexes |
| `0001_slot_overlap_constraint.sql` | Hand-written: enables `btree_gist` and adds the slot exclusion constraint, which Drizzle cannot express |
| `0002_booking_idempotency_key.sql` | Generated: adds `bookings.idempotency_key` and its unique index |

Commands, run from `backend/`:

```bash
npm run db:generate    # compare the schema files with the last snapshot and write a new migration
npm run db:migrate     # apply migrations that have not been applied yet
```

## Reviews, complaints and notifications

**`review_analyses`**: one row per analysed review (unique `review_id`). `sentiment` is a PostgreSQL enum; `categories` is a JSON array whose values are checked against a fixed list in code before saving. Kept separate from `reviews` because it is produced later by a background job, may be regenerated, and is optional.

**`complaints`**: raised by the customer or provider of a booking. Status `OPEN → IN_REVIEW → RESOLVED / DISMISSED`. A **partial unique index** on `(booking_id, raised_by) WHERE status IN ('OPEN','IN_REVIEW')` allows only one unresolved complaint per person per booking; after it is closed a new one may be raised.

**`notifications`** (extended): `data` (JSON, e.g. `{"bookingId": ...}` for links) and `dedupe_key` with a unique index on `(user_id, dedupe_key)`. A retried background job inserts nothing the second time, so nobody is notified twice.

**`provider_profiles.average_rating` / `review_count`**: recomputed from `reviews` inside the review transaction, after locking the provider row (`SELECT ... FOR UPDATE`), so concurrent reviews cannot overwrite each other's update. Covered by `reviews.test.js` ("two reviews at the same moment keep the average correct").
