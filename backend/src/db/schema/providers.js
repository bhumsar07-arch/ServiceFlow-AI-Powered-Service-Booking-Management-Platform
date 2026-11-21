import { sql } from 'drizzle-orm';
import { check, index, integer, numeric, pgTable, text, unique, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './columns.js';
import { approvalStatusEnum, slotStatusEnum } from './enums.js';
import { users } from './users.js';
import { services } from './catalog.js';

/**
 * Professional details for a user whose role is PROVIDER (one-to-one with users).
 *
 * `averageRating` and `reviewCount` are deliberately duplicated data: they could
 * be computed from the reviews table, but provider search sorts and filters by
 * rating, and recomputing it for every row on every search would be slow. They
 * are updated in the same transaction that inserts a review.
 */
export const providerProfiles = pgTable(
  'provider_profiles',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    businessName: varchar('business_name', { length: 150 }).notNull(),
    description: text('description'),
    experienceYears: integer('experience_years').notNull().default(0),
    city: varchar('city', { length: 100 }).notNull(),
    serviceArea: varchar('service_area', { length: 255 }),
    approvalStatus: approvalStatusEnum('approval_status').notNull().default('PENDING'),
    rejectionReason: text('rejection_reason'),
    averageRating: numeric('average_rating', { precision: 3, scale: 2 }).notNull().default('0'),
    reviewCount: integer('review_count').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('provider_profiles_experience_years_check', sql`${t.experienceYears} >= 0`),
    check('provider_profiles_average_rating_check', sql`${t.averageRating} >= 0 AND ${t.averageRating} <= 5`),
    // Customer search always filters on approved providers, usually within a city.
    index('provider_profiles_approval_city_idx').on(t.approvalStatus, t.city),
  ],
);

/** What a specific provider charges for a catalogue service, and how long it takes. */
export const providerServices = pgTable(
  'provider_services',
  {
    id: id(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providerProfiles.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'restrict' }),
    // numeric, never float: money must not suffer binary rounding errors.
    price: numeric('price', { precision: 10, scale: 2 }).notNull(),
    estimatedDurationMinutes: integer('estimated_duration_minutes').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // A provider can list each service only once.
    unique('provider_services_provider_id_service_id_unique').on(t.providerId, t.serviceId),
    check('provider_services_price_check', sql`${t.price} > 0`),
    check('provider_services_duration_check', sql`${t.estimatedDurationMinutes} > 0`),
    // "Which providers offer service X?"
    index('provider_services_service_id_idx').on(t.serviceId),
  ],
);

/**
 * A block of time a provider has opened for booking.
 *
 * `status` is also duplicated data (it follows from whether an active booking
 * references the slot). It is kept because it is the row the booking
 * transaction locks, and it makes "list free slots" a simple indexed query.
 *
 * A separate migration adds an exclusion constraint so one provider's slots
 * can never overlap in time.
 */
export const availabilitySlots = pgTable(
  'availability_slots',
  {
    id: id(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providerProfiles.id, { onDelete: 'cascade' }),
    startTime: timestamptz('start_time').notNull(),
    endTime: timestamptz('end_time').notNull(),
    status: slotStatusEnum('status').notNull().default('AVAILABLE'),
    createdAt: createdAt(),
  },
  (t) => [
    check('availability_slots_time_order_check', sql`${t.endTime} > ${t.startTime}`),
    index('availability_slots_provider_start_idx').on(t.providerId, t.startTime),
  ],
);
