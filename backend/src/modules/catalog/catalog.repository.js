import { and, asc, count, eq, ilike } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { serviceCategories, services } from '../../db/schema/index.js';
import { containsPattern } from '../../utils/sql.js';

// ---------- Categories ----------

export function listCategories({ includeInactive = false } = {}, executor = db) {
  return executor
    .select()
    .from(serviceCategories)
    .where(includeInactive ? undefined : eq(serviceCategories.isActive, true))
    .orderBy(asc(serviceCategories.name));
}

export async function findCategoryById(id, executor = db) {
  const [row] = await executor.select().from(serviceCategories).where(eq(serviceCategories.id, id)).limit(1);
  return row ?? null;
}

export async function insertCategory(values, executor = db) {
  const [row] = await executor.insert(serviceCategories).values(values).returning();
  return row;
}

export async function updateCategory(id, values, executor = db) {
  const [row] = await executor.update(serviceCategories).set(values).where(eq(serviceCategories.id, id)).returning();
  return row ?? null;
}

export async function deleteCategory(id, executor = db) {
  const rows = await executor.delete(serviceCategories).where(eq(serviceCategories.id, id)).returning({ id: serviceCategories.id });
  return rows.length === 1;
}

// ---------- Services ----------

const serviceColumns = {
  id: services.id,
  name: services.name,
  description: services.description,
  isActive: services.isActive,
  categoryId: services.categoryId,
  categoryName: serviceCategories.name,
};

function serviceFilters({ categoryId, search, includeInactive }) {
  const filters = [];
  if (categoryId) filters.push(eq(services.categoryId, categoryId));
  if (search) filters.push(ilike(services.name, containsPattern(search)));
  if (!includeInactive) {
    // A service is publicly visible only if both it and its category are active.
    filters.push(eq(services.isActive, true), eq(serviceCategories.isActive, true));
  }
  return filters.length ? and(...filters) : undefined;
}

export async function listServices({ limit, offset, ...filters }, executor = db) {
  const where = serviceFilters(filters);

  const [rows, [{ total }]] = await Promise.all([
    executor
      .select(serviceColumns)
      .from(services)
      .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
      .where(where)
      .orderBy(asc(serviceCategories.name), asc(services.name))
      .limit(limit)
      .offset(offset),
    executor
      .select({ total: count() })
      .from(services)
      .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
      .where(where),
  ]);
  return { rows, total };
}

export async function findServiceById(id, { includeInactive = false } = {}, executor = db) {
  const [row] = await executor
    .select(serviceColumns)
    .from(services)
    .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
    .where(and(eq(services.id, id), serviceFilters({ includeInactive })))
    .limit(1);
  return row ?? null;
}

export async function insertService(values, executor = db) {
  const [row] = await executor.insert(services).values(values).returning({ id: services.id });
  return row;
}

export async function updateService(id, values, executor = db) {
  const [row] = await executor.update(services).set(values).where(eq(services.id, id)).returning({ id: services.id });
  return row ?? null;
}

export async function deleteService(id, executor = db) {
  const rows = await executor.delete(services).where(eq(services.id, id)).returning({ id: services.id });
  return rows.length === 1;
}
