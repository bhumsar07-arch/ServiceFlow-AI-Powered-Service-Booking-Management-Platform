import request from 'supertest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { availabilitySlots } from '../src/db/schema/index.js';
import {
  app,
  call,
  closeConnections,
  createProviderSession,
  createSession,
  hoursFromNow,
  resetDatabase,
} from './helpers/testUtils.js';

beforeEach(resetDatabase);
afterAll(closeConnections);

const createSlot = (session, start, end) =>
  call(session, 'post', '/api/v1/availability', { startTime: hoursFromNow(start), endTime: hoursFromNow(end) });

describe('creating availability slots', () => {
  it('lets an approved provider open a slot', async () => {
    const provider = await createProviderSession();
    const res = await createSlot(provider, 24, 25);

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'AVAILABLE', startTime: hoursFromNow(24), endTime: hoursFromNow(25) });
  });

  it('stores times in UTC whatever timezone offset the client sends', async () => {
    const provider = await createProviderSession();
    const start = new Date(hoursFromNow(48));
    // The same instant written with an India offset (+05:30).
    const shifted = new Date(start.getTime() + 5.5 * 60 * 60 * 1000).toISOString().replace('Z', '+05:30');
    const end = new Date(start.getTime() + 60 * 60 * 1000).toISOString();

    const res = await call(provider, 'post', '/api/v1/availability', { startTime: shifted, endTime: end });

    expect(res.status).toBe(201);
    expect(res.body.data.startTime).toBe(start.toISOString());
  });

  it('refuses a provider who is not approved yet', async () => {
    const provider = await createProviderSession({ approvalStatus: 'PENDING' });
    const res = await createSlot(provider, 24, 25);

    expect(res.status).toBe(403);
  });

  it('refuses a provider with no profile, and a customer', async () => {
    const noProfile = await createSession('PROVIDER');
    const customer = await createSession('CUSTOMER');

    expect((await createSlot(noProfile, 24, 25)).status).toBe(409);
    expect((await createSlot(customer, 24, 25)).status).toBe(403);
  });

  it.each([
    ['in the past', -2, -1],
    ['ending before it starts', 25, 24],
    ['shorter than 15 minutes', 24, 24.1],
    ['longer than 8 hours', 24, 33],
    ['more than 90 days ahead', 24 * 91, 24 * 91 + 1],
  ])('rejects a slot %s', async (_label, start, end) => {
    const provider = await createProviderSession();
    const res = await createSlot(provider, start, end);

    expect(res.status).toBe(400);
  });

  it('rejects a time without a timezone', async () => {
    const provider = await createProviderSession();
    const res = await call(provider, 'post', '/api/v1/availability', {
      startTime: '2027-01-10T10:00:00',
      endTime: '2027-01-10T11:00:00',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d) => d.field)).toContain('startTime');
  });
});

describe('overlapping slots', () => {
  it('rejects a slot that overlaps an existing one', async () => {
    const provider = await createProviderSession();
    await createSlot(provider, 24, 26);

    const inside = await createSlot(provider, 24.5, 25.5);
    const straddling = await createSlot(provider, 25, 27);

    expect(inside.status).toBe(409);
    expect(straddling.status).toBe(409);
  });

  it('allows back-to-back slots', async () => {
    const provider = await createProviderSession();
    await createSlot(provider, 24, 25);
    const res = await createSlot(provider, 25, 26);

    expect(res.status).toBe(201);
  });

  it('allows two different providers to open the same time', async () => {
    const first = await createProviderSession();
    const second = await createProviderSession();

    expect((await createSlot(first, 24, 25)).status).toBe(201);
    expect((await createSlot(second, 24, 25)).status).toBe(201);
  });

  it('creates only one slot when the same request is sent five times at once', async () => {
    const provider = await createProviderSession();

    const results = await Promise.all(Array.from({ length: 5 }, () => createSlot(provider, 24, 25)));
    const rows = await db.select().from(availabilitySlots).where(eq(availabilitySlots.providerId, provider.profile.id));

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect(rows).toHaveLength(1);
  });
});

describe('listing and deleting slots', () => {
  it('shows a provider their own upcoming slots in time order', async () => {
    const provider = await createProviderSession();
    const other = await createProviderSession();
    await createSlot(provider, 48, 49);
    await createSlot(provider, 24, 25);
    await createSlot(other, 30, 31);

    const res = await call(provider, 'get', '/api/v1/availability');

    expect(res.body.data.map((s) => s.startTime)).toEqual([hoursFromNow(24), hoursFromNow(48)]);
  });

  it('shows the public only AVAILABLE slots', async () => {
    const provider = await createProviderSession();
    const booked = await createSlot(provider, 24, 25);
    await createSlot(provider, 26, 27);
    await db.update(availabilitySlots).set({ status: 'BOOKED' }).where(eq(availabilitySlots.id, booked.body.data.id));

    const res = await request(app).get(`/api/v1/providers/${provider.profile.id}/slots`);

    expect(res.status).toBe(200);
    expect(res.body.data.map((s) => s.startTime)).toEqual([hoursFromNow(26)]);
  });

  it('lets a provider delete their own free slot', async () => {
    const provider = await createProviderSession();
    const slot = await createSlot(provider, 24, 25);

    const res = await call(provider, 'delete', `/api/v1/availability/${slot.body.data.id}`);

    expect(res.status).toBe(204);
    expect((await call(provider, 'get', '/api/v1/availability')).body.data).toHaveLength(0);
  });

  it('does not let a provider delete another provider\'s slot', async () => {
    const owner = await createProviderSession();
    const attacker = await createProviderSession();
    const slot = await createSlot(owner, 24, 25);

    const res = await call(attacker, 'delete', `/api/v1/availability/${slot.body.data.id}`);

    expect(res.status).toBe(404);
    expect((await call(owner, 'get', '/api/v1/availability')).body.data).toHaveLength(1);
  });

  it('refuses to delete a slot that has been booked', async () => {
    const provider = await createProviderSession();
    const slot = await createSlot(provider, 24, 25);
    await db.update(availabilitySlots).set({ status: 'BOOKED' }).where(eq(availabilitySlots.id, slot.body.data.id));

    const res = await call(provider, 'delete', `/api/v1/availability/${slot.body.data.id}`);

    expect(res.status).toBe(409);
  });
});
