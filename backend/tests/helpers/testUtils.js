import request from 'supertest';
import { sql } from 'drizzle-orm';
import { createApp } from '../../src/app.js';
import { closeRedis } from '../../src/config/redis.js';
import { closeDatabase, db } from '../../src/db/client.js';
import {
  availabilitySlots,
  providerProfiles,
  providerServices,
  serviceCategories,
  services,
  users,
} from '../../src/db/schema/index.js';
import { drainInlineJobs } from '../../src/queues/producer.js';
import { hashPassword } from '../../src/utils/password.js';

export { drainInlineJobs };

export const app = createApp();

export const TEST_PASSWORD = 'Passw0rd-for-tests';

/** Empties every application table so each test starts from a known state. */
export async function resetDatabase() {
  // Background jobs from the previous test must finish before their rows are wiped.
  await drainInlineJobs();
  const { rows } = await db.execute(
    sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
  );
  const tables = rows.map((row) => `"${row.tablename}"`).join(', ');
  if (tables) await db.execute(sql.raw(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`));
}

export async function closeConnections() {
  await Promise.allSettled([closeDatabase(), closeRedis()]);
}

let counter = 0;
export function uniqueEmail(prefix = 'user') {
  counter += 1;
  return `${prefix}${counter}-${Date.now()}@example.com`;
}

/** Inserts a user directly (the only way to create an ADMIN, as the API refuses that role). */
export async function createUserInDb({ role = 'CUSTOMER', status = 'ACTIVE', name = 'Test User', email } = {}) {
  const [user] = await db
    .insert(users)
    .values({
      name,
      email: email ?? uniqueEmail(role.toLowerCase()),
      passwordHash: await hashPassword(TEST_PASSWORD),
      role,
      status,
    })
    .returning();
  return user;
}

/**
 * Logs in and returns a Supertest agent. An agent keeps cookies between
 * requests, like a browser. `csrf` is the header a real frontend would send.
 */
export async function loginAs(user) {
  const agent = request.agent(app);
  const res = await agent.post('/api/v1/auth/login').send({ email: user.email, password: TEST_PASSWORD });
  if (res.status !== 200) throw new Error(`Test login failed with ${res.status}: ${JSON.stringify(res.body)}`);
  return { agent, csrf: readCookie(res, 'sf_csrf'), response: res };
}

/** Creates a user with the given role and logs them in. */
export async function createSession(role = 'CUSTOMER') {
  const user = await createUserInDb({ role });
  return { user, ...(await loginAs(user)) };
}

/**
 * Sends a request as a logged-in session, including the CSRF header a real frontend would add.
 *   await call(session, 'post', '/api/v1/availability', { startTime, endTime })
 */
export function call(session, method, url, body) {
  const req = session.agent[method](url).set('X-CSRF-Token', session.csrf);
  return body === undefined ? req : req.send(body);
}

export async function createCategoryInDb({ name, isActive = true } = {}) {
  counter += 1;
  const [row] = await db
    .insert(serviceCategories)
    .values({ name: name ?? `Category ${counter}`, isActive })
    .returning();
  return row;
}

export async function createServiceInDb({ categoryId, name, isActive = true } = {}) {
  counter += 1;
  const category = categoryId ?? (await createCategoryInDb()).id;
  const [row] = await db
    .insert(services)
    .values({ categoryId: category, name: name ?? `Service ${counter}`, isActive })
    .returning();
  return row;
}

/** Creates a PROVIDER user with a profile and logs them in. */
export async function createProviderSession({ approvalStatus = 'APPROVED', ...profile } = {}) {
  counter += 1;
  const session = await createSession('PROVIDER');
  const [row] = await db
    .insert(providerProfiles)
    .values({
      userId: session.user.id,
      businessName: `Provider ${counter}`,
      city: 'Pune',
      approvalStatus,
      ...profile,
    })
    .returning();
  return { ...session, profile: row };
}

/**
 * Builds everything a booking needs: an approved provider who offers one
 * service at `price` and has one open slot starting `startsInHours` from now.
 */
export async function createBookableSlot({ price = '500.00', startsInHours = 48 } = {}) {
  const provider = await createProviderSession();
  const service = await createServiceInDb();
  await db
    .insert(providerServices)
    .values({ providerId: provider.profile.id, serviceId: service.id, price, estimatedDurationMinutes: 60 });
  const [slot] = await db
    .insert(availabilitySlots)
    .values({
      providerId: provider.profile.id,
      startTime: new Date(hoursFromNow(startsInHours)),
      endTime: new Date(hoursFromNow(startsInHours + 1)),
    })
    .returning();
  return { provider, service, slot };
}

/** Books a slot as the given customer session and returns the Supertest response. */
export function book(customer, slot, service, { key, ...extra } = {}) {
  const req = call(customer, 'post', '/api/v1/bookings');
  if (key) req.set('Idempotency-Key', key);
  return req.send({ slotId: slot.id, serviceId: service.id, ...extra });
}

/** Moves a booking through the state machine as its provider, e.g. ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED']. */
export async function advanceBooking(provider, bookingId, statuses) {
  for (const status of statuses) {
    const res = await call(provider, 'patch', `/api/v1/bookings/${bookingId}/status`, { status });
    if (res.status !== 200) throw new Error(`could not move booking to ${status}: ${JSON.stringify(res.body)}`);
  }
}

/** A customer's booking, already moved to the given statuses by the provider. */
export async function createBookingFixture({ statuses = [], ...options } = {}) {
  const fixture = await createBookableSlot(options);
  const customer = await createSession('CUSTOMER');
  const res = await book(customer, fixture.slot, fixture.service);
  if (res.status !== 201) throw new Error(`booking failed: ${JSON.stringify(res.body)}`);
  await advanceBooking(fixture.provider, res.body.data.id, statuses);
  await drainInlineJobs();
  return { ...fixture, customer, booking: res.body.data };
}

/** An ISO timestamp a number of hours from now, rounded to the minute. */
export function hoursFromNow(hours) {
  const date = new Date(Date.now() + hours * 60 * 60 * 1000);
  date.setSeconds(0, 0);
  return date.toISOString();
}

/** Reads one cookie's value from a response's Set-Cookie headers. */
export function readCookie(res, name) {
  const header = (res.headers['set-cookie'] ?? []).find((cookie) => cookie.startsWith(`${name}=`));
  return header ? decodeURIComponent(header.split(';')[0].slice(name.length + 1)) : null;
}

/** Returns the full Set-Cookie string (with attributes) for one cookie. */
export function cookieHeader(res, name) {
  return (res.headers['set-cookie'] ?? []).find((cookie) => cookie.startsWith(`${name}=`)) ?? null;
}
