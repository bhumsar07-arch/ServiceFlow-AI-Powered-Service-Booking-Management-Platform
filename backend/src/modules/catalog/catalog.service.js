import { AppError } from '../../utils/AppError.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../utils/dbErrors.js';
import { buildMeta, toOffset } from '../../utils/pagination.js';
import * as repo from './catalog.repository.js';

/** Shapes a joined service row for the API. */
function toService(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    isActive: row.isActive,
    category: { id: row.categoryId, name: row.categoryName },
  };
}

// ---------- Public reads ----------

export function listCategories({ includeInactive = false } = {}) {
  return repo.listCategories({ includeInactive });
}

export async function listServices(query, { includeInactive = false } = {}) {
  const { rows, total } = await repo.listServices({ ...query, includeInactive, offset: toOffset(query) });
  return { services: rows.map(toService), meta: buildMeta(query, total) };
}

export async function listServicesInCategory(categoryId, query) {
  const category = await repo.findCategoryById(categoryId);
  if (!category || !category.isActive) throw AppError.notFound('Category not found');
  return listServices({ ...query, categoryId });
}

export async function getService(id, { includeInactive = false } = {}) {
  const row = await repo.findServiceById(id, { includeInactive });
  if (!row) throw AppError.notFound('Service not found');
  return toService(row);
}

// ---------- Admin writes ----------

export async function createCategory(values) {
  try {
    return await repo.insertCategory(values);
  } catch (err) {
    if (isUniqueViolation(err)) throw AppError.conflict('A category with this name already exists.');
    throw err;
  }
}

export async function updateCategory(id, values) {
  try {
    const row = await repo.updateCategory(id, values);
    if (!row) throw AppError.notFound('Category not found');
    return row;
  } catch (err) {
    if (isUniqueViolation(err)) throw AppError.conflict('A category with this name already exists.');
    throw err;
  }
}

export async function deleteCategory(id) {
  try {
    if (!(await repo.deleteCategory(id))) throw AppError.notFound('Category not found');
  } catch (err) {
    // The foreign key (ON DELETE RESTRICT) refuses the delete while services still point here.
    if (isForeignKeyViolation(err)) {
      throw AppError.conflict('This category still has services. Deactivate it instead of deleting it.');
    }
    throw err;
  }
}

export async function createService(values) {
  if (!(await repo.findCategoryById(values.categoryId))) throw AppError.badRequest('That category does not exist.');
  try {
    const { id } = await repo.insertService(values);
    return getService(id, { includeInactive: true });
  } catch (err) {
    if (isUniqueViolation(err)) throw AppError.conflict('This category already has a service with that name.');
    throw err;
  }
}

export async function updateService(id, values) {
  if (values.categoryId && !(await repo.findCategoryById(values.categoryId))) {
    throw AppError.badRequest('That category does not exist.');
  }
  try {
    if (!(await repo.updateService(id, values))) throw AppError.notFound('Service not found');
    return getService(id, { includeInactive: true });
  } catch (err) {
    if (isUniqueViolation(err)) throw AppError.conflict('This category already has a service with that name.');
    throw err;
  }
}

export async function deleteService(id) {
  try {
    if (!(await repo.deleteService(id))) throw AppError.notFound('Service not found');
  } catch (err) {
    if (isForeignKeyViolation(err)) {
      throw AppError.conflict('Providers or bookings still use this service. Deactivate it instead of deleting it.');
    }
    throw err;
  }
}
