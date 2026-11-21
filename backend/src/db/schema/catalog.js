import { boolean, index, pgTable, text, unique, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAt, id } from './columns.js';

/** Top-level grouping, e.g. "AC Repair", "Plumbing". Managed by administrators. */
export const serviceCategories = pgTable('service_categories', {
  id: id(),
  name: varchar('name', { length: 100 }).notNull().unique(),
  description: text('description'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
});

/**
 * A service inside a category, e.g. "AC gas refill". This is the platform's
 * catalogue entry; what a specific provider charges for it lives in
 * provider_services.
 */
export const services = pgTable(
  'services',
  {
    id: id(),
    categoryId: uuid('category_id')
      .notNull()
      // RESTRICT: a category that still has services cannot be deleted. Deactivate it instead.
      .references(() => serviceCategories.id, { onDelete: 'restrict' }),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    unique('services_category_id_name_unique').on(t.categoryId, t.name),
    index('services_category_id_idx').on(t.categoryId),
  ],
);
