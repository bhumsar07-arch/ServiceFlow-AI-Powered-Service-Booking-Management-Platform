import request from 'supertest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import {
  auditLogs,
  availabilitySlots,
  bookingEvents,
  bookings,
  providerProfiles,
  providerServices,
  services,
  users,
} from '../src/db/schema/index.js';
import {
  app,
  book,
  call,
  closeConnections,
  createBookableSlot,
  createProviderSession,
  createServiceInDb,
  createSession,
  resetDatabase,
} from './helpers/testUtils.js';

beforeEach(resetDatabase);
afterAll(closeConnections);

const slotStatus = async (slotId) => (await db.select().from(availabilitySlots).where(eq(availabilitySlots.id, slotId)))[0].status;
const setStatus = (session, bookingId, status, note) =>
  call(session, 'patch', `/api/v1/bookings/${bookingId}/status`, { status, ...(note && { note }) });
const cancel = (session, bookingId, reason) =>
  call(session, 'post', `/api/v1/bookings/${bookingId}/cancel`, reason ? { reason } : {});

/** A PENDING booking plus everyone involved. */
async function createPendingBooking(options) {
  const fixture = await createBookableSlot(options);
  const customer = await createSession('CUSTOMER');
  const res = await book(customer, fixture.slot, fixture.service);
  if (res.status !== 201) throw new Error(`booking failed: ${JSON.stringify(res.body)}`);
  return { ...fixture, customer, booking: res.body.data };
}

describe('creating a booking', () => {
  it('creates a PENDING booking, marks the slot BOOKED and records the first event', async () => {
    const { provider, service, slot } = await createBookableSlot({ price: '749.50' });
    const customer = await createSession('CUSTOMER');

    const res = await book(customer, slot, service, { description: 'AC is not cooling' });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      status: 'PENDING',
      price: 749.5,
      description: 'AC is not cooling',
      scheduledStart: slot.startTime.toISOString(),
      scheduledEnd: slot.endTime.toISOString(),
      service: { id: service.id },
      provider: { id: provider.profile.id },
      customer: { id: customer.user.id },
    });
    expect(await slotStatus(slot.id)).toBe('BOOKED');

    const events = await db.select().from(bookingEvents).where(eq(bookingEvents.bookingId, res.body.data.id));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ oldStatus: null, newStatus: 'PENDING', changedBy: customer.user.id });
  });

  it('ignores a price, status, provider or customer sent by the client', async () => {
    const { provider, service, slot } = await createBookableSlot({ price: '900.00' });
    const customer = await createSession('CUSTOMER');
    const someoneElse = await createSession('CUSTOMER');

    const res = await book(customer, slot, service, {
      price: 1,
      status: 'CONFIRMED',
      customerId: someoneElse.user.id,
      providerId: '3f2b1c1e-6a0d-4a51-9a4e-0c5a7f6f0b11',
      scheduledStart: '2020-01-01T00:00:00Z',
    });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      price: 900,
      status: 'PENDING',
      customer: { id: customer.user.id },
      provider: { id: provider.profile.id },
      scheduledStart: slot.startTime.toISOString(),
    });
  });

  it('keeps the agreed price when the provider changes their price later', async () => {
    const { booking, provider, customer } = await createPendingBooking({ price: '500.00' });
    await db.update(providerServices).set({ price: '999.00' }).where(eq(providerServices.providerId, provider.profile.id));

    const res = await call(customer, 'get', `/api/v1/bookings/${booking.id}`);

    expect(res.body.data.price).toBe(500);
  });

  it('refuses a slot that is already booked', async () => {
    const { service, slot } = await createPendingBooking();
    const second = await createSession('CUSTOMER');

    const res = await book(second, slot, service);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_UNAVAILABLE');
  });

  it('refuses a service the provider does not offer', async () => {
    const { slot } = await createBookableSlot();
    const customer = await createSession('CUSTOMER');
    const unrelated = await createServiceInDb();

    const res = await book(customer, slot, unrelated);

    expect(res.status).toBe(400);
    expect(await slotStatus(slot.id)).toBe('AVAILABLE');
  });

  it('refuses a deactivated service', async () => {
    const { slot, service } = await createBookableSlot();
    const customer = await createSession('CUSTOMER');
    await db.update(services).set({ isActive: false }).where(eq(services.id, service.id));

    expect((await book(customer, slot, service)).status).toBe(400);
  });

  it('refuses a slot whose start time has passed', async () => {
    const { slot, service } = await createBookableSlot();
    const customer = await createSession('CUSTOMER');
    await db
      .update(availabilitySlots)
      .set({ startTime: new Date(Date.now() - 2 * 3600_000), endTime: new Date(Date.now() - 3600_000) })
      .where(eq(availabilitySlots.id, slot.id));

    expect((await book(customer, slot, service)).status).toBe(400);
  });

  it('refuses a provider who is no longer approved, or whose account is suspended', async () => {
    const unapproved = await createBookableSlot();
    const suspended = await createBookableSlot();
    const customer = await createSession('CUSTOMER');
    await db.update(providerProfiles).set({ approvalStatus: 'REJECTED' }).where(eq(providerProfiles.id, unapproved.provider.profile.id));
    await db.update(users).set({ status: 'SUSPENDED' }).where(eq(users.id, suspended.provider.user.id));

    expect((await book(customer, unapproved.slot, unapproved.service)).status).toBe(404);
    expect((await book(customer, suspended.slot, suspended.service)).status).toBe(404);
  });

  it('answers 404 for an unknown slot and 400 for malformed input', async () => {
    const { service } = await createBookableSlot();
    const customer = await createSession('CUSTOMER');

    const unknown = await call(customer, 'post', '/api/v1/bookings', {
      slotId: '3f2b1c1e-6a0d-4a51-9a4e-0c5a7f6f0b11',
      serviceId: service.id,
    });
    const malformed = await call(customer, 'post', '/api/v1/bookings', { slotId: 'abc' });

    expect(unknown.status).toBe(404);
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.details.map((d) => d.field).sort()).toEqual(['serviceId', 'slotId']);
  });

  it('is only available to customers', async () => {
    const { slot, service } = await createBookableSlot();
    const provider = await createProviderSession();
    const admin = await createSession('ADMIN');

    expect((await book(provider, slot, service)).status).toBe(403);
    expect((await book(admin, slot, service)).status).toBe(403);
    expect((await request(app).post('/api/v1/bookings').send({ slotId: slot.id, serviceId: service.id })).status).toBe(401);
    expect(await slotStatus(slot.id)).toBe('AVAILABLE');
  });
});

