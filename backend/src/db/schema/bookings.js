import { sql } from 'drizzle-orm';
import { check, index, integer, numeric, pgTable, text, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './columns.js';
import { bookingStatusEnum } from './enums.js';
import { users } from './users.js';
import { services } from './catalog.js';
import { availabilitySlots, providerProfiles } from './providers.js';

/**
 * `price`, `scheduledStart` and `scheduledEnd` are SNAPSHOTS taken when the
 * booking is created. If the provider later changes a price, old bookings
 * must still show what was actually agreed.
 */
export const bookings = pgTable(
  'bookings',
  {
    id: id(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providerProfiles.id, { onDelete: 'restrict' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'restrict' }),
    availabilitySlotId: uuid('availability_slot_id')
      .notNull()
      .references(() => availabilitySlots.id, { onDelete: 'restrict' }),
    description: text('description'),
    scheduledStart: timestamptz('scheduled_start').notNull(),
    scheduledEnd: timestamptz('scheduled_end').notNull(),
    price: numeric('price', { precision: 10, scale: 2 }).notNull(),
    status: bookingStatusEnum('status').notNull().default('PENDING'),
    // Sent by the client in the Idempotency-Key header. See the unique index below.
    idempotencyKey: varchar('idempotency_key', { length: 100 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /**
     * Idempotency: one customer can use a given key for only one booking.
     * If a network retry sends the same request again, the INSERT hits this
     * index and we return the original booking instead of creating a second.
     * NULL keys are allowed any number of times (NULLs never equal each other).
     */
    uniqueIndex('bookings_customer_idempotency_key_idx').on(t.customerId, t.idempotencyKey),
    /**
     * The database-level guarantee against double booking.
     *
     * A PARTIAL unique index only covers rows matching its WHERE clause. So at
     * most one booking per slot may be in an active state, while any number of
     * REJECTED or CANCELLED bookings may point at the same slot. That is what
     * lets a cancelled slot be booked again.
     */
    uniqueIndex('bookings_one_active_per_slot_idx')
      .on(t.availabilitySlotId)
      .where(sql`${t.status} IN ('PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED')`),
    check('bookings_price_check', sql`${t.price} >= 0`),
    check('bookings_time_order_check', sql`${t.scheduledEnd} > ${t.scheduledStart}`),
    // "My bookings", newest first.
    index('bookings_customer_created_idx').on(t.customerId, t.createdAt),
    // Provider dashboard: "my PENDING requests", "my upcoming jobs".
    index('bookings_provider_status_start_idx').on(t.providerId, t.status, t.scheduledStart),
  ],
);

/** Append-only history of every status change: who changed it, from what, to what. */
export const bookingEvents = pgTable(
  'booking_events',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    oldStatus: bookingStatusEnum('old_status'), // null for the creation event
    newStatus: bookingStatusEnum('new_status').notNull(),
    changedBy: uuid('changed_by').references(() => users.id, { onDelete: 'set null' }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [index('booking_events_booking_created_idx').on(t.bookingId, t.createdAt)],
);

export const reviews = pgTable(
  'reviews',
  {
    id: id(),
    bookingId: uuid('booking_id')
      .notNull()
      .unique() // one review per booking, enforced by the database
      .references(() => bookings.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providerProfiles.id, { onDelete: 'cascade' }),
    rating: integer('rating').notNull(),
    comment: text('comment'),
    createdAt: createdAt(),
  },
  (t) => [
    check('reviews_rating_check', sql`${t.rating} BETWEEN 1 AND 5`),
    index('reviews_provider_created_idx').on(t.providerId, t.createdAt),
  ],
);
