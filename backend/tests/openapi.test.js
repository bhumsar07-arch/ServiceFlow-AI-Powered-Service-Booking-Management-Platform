import request from 'supertest';
import { DOCUMENTED_ROUTES } from '../src/docs/openapi.js';
import { app, closeConnections } from './helpers/testUtils.js';

afterAll(closeConnections);

const ZERO_ID = '00000000-0000-4000-8000-000000000000';

describe('OpenAPI documentation', () => {
  test('serves the spec and Swagger UI', async () => {
    const spec = await request(app).get('/api/docs.json');
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toBe('3.1.0');
    const ui = await request(app).get('/api/docs/');
    expect(ui.status).toBe(200);
    expect(ui.text).toContain('swagger-ui');
  });

  // Guards against the docs drifting from the code: every documented route
  // must exist (any answer except the generic "route not found").
  test.each(DOCUMENTED_ROUTES.map((r) => [r.method.toUpperCase(), r.path]))('%s %s exists', async (method, path) => {
    const url = `/api/v1${path.replace('{id}', ZERO_ID)}`;
    const res = await request(app)[method.toLowerCase()](url).set('X-CSRF-Token', 'x').send({});
    const routeMissing = res.status === 404 && /^Route .* does not exist$/.test(res.body?.error?.message ?? '');
    expect(routeMissing).toBe(false);
  });
});
