import { timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Column helpers shared by every table.
 *
 * - UUID primary keys: IDs cannot be guessed by counting (unlike 1, 2, 3...),
 *   which removes one easy way of probing other users' records.
 * - `timestamptz`: PostgreSQL stores the instant in UTC. The frontend converts
 *   it to the user's timezone for display.
 */
export const id = () => uuid('id').primaryKey().defaultRandom();

export const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const timestamptz = (name) => timestamp(name, { withTimezone: true });
