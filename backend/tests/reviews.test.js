import request from 'supertest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { aiInteractions, providerProfiles, reviewAnalyses } from '../src/db/schema/index.js';
import { setAiTransport } from '../src/modules/ai/aiClient.js';
import { sanitizeAnalysis } from '../src/modules/reviews/reviews.analysis.js';
import {
  app,
  call,
  closeConnections,
  createBookingFixture,
  createSession,
  drainInlineJobs,
  resetDatabase,
} from './helpers/testUtils.js';

const COMPLETED = ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'];

/** A fake AI service. Records calls and answers like the real one would. */
function fakeAi(handler) {
  const calls = [];
  setAiTransport(async (path, body) => {
    calls.push({ path, body });
    return handler(path, body);
  });
  return calls;
}

const analysisReply = (data) => ({ status: 200, body: { success: true, data, meta: { model: 'fake-model', inputTokens: 10, outputTokens: 5 } } });

beforeEach(async () => {
  await resetDatabase();
  fakeAi(() => analysisReply({ sentiment: 'POSITIVE', categories: ['PRAISE_PUNCTUALITY'], summary: 'On time.' }));
});
afterAll(async () => {
  setAiTransport();
  await closeConnections();
});

const postReview = (session, body) => call(session, 'post', '/api/v1/reviews', body);

