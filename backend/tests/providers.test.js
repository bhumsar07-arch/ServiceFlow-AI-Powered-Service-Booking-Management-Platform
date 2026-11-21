import request from 'supertest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { auditLogs, providerProfiles, providerServices, users } from '../src/db/schema/index.js';
import {
  TEST_PASSWORD,
  app,
  call,
  closeConnections,
  createCategoryInDb,
  createProviderSession,
  createServiceInDb,
  createSession,
  hoursFromNow,
  resetDatabase,
} from './helpers/testUtils.js';

beforeEach(resetDatabase);
afterAll(closeConnections);

const profileBody = { businessName: 'CoolAir Services', city: 'Pune', experienceYears: 6, description: 'AC specialists' };

async function offer(provider, serviceId, price = 500) {
  const res = await call(provider, 'post', '/api/v1/provider-services', {
    serviceId,
    price,
    estimatedDurationMinutes: 60,
  });
  if (res.status !== 201) throw new Error(`offer failed: ${JSON.stringify(res.body)}`);
  return res.body.data;
}

describe('provider profile', () => {
  it('lets a provider create a profile, which starts as PENDING', async () => {
    const provider = await createSession('PROVIDER');
    const res = await call(provider, 'post', '/api/v1/providers/profile', profileBody);

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ businessName: 'CoolAir Services', approvalStatus: 'PENDING', averageRating: 0 });
  });

  it('allows only one profile per account', async () => {
    const provider = await createSession('PROVIDER');
    await call(provider, 'post', '/api/v1/providers/profile', profileBody);
    const res = await call(provider, 'post', '/api/v1/providers/profile', profileBody);

    expect(res.status).toBe(409);
  });

  it('refuses a customer', async () => {
    const customer = await createSession('CUSTOMER');
    const res = await call(customer, 'post', '/api/v1/providers/profile', profileBody);

    expect(res.status).toBe(403);
  });

  it('ignores attempts to self-approve or set a rating', async () => {
    const provider = await createSession('PROVIDER');
    await call(provider, 'post', '/api/v1/providers/profile', {
      ...profileBody,
      approvalStatus: 'APPROVED',
      averageRating: 5,
      reviewCount: 999,
    });
    await call(provider, 'patch', '/api/v1/providers/profile', { city: 'Mumbai', approvalStatus: 'APPROVED' });

    const [row] = await db.select().from(providerProfiles).where(eq(providerProfiles.userId, provider.user.id));
    expect(row).toMatchObject({ approvalStatus: 'PENDING', averageRating: '0.00', reviewCount: 0, city: 'Mumbai' });
  });

  it('updates only the fields that were sent', async () => {
    const provider = await createSession('PROVIDER');
    await call(provider, 'post', '/api/v1/providers/profile', profileBody);
    const res = await call(provider, 'patch', '/api/v1/providers/profile', { serviceArea: 'Kothrud, Baner' });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ serviceArea: 'Kothrud, Baner', experienceYears: 6, city: 'Pune' });
  });
});

describe('approval workflow', () => {
  it('keeps a pending provider out of public search and detail pages', async () => {
    const provider = await createProviderSession({ approvalStatus: 'PENDING' });

    const list = await request(app).get('/api/v1/providers');
    const detail = await request(app).get(`/api/v1/providers/${provider.profile.id}`);

    expect(list.body.data).toHaveLength(0);
    expect(detail.status).toBe(404);
  });

  it('lets an administrator approve, which makes the provider public and writes an audit record', async () => {
    const admin = await createSession('ADMIN');
    const provider = await createProviderSession({ approvalStatus: 'PENDING' });

    const pending = await admin.agent.get('/api/v1/admin/providers?approvalStatus=PENDING');
    const res = await call(admin, 'patch', `/api/v1/admin/providers/${provider.profile.id}/approval`, { status: 'APPROVED' });

    expect(pending.body.data.map((p) => p.id)).toEqual([provider.profile.id]);
    expect(res.status).toBe(200);
    expect(res.body.data.approvalStatus).toBe('APPROVED');
    expect((await request(app).get(`/api/v1/providers/${provider.profile.id}`)).status).toBe(200);

    const [log] = await db.select().from(auditLogs).where(eq(auditLogs.entityId, provider.profile.id));
    expect(log).toMatchObject({ actorId: admin.user.id, action: 'PROVIDER_APPROVED', entityType: 'provider_profile' });
    expect(log.metadata.previousStatus).toBe('PENDING');
  });

  it('requires a reason to reject, and stores it', async () => {
    const admin = await createSession('ADMIN');
    const provider = await createProviderSession({ approvalStatus: 'PENDING' });
    const url = `/api/v1/admin/providers/${provider.profile.id}/approval`;

    const withoutReason = await call(admin, 'patch', url, { status: 'REJECTED' });
    const withReason = await call(admin, 'patch', url, { status: 'REJECTED', reason: 'Documents incomplete' });

    expect(withoutReason.status).toBe(400);
    expect(withReason.status).toBe(200);
    expect(withReason.body.data.rejectionReason).toBe('Documents incomplete');
  });

  it('does not let a provider approve anyone', async () => {
    const provider = await createProviderSession({ approvalStatus: 'PENDING' });
    const res = await call(provider, 'patch', `/api/v1/admin/providers/${provider.profile.id}/approval`, { status: 'APPROVED' });

    expect(res.status).toBe(403);
    const [row] = await db.select().from(providerProfiles).where(eq(providerProfiles.id, provider.profile.id));
    expect(row.approvalStatus).toBe('PENDING');
  });
});

