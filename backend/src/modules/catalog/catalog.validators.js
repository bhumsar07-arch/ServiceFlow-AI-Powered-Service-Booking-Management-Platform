import { z } from 'zod';
import { paginationQuery } from '../../utils/pagination.js';
import { optionalText } from '../../utils/validators.js';

export const listServicesQuery = z.object({
  ...paginationQuery,
  categoryId: z.uuid().optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

export const categoryServicesQuery = z.object({
  ...paginationQuery,
  search: z.string().trim().min(1).max(100).optional(),
});

export const adminListServicesQuery = listServicesQuery;

export const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: optionalText(1000),
  isActive: z.boolean().optional(),
});

/** PATCH: every field is optional, but at least one must be sent. */
const atLeastOneField = (schema) =>
  schema.partial().refine((body) => Object.keys(body).length > 0, { message: 'Send at least one field to update' });

export const updateCategorySchema = atLeastOneField(createCategorySchema);

export const createServiceSchema = z.object({
  categoryId: z.uuid(),
  name: z.string().trim().min(2).max(120),
  description: optionalText(2000),
  isActive: z.boolean().optional(),
});

export const updateServiceSchema = atLeastOneField(createServiceSchema);
