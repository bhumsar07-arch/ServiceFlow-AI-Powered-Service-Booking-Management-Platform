/**
 * Concurrency tests for the booking system.
 *
 * Each test fires several HTTP requests in the same tick with Promise.all, so
 * they reach PostgreSQL on different pooled connections at effectively the
 * same time. The assertions are about the END STATE of the database, which
 * must be correct no matter how the requests interleave.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { ACTIVE_BOOKING_STATUSES, availabilitySlots, bookingEvents, bookings } from '../src/db/schema/index.js';
import { isUniqueViolation } from '../src/utils/dbErrors.js';
import { book, call, closeConnections, createBookableSlot, createSession, resetDatabase } from './helpers/testUtils.js';

beforeEach(resetDatabase);
afterAll(closeConnections);

const activeBookingsFor = (slotId) =>
  db
    .select()
    .from(bookings)
    .where(and(eq(bookings.availabilitySlotId, slotId), inArray(bookings.status, ACTIVE_BOOKING_STATUSES)));

const slotStatus = async (slotId) => (await db.select().from(availabilitySlots).where(eq(availabilitySlots.id, slotId)))[0].status;

async function createCustomers(count) {
  const sessions = [];
  for (let i = 0; i < count; i += 1) sessions.push(await createSession('CUSTOMER'));
  return sessions;
}

describe('double-booking prevention', () => {
  it('two customers booking the same slot at the same time: exactly one succeeds', async () => {
    const { slot, service } = await createBookableSlot();
    const [alice, bob] = await createCustomers(2);

    const results = await Promise.all([book(alice, slot, service), book(bob, slot, service)]);

    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409).body.error.code).toBe('SLOT_UNAVAILABLE');

    const active = await activeBookingsFor(slot.id);
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe(results.find((r) => r.status === 201).body.data.id);
    expect(await slotStatus(slot.id)).toBe('BOOKED');
    // The loser must leave nothing behind: one booking row and one event in total.
    expect(await db.select().from(bookings)).toHaveLength(1);
    expect(await db.select().from(bookingEvents)).toHaveLength(1);
  });

  it('ten customers booking the same slot at the same time: exactly one succeeds', async () => {
    const { slot, service } = await createBookableSlot();
    const customers = await createCustomers(10);

    const results = await Promise.all(customers.map((customer) => book(customer, slot, service)));

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(9);
    expect(results.some((r) => r.status >= 500)).toBe(false);
    expect(await activeBookingsFor(slot.id)).toHaveLength(1);
    expect(await db.select().from(bookings)).toHaveLength(1);
  });

  it('repeats the two-customer race 15 times without a single double booking', async () => {
    const [alice, bob] = await createCustomers(2);

    for (let round = 0; round < 15; round += 1) {
      const { slot, service } = await createBookableSlot();
      const results = await Promise.all([book(alice, slot, service), book(bob, slot, service)]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await activeBookingsFor(slot.id)).toHaveLength(1);
    }
  });

  it('concurrent bookings of DIFFERENT slots do not block or reject each other', async () => {
    const fixtures = [await createBookableSlot(), await createBookableSlot(), await createBookableSlot()];
    const customers = await createCustomers(3);

    const results = await Promise.all(fixtures.map((f, i) => book(customers[i], f.slot, f.service)));

    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
  });

  it('the database refuses a second active booking even when application code is bypassed', async () => {
    // This inserts straight into the table, skipping the service and its row lock.
    // It proves the partial unique index protects the data by itself.
    const { slot, service, provider } = await createBookableSlot();
    const [alice, bob] = await createCustomers(2);
    const row = (customerId) => ({
      customerId,
      providerId: provider.profile.id,
      serviceId: service.id,
      availabilitySlotId: slot.id,
      scheduledStart: slot.startTime,
      scheduledEnd: slot.endTime,
      price: '500.00',
      status: 'PENDING',
    });

    await db.insert(bookings).values(row(alice.user.id));
    const error = await db.insert(bookings).values(row(bob.user.id)).catch((err) => err);

    expect(isUniqueViolation(error, 'bookings_one_active_per_slot_idx')).toBe(true);

    // ...while an inactive booking for the same slot is allowed.
    await expect(db.insert(bookings).values({ ...row(bob.user.id), status: 'CANCELLED' })).resolves.toBeDefined();
  });
});

describe('idempotency under concurrency', () => {
  it('five copies of one request with the same key create one booking and all report it', async () => {
    const { slot, service } = await createBookableSlot();
    const [customer] = await createCustomers(1);
    const key = 'concurrent-retry-0001';

    const results = await Promise.all(Array.from({ length: 5 }, () => book(customer, slot, service, { key })));

    // One request created it (201); the other four are replays (200). None fail.
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body.data.id)).size).toBe(1);
    expect(await db.select().from(bookings)).toHaveLength(1);
    expect(await db.select().from(bookingEvents)).toHaveLength(1);
  });
});

describe('concurrent status changes', () => {
  it('a provider confirming while the customer cancels: one wins and the result is consistent', async () => {
    const { slot, service, provider } = await createBookableSlot();
    const [customer] = await createCustomers(1);
    const booking = (await book(customer, slot, service)).body.data;

    const [confirm, cancel] = await Promise.all([
      call(provider, 'patch', `/api/v1/bookings/${booking.id}/status`, { status: 'CONFIRMED' }),
      call(customer, 'post', `/api/v1/bookings/${booking.id}/cancel`, {}),
    ]);

    const [row] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
    const events = await db.select().from(bookingEvents).where(eq(bookingEvents.bookingId, booking.id));
    const slotNow = await slotStatus(slot.id);

    // Either order is legal (PENDING->CONFIRMED->CANCELLED, or PENDING->CANCELLED then a refused confirm).
    // What must never happen is a CONFIRMED booking on a released slot, or the reverse.
    expect(cancel.status).toBe(200);
    expect(row.status).toBe('CANCELLED');
    expect(slotNow).toBe('AVAILABLE');
    expect([200, 409]).toContain(confirm.status);
    expect(events).toHaveLength(confirm.status === 200 ? 3 : 2);
  });

  it('two providers-side confirmations at once: one succeeds, one is refused, one event is written', async () => {
    const { slot, service, provider } = await createBookableSlot();
    const [customer] = await createCustomers(1);
    const booking = (await book(customer, slot, service)).body.data;
    const confirm = () => call(provider, 'patch', `/api/v1/bookings/${booking.id}/status`, { status: 'CONFIRMED' });

    const results = await Promise.all([confirm(), confirm()]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const events = await db.select().from(bookingEvents).where(eq(bookingEvents.bookingId, booking.id));
    expect(events.filter((e) => e.newStatus === 'CONFIRMED')).toHaveLength(1);
  });

  it('a cancellation racing a new booking never leaves the slot double-booked', async () => {
    const { slot, service } = await createBookableSlot();
    const [first, second] = await createCustomers(2);
    const booking = (await book(first, slot, service)).body.data;

    const [cancelRes, rebook] = await Promise.all([
      call(first, 'post', `/api/v1/bookings/${booking.id}/cancel`, {}),
      book(second, slot, service),
    ]);

    expect(cancelRes.status).toBe(200);
    expect([201, 409]).toContain(rebook.status);
    const active = await activeBookingsFor(slot.id);
    expect(active).toHaveLength(rebook.status === 201 ? 1 : 0);
    expect(await slotStatus(slot.id)).toBe(rebook.status === 201 ? 'BOOKED' : 'AVAILABLE');
  });
});
