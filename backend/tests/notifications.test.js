import { eq } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { bookings, notifications } from '../src/db/schema/index.js';
import { runHandler } from '../src/jobs/handlers.js';
import { createNotification } from '../src/modules/notifications/notifications.service.js';
import { subscribeToUser } from '../src/realtime/bus.js';
import {
  app,
  call,
  closeConnections,
  createBookingFixture,
  createSession,
  drainInlineJobs,
  readCookie,
  resetDatabase,
} from './helpers/testUtils.js';
import request from 'supertest';

beforeEach(resetDatabase);
afterAll(closeConnections);

const notificationsOf = (userId) => db.select().from(notifications).where(eq(notifications.userId, userId));

describe('booking notifications (background jobs)', () => {
  test('a new booking notifies the provider and the customer', async () => {
    const { provider, customer } = await createBookingFixture();
    const providerRows = await notificationsOf(provider.user.id);
    const customerRows = await notificationsOf(customer.user.id);
    expect(providerRows).toHaveLength(1);
    expect(providerRows[0]).toMatchObject({ type: 'BOOKING_PENDING', title: 'New booking request', isRead: false });
    expect(customerRows).toHaveLength(1);
    expect(customerRows[0].type).toBe('BOOKING_PENDING');
  });

  test('confirming notifies the customer; a provider cancellation notifies only the customer', async () => {
    const { provider, customer, booking } = await createBookingFixture({ statuses: ['CONFIRMED'] });
    let types = (await notificationsOf(customer.user.id)).map((n) => n.type).sort();
    expect(types).toEqual(['BOOKING_CONFIRMED', 'BOOKING_PENDING']);

    const res = await call(provider, 'post', `/api/v1/bookings/${booking.id}/cancel`, { reason: 'Van broke down' });
    expect(res.status).toBe(200);
    await drainInlineJobs();
    const customerRows = await notificationsOf(customer.user.id);
    const cancelled = customerRows.find((n) => n.type === 'BOOKING_CANCELLED');
    expect(cancelled.message).toContain('Van broke down');
    types = (await notificationsOf(provider.user.id)).map((n) => n.type);
    expect(types).not.toContain('BOOKING_CANCELLED'); // the provider did it themselves
  });

  test('running the same job twice (a retry) creates no duplicate notification', async () => {
    const { customer, booking } = await createBookingFixture({ statuses: ['CONFIRMED'] });
    const job = { name: 'booking-event', data: { bookingId: booking.id, status: 'CONFIRMED' } };
    const again = await runHandler(job);
    expect(again).toEqual({ notified: 0 });
    const confirmed = (await notificationsOf(customer.user.id)).filter((n) => n.type === 'BOOKING_CONFIRMED');
    expect(confirmed).toHaveLength(1);
  });

  test('a reminder for a booking that was cancelled does nothing', async () => {
    const { customer, booking } = await createBookingFixture({ statuses: ['CONFIRMED'] });
    await db.update(bookings).set({ status: 'CANCELLED' }).where(eq(bookings.id, booking.id));
    const result = await runHandler({ name: 'booking-reminder', data: { bookingId: booking.id, offset: '24h' } });
    expect(result).toEqual({ skipped: 'booking is CANCELLED' });
    expect((await notificationsOf(customer.user.id)).some((n) => n.type === 'BOOKING_REMINDER')).toBe(false);
  });

  test('a reminder for a confirmed future booking notifies both parties once', async () => {
    const { customer, provider, booking } = await createBookingFixture({ statuses: ['CONFIRMED'] });
    const job = { name: 'booking-reminder', data: { bookingId: booking.id, offset: '1h' } };
    expect(await runHandler(job)).toEqual({ notified: 2 });
    expect(await runHandler(job)).toEqual({ notified: 0 });
    expect((await notificationsOf(provider.user.id)).filter((n) => n.type === 'BOOKING_REMINDER')).toHaveLength(1);
    expect((await notificationsOf(customer.user.id)).filter((n) => n.type === 'BOOKING_REMINDER')).toHaveLength(1);
  });

  test('an unknown job type fails permanently instead of retrying', async () => {
    await expect(runHandler({ name: 'no-such-job', data: {} })).rejects.toMatchObject({ name: 'UnrecoverableError' });
  });
});

