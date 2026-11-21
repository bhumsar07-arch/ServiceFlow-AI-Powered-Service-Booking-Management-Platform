import request from 'supertest';
import { assertOwnership } from '../src/middleware/auth.js';
import { app, closeConnections, createSession, createUserInDb, resetDatabase } from './helpers/testUtils.js';

beforeEach(resetDatabase);
afterAll(closeConnections);

describe('role-based access to GET /api/v1/admin/users', () => {
  it('rejects a visitor who is not logged in', async () => {
    const res = await request(app).get('/api/v1/admin/users');

    expect(res.status).toBe(401);
  });

  it.each(['CUSTOMER', 'PROVIDER'])('forbids a %s', async (role) => {
    const { agent } = await createSession(role);
    const res = await agent.get('/api/v1/admin/users');

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(res.body.data).toBeUndefined();
  });

  it('allows an administrator and never exposes password hashes', async () => {
    const { agent } = await createSession('ADMIN');
    await createUserInDb({ role: 'CUSTOMER' });
    const res = await agent.get('/api/v1/admin/users');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
  });

  it('paginates and reports totals', async () => {
    const { agent } = await createSession('ADMIN');
    await Promise.all([createUserInDb(), createUserInDb(), createUserInDb()]);
    const res = await agent.get('/api/v1/admin/users?page=2&limit=3');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta).toEqual({ page: 2, limit: 3, total: 4, totalPages: 2 });
  });

  it('filters by role and searches by name', async () => {
    const { agent } = await createSession('ADMIN');
    await createUserInDb({ role: 'PROVIDER', name: 'Kiran Plumbing' });
    await createUserInDb({ role: 'CUSTOMER', name: 'Meera' });

    const byRole = await agent.get('/api/v1/admin/users?role=PROVIDER');
    const bySearch = await agent.get('/api/v1/admin/users?search=kiran');

    expect(byRole.body.data.map((u) => u.name)).toEqual(['Kiran Plumbing']);
    expect(bySearch.body.data.map((u) => u.name)).toEqual(['Kiran Plumbing']);
  });

  it('treats SQL wildcard and injection characters in search as plain text', async () => {
    const { agent } = await createSession('ADMIN');
    const wildcard = await agent.get('/api/v1/admin/users').query({ search: '%' });
    const injection = await agent.get('/api/v1/admin/users').query({ search: "' OR 1=1 --" });

    expect(wildcard.status).toBe(200);
    expect(wildcard.body.data).toHaveLength(0);
    expect(injection.status).toBe(200);
    expect(injection.body.data).toHaveLength(0);
  });

  it.each([
    ['limit above the maximum', 'limit=1000'],
    ['an unknown role', 'role=SUPERUSER'],
    ['a page below 1', 'page=0'],
  ])('rejects %s', async (_label, query) => {
    const { agent } = await createSession('ADMIN');
    const res = await agent.get(`/api/v1/admin/users?${query}`);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('assertOwnership', () => {
  const owner = { id: 'user-1', role: 'CUSTOMER' };

  it('allows the owner', () => {
    expect(() => assertOwnership(owner, 'user-1')).not.toThrow();
  });

  it('answers 404 (not 403) for someone else, so the record is not revealed to exist', () => {
    expect(() => assertOwnership({ id: 'user-2', role: 'CUSTOMER' }, 'user-1')).toThrow(
      expect.objectContaining({ statusCode: 404 }),
    );
  });

  it('allows an administrator unless told otherwise', () => {
    const admin = { id: 'admin-1', role: 'ADMIN' };

    expect(() => assertOwnership(admin, 'user-1')).not.toThrow();
    expect(() => assertOwnership(admin, 'user-1', { allowAdmin: false })).toThrow();
  });
});
