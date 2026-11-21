import { z } from 'zod';
import { APPROVAL_STATUSES, SLOT_STATUSES } from '../../db/schema/index.js';
import { paginationQuery } from '../../utils/pagination.js';
import { isoDateTime, moneyAmount, optionalText } from '../../utils/validators.js';

const atLeastOneField = (schema) =>
  schema.partial().refine((body) => Object.keys(body).length > 0, { message: 'Send at least one field to update' });

// ---------- Profile ----------

// approvalStatus, averageRating and reviewCount are deliberately absent, so a
// provider cannot approve themselves or edit their own rating: Zod drops unknown fields.
const profileFields = {
  businessName: z.string().trim().min(2).max(150),
  description: optionalText(2000),
  experienceYears: z.number().int().min(0).max(70),
  city: z.string().trim().min(2).max(100),
  serviceArea: optionalText(255),
};

export const createProfileSchema = z.object({
  ...profileFields,
  experienceYears: profileFields.experienceYears.default(0),
});

// Built from the fields without defaults: a default here would silently reset
// experienceYears to 0 on every PATCH that did not mention it.
export const updateProfileSchema = atLeastOneField(z.object(profileFields));

// ---------- Search ----------

export const searchProvidersQuery = z
  .object({
    ...paginationQuery,
    serviceId: z.uuid().optional(),
    categoryId: z.uuid().optional(),
    city: z.string().trim().min(1).max(100).optional(),
    minRating: z.coerce.number().min(0).max(5).optional(),
    // The frontend converts the user's local day into a UTC range, so the server never guesses a timezone.
    availableFrom: isoDateTime.optional(),
    availableTo: isoDateTime.optional(),
    search: z.string().trim().min(1).max(100).optional(),
    sort: z.enum(['rating', 'experience', 'price']).default('rating'),
  })
  .refine((q) => q.sort !== 'price' || q.serviceId, {
    path: ['sort'],
    message: 'Sorting by price requires serviceId, because price depends on the service',
  })
  .refine((q) => !q.availableFrom || !q.availableTo || q.availableTo > q.availableFrom, {
    path: ['availableTo'],
    message: 'availableTo must be after availableFrom',
  });

export const adminListProvidersQuery = z.object({
  ...paginationQuery,
  approvalStatus: z.enum(APPROVAL_STATUSES).optional(),
});

export const approvalDecisionSchema = z
  .object({
    status: z.enum(['APPROVED', 'REJECTED']),
    reason: z.string().trim().min(5).max(500).optional(),
  })
  .refine((body) => body.status !== 'REJECTED' || body.reason, {
    path: ['reason'],
    message: 'A reason is required when rejecting an application',
  });

// ---------- Provider services ----------

const durationMinutes = z.number().int().min(15, 'Must be at least 15 minutes').max(480, 'Must be at most 8 hours');

export const createProviderServiceSchema = z.object({
  serviceId: z.uuid(),
  price: moneyAmount,
  estimatedDurationMinutes: durationMinutes,
});

export const updateProviderServiceSchema = atLeastOneField(
  z.object({ price: moneyAmount, estimatedDurationMinutes: durationMinutes }),
);

// ---------- Availability ----------

export const createSlotSchema = z
  .object({ startTime: isoDateTime, endTime: isoDateTime })
  .refine((slot) => slot.endTime > slot.startTime, { path: ['endTime'], message: 'endTime must be after startTime' });

const slotRange = {
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
};

export const mySlotsQuery = z.object({ ...slotRange, status: z.enum(SLOT_STATUSES).optional() });
export const publicSlotsQuery = z.object(slotRange);
