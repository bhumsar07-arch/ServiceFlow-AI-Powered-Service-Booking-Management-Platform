import { env } from '../../config/env.js';
import { db } from '../../db/client.js';
import { AppError } from '../../utils/AppError.js';
import { isUniqueViolation } from '../../utils/dbErrors.js';
import { buildMeta, toOffset } from '../../utils/pagination.js';
import { toNumber } from '../../utils/sql.js';
import { recordAudit } from '../audit/audit.repository.js';
import { findProfileByUserId, findPublicProviderById } from '../providers/providers.repository.js';
import * as repo from './bookings.repository.js';
import { onBookingCreated, onBookingStatusChanged } from './bookings.events.js';
import { findReviewForBooking } from '../reviews/reviews.service.js';
import { SLOT_RELEASING_STATUSES, assertTransition } from './bookings.stateMachine.js';

const ACTIVE_SLOT_INDEX = 'bookings_one_active_per_slot_idx';
const IDEMPOTENCY_INDEX = 'bookings_customer_idempotency_key_idx';

const slotUnavailable = () =>
  new AppError(409, 'SLOT_UNAVAILABLE', 'This time slot has just been booked by someone else. Please choose another.');

// ---------- Shaping ----------

function toBooking(row) {
  return {
    id: row.id,
    status: row.status,
    description: row.description,
    scheduledStart: row.scheduledStart,
    scheduledEnd: row.scheduledEnd,
    price: toNumber(row.price),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    slotId: row.availabilitySlotId,
    service: { id: row.serviceId, name: row.serviceName },
    provider: { id: row.providerId, businessName: row.providerBusinessName, city: row.providerCity },
    customer: { id: row.customerId, name: row.customerName, phone: row.customerPhone },
  };
}

// ---------- Who is asking? ----------

/**
 * Works out how the logged-in user relates to a booking: as its CUSTOMER, as
 * its PROVIDER, as an ADMIN, or not at all (null).
 *
 * This is the object-level authorization check for bookings. A role alone is
 * not enough: a customer may only touch THEIR bookings, a provider only
 * bookings made WITH THEM.
 */
async function resolveActorRole(user, booking, executor = db) {
  if (user.role === 'ADMIN') return 'ADMIN';
  if (user.role === 'CUSTOMER') return booking.customerId === user.id ? 'CUSTOMER' : null;
  if (user.role === 'PROVIDER') {
    const profile = await findProfileByUserId(user.id, executor);
    return profile && profile.id === booking.providerId ? 'PROVIDER' : null;
  }
  return null;
}

// ---------- Create ----------

/** A retry must describe the same booking. The same key with different contents is a client bug. */
function replay(existing, { slotId, serviceId }) {
  if (existing.availabilitySlotId !== slotId || existing.serviceId !== serviceId) {
    throw new AppError(
      422,
      'IDEMPOTENCY_KEY_REUSED',
      'This Idempotency-Key was already used for a different booking. Generate a new key for a new booking.',
    );
  }
  return { bookingId: existing.id, replayed: true };
}

/**
 * Creates a booking. This is the concurrency-critical function of the project.
 *
 * THE RACE: two customers both read "slot is AVAILABLE", both decide to book,
 * both insert a booking. Each request was correct on its own; together they
 * double-booked the provider.
 *
 * THE FIX, in three layers:
 *  1. Row lock. The first statement locks the slot row (SELECT ... FOR UPDATE).
 *     The second request blocks on that line until the first one commits, and
 *     only then reads the slot - now BOOKED - and is refused.
 *  2. Everything is one transaction: booking + slot update + event are all
 *     saved, or none are. A crash halfway leaves nothing behind.
 *  3. A partial unique index on bookings(slot) for active statuses. If the
 *     code above were ever wrong, the database would still refuse the second row.
 *
 * The price is read from provider_services inside the transaction. Nothing
 * about money or timing is taken from the request body.
 */
export async function createBooking(customer, input, idempotencyKey) {
  const { slotId, serviceId, description } = input;

  // Fast path for a retry that arrives after the original finished.
  if (idempotencyKey) {
    const existing = await repo.findBookingByIdempotencyKey(customer.id, idempotencyKey);
    if (existing) return finishCreate(replay(existing, input));
  }

  let result;
  try {
    result = await db.transaction(async (tx) => {
      const slot = await repo.lockSlot(slotId, tx); // <- concurrent requests queue up here
      if (!slot) throw AppError.notFound('That time slot does not exist.');

      // A retry that was waiting on the lock while the original was still running
      // lands here. Now that the original has committed, its booking is visible.
      if (idempotencyKey) {
        const existing = await repo.findBookingByIdempotencyKey(customer.id, idempotencyKey, tx);
        if (existing) return replay(existing, input);
      }

      if (slot.status !== 'AVAILABLE') throw slotUnavailable();
      if (slot.startTime <= new Date()) throw AppError.badRequest('That time slot has already started.');

      const provider = await findPublicProviderById(slot.providerId, tx);
      if (!provider) throw AppError.notFound('That provider is not available for booking.');

      const listing = await repo.findActiveListing(slot.providerId, serviceId, tx);
      if (!listing) throw AppError.badRequest('This provider does not offer that service.');

      const { id } = await repo.insertBooking(
        {
          customerId: customer.id,
          providerId: slot.providerId,
          serviceId,
          availabilitySlotId: slot.id,
          description,
          scheduledStart: slot.startTime, // snapshot of the slot
          scheduledEnd: slot.endTime,
          price: listing.price, // snapshot of the provider's price, from the database
          status: 'PENDING',
          idempotencyKey: idempotencyKey ?? null,
        },
        tx,
      );
      await repo.setSlotStatus(slot.id, 'BOOKED', tx);
      await repo.insertBookingEvent(
        { bookingId: id, oldStatus: null, newStatus: 'PENDING', changedBy: customer.id, note: 'Booking requested' },
        tx,
      );
      return { bookingId: id, replayed: false };
    });
  } catch (err) {
    // A constraint error aborts the transaction, so it can only be handled out here.
    if (idempotencyKey && isUniqueViolation(err, IDEMPOTENCY_INDEX)) {
      const existing = await repo.findBookingByIdempotencyKey(customer.id, idempotencyKey);
      if (existing) return finishCreate(replay(existing, input));
    }
    if (isUniqueViolation(err, ACTIVE_SLOT_INDEX)) throw slotUnavailable();
    throw err;
  }

  // After commit: tell the provider (and customer) in the background.
  if (!result.replayed) await onBookingCreated(result.bookingId);
  return finishCreate(result);
}

