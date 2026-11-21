import { z } from 'zod';
import { BOOKING_STATUSES } from '../../db/schema/index.js';
import { paginationQuery } from '../../utils/pagination.js';
import { isoDateTime, optionalText } from '../../utils/validators.js';

/**
 * Note what is NOT accepted: price, provider id, times, status and customer id.
 * The server derives every one of those. The client only says which slot and
 * which service.
 */
export const createBookingSchema = z.object({
  slotId: z.uuid(),
  serviceId: z.uuid(),
  description: optionalText(2000),
});

/** Optional header. 8 to 100 URL-safe characters; a UUID is the usual choice. */
export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,100}$/, 'Idempotency-Key must be 8 to 100 letters, digits, hyphens or underscores')
  .optional();

// CANCELLED is absent on purpose: cancelling has its own endpoint and its own policy.
export const changeStatusSchema = z
  .object({
    status: z.enum(['CONFIRMED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED']),
    note: z.string().trim().min(1).max(500).optional(),
  })
  .refine((body) => body.status !== 'REJECTED' || body.note, {
    path: ['note'],
    message: 'Tell the customer why the booking is rejected',
  });

export const cancelBookingSchema = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
});

export const listBookingsQuery = z.object({
  ...paginationQuery,
  // ?status=PENDING or ?status=PENDING,CONFIRMED
  status: z
    .string()
    .transform((value) => value.split(',').map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.enum(BOOKING_STATUSES)).min(1).max(BOOKING_STATUSES.length))
    .optional(),
  when: z.enum(['upcoming', 'past', 'all']).default('all'),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
});
