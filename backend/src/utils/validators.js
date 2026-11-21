import { z } from 'zod';

/** Shared rule for `:id` route parameters, so a malformed id is a clean 400 instead of a database error. */
export const idParam = z.object({ id: z.uuid('Invalid id') });

/** An ISO 8601 instant with a timezone, e.g. 2026-11-22T09:30:00Z or 2026-11-22T15:00:00+05:30. */
export const isoDateTime = z.iso.datetime({ offset: true, message: 'Use an ISO 8601 date-time with a timezone' }).transform((v) => new Date(v));

/** Money: a positive amount with at most two decimal places. */
export const moneyAmount = z
  .number({ error: 'Must be a number' })
  .positive('Must be greater than 0')
  .max(1_000_000, 'Must be at most 1,000,000')
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, 'Use at most two decimal places');

/** Turns "" into undefined so optional text fields can be cleared or omitted. */
export const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional();