describe('notifications API', () => {
  async function seed(user, count) {
    for (let i = 0; i < count; i += 1) {
      await createNotification({ userId: user.id, type: 'TEST', title: `T${i}`, message: `M${i}`, dedupeKey: `t:${i}` });
    }
  }

  test('lists own notifications with an unread count, newest first', async () => {
    const me = await createSession('CUSTOMER');
    await seed(me.user, 3);
    const res = await call(me, 'get', '/api/v1/notifications?limit=2');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta).toMatchObject({ total: 3, unreadCount: 3 });
  });

  test('marking one as read, then all as read', async () => {
    const me = await createSession('CUSTOMER');
    await seed(me.user, 3);
    const list = await call(me, 'get', '/api/v1/notifications');
    const first = list.body.data[0];

    const one = await call(me, 'patch', `/api/v1/notifications/${first.id}/read`);
    expect(one.status).toBe(200);
    expect(one.body.data.isRead).toBe(true);
    expect((await call(me, 'get', '/api/v1/notifications/unread-count')).body.data.unreadCount).toBe(2);

    const all = await call(me, 'patch', '/api/v1/notifications/read-all');
    expect(all.body.data.updated).toBe(2);
    expect((await call(me, 'get', '/api/v1/notifications?unread=true')).body.data).toHaveLength(0);
  });

  test("cannot read or mark another user's notification (404)", async () => {
    const owner = await createSession('CUSTOMER');
    const intruder = await createSession('CUSTOMER');
    await seed(owner.user, 1);
    const [row] = await notificationsOf(owner.user.id);

    const res = await call(intruder, 'patch', `/api/v1/notifications/${row.id}/read`);
    expect(res.status).toBe(404);
    expect((await call(intruder, 'get', '/api/v1/notifications')).body.data).toHaveLength(0);
    expect((await notificationsOf(owner.user.id))[0].isRead).toBe(false);
  });

  test('requires login', async () => {
    expect((await request(app).get('/api/v1/notifications')).status).toBe(401);
    expect((await request(app).get('/api/v1/notifications/stream')).status).toBe(401);
  });

  test('a new notification is pushed to that user only (real-time bus)', async () => {
    const me = await createSession('CUSTOMER');
    const other = await createSession('CUSTOMER');
    const mine = [];
    const theirs = [];
    const stopMine = subscribeToUser(me.user.id, (e) => mine.push(e));
    const stopTheirs = subscribeToUser(other.user.id, (e) => theirs.push(e));

    await createNotification({ userId: me.user.id, type: 'TEST', title: 'Hi', message: 'Hello', dedupeKey: 'x' });
    await createNotification({ userId: me.user.id, type: 'TEST', title: 'Hi', message: 'Hello', dedupeKey: 'x' }); // duplicate
    stopMine();
    stopTheirs();

    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ type: 'notification', notification: { title: 'Hi' } });
    expect(theirs).toHaveLength(0);
  });

  test('the SSE stream sends a ready event and pushes new notifications', async () => {
    const me = await createSession('CUSTOMER');
    const server = app.listen(0);
    const { port } = server.address();
    const controller = new AbortController();
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/notifications/stream`, {
        headers: { Cookie: `sf_access=${readCookie(me.response, 'sf_access')}` },
        signal: controller.signal,
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let text = '';
      const readUntil = async (needle) => {
        while (!text.includes(needle)) {
          const { value, done } = await reader.read();
          if (done) break;
          text += decoder.decode(value);
        }
      };
      await readUntil('event: ready');
      await createNotification({ userId: me.user.id, type: 'TEST', title: 'Live', message: 'Pushed', dedupeKey: 'live' });
      await readUntil('Pushed');
      expect(text).toContain('event: notification');
      expect(text).toContain('"title":"Live"');
    } finally {
      controller.abort();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
