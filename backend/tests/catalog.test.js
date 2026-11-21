import request from 'supertest';
import {
  app,
  call,
  closeConnections,
  createCategoryInDb,
  createProviderSession,
  createServiceInDb,
  createSession,
  resetDatabase,
} from './helpers/testUtils.js';

beforeEach(resetDatabase);
afterAll(closeConnections);

describe('public catalogue', () => {
  it('lists active categories without a login, in name order', async () => {
    await createCategoryInDb({ name: 'Plumbing' });
    await createCategoryInDb({ name: 'AC Repair' });
    await createCategoryInDb({ name: 'Retired', isActive: false });

    const res = await request(app).get('/api/v1/categories');

    expect(res.status).toBe(200);
    expect(res.body.data.map((c) => c.name)).toEqual(['AC Repair', 'Plumbing']);
  });

  it('lists services with their category, paginated', async () => {
    const category = await createCategoryInDb({ name: 'Plumbing' });
    for (const name of ['Leak repair', 'Drain unblocking', 'Tap installation']) {
      await createServiceInDb({ categoryId: category.id, name });
    }

    const res = await request(app).get('/api/v1/services?limit=2');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data[0].category).toEqual({ id: category.id, name: 'Plumbing' });
    expect(res.body.meta).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
  });

  it('filters services by category and by search text', async () => {
    const plumbing = await createCategoryInDb({ name: 'Plumbing' });
    const electrical = await createCategoryInDb({ name: 'Electrical' });
    await createServiceInDb({ categoryId: plumbing.id, name: 'Leak repair' });
    await createServiceInDb({ categoryId: electrical.id, name: 'Fan installation' });

    const byCategory = await request(app).get(`/api/v1/services?categoryId=${plumbing.id}`);
    const bySearch = await request(app).get('/api/v1/services?search=FAN');
    const nested = await request(app).get(`/api/v1/categories/${electrical.id}/services`);

    expect(byCategory.body.data.map((s) => s.name)).toEqual(['Leak repair']);
    expect(bySearch.body.data.map((s) => s.name)).toEqual(['Fan installation']);
    expect(nested.body.data.map((s) => s.name)).toEqual(['Fan installation']);
  });

  it('hides inactive services and services in inactive categories', async () => {
    const hiddenCategory = await createCategoryInDb({ isActive: false });
    const inactive = await createServiceInDb({ isActive: false });
    const orphaned = await createServiceInDb({ categoryId: hiddenCategory.id });

    const list = await request(app).get('/api/v1/services');

    expect(list.body.data).toHaveLength(0);
    expect((await request(app).get(`/api/v1/services/${inactive.id}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/services/${orphaned.id}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/categories/${hiddenCategory.id}/services`)).status).toBe(404);
  });

  it('returns one service by id', async () => {
    const service = await createServiceInDb({ name: 'Leak repair' });
    const res = await request(app).get(`/api/v1/services/${service.id}`);

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Leak repair');
  });

  it('answers 400 for a malformed id and 404 for an unknown one', async () => {
    const malformed = await request(app).get('/api/v1/services/not-a-uuid');
    const unknown = await request(app).get('/api/v1/services/3f2b1c1e-6a0d-4a51-9a4e-0c5a7f6f0b11');

    expect(malformed.status).toBe(400);
    expect(unknown.status).toBe(404);
  });
});

describe('catalogue administration', () => {
  it('lets an administrator create a category and a service', async () => {
    const admin = await createSession('ADMIN');

    const category = await call(admin, 'post', '/api/v1/admin/categories', { name: 'Pest Control', description: '' });
    const service = await call(admin, 'post', '/api/v1/admin/services', {
      categoryId: category.body.data.id,
      name: 'Termite treatment',
    });

    expect(category.status).toBe(201);
    expect(category.body.data.description).toBeNull();
    expect(service.status).toBe(201);
    expect(service.body.data.category.name).toBe('Pest Control');
  });

  it.each([
    ['a visitor', null, 401],
    ['a customer', 'CUSTOMER', 403],
    ['a provider', 'PROVIDER', 403],
  ])('refuses %s', async (_label, role, expected) => {
    const res = role
      ? await call(await createSession(role), 'post', '/api/v1/admin/categories', { name: 'Sneaky' })
      : await request(app).post('/api/v1/admin/categories').send({ name: 'Sneaky' });

    expect(res.status).toBe(expected);
    expect((await request(app).get('/api/v1/categories')).body.data).toHaveLength(0);
  });

  it('rejects duplicate names', async () => {
    const admin = await createSession('ADMIN');
    const category = await createCategoryInDb({ name: 'Plumbing' });
    await createServiceInDb({ categoryId: category.id, name: 'Leak repair' });

    const duplicateCategory = await call(admin, 'post', '/api/v1/admin/categories', { name: 'Plumbing' });
    const duplicateService = await call(admin, 'post', '/api/v1/admin/services', {
      categoryId: category.id,
      name: 'Leak repair',
    });

    expect(duplicateCategory.status).toBe(409);
    expect(duplicateService.status).toBe(409);
  });

  it('rejects a service for a category that does not exist', async () => {
    const admin = await createSession('ADMIN');
    const res = await call(admin, 'post', '/api/v1/admin/services', {
      categoryId: '3f2b1c1e-6a0d-4a51-9a4e-0c5a7f6f0b11',
      name: 'Ghost service',
    });

    expect(res.status).toBe(400);
  });

  it('deactivating a category hides it from the public but not from administrators', async () => {
    const admin = await createSession('ADMIN');
    const category = await createCategoryInDb({ name: 'Plumbing' });

    const res = await call(admin, 'patch', `/api/v1/admin/categories/${category.id}`, { isActive: false });

    expect(res.status).toBe(200);
    expect((await request(app).get('/api/v1/categories')).body.data).toHaveLength(0);
    expect((await admin.agent.get('/api/v1/admin/categories')).body.data).toHaveLength(1);
  });

  it('rejects an empty update', async () => {
    const admin = await createSession('ADMIN');
    const category = await createCategoryInDb();
    const res = await call(admin, 'patch', `/api/v1/admin/categories/${category.id}`, {});

    expect(res.status).toBe(400);
  });

  it('refuses to delete a category that still has services, and deletes an empty one', async () => {
    const admin = await createSession('ADMIN');
    const used = await createCategoryInDb();
    await createServiceInDb({ categoryId: used.id });
    const empty = await createCategoryInDb();

    expect((await call(admin, 'delete', `/api/v1/admin/categories/${used.id}`)).status).toBe(409);
    expect((await call(admin, 'delete', `/api/v1/admin/categories/${empty.id}`)).status).toBe(204);
    expect((await call(admin, 'delete', `/api/v1/admin/categories/${empty.id}`)).status).toBe(404);
  });

  it('refuses to delete a service that a provider offers', async () => {
    const admin = await createSession('ADMIN');
    const provider = await createProviderSession();
    const service = await createServiceInDb();
    await call(provider, 'post', '/api/v1/provider-services', {
      serviceId: service.id,
      price: 499,
      estimatedDurationMinutes: 60,
    });

    const res = await call(admin, 'delete', `/api/v1/admin/services/${service.id}`);

    expect(res.status).toBe(409);
  });
});
