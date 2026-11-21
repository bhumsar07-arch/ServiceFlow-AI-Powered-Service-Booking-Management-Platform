import request from 'supertest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { refreshTokens, users } from '../src/db/schema/index.js';
import {
  TEST_PASSWORD,
  app,
  closeConnections,
  cookieHeader,
  createUserInDb,
  loginAs,
  readCookie,
  resetDatabase,
  uniqueEmail,
} from './helpers/testUtils.js';

beforeEach(resetDatabase);
afterAll(closeConnections);

const validRegistration = () => ({
  name: 'Asha Rao',
  email: uniqueEmail('asha'),
  password: 'Str0ngPassword',
  phone: '+919876543210',
});

describe('POST /api/v1/auth/register', () => {
  it('creates a customer account and starts a session', async () => {
    const body = validRegistration();
    const res = await request(app).post('/api/v1/auth/register').send(body);

    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({ name: 'Asha Rao', email: body.email, role: 'CUSTOMER', status: 'ACTIVE' });
    expect(readCookie(res, 'sf_access')).toBeTruthy();
    expect(readCookie(res, 'sf_refresh')).toBeTruthy();
  });

  it('never returns the password hash or any token in the response body', async () => {
    const res = await request(app).post('/api/v1/auth/register').send(validRegistration());
    const text = JSON.stringify(res.body);

    expect(text).not.toMatch(/password/i);
    expect(text).not.toContain(readCookie(res, 'sf_access'));
    expect(text).not.toContain(readCookie(res, 'sf_refresh'));
  });

  it('stores a bcrypt hash, not the password', async () => {
    const body = validRegistration();
    await request(app).post('/api/v1/auth/register').send(body);
    const [row] = await db.select().from(users).where(eq(users.email, body.email));

    expect(row.passwordHash).not.toBe(body.password);
    expect(row.passwordHash).toMatch(/^\$2[aby]\$/);
  });

  it('sets auth cookies as HttpOnly and SameSite=Lax, and scopes the refresh cookie to auth routes', async () => {
    const res = await request(app).post('/api/v1/auth/register').send(validRegistration());

    expect(cookieHeader(res, 'sf_access')).toMatch(/HttpOnly/i);
    expect(cookieHeader(res, 'sf_access')).toMatch(/SameSite=Lax/i);
    expect(cookieHeader(res, 'sf_refresh')).toMatch(/HttpOnly/i);
    expect(cookieHeader(res, 'sf_refresh')).toMatch(/Path=\/api\/v1\/auth/i);
    // The CSRF cookie must be readable by frontend JavaScript.
    expect(cookieHeader(res, 'sf_csrf')).not.toMatch(/HttpOnly/i);
  });

  it('allows registering as a provider', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({ ...validRegistration(), role: 'PROVIDER' });

    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('PROVIDER');
  });

  it('refuses to create an administrator through the API', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({ ...validRegistration(), role: 'ADMIN' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a duplicate email, ignoring letter case', async () => {
    const body = validRegistration();
    await request(app).post('/api/v1/auth/register').send(body);
    const res = await request(app).post('/api/v1/auth/register').send({ ...body, email: body.email.toUpperCase() });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('creates only one account when the same email registers twice at the same moment', async () => {
    const body = validRegistration();
    const results = await Promise.all([
      request(app).post('/api/v1/auth/register').send(body),
      request(app).post('/api/v1/auth/register').send(body),
    ]);
    const rows = await db.select().from(users).where(eq(users.email, body.email));

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(rows).toHaveLength(1);
  });

  it.each([
    ['a missing name', { name: undefined }, 'name'],
    ['an invalid email', { email: 'not-an-email' }, 'email'],
    ['a short password', { password: 'Ab1' }, 'password'],
    ['a password without a number', { password: 'OnlyLetters' }, 'password'],
    ['a password longer than 72 characters', { password: `A1${'x'.repeat(80)}` }, 'password'],
    ['an invalid phone number', { phone: 'call-me' }, 'phone'],
  ])('rejects %s with a field-level error', async (_label, override, field) => {
    const res = await request(app).post('/api/v1/auth/register').send({ ...validRegistration(), ...override });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.field)).toContain(field);
  });
});

