import { z } from 'zod';

/**
 * Shared query-string rules for list endpoints: ?page=2&limit=20
 * The hard cap on `limit` stops a client from asking for a million rows.
 */
export const paginationQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

export function toOffset({ page, limit }) {
  return (page - 1) * limit;
}

export function buildMeta({ page, limit }, total) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}
