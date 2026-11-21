import { and, asc, count, desc, eq, gte, inArray, lt } from 'drizzle-orm';
import { db } from '../../db/client.js';
import {
  availabilitySlots,
  bookingEvents,
  bookings,
  providerProfiles,
  providerServices,
  serviceCategories,
  services,
  users,
} from '../../db/schema/index.js';

// ---------- Locks ----------

/**
 * SELECT ... FOR UPDATE: reads the row AND locks it until the transaction ends.
 * Any other transaction that tries to lock or change the same row has to wait.
 * This is what turns "two requests at the same instant" into "one after the other".
 */
export async function lockSlot(slotId, tx) {
  const [slot] = await tx.select().from(availabilitySlots).where(eq(availabilitySlots.id, slotId)).for('update');
  return slot ?? null;
}

export async function lockBooking(bookingId, tx) {
  const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for('update');
  return booking ?? null;
}

// ---------- Writes (always inside a transaction) ----------

export async function setSlotStatus(slotId, status, tx) {
  await tx.update(availabilitySlots).set({ status }).where(eq(availabilitySlots.id, slotId));
}

export async function insertBooking(values, tx) {
  const [row] = await tx.insert(bookings).values(values).returning({ id: bookings.id });
  return row;
}

export async function setBookingStatus(bookingId, status, tx) {
  await tx.update(bookings).set({ status }).where(eq(bookings.id, bookingId));
}

export async function insertBookingEvent(values, tx) {
  await tx.insert(bookingEvents).values(values);
}

// ---------- Reads ----------

/** The provider's price and duration for one service, if the service is still active. */
export async function findActiveListing(providerId, serviceId, executor = db) {
  const [row] = await executor
    .select({ price: providerServices.price, estimatedDurationMinutes: providerServices.estimatedDurationMinutes })
    .from(providerServices)
    .innerJoin(services, eq(services.id, providerServices.serviceId))
    .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
    .where(
      and(
        eq(providerServices.providerId, providerId),
        eq(providerServices.serviceId, serviceId),
        eq(services.isActive, true),
        eq(serviceCategories.isActive, true),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findBookingByIdempotencyKey(customerId, idempotencyKey, executor = db) {
  const [row] = await executor
    .select()
    .from(bookings)
    .where(and(eq(bookings.customerId, customerId), eq(bookings.idempotencyKey, idempotencyKey)))
    .limit(1);
  return row ?? null;
}

const detailColumns = {
  id: bookings.id,
  status: bookings.status,
  description: bookings.description,
  scheduledStart: bookings.scheduledStart,
  scheduledEnd: bookings.scheduledEnd,
  price: bookings.price,
  createdAt: bookings.createdAt,
  updatedAt: bookings.updatedAt,
  availabilitySlotId: bookings.availabilitySlotId,
  serviceId: services.id,
  serviceName: services.name,
  providerId: providerProfiles.id,
  providerUserId: providerProfiles.userId,
  providerBusinessName: providerProfiles.businessName,
  providerCity: providerProfiles.city,
  customerId: users.id,
  customerName: users.name,
  customerPhone: users.phone,
};

const detailQuery = (executor) =>
  executor
    .select(detailColumns)
    .from(bookings)
    .innerJoin(services, eq(services.id, bookings.serviceId))
    .innerJoin(providerProfiles, eq(providerProfiles.id, bookings.providerId))
    .innerJoin(users, eq(users.id, bookings.customerId));

export async function findBookingDetail(bookingId, executor = db) {
  const [row] = await detailQuery(executor).where(eq(bookings.id, bookingId)).limit(1);
  return row ?? null;
}

/**
 * `customerId` / `providerId` are the ownership scope decided by the service
 * from the session. They are part of the WHERE clause, so a list can never
 * contain someone else's bookings.
 */
export async function listBookings({ customerId, providerId, statuses, from, to, order, limit, offset }, executor = db) {
  const conditions = [];
  if (customerId) conditions.push(eq(bookings.customerId, customerId));
  if (providerId) conditions.push(eq(bookings.providerId, providerId));
  if (statuses?.length) conditions.push(inArray(bookings.status, statuses));
  if (from) conditions.push(gte(bookings.scheduledStart, from));
  if (to) conditions.push(lt(bookings.scheduledStart, to));
  const where = conditions.length ? and(...conditions) : undefined;

  const direction = order === 'asc' ? asc : desc;
  const [rows, [{ total }]] = await Promise.all([
    detailQuery(executor).where(where).orderBy(direction(bookings.scheduledStart), asc(bookings.id)).limit(limit).offset(offset),
    executor.select({ total: count() }).from(bookings).where(where),
  ]);
  return { rows, total };
}

export function listBookingEvents(bookingId, executor = db) {
  return executor
    .select({
      id: bookingEvents.id,
      oldStatus: bookingEvents.oldStatus,
      newStatus: bookingEvents.newStatus,
      note: bookingEvents.note,
      createdAt: bookingEvents.createdAt,
      changedByName: users.name,
      changedByRole: users.role,
    })
    .from(bookingEvents)
    .leftJoin(users, eq(users.id, bookingEvents.changedBy))
    .where(eq(bookingEvents.bookingId, bookingId))
    .orderBy(asc(bookingEvents.createdAt), asc(bookingEvents.id));
}