describe('POST /api/v1/auth/login', () => {
  it('logs in with correct credentials', async () => {
    const user = await createUserInDb();
    const res = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: TEST_PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(user.id);
    expect(readCookie(res, 'sf_access')).toBeTruthy();
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const user = await createUserInDb();
    const wrongPassword = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'Wrong-pass1' });
    const unknownEmail = await request(app).post('/api/v1/auth/login').send({ email: uniqueEmail('ghost'), password: TEST_PASSWORD });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.error).toEqual(unknownEmail.body.error);
    expect(wrongPassword.headers['set-cookie']).toBeUndefined();
  });

  it('refuses a suspended account', async () => {
    const user = await createUserInDb({ status: 'SUSPENDED' });
    const res = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: TEST_PASSWORD });

    expect(res.status).toBe(403);
  });

  it('stores only a hash of the refresh token', async () => {
    const user = await createUserInDb();
    const { response } = await loginAs(user);
    const refreshToken = readCookie(response, 'sf_refresh');
    const [row] = await db.select().from(refreshTokens).where(eq(refreshTokens.userId, user.id));

    expect(row.tokenHash).not.toBe(refreshToken);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('GET /api/v1/auth/me', () => {
  it('returns the logged-in user', async () => {
    const user = await createUserInDb();
    const { agent } = await loginAs(user);
    const res = await agent.get('/api/v1/auth/me');

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(user.email);
  });

  it('rejects a request with no session', async () => {
    const res = await request(app).get('/api/v1/auth/me');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a forged token', async () => {
    const res = await request(app).get('/api/v1/auth/me').set('Cookie', 'sf_access=eyJhbGciOiJIUzI1NiJ9.e30.forged');

    expect(res.status).toBe(401);
  });

  it('locks out a user immediately when their account is suspended mid-session', async () => {
    const user = await createUserInDb();
    const { agent } = await loginAs(user);
    await db.update(users).set({ status: 'SUSPENDED' }).where(eq(users.id, user.id));
    const res = await agent.get('/api/v1/auth/me');

    expect(res.status).toBe(403);
  });
});

describe('POST /api/v1/auth/refresh', () => {
  it('rotates the refresh token and keeps the session working', async () => {
    const user = await createUserInDb();
    const { agent, csrf, response } = await loginAs(user);
    const firstRefreshToken = readCookie(response, 'sf_refresh');

    const res = await agent.post('/api/v1/auth/refresh').set('X-CSRF-Token', csrf);

    expect(res.status).toBe(200);
    expect(readCookie(res, 'sf_refresh')).toBeTruthy();
    expect(readCookie(res, 'sf_refresh')).not.toBe(firstRefreshToken);
    expect((await agent.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('treats reuse of an old refresh token as theft and ends the whole session', async () => {
    const user = await createUserInDb();
    const { agent, csrf, response } = await loginAs(user);
    const stolenToken = readCookie(response, 'sf_refresh');
    const stolenCsrf = csrf;

    // The real user refreshes, which rotates the token.
    const rotated = await agent.post('/api/v1/auth/refresh').set('X-CSRF-Token', csrf);
    const newCsrf = readCookie(rotated, 'sf_csrf');

    // An attacker replays the old token.
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`sf_refresh=${stolenToken}`, `sf_csrf=${stolenCsrf}`])
      .set('X-CSRF-Token', stolenCsrf);
    expect(replay.status).toBe(401);

    // The real user's newer token is now revoked too.
    const afterTheft = await agent.post('/api/v1/auth/refresh').set('X-CSRF-Token', newCsrf);
    expect(afterTheft.status).toBe(401);
  });

  it('lets only one of two simultaneous refreshes with the same token succeed', async () => {
    const user = await createUserInDb();
    const { csrf, response } = await loginAs(user);
    const cookies = [`sf_refresh=${readCookie(response, 'sf_refresh')}`, `sf_csrf=${csrf}`];
    const attempt = () => request(app).post('/api/v1/auth/refresh').set('Cookie', cookies).set('X-CSRF-Token', csrf);

    const results = await Promise.all([attempt(), attempt()]);

    expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
    expect(results.filter((r) => r.status === 401).length).toBeGreaterThanOrEqual(1);
  });

  it('rejects an expired refresh token', async () => {
    const user = await createUserInDb();
    const { agent, csrf } = await loginAs(user);
    await db.update(refreshTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(refreshTokens.userId, user.id));

    const res = await agent.post('/api/v1/auth/refresh').set('X-CSRF-Token', csrf);

    expect(res.status).toBe(401);
  });

  it('rejects a request with no refresh cookie', async () => {
    const res = await request(app).post('/api/v1/auth/refresh');

    expect(res.status).toBe(401);
  });
});

describe('POST /api/v1/auth/logout', () => {
  it('ends the session and revokes the refresh token on the server', async () => {
    const user = await createUserInDb();
    const { agent, csrf, response } = await loginAs(user);
    const refreshToken = readCookie(response, 'sf_refresh');

    const res = await agent.post('/api/v1/auth/logout').set('X-CSRF-Token', csrf);
    expect(res.status).toBe(200);
    expect((await agent.get('/api/v1/auth/me')).status).toBe(401);

    // Even someone who copied the cookie before logout cannot use it afterwards.
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`sf_refresh=${refreshToken}`, `sf_csrf=${csrf}`])
      .set('X-CSRF-Token', csrf);
    expect(replay.status).toBe(401);
  });

  it('succeeds even when nobody is logged in', async () => {
    const res = await request(app).post('/api/v1/auth/logout');

    expect(res.status).toBe(200);
  });
});

describe('CSRF protection', () => {
  it('blocks a state-changing request that carries a session cookie but no CSRF header', async () => {
    const user = await createUserInDb();
    const { agent } = await loginAs(user);

    const res = await agent.post('/api/v1/auth/logout');

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_TOKEN_INVALID');
    // The session must still be alive: the forged logout did nothing.
    expect((await agent.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('blocks a request whose CSRF header does not match the cookie', async () => {
    const user = await createUserInDb();
    const { agent } = await loginAs(user);

    const res = await agent.post('/api/v1/auth/logout').set('X-CSRF-Token', 'guessed-value');

    expect(res.status).toBe(403);
  });
});