describe('POST /reviews', () => {
  test('customer reviews a completed booking; provider rating is updated', async () => {
    const { customer, provider, booking } = await createBookingFixture({ statuses: COMPLETED });
    const res = await postReview(customer, { bookingId: booking.id, rating: 4, comment: 'Arrived on time, good work.' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ rating: 4, comment: 'Arrived on time, good work.' });

    const [profile] = await db.select().from(providerProfiles).where(eq(providerProfiles.id, provider.profile.id));
    expect(profile.reviewCount).toBe(1);
    expect(Number(profile.averageRating)).toBe(4);
  });

  test('the AI analysis job stores a sanitised result', async () => {
    const calls = fakeAi(() =>
      analysisReply({ sentiment: 'POSITIVE', categories: ['PRAISE_PUNCTUALITY', 'MADE_UP_CATEGORY'], summary: 'Punctual.' }),
    );
    const { customer, booking } = await createBookingFixture({ statuses: COMPLETED });
    const res = await postReview(customer, { bookingId: booking.id, rating: 5, comment: 'Very punctual!' });
    await drainInlineJobs();

    expect(calls[0].path).toBe('/internal/v1/reviews/analyze');
    expect(calls[0].body).toMatchObject({ rating: 5, comment: 'Very punctual!' });
    const [analysis] = await db.select().from(reviewAnalyses).where(eq(reviewAnalyses.reviewId, res.body.data.id));
    expect(analysis).toMatchObject({ sentiment: 'POSITIVE', categories: ['PRAISE_PUNCTUALITY'], model: 'fake-model' });

    const [usage] = await db.select().from(aiInteractions);
    expect(usage).toMatchObject({ feature: 'review-analysis', status: 'SUCCESS', inputTokens: 10 });

    // Booking details now include the review and its analysis.
    const detail = await call(customer, 'get', `/api/v1/bookings/${booking.id}`);
    expect(detail.body.data.review.analysis.sentiment).toBe('POSITIVE');
  });

  test('a second review of the same booking is refused (409)', async () => {
    const { customer, booking } = await createBookingFixture({ statuses: COMPLETED });
    await postReview(customer, { bookingId: booking.id, rating: 5 });
    const again = await postReview(customer, { bookingId: booking.id, rating: 1 });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_REVIEWED');
  });

  test('two reviews at the same moment keep the average correct', async () => {
    const first = await createBookingFixture({ statuses: COMPLETED });
    // Second completed booking with the SAME provider.
    const customer2 = await createSession('CUSTOMER');
    const { availabilitySlots } = await import('../src/db/schema/index.js');
    const [slot] = await db
      .insert(availabilitySlots)
      .values({ providerId: first.provider.profile.id, startTime: new Date(Date.now() + 72 * 3600e3), endTime: new Date(Date.now() + 73 * 3600e3) })
      .returning();
    const booked = await call(customer2, 'post', '/api/v1/bookings', { slotId: slot.id, serviceId: first.service.id });
    for (const status of COMPLETED) {
      await call(first.provider, 'patch', `/api/v1/bookings/${booked.body.data.id}/status`, { status });
    }

    await Promise.all([
      postReview(first.customer, { bookingId: first.booking.id, rating: 5 }),
      postReview(customer2, { bookingId: booked.body.data.id, rating: 2 }),
    ]);
    const [profile] = await db.select().from(providerProfiles).where(eq(providerProfiles.id, first.provider.profile.id));
    expect(profile.reviewCount).toBe(2);
    expect(Number(profile.averageRating)).toBe(3.5);
  });

  test('cannot review a booking that is not completed', async () => {
    const { customer, booking } = await createBookingFixture({ statuses: ['CONFIRMED'] });
    const res = await postReview(customer, { bookingId: booking.id, rating: 5 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BOOKING_NOT_COMPLETED');
  });

  test("cannot review someone else's booking (404)", async () => {
    const { booking } = await createBookingFixture({ statuses: COMPLETED });
    const stranger = await createSession('CUSTOMER');
    expect((await postReview(stranger, { bookingId: booking.id, rating: 5 })).status).toBe(404);
  });

  test('providers cannot post reviews; rating must be 1-5', async () => {
    const { provider, customer, booking } = await createBookingFixture({ statuses: COMPLETED });
    expect((await postReview(provider, { bookingId: booking.id, rating: 5 })).status).toBe(403);
    expect((await postReview(customer, { bookingId: booking.id, rating: 6 })).status).toBe(400);
  });

  test('when the AI provider is not configured, the review is still saved', async () => {
    fakeAi(() => ({ status: 503, body: { detail: { code: 'LLM_NOT_CONFIGURED' } } }));
    const { customer, booking } = await createBookingFixture({ statuses: COMPLETED });
    const res = await postReview(customer, { bookingId: booking.id, rating: 3, comment: 'Okay job.' });
    await drainInlineJobs();
    expect(res.status).toBe(201);
    expect(await db.select().from(reviewAnalyses)).toHaveLength(0);
  });
});

describe('reading reviews', () => {
  test('public provider reviews include a star distribution and no emails', async () => {
    const { customer, provider, booking } = await createBookingFixture({ statuses: COMPLETED });
    await postReview(customer, { bookingId: booking.id, rating: 5, comment: 'Great' });
    const res = await request(app).get(`/api/v1/providers/${provider.profile.id}/reviews`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta.distribution).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 });
    expect(JSON.stringify(res.body)).not.toContain('@example.com');
  });

  test('admin sees insights; customers cannot', async () => {
    const { customer, booking } = await createBookingFixture({ statuses: COMPLETED });
    await postReview(customer, { bookingId: booking.id, rating: 5, comment: 'Always on time' });
    await drainInlineJobs();
    const admin = await createSession('ADMIN');
    const res = await call(admin, 'get', '/api/v1/admin/reviews/insights');
    expect(res.status).toBe(200);
    expect(res.body.data.sentiment.POSITIVE).toBe(1);
    expect(res.body.data.categories).toEqual([{ category: 'PRAISE_PUNCTUALITY', total: 1 }]);
    expect((await call(customer, 'get', '/api/v1/admin/reviews/insights')).status).toBe(403);
  });

  test('provider can request an AI summary of their reviews', async () => {
    const calls = fakeAi((path) =>
      path.endsWith('/summarize')
        ? analysisReply({ summary: 'Customers like the punctuality.', strengths: ['Punctual'], improvements: [] })
        : analysisReply({ sentiment: 'POSITIVE', categories: [], summary: null }),
    );
    const { customer, provider, booking } = await createBookingFixture({ statuses: COMPLETED });
    await postReview(customer, { bookingId: booking.id, rating: 5, comment: 'On time' });
    const res = await call(provider, 'post', '/api/v1/reviews/mine/summary');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ summary: 'Customers like the punctuality.', reviewCount: 1 });
    expect(calls.find((c) => c.path.endsWith('/summarize')).body.reviews).toEqual([{ rating: 5, comment: 'On time' }]);
  });
});

describe('sanitizeAnalysis', () => {
  test('replaces invalid values instead of trusting the model', () => {
    expect(sanitizeAnalysis({ sentiment: 'ECSTATIC', categories: 'x', summary: 42 })).toEqual({
      sentiment: 'NEUTRAL',
      categories: [],
      summary: null,
    });
  });
});