describe('idempotency', () => {
  it('returns the original booking when the same request is retried with the same key', async () => {
    const { slot, service } = await createBookableSlot();
    const customer = await createSession('CUSTOMER');
    const key = 'retry-key-0001';

    const first = await book(customer, slot, service, { key });
    const retry = await book(customer, slot, service, { key });

    expect(first.status).toBe(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(retry.status).toBe(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body.data.id).toBe(first.body.data.id);
    expect(await db.select().from(bookings)).toHaveLength(1);
    expect(await db.select().from(bookingEvents)).toHaveLength(1);
  });

  it('rejects a key that is reused for a different booking', async () => {
    const first = await createBookableSlot();
    const second = await createBookableSlot();
    const customer = await createSession('CUSTOMER');
    const key = 'reused-key-0001';
    await book(customer, first.slot, first.service, { key });

    const res = await book(customer, second.slot, second.service, { key });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await slotStatus(second.slot.id)).toBe('AVAILABLE');
  });

  it('keeps keys separate per customer', async () => {
    const first = await createBookableSlot();
    const second = await createBookableSlot();
    const alice = await createSession('CUSTOMER');
    const bob = await createSession('CUSTOMER');
    const key = 'shared-key-0001';

    expect((await book(alice, first.slot, first.service, { key })).status).toBe(201);
    expect((await book(bob, second.slot, second.service, { key })).status).toBe(201);
  });

  it('without a key, a repeated request is treated as a new attempt and refused', async () => {
    const { slot, service } = await createBookableSlot();
    const customer = await createSession('CUSTOMER');
    await book(customer, slot, service);

    expect((await book(customer, slot, service)).status).toBe(409);
  });

  it('rejects a malformed key', async () => {
    const { slot, service } = await createBookableSlot();
    const customer = await createSession('CUSTOMER');

    expect((await book(customer, slot, service, { key: 'short' })).status).toBe(400);
  });
});

