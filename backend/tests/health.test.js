import request from 'supertest';
import { createApp } from '../src/app.js';
import { closeDatabase } from '../src/db/client.js';
import { closeRedis } from '../src/config/redis.js';

const app = createApp();

afterAll(async () => {
  await Promise.allSettled([closeDatabase(), closeRedis()]);
});

describe('GET /api/v1/health', () => {
  it('reports that the process is alive', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.service).toBe('serviceflow-backend');
  });

  it('sets a request id and security headers', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('GET /api/v1/health/ready', () => {
  it('reports the state of every dependency without leaking error details', async () => {
    const res = await request(app).get('/api/v1/health/ready');
    const { status, checks } = res.body.data;

    // The result depends on what is running locally, so assert the contract, not a fixed value.
    expect(['ok', 'degraded', 'down']).toContain(status);
    expect(res.status).toBe(status === 'down' ? 503 : 200);
    for (const name of ['database', 'redis', 'aiService']) {
      expect(['up', 'down']).toContain(checks[name].status);
      expect(Object.keys(checks[name]).sort()).toEqual(['latencyMs', 'status']);
    }
  });
});

describe('error handling', () => {
  it('returns a consistent 404 body for unknown routes', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.requestId).toBeDefined();
  });

  it('rejects malformed JSON with 400 instead of crashing', async () => {
    const res = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"broken": ');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});
