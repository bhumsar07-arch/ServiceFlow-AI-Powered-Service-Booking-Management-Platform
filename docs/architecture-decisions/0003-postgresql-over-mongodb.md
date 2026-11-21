# ADR 0003: PostgreSQL instead of MongoDB

**Status:** Accepted

## Context

ServiceFlow's data is highly relational: users, provider profiles, services, slots, bookings and reviews all reference each other. The hardest requirement is that a slot can never be booked twice.

## Decision

Use PostgreSQL as the only database.

## Why

- **Transactions and row locks.** Booking a slot uses `SELECT ... FOR UPDATE` inside a transaction, so two simultaneous requests are processed one after the other.
- **Constraints as a safety net.** Foreign keys, unique constraints and partial unique indexes make invalid states impossible to store, even if application code has a bug.
- **Relational queries.** Listing providers with their services, ratings and free slots is a natural join.
- **Fixed, known schema.** The entities are well understood, so a flexible document model offers little.

## Consequences

- Schema changes need migrations, which Drizzle Kit generates.
- Flexible data (audit log metadata, AI output) is stored in `jsonb` columns where needed.
