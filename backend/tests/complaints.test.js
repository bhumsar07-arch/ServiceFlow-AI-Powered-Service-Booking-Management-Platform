import { eq } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { auditLogs, notifications } from '../src/db/schema/index.js';
import { call, closeConnections, createBookingFixture, createSession, drainInlineJobs, resetDatabase } from './helpers/testUtils.js';

beforeEach(resetDatabase);
afterAll(closeConnections);

const complaint = (bookingId) => ({
  bookingId,
  subject: 'Work left unfinished',
  description: 'The technician left before fixing the second tap and did not return.',
});

describe('complaints', () => {
  test('customer raises a complaint; only one open complaint per booking', async () => {
    const { customer, booking } = await createBookingFixture({ statuses: ['CONFIRMED'] });
    const res = await call(customer, 'post', '/api/v1/complaints', complaint(booking.id));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'OPEN', subject: 'Work left unfinished' });

    const again = await call(customer, 'post', '/api/v1/complaints', complaint(booking.id));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('COMPLAINT_ALREADY_OPEN');
  });

  test('the provider of the booking can also raise one; strangers cannot (404)', async () => {
    const { provider, booking } = await createBookingFixture();
    expect((await call(provider, 'post', '/api/v1/complaints', complaint(booking.id))).status).toBe(201);
    const stranger = await createSession('CUSTOMER');
    expect((await call(stranger, 'post', '/api/v1/complaints', complaint(booking.id))).status).toBe(404);
  });

  test("users see only their own complaints; another user's is 404", async () => {
    const { customer, booking } = await createBookingFixture();
    const created = await call(customer, 'post', '/api/v1/complaints', complaint(booking.id));
    const stranger = await createSession('CUSTOMER');
    expect((await call(stranger, 'get', '/api/v1/complaints')).body.data).toHaveLength(0);
    expect((await call(stranger, 'get', `/api/v1/complaints/${created.body.data.id}`)).status).toBe(404);
    expect((await call(customer, 'get', '/api/v1/complaints')).body.data).toHaveLength(1);
  });

  test('admin resolves: audited, raiser notified, closed complaints are final', async () => {
    const { customer, booking } = await createBookingFixture();
    const created = await call(customer, 'post', '/api/v1/complaints', complaint(booking.id));
    const id = created.body.data.id;
    const admin = await createSession('ADMIN');

    expect((await call(admin, 'patch', `/api/v1/admin/complaints/${id}`, { status: 'RESOLVED' })).status).toBe(400); // note required
    const res = await call(admin, 'patch', `/api/v1/admin/complaints/${id}`, { status: 'RESOLVED', resolution: 'Provider will revisit for free.' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'RESOLVED', resolution: 'Provider will revisit for free.' });
    await drainInlineJobs();

    const audit = await db.select().from(auditLogs).where(eq(auditLogs.entityId, id));
    expect(audit[0]).toMatchObject({ action: 'COMPLAINT_UPDATED', actorId: admin.user.id });
    const notes = await db.select().from(notifications).where(eq(notifications.userId, customer.user.id));
    expect(notes.some((n) => n.type === 'COMPLAINT_UPDATED')).toBe(true);

    const reopen = await call(admin, 'patch', `/api/v1/admin/complaints/${id}`, { status: 'IN_REVIEW' });
    expect(reopen.status).toBe(409);
    // After resolution the customer may raise a new complaint.
    expect((await call(customer, 'post', '/api/v1/complaints', complaint(booking.id))).status).toBe(201);
  });

  test('non-admins cannot use the admin endpoint', async () => {
    const { customer, booking } = await createBookingFixture();
    const created = await call(customer, 'post', '/api/v1/complaints', complaint(booking.id));
    const res = await call(customer, 'patch', `/api/v1/admin/complaints/${created.body.data.id}`, { status: 'DISMISSED', resolution: 'x' });
    expect(res.status).toBe(403);
  });
});

describe('dashboards and profile', () => {
  test('provider analytics reflect bookings', async () => {
    const { provider } = await createBookingFixture({ statuses: ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'], price: '750.00' });
    const res = await call(provider, 'get', '/api/v1/providers/profile/analytics');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ totalBookings: 1, totalRevenue: 750, completionRate: 1 });
    expect(res.body.data.topServices[0].bookings).toBe(1);
  });

  test('admin stats and job overview', async () => {
    await createBookingFixture();
    const admin = await createSession('ADMIN');
    const stats = await call(admin, 'get', '/api/v1/admin/stats');
    expect(stats.status).toBe(200);
    expect(stats.body.data.bookingsByStatus.PENDING).toBe(1);
    expect(stats.body.data.dailyBookings).toHaveLength(30);
    const jobs = await call(admin, 'get', '/api/v1/admin/jobs');
    expect(jobs.body.data.mode).toBe('inline');
  });

  test('PATCH /users/me changes name and phone but never role', async () => {
    const me = await createSession('CUSTOMER');
    const res = await call(me, 'patch', '/api/v1/users/me', { name: 'New Name', phone: '+919876543210', role: 'ADMIN' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'New Name', phone: '+919876543210', role: 'CUSTOMER' });
    expect((await call(me, 'patch', '/api/v1/users/me', { phone: 'call me' })).status).toBe(400);
  });
});