describe('provider search', () => {
  it('never exposes the owner\'s email, phone or user id', async () => {
    const provider = await createProviderSession();
    const res = await request(app).get(`/api/v1/providers/${provider.profile.id}`);

    expect(Object.keys(res.body.data).sort()).toEqual(
      ['averageRating', 'businessName', 'city', 'description', 'experienceYears', 'id', 'reviewCount', 'serviceArea'].sort(),
    );
    expect(JSON.stringify(res.body)).not.toContain(provider.user.email);
  });

  it('filters by city, ignoring case', async () => {
    await createProviderSession({ businessName: 'Pune Plumbers', city: 'Pune' });
    await createProviderSession({ businessName: 'Mumbai Plumbers', city: 'Mumbai' });

    const res = await request(app).get('/api/v1/providers?city=pune');

    expect(res.body.data.map((p) => p.businessName)).toEqual(['Pune Plumbers']);
  });

  it('filters by service, returns each provider\'s price, and can sort by it', async () => {
    const service = await createServiceInDb();
    const other = await createServiceInDb();
    const pricey = await createProviderSession({ businessName: 'Pricey' });
    const cheap = await createProviderSession({ businessName: 'Cheap' });
    const unrelated = await createProviderSession({ businessName: 'Unrelated' });
    await offer(pricey, service.id, 900);
    await offer(cheap, service.id, 350.5);
    await offer(unrelated, other.id, 100);

    const res = await request(app).get(`/api/v1/providers?serviceId=${service.id}&sort=price`);

    expect(res.body.data.map((p) => [p.businessName, p.price])).toEqual([
      ['Cheap', 350.5],
      ['Pricey', 900],
    ]);
    expect(res.body.meta.total).toBe(2);
  });

  it('rejects sorting by price without a service', async () => {
    const res = await request(app).get('/api/v1/providers?sort=price');

    expect(res.status).toBe(400);
  });

  it('filters by category without duplicating a provider who offers several matching services', async () => {
    const category = await createCategoryInDb();
    const first = await createServiceInDb({ categoryId: category.id });
    const second = await createServiceInDb({ categoryId: category.id });
    const provider = await createProviderSession();
    await offer(provider, first.id);
    await offer(provider, second.id);

    const res = await request(app).get(`/api/v1/providers?categoryId=${category.id}`);

    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta.total).toBe(1);
  });

  it('filters by minimum rating and sorts by rating by default', async () => {
    await createProviderSession({ businessName: 'Good', averageRating: '4.20', reviewCount: 10 });
    await createProviderSession({ businessName: 'Great', averageRating: '4.80', reviewCount: 5 });
    await createProviderSession({ businessName: 'Poor', averageRating: '2.10', reviewCount: 8 });

    const res = await request(app).get('/api/v1/providers?minRating=4');

    expect(res.body.data.map((p) => p.businessName)).toEqual(['Great', 'Good']);
  });

  it('filters by availability within a time window', async () => {
    const free = await createProviderSession({ businessName: 'Free tomorrow' });
    await createProviderSession({ businessName: 'No slots' });
    await call(free, 'post', '/api/v1/availability', { startTime: hoursFromNow(24), endTime: hoursFromNow(25) });

    const inWindow = await request(app)
      .get('/api/v1/providers')
      .query({ availableFrom: hoursFromNow(20), availableTo: hoursFromNow(30) });
    const outsideWindow = await request(app)
      .get('/api/v1/providers')
      .query({ availableFrom: hoursFromNow(40), availableTo: hoursFromNow(50) });

    expect(inWindow.body.data.map((p) => p.businessName)).toEqual(['Free tomorrow']);
    expect(outsideWindow.body.data).toHaveLength(0);
  });

  it('hides a provider whose account is suspended', async () => {
    const provider = await createProviderSession();
    await db.update(users).set({ status: 'SUSPENDED' }).where(eq(users.id, provider.user.id));

    expect((await request(app).get('/api/v1/providers')).body.data).toHaveLength(0);
    expect((await request(app).get(`/api/v1/providers/${provider.profile.id}`)).status).toBe(404);
  });
});