describe('booking lifecycle', () => {
  it('runs the full happy path and records every step', async () => {
    const { booking, provider, customer } = await createPendingBooking();

    const confirmed = await setStatus(provider, booking.id, 'CONFIRMED');
    const started = await setStatus(provider, booking.id, 'IN_PROGRESS');
    const completed = await setStatus(provider, booking.id, 'COMPLETED', 'Replaced capacitor');

    expect([confirmed.status, started.status, completed.status]).toEqual([200, 200, 200]);
    expect(completed.body.data.status).toBe('COMPLETED');

    const detail = await call(customer, 'get', `/api/v1/bookings/${booking.id}`);
    expect(detail.body.data.events.map((e) => [e.oldStatus, e.newStatus])).toEqual([
      [null, 'PENDING'],
      ['PENDING', 'CONFIRMED'],
      ['CONFIRMED', 'IN_PROGRESS'],
      ['IN_PROGRESS', 'COMPLETED'],
    ]);
    expect(detail.body.data.events[3]).toMatchObject({ note: 'Replaced capacitor', changedBy: { role: 'PROVIDER' } });
    expect(await slotStatus(booking.slotId)).toBe('BOOKED');
  });

  it.each([
    ['skip confirmation', [], 'IN_PROGRESS'],
    ['complete a booking that never started', ['CONFIRMED'], 'COMPLETED'],
    ['confirm twice', ['CONFIRMED'], 'CONFIRMED'],
    ['reject after confirming', ['CONFIRMED'], 'REJECTED'],
    ['reopen a completed booking', ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'], 'CONFIRMED'],
  ])('refuses to %s', async (_label, steps, illegal) => {
    const { booking, provider } = await createPendingBooking();
    for (const step of steps) await setStatus(provider, booking.id, step);
    const before = await db.select().from(bookingEvents);

    const res = await setStatus(provider, booking.id, illegal, 'because');

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');
    // A refused transition must leave no trace.
    expect(await db.select().from(bookingEvents)).toHaveLength(before.length);
  });

  it('requires a reason to reject, then releases the slot', async () => {
    const { booking, provider } = await createPendingBooking();

    const noReason = await setStatus(provider, booking.id, 'REJECTED');
    const rejected = await setStatus(provider, booking.id, 'REJECTED', 'Out of town that day');

    expect(noReason.status).toBe(400);
    expect(rejected.status).toBe(200);
    expect(await slotStatus(booking.slotId)).toBe('AVAILABLE');
  });

  it('does not let a customer confirm, start or complete their own booking', async () => {
    const { booking, customer } = await createPendingBooking();

    const res = await setStatus(customer, booking.id, 'CONFIRMED');

    expect(res.status).toBe(403);
    expect((await db.select().from(bookings))[0].status).toBe('PENDING');
  });
});

describe('cancellation', () => {
  it('lets a customer withdraw a pending request, which frees the slot', async () => {
    const { booking, customer } = await createPendingBooking();

    const res = await cancel(customer, booking.id, 'Found another provider');

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('CANCELLED');
    expect(res.body.data.events.at(-1)).toMatchObject({ newStatus: 'CANCELLED', note: 'Found another provider' });
    expect(await slotStatus(booking.slotId)).toBe('AVAILABLE');
  });

  it('lets another customer book a slot after it was cancelled', async () => {
    const { booking, customer, slot, service } = await createPendingBooking();
    await cancel(customer, booking.id);
    const next = await createSession('CUSTOMER');

    const res = await book(next, slot, service);

    expect(res.status).toBe(201);
    const rows = await db.select().from(bookings).where(eq(bookings.availabilitySlotId, slot.id));
    expect(rows.map((b) => b.status).sort()).toEqual(['CANCELLED', 'PENDING']);
  });

  it('lets a customer cancel a confirmed booking well before it starts', async () => {
    const { booking, provider, customer } = await createPendingBooking({ startsInHours: 48 });
    await setStatus(provider, booking.id, 'CONFIRMED');

    expect((await cancel(customer, booking.id)).status).toBe(200);
  });

  it('blocks a customer from cancelling a confirmed booking inside the cut-off window', async () => {
    const { booking, provider, customer } = await createPendingBooking({ startsInHours: 1 });
    await setStatus(provider, booking.id, 'CONFIRMED');

    const res = await cancel(customer, booking.id);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CANCELLATION_WINDOW_PASSED');
    expect(await slotStatus(booking.slotId)).toBe('BOOKED');
  });

  it('still lets the provider cancel inside the cut-off window', async () => {
    const { booking, provider } = await createPendingBooking({ startsInHours: 1 });
    await setStatus(provider, booking.id, 'CONFIRMED');

    expect((await cancel(provider, booking.id, 'Emergency')).status).toBe(200);
  });

  it('cannot cancel a booking that is in progress, completed or already cancelled', async () => {
    const { booking, provider, customer } = await createPendingBooking();
    await setStatus(provider, booking.id, 'CONFIRMED');
    await setStatus(provider, booking.id, 'IN_PROGRESS');

    expect((await cancel(customer, booking.id)).status).toBe(409);
    await setStatus(provider, booking.id, 'COMPLETED');
    expect((await cancel(customer, booking.id)).status).toBe(409);
  });

  it('turns deleting a slot with booking history into a clear 409', async () => {
    const { booking, provider, customer } = await createPendingBooking();
    await cancel(customer, booking.id);

    const res = await call(provider, 'delete', `/api/v1/availability/${booking.slotId}`);

    expect(res.status).toBe(409);
  });
});

describe('object-level authorization', () => {
  it('hides a booking from another customer, whatever they try', async () => {
    const { booking } = await createPendingBooking();
    const intruder = await createSession('CUSTOMER');

    const read = await call(intruder, 'get', `/api/v1/bookings/${booking.id}`);
    const cancelAttempt = await cancel(intruder, booking.id);
    const list = await call(intruder, 'get', '/api/v1/bookings');

    expect(read.status).toBe(404);
    expect(cancelAttempt.status).toBe(404);
    expect(list.body.data).toHaveLength(0);
    expect((await db.select().from(bookings))[0].status).toBe('PENDING');
  });

  it('hides a booking from a provider it was not made with', async () => {
    const { booking } = await createPendingBooking();
    const otherProvider = await createProviderSession();

    const read = await call(otherProvider, 'get', `/api/v1/bookings/${booking.id}`);
    const confirm = await setStatus(otherProvider, booking.id, 'CONFIRMED');
    const cancelAttempt = await cancel(otherProvider, booking.id);

    expect([read.status, confirm.status, cancelAttempt.status]).toEqual([404, 404, 404]);
    expect((await db.select().from(bookings))[0].status).toBe('PENDING');
    expect(await db.select().from(bookingEvents)).toHaveLength(1);
  });

  it('lets an administrator override, with an audit record', async () => {
    const { booking } = await createPendingBooking();
    const admin = await createSession('ADMIN');

    const res = await cancel(admin, booking.id, 'Customer reported a dispute');

    expect(res.status).toBe(200);
    const [log] = await db.select().from(auditLogs).where(eq(auditLogs.entityId, booking.id));
    expect(log).toMatchObject({ actorId: admin.user.id, action: 'BOOKING_STATUS_OVERRIDE' });
    expect(log.metadata).toMatchObject({ from: 'PENDING', to: 'CANCELLED' });
  });

  it('does not let even an administrator make an illegal transition', async () => {
    const { booking } = await createPendingBooking();
    const admin = await createSession('ADMIN');

    expect((await setStatus(admin, booking.id, 'COMPLETED')).status).toBe(409);
  });
});

describe('listing bookings', () => {
  it('shows each party only their own bookings', async () => {
    const first = await createPendingBooking();
    const second = await createPendingBooking();
    const admin = await createSession('ADMIN');

    const asCustomer = await call(first.customer, 'get', '/api/v1/bookings');
    const asProvider = await call(second.provider, 'get', '/api/v1/bookings');
    const asAdmin = await call(admin, 'get', '/api/v1/bookings');

    expect(asCustomer.body.data.map((b) => b.id)).toEqual([first.booking.id]);
    expect(asProvider.body.data.map((b) => b.id)).toEqual([second.booking.id]);
    expect(asAdmin.body.meta.total).toBe(2);
  });

  it('filters by status and by upcoming or past', async () => {
    const { booking, customer, provider } = await createPendingBooking();
    await setStatus(provider, booking.id, 'CONFIRMED');

    const confirmed = await call(customer, 'get', '/api/v1/bookings?status=CONFIRMED,IN_PROGRESS');
    const pending = await call(customer, 'get', '/api/v1/bookings?status=PENDING');
    const upcoming = await call(customer, 'get', '/api/v1/bookings?when=upcoming');
    const past = await call(customer, 'get', '/api/v1/bookings?when=past');
    const invalid = await call(customer, 'get', '/api/v1/bookings?status=DONE');

    expect(confirmed.body.data).toHaveLength(1);
    expect(pending.body.data).toHaveLength(0);
    expect(upcoming.body.data).toHaveLength(1);
    expect(past.body.data).toHaveLength(0);
    expect(invalid.status).toBe(400);
  });

  it('returns an empty list for a provider who has no profile yet', async () => {
    await createPendingBooking();
    const newProvider = await createSession('PROVIDER');

    const res = await call(newProvider, 'get', '/api/v1/bookings');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });
});
