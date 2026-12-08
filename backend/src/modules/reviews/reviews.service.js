import { db } from '../../db/client.js';
import { AppError } from '../../utils/AppError.js';
import { isUniqueViolation } from '../../utils/dbErrors.js';
import { buildMeta, toOffset } from '../../utils/pagination.js';
import { enqueue } from '../../queues/producer.js';
import { callAi } from '../ai/aiClient.js';
import { lockBooking } from '../bookings/bookings.repository.js';
import { findProfileById, findPublicProviderById } from '../providers/providers.repository.js';
import { requireOwnProfile } from '../providers/providers.service.js';
import * as repo from './reviews.repository.js';

const REVIEW_UNIQUE = 'reviews_booking_id_unique';

export function toReview(row, { includeCustomer = true } = {}) {
  return {
    id: row.id,
    bookingId: row.bookingId,
    rating: row.rating,
    comment: row.comment,
    createdAt: row.createdAt,
    service: { name: row.serviceName },
    provider: { id: row.providerId, businessName: row.providerBusinessName },
    ...(includeCustomer && { customer: { name: row.customerName } }),
    analysis: row.sentiment ? { sentiment: row.sentiment, categories: row.categories ?? [], summary: row.aiSummary } : null,
  };
}

/**
 * A customer reviews one of THEIR bookings, only after it is COMPLETED,
 * only once. The rating aggregate on the provider is updated in the same
 * transaction, so it can never disagree with the reviews table.
 */
export async function createReview(customer, { bookingId, rating, comment }) {
  let review;
  try {
    review = await db.transaction(async (tx) => {
      const booking = await lockBooking(bookingId, tx);
      if (!booking || booking.customerId !== customer.id) throw AppError.notFound('Booking not found');
      if (booking.status !== 'COMPLETED') {
        throw new AppError(409, 'BOOKING_NOT_COMPLETED', 'You can review a booking only after the service is completed.');
      }
      await repo.lockProviderProfile(booking.providerId, tx);
      const row = await repo.insertReview(
        { bookingId, customerId: customer.id, providerId: booking.providerId, rating, comment: comment ?? null },
        tx,
      );
      await repo.refreshProviderRating(booking.providerId, tx);
      return row;
    });
  } catch (err) {
    if (isUniqueViolation(err, REVIEW_UNIQUE)) {
      throw new AppError(409, 'ALREADY_REVIEWED', 'You have already reviewed this booking.');
    }
    throw err;
  }

  // After commit: background AI analysis + tell the provider.
  await enqueue('review-analysis', { reviewId: review.id }, { jobId: `review-${review.id}` });
  const provider = await findProfileById(review.providerId);
  if (provider) {
    await enqueue(
      'notify',
      {
        userId: provider.userId,
        type: 'REVIEW_RECEIVED',
        title: 'New review',
        message: `You received a ${rating}-star review.`,
        data: { bookingId, reviewId: review.id },
        dedupeKey: `review:${review.id}`,
      },
      { jobId: `notify-review-${review.id}` },
    );
  }

  return toReview(await repo.findReviewByBookingId(bookingId));
}

/** Public: approved providers' reviews with a star distribution. Customer names are shown, emails never. */
export async function listProviderReviews(providerId, query) {
  const provider = await findPublicProviderById(providerId);
  if (!provider) throw AppError.notFound('Provider not found');
  const [{ rows, total }, distribution] = await Promise.all([
    repo.listReviews({ providerId, limit: query.limit, offset: toOffset(query) }),
    repo.ratingDistribution(providerId),
  ]);
  return {
    reviews: rows.map((row) => toReview(row)),
    meta: { ...buildMeta(query, total), distribution, averageRating: Number(provider.averageRating), reviewCount: provider.reviewCount },
  };
}

export async function listOwnProviderReviews(user, query) {
  const profile = await requireOwnProfile(user);
  const { rows, total } = await repo.listReviews({ providerId: profile.id, limit: query.limit, offset: toOffset(query) });
  return { reviews: rows.map((row) => toReview(row)), meta: buildMeta(query, total) };
}

export async function listReviewsForAdmin(query) {
  const { rows, total } = await repo.listReviews({ ...query, offset: toOffset(query) });
  return { reviews: rows.map((row) => toReview(row)), meta: buildMeta(query, total) };
}

export async function getInsights(providerId) {
  const { sentimentRows, categoryRows, totals } = await repo.reviewInsights(providerId);
  const sentiment = { POSITIVE: 0, NEUTRAL: 0, NEGATIVE: 0 };
  for (const row of sentimentRows) sentiment[row.sentiment] = row.total;
  return {
    totals,
    sentiment,
    categories: categoryRows.map((row) => ({ category: row.category, total: row.total })),
  };
}

export async function getOwnInsights(user) {
  const profile = await requireOwnProfile(user);
  return getInsights(profile.id);
}

const SUMMARY_SAMPLE = 30;

/**
 * AI summary of a provider's recent reviews ("customers praise punctuality but
 * mention pricing"). Generated on demand, not stored. No RAG: the recent
 * reviews are simply passed in the prompt.
 */
export async function summarizeProviderReviews(user, providerId) {
  const comments = await repo.recentCommentsForProvider(providerId, SUMMARY_SAMPLE);
  if (comments.length === 0) {
    return { summary: null, strengths: [], improvements: [], reviewCount: 0, note: 'No written reviews to summarise yet.' };
  }
  const { data, meta } = await callAi(
    'review-summary',
    '/internal/v1/reviews/summarize',
    { reviews: comments.map((c) => ({ rating: c.rating, comment: c.comment.slice(0, 1000) })) },
    { userId: user.id },
  );
  return { ...data, reviewCount: comments.length, meta };
}

export async function summarizeOwnReviews(user) {
  const profile = await requireOwnProfile(user);
  return summarizeProviderReviews(user, profile.id);
}

/** For booking details: the review of this booking, if any. */
export async function findReviewForBooking(bookingId) {
  const row = await repo.findReviewByBookingId(bookingId);
  return row ? toReview(row) : null;
}

/** Admin: re-run AI analysis, for example after configuring an API key. */
export async function requeueAnalysis(reviewId) {
  const review = await repo.findReviewForAnalysis(reviewId);
  if (!review) throw AppError.notFound('Review not found');
  const result = await enqueue('review-analysis', { reviewId, force: true }, { jobId: `review-${reviewId}-retry-${Date.now()}` });
  return { queued: result.mode !== 'failed', mode: result.mode };
}
