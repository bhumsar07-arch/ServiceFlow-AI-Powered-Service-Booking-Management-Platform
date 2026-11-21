import { and, asc, count, desc, eq, exists, gte, ilike, lt, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import {
  availabilitySlots,
  providerProfiles,
  providerServices,
  serviceCategories,
  services,
  users,
} from '../../db/schema/index.js';
import { containsPattern, exactPattern } from '../../utils/sql.js';

// ---------- Profiles ----------

export async function findProfileByUserId(userId, executor = db) {
  const [row] = await executor.select().from(providerProfiles).where(eq(providerProfiles.userId, userId)).limit(1);
  return row ?? null;
}

export async function findProfileById(id, executor = db) {
  const [row] = await executor.select().from(providerProfiles).where(eq(providerProfiles.id, id)).limit(1);
  return row ?? null;
}

export async function insertProfile(values, executor = db) {
  const [row] = await executor.insert(providerProfiles).values(values).returning();
  return row;
}

export async function updateProfile(id, values, executor = db) {
  const [row] = await executor.update(providerProfiles).set(values).where(eq(providerProfiles.id, id)).returning();
  return row ?? null;
}

/** What the public may see about a provider. No email, phone or internal fields. */
const publicColumns = {
  id: providerProfiles.id,
  businessName: providerProfiles.businessName,
  description: providerProfiles.description,
  experienceYears: providerProfiles.experienceYears,
  city: providerProfiles.city,
  serviceArea: providerProfiles.serviceArea,
  averageRating: providerProfiles.averageRating,
  reviewCount: providerProfiles.reviewCount,
};

/** A provider is publicly visible only when approved AND their account is not suspended. */
const isPubliclyVisible = () => and(eq(providerProfiles.approvalStatus, 'APPROVED'), eq(users.status, 'ACTIVE'));

export async function findPublicProviderById(id, executor = db) {
  const [row] = await executor
    .select(publicColumns)
    .from(providerProfiles)
    .innerJoin(users, eq(users.id, providerProfiles.userId))
    .where(and(eq(providerProfiles.id, id), isPubliclyVisible()))
    .limit(1);
  return row ?? null;
}

/**
 * Customer-facing provider search.
 *
 * Each optional filter adds one condition. "Offers service X" and "has a free
 * slot in this window" are EXISTS sub-queries: they ask "is there at least one
 * matching row?" and stop at the first hit, which avoids the duplicate rows a
 * JOIN would produce for a provider with several services or slots.
 *
 * When a specific service is requested we JOIN provider_services instead, so
 * the provider's price for that service can be returned and sorted on.
 */
export async function searchProviders(filters, executor = db) {
  const { serviceId, categoryId, city, minRating, availableFrom, availableTo, search, sort, limit, offset } = filters;

  const conditions = [isPubliclyVisible()];
  if (city) conditions.push(ilike(providerProfiles.city, exactPattern(city)));
  if (minRating !== undefined) conditions.push(gte(providerProfiles.averageRating, String(minRating)));
  if (search) conditions.push(ilike(providerProfiles.businessName, containsPattern(search)));

  if (categoryId) {
    conditions.push(
      exists(
        executor
          .select({ one: sql`1` })
          .from(providerServices)
          .innerJoin(services, eq(services.id, providerServices.serviceId))
          .where(and(eq(providerServices.providerId, providerProfiles.id), eq(services.categoryId, categoryId))),
      ),
    );
  }

  if (availableFrom || availableTo) {
    const now = new Date();
    const from = availableFrom && availableFrom > now ? availableFrom : now; // never offer slots in the past
    const slotConditions = [
      eq(availabilitySlots.providerId, providerProfiles.id),
      eq(availabilitySlots.status, 'AVAILABLE'),
      gte(availabilitySlots.startTime, from),
    ];
    if (availableTo) slotConditions.push(lt(availabilitySlots.startTime, availableTo));
    conditions.push(exists(executor.select({ one: sql`1` }).from(availabilitySlots).where(and(...slotConditions))));
  }

  const where = and(...conditions);
  const joinForService = and(eq(providerServices.providerId, providerProfiles.id), eq(providerServices.serviceId, serviceId));

  const columns = serviceId
    ? { ...publicColumns, price: providerServices.price, estimatedDurationMinutes: providerServices.estimatedDurationMinutes }
    : publicColumns;

  const orderBy = {
    rating: [desc(providerProfiles.averageRating), desc(providerProfiles.reviewCount)],
    experience: [desc(providerProfiles.experienceYears)],
    price: [asc(providerServices.price)],
  }[sort];

  let rowsQuery = executor.select(columns).from(providerProfiles).innerJoin(users, eq(users.id, providerProfiles.userId)).$dynamic();
  let countQuery = executor.select({ total: count() }).from(providerProfiles).innerJoin(users, eq(users.id, providerProfiles.userId)).$dynamic();
  if (serviceId) {
    rowsQuery = rowsQuery.innerJoin(providerServices, joinForService);
    countQuery = countQuery.innerJoin(providerServices, joinForService);
  }

  const [rows, [{ total }]] = await Promise.all([
    // The id is a final tie-breaker so pages never overlap when two providers sort equally.
    rowsQuery.where(where).orderBy(...orderBy, asc(providerProfiles.id)).limit(limit).offset(offset),
    countQuery.where(where),
  ]);
  return { rows, total };
}

/** Admin view: every profile, with the owner's account details. */
export async function listProfilesForAdmin({ approvalStatus, limit, offset }, executor = db) {
  const where = approvalStatus ? eq(providerProfiles.approvalStatus, approvalStatus) : undefined;
  const [rows, [{ total }]] = await Promise.all([
    executor
      .select({
        id: providerProfiles.id,
        businessName: providerProfiles.businessName,
        city: providerProfiles.city,
        experienceYears: providerProfiles.experienceYears,
        approvalStatus: providerProfiles.approvalStatus,
        rejectionReason: providerProfiles.rejectionReason,
        createdAt: providerProfiles.createdAt,
        userId: users.id,
        ownerName: users.name,
        ownerEmail: users.email,
        accountStatus: users.status,
      })
      .from(providerProfiles)
      .innerJoin(users, eq(users.id, providerProfiles.userId))
      .where(where)
      .orderBy(desc(providerProfiles.createdAt))
      .limit(limit)
      .offset(offset),
    executor.select({ total: count() }).from(providerProfiles).where(where),
  ]);
  return { rows, total };
}

// ---------- Provider services ----------

const providerServiceColumns = {
  id: providerServices.id,
  providerId: providerServices.providerId,
  serviceId: services.id,
  serviceName: services.name,
  categoryId: serviceCategories.id,
  categoryName: serviceCategories.name,
  price: providerServices.price,
  estimatedDurationMinutes: providerServices.estimatedDurationMinutes,
};

export function listProviderServices(providerId, { activeOnly = false } = {}, executor = db) {
  const conditions = [eq(providerServices.providerId, providerId)];
  if (activeOnly) conditions.push(eq(services.isActive, true), eq(serviceCategories.isActive, true));
  return executor
    .select(providerServiceColumns)
    .from(providerServices)
    .innerJoin(services, eq(services.id, providerServices.serviceId))
    .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
    .where(and(...conditions))
    .orderBy(asc(serviceCategories.name), asc(services.name));
}

export async function findProviderServiceById(id, executor = db) {
  const [row] = await executor
    .select(providerServiceColumns)
    .from(providerServices)
    .innerJoin(services, eq(services.id, providerServices.serviceId))
    .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
    .where(eq(providerServices.id, id))
    .limit(1);
  return row ?? null;
}

export async function insertProviderService(values, executor = db) {
  const [row] = await executor.insert(providerServices).values(values).returning({ id: providerServices.id });
  return row;
}

/**
 * Update and delete include the provider id in the WHERE clause. Even if a
 * caller forgot an ownership check, a provider could never touch another
 * provider's row: the statement would simply match nothing.
 */
export async function updateProviderService(id, providerId, values, executor = db) {
  const rows = await executor
    .update(providerServices)
    .set(values)
    .where(and(eq(providerServices.id, id), eq(providerServices.providerId, providerId)))
    .returning({ id: providerServices.id });
  return rows.length === 1;
}

export async function deleteProviderService(id, providerId, executor = db) {
  const rows = await executor
    .delete(providerServices)
    .where(and(eq(providerServices.id, id), eq(providerServices.providerId, providerId)))
    .returning({ id: providerServices.id });
  return rows.length === 1;
}

// ---------- Availability slots ----------

export async function insertSlot(values, executor = db) {
  const [row] = await executor.insert(availabilitySlots).values(values).returning();
  return row;
}

export function listSlots({ providerId, from, to, status, limit }, executor = db) {
  const conditions = [eq(availabilitySlots.providerId, providerId)];
  if (from) conditions.push(gte(availabilitySlots.startTime, from));
  if (to) conditions.push(lt(availabilitySlots.startTime, to));
  if (status) conditions.push(eq(availabilitySlots.status, status));
  return executor
    .select()
    .from(availabilitySlots)
    .where(and(...conditions))
    .orderBy(asc(availabilitySlots.startTime))
    .limit(limit);
}

export async function findSlotById(id, executor = db) {
  const [row] = await executor.select().from(availabilitySlots).where(eq(availabilitySlots.id, id)).limit(1);
  return row ?? null;
}

/**
 * Deletes a slot only if it belongs to this provider AND is still AVAILABLE,
 * in one statement. Checking the status first and deleting afterwards would
 * leave a gap in which a customer could book the slot.
 */
export async function deleteAvailableSlot(id, providerId, executor = db) {
  const rows = await executor
    .delete(availabilitySlots)
    .where(
      and(
        eq(availabilitySlots.id, id),
        eq(availabilitySlots.providerId, providerId),
        eq(availabilitySlots.status, 'AVAILABLE'),
      ),
    )
    .returning({ id: availabilitySlots.id });
  return rows.length === 1;
}