describe('provider service listings', () => {
  it('lets a provider list a service with a price and duration', async () => {
    const provider = await createProviderSession();
    const service = await createServiceInDb({ name: 'AC gas refill' });

    const created = await offer(provider, service.id, 1499.99);
    const publicList = await request(app).get(`/api/v1/providers/${provider.profile.id}/services`);

    expect(created).toMatchObject({ price: 1499.99, estimatedDurationMinutes: 60, service: { name: 'AC gas refill' } });
    expect(publicList.body.data).toHaveLength(1);
  });

  it('prevents listing the same service twice', async () => {
    const provider = await createProviderSession();
    const service = await createServiceInDb();
    await offer(provider, service.id);

    const res = await call(provider, 'post', '/api/v1/provider-services', {
      serviceId: service.id,
      price: 700,
      estimatedDurationMinutes: 30,
    });

    expect(res.status).toBe(409);
  });

  it.each([
    ['a negative price', { price: -5 }],
    ['a zero price', { price: 0 }],
    ['more than two decimal places', { price: 10.999 }],
    ['a price sent as text', { price: '500' }],
    ['a duration under 15 minutes', { estimatedDurationMinutes: 5 }],
  ])('rejects %s', async (_label, override) => {
    const provider = await createProviderSession();
    const service = await createServiceInDb();
    const res = await call(provider, 'post', '/api/v1/provider-services', {
      serviceId: service.id,
      price: 500,
      estimatedDurationMinutes: 60,
      ...override,
    });

    expect(res.status).toBe(400);
  });

  it('rejects an inactive or unknown service', async () => {
    const provider = await createProviderSession();
    const inactive = await createServiceInDb({ isActive: false });
    const res = await call(provider, 'post', '/api/v1/provider-services', {
      serviceId: inactive.id,
      price: 500,
      estimatedDurationMinutes: 60,
    });

    expect(res.status).toBe(400);
  });

  it('lets a provider update and remove their own listing', async () => {
    const provider = await createProviderSession();
    const listing = await offer(provider, (await createServiceInDb()).id, 500);

    const updated = await call(provider, 'patch', `/api/v1/provider-services/${listing.id}`, { price: 650 });
    const removed = await call(provider, 'delete', `/api/v1/provider-services/${listing.id}`);

    expect(updated.body.data.price).toBe(650);
    expect(removed.status).toBe(204);
    expect((await call(provider, 'get', '/api/v1/provider-services')).body.data).toHaveLength(0);
  });

  it('does not let one provider change or delete another provider\'s listing', async () => {
    const owner = await createProviderSession();
    const attacker = await createProviderSession();
    const listing = await offer(owner, (await createServiceInDb()).id, 500);

    const patch = await call(attacker, 'patch', `/api/v1/provider-services/${listing.id}`, { price: 1 });
    const del = await call(attacker, 'delete', `/api/v1/provider-services/${listing.id}`);

    expect(patch.status).toBe(404);
    expect(del.status).toBe(404);
    const [row] = await db.select().from(providerServices).where(eq(providerServices.id, listing.id));
    expect(row.price).toBe('500.00');
  });
});

describe('account suspension', () => {
  it('ends the user\'s sessions, blocks login, and can be reversed', async () => {
    const admin = await createSession('ADMIN');
    const customer = await createSession('CUSTOMER');
    const url = `/api/v1/admin/users/${customer.user.id}/status`;

    const suspended = await call(admin, 'patch', url, { status: 'SUSPENDED', reason: 'Abusive behaviour' });

    expect(suspended.status).toBe(200);
    expect((await customer.agent.get('/api/v1/auth/me')).status).toBe(403);
    expect((await call(customer, 'post', '/api/v1/auth/refresh')).status).toBe(401);
    const login = await request(app).post('/api/v1/auth/login').send({ email: customer.user.email, password: TEST_PASSWORD });
    expect(login.status).toBe(403);

    await call(admin, 'patch', url, { status: 'ACTIVE' });
    const again = await request(app).post('/api/v1/auth/login').send({ email: customer.user.email, password: TEST_PASSWORD });
    expect(again.status).toBe(200);

    const logs = await db.select().from(auditLogs).where(eq(auditLogs.entityId, customer.user.id));
    expect(logs.map((l) => l.action).sort()).toEqual(['USER_REACTIVATED', 'USER_SUSPENDED']);
  });

  it('does not let an administrator suspend themselves', async () => {
    const admin = await createSession('ADMIN');
    const res = await call(admin, 'patch', `/api/v1/admin/users/${admin.user.id}/status`, { status: 'SUSPENDED' });

    expect(res.status).toBe(400);
  });
});
