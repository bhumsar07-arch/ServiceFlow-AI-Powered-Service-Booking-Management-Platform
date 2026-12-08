import { db } from '../src/db/client.js';
import { aiInteractions, bookings } from '../src/db/schema/index.js';
import { setAiTransport } from '../src/modules/ai/aiClient.js';
import { call, closeConnections, createBookableSlot, createBookingFixture, createSession, resetDatabase } from './helpers/testUtils.js';

const ok = (data) => ({ status: 200, body: { success: true, data, meta: { model: 'fake', inputTokens: 1, outputTokens: 1 } } });

function fakeAi(routes) {
  const calls = [];
  setAiTransport(async (path, body) => {
    calls.push({ path, body });
    const handler = Object.entries(routes).find(([suffix]) => path.endsWith(suffix))?.[1];
    if (!handler) return { status: 500, body: null };
    return handler(body);
  });
  return calls;
}

beforeEach(resetDatabase);
afterAll(async () => {
  setAiTransport();
  await closeConnections();
});

describe('POST /ai/parse-request', () => {
  test('keeps a service id only if it is in our catalogue', async () => {
    const { service } = await createBookableSlot();
    const customer = await createSession('CUSTOMER');
    const calls = fakeAi({ '/service-requests/parse': (body) => ok({ serviceId: body.services[0].id, urgency: 'HIGH', followUpQuestions: [] }) });

    const res = await call(customer, 'post', '/api/v1/ai/parse-request', { text: 'My kitchen tap is leaking, need someone tomorrow' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ serviceId: service.id, serviceName: service.name, urgency: 'HIGH' });
    expect(calls[0].body.now).toBeDefined(); // the current date is supplied, not guessed by the model

    fakeAi({ '/service-requests/parse': () => ok({ serviceId: '00000000-0000-4000-8000-000000000000', followUpQuestions: [] }) });
    const invented = await call(customer, 'post', '/api/v1/ai/parse-request', { text: 'something unusual please' });
    expect(invented.body.data.serviceId).toBeNull();
  });

  test('a missing API key gives a clear 503', async () => {
    const customer = await createSession('CUSTOMER');
    fakeAi({ '/service-requests/parse': () => ({ status: 503, body: { detail: { code: 'LLM_NOT_CONFIGURED' } } }) });
    const res = await call(customer, 'post', '/api/v1/ai/parse-request', { text: 'need a plumber now' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_NOT_CONFIGURED');
    const [usage] = await db.select().from(aiInteractions);
    expect(usage.status).toBe('ERROR');
  });

  test('an unreachable AI service gives 503 AI_UNAVAILABLE', async () => {
    const customer = await createSession('CUSTOMER');
    setAiTransport(async () => {
      throw new Error('connect ECONNREFUSED');
    });
    const res = await call(customer, 'post', '/api/v1/ai/parse-request', { text: 'need a plumber now' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_UNAVAILABLE');
  });

  test('only customers may use it', async () => {
    const provider = await createSession('PROVIDER');
    expect((await call(provider, 'post', '/api/v1/ai/parse-request', { text: 'need a plumber now' })).status).toBe(403);
  });
});

describe('POST /ai/assistant/chat', () => {
  test('searches real data and drops hallucinated providers; never creates a booking', async () => {
    const { provider, service, slot } = await createBookableSlot({ startsInHours: 30 });
    const customer = await createSession('CUSTOMER');
    const calls = fakeAi({
      '/assistant/plan': (body) =>
        ok({ action: 'search', reply: 'Looking now.', search: { serviceId: body.services[0].id, city: 'Pune' } }),
      '/assistant/recommend': (body) =>
        ok({
          reply: 'Here is a good option.',
          recommendations: [
            { providerId: body.options[0].providerId, slotId: body.options[0].slots[0].slotId, reason: 'Top rated' },
            { providerId: '11111111-1111-4111-8111-111111111111', slotId: 'fake', reason: 'Invented' },
          ],
        }),
    });

    const res = await call(customer, 'post', '/api/v1/ai/assistant/chat', { message: 'I need this service in Pune this week' });
    expect(res.status).toBe(200);
    expect(res.body.data.reply).toBe('Here is a good option.');
    expect(res.body.data.recommendations).toHaveLength(1);
    expect(res.body.data.recommendations[0]).toMatchObject({
      providerId: provider.profile.id,
      serviceId: service.id,
      suggestedSlot: { slotId: slot.id },
    });
    // The recommender only ever saw real options from our database.
    expect(calls[1].body.options.map((o) => o.providerId)).toEqual([provider.profile.id]);
    expect(await db.select().from(bookings)).toHaveLength(0);

    // The conversation is stored and can be continued only by its owner.
    const conversationId = res.body.data.conversationId;
    const history = await call(customer, 'get', `/api/v1/ai/conversations/${conversationId}`);
    expect(history.body.data.messages.map((m) => m.role)).toEqual(['USER', 'ASSISTANT']);
    const other = await createSession('CUSTOMER');
    expect((await call(other, 'get', `/api/v1/ai/conversations/${conversationId}`)).status).toBe(404);
    expect((await call(other, 'post', '/api/v1/ai/assistant/chat', { conversationId, message: 'hi' })).status).toBe(404);
  });

  test('a clarifying question is passed through without searching', async () => {
    const customer = await createSession('CUSTOMER');
    const calls = fakeAi({ '/assistant/plan': () => ok({ action: 'clarify', reply: 'Which city are you in?' }) });
    const res = await call(customer, 'post', '/api/v1/ai/assistant/chat', { message: 'I need help' });
    expect(res.body.data).toMatchObject({ reply: 'Which city are you in?', recommendations: [] });
    expect(calls).toHaveLength(1);
  });
});

describe('POST /ai/work-orders/:id/summary', () => {
  test('only the provider of the booking (or an admin) can get it', async () => {
    const { provider, customer, booking } = await createBookingFixture();
    fakeAi({ '/work-orders/summarize': () => ok({ title: 'Fix tap', summary: 'Leaking tap', likelyTasks: [], safetyNotes: [] }) });

    const res = await call(provider, 'post', `/api/v1/ai/work-orders/${booking.id}/summary`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ title: 'Fix tap', bookingId: booking.id });

    const otherProvider = await createSession('PROVIDER');
    expect((await call(otherProvider, 'post', `/api/v1/ai/work-orders/${booking.id}/summary`)).status).toBe(404);
    expect((await call(customer, 'post', `/api/v1/ai/work-orders/${booking.id}/summary`)).status).toBe(403);
  });
});