async function finishCreate({ bookingId, replayed }) {
  return { booking: toBooking(await repo.findBookingDetail(bookingId)), replayed };
}

// ---------- Read ----------

export async function listBookings(user, query) {
  const scope = {};
  if (user.role === 'CUSTOMER') {
    scope.customerId = user.id;
  } else if (user.role === 'PROVIDER') {
    const profile = await findProfileByUserId(user.id);
    if (!profile) return { bookings: [], meta: buildMeta(query, 0) };
    scope.providerId = profile.id;
  }
  // ADMIN: no scope, sees everything.

  const now = new Date();
  const window = {
    upcoming: { from: now, order: 'asc' },
    past: { to: now, order: 'desc' },
    all: { order: 'desc' },
  }[query.when];

  const { rows, total } = await repo.listBookings({
    ...scope,
    statuses: query.status,
    from: query.from ?? window.from,
    to: query.to ?? window.to,
    order: window.order,
    limit: query.limit,
    offset: toOffset(query),
  });
  return { bookings: rows.map(toBooking), meta: buildMeta(query, total) };
}

export async function getBooking(user, bookingId) {
  const row = await repo.findBookingDetail(bookingId);
  // "Not yours" and "does not exist" get the same 404, so ids cannot be probed.
  if (!row || !(await resolveActorRole(user, row))) throw AppError.notFound('Booking not found');

  const [events, review] = await Promise.all([repo.listBookingEvents(bookingId), findReviewForBooking(bookingId)]);
  return {
    ...toBooking(row),
    review,
    events: events.map((event) => ({
      id: event.id,
      oldStatus: event.oldStatus,
      newStatus: event.newStatus,
      note: event.note,
      createdAt: event.createdAt,
      changedBy: event.changedByName ? { name: event.changedByName, role: event.changedByRole } : null,
    })),
  };
}

// ---------- Change status ----------

/**
 * Moves a booking to a new status. Used for confirm, reject, start, complete and cancel.
 *
 * The booking row is locked first. Without the lock, a provider confirming
 * and a customer cancelling at the same instant could both read PENDING and
 * both write, leaving a booking that is CONFIRMED with a released slot.
 * With the lock, the second request sees the first one's result and is
 * rejected by the state machine.
 */
export async function changeStatus(user, bookingId, nextStatus, note) {
  const change = await db.transaction(async (tx) => {
    const booking = await repo.lockBooking(bookingId, tx);
    const actorRole = booking && (await resolveActorRole(user, booking, tx));
    if (!actorRole) throw AppError.notFound('Booking not found');

    assertTransition(booking.status, nextStatus, actorRole);
    if (nextStatus === 'CANCELLED' && actorRole === 'CUSTOMER') assertCancellationWindow(booking);

    await repo.setBookingStatus(booking.id, nextStatus, tx);
    await repo.insertBookingEvent(
      { bookingId: booking.id, oldStatus: booking.status, newStatus: nextStatus, changedBy: user.id, note: note ?? null },
      tx,
    );

    // The booking has left the "active" set, so the partial unique index no
    // longer covers it. Marking the slot AVAILABLE lets someone else book it.
    if (SLOT_RELEASING_STATUSES.includes(nextStatus)) {
      await repo.setSlotStatus(booking.availabilitySlotId, 'AVAILABLE', tx);
    }

    if (actorRole === 'ADMIN') {
      await recordAudit(
        {
          actorId: user.id,
          action: 'BOOKING_STATUS_OVERRIDE',
          entityType: 'booking',
          entityId: booking.id,
          metadata: { from: booking.status, to: nextStatus, note: note ?? null },
        },
        tx,
      );
    }
    return { actorRole, scheduledStart: booking.scheduledStart };
  });

  // After commit: notifications and reminders are queued, never run inside the transaction.
  await onBookingStatusChanged({ bookingId, status: nextStatus, note, ...change });
  return getBooking(user, bookingId);
}

/** Cancellation policy for customers. Providers and administrators are not bound by it. */
function assertCancellationWindow(booking) {
  if (booking.status !== 'CONFIRMED') return; // a PENDING request can always be withdrawn
  const cutoff = booking.scheduledStart.getTime() - env.CANCELLATION_CUTOFF_HOURS * 60 * 60 * 1000;
  if (Date.now() > cutoff) {
    throw new AppError(
      409,
      'CANCELLATION_WINDOW_PASSED',
      `A confirmed booking can only be cancelled up to ${env.CANCELLATION_CUTOFF_HOURS} hours before it starts. Please contact the provider.`,
    );
  }
}
