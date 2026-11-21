# ADR 0004: Drizzle ORM

**Status:** Accepted

## Context

The backend is plain JavaScript and needs safe, parameterised database access, migrations, and direct control over transactions and row locking.

## Decision

Use Drizzle ORM with the `pg` driver, and Drizzle Kit for migrations.

## Why

- **Close to SQL.** Drizzle queries read like the SQL they produce, including `FOR UPDATE` locks and transactions. That matters for the booking concurrency logic, and it means SQL knowledge transfers directly.
- **Parameterised by default.** Values are always sent as parameters, which prevents SQL injection.
- **Schema as code.** Tables are defined in JavaScript, and Drizzle Kit generates plain SQL migration files that can be read and reviewed.
- **Lightweight.** No separate query engine process and no code generation step.

## Consequences

- Features Drizzle does not model directly, such as exclusion constraints, are written as raw SQL inside migrations.
- Less built-in convenience than heavier ORMs, so some queries are more explicit.
