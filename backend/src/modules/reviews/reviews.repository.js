import { and, avg, count, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { bookings, providerProfiles, reviewAnalyses, reviews, services, users } from '../../db/schema/index.js';

export async function lockProviderProfile(providerId, tx) {
  const [row] = await tx.select({ id: providerProfiles.id }).from(providerProfiles).where(eq(providerProfiles.id, providerId)).for('update');
  return row ?? null;
}

export async function insertReview(values, tx) {
  const [row] = await tx.insert(reviews).values(values).returning();
  return row;
}

/**
 * Recomputes a provider's rating from the reviews table. It runs inside the
 * review transaction, after the provider row has been locked, so two reviews
 * saved at the same moment cannot both read the old average and overwrite
 * each other's update.
 */
export async function refreshProviderRating(providerId, tx) {
  const [{ average, total }] = await tx
    .select({ average: avg(reviews.rating), total: count() })
    .from(reviews)
    .where(eq(reviews.providerId, providerId));
  await tx
    .update(providerProfiles)
    .set({ averageRating: Number(average ?? 0).toFixed(2), reviewCount: total })
    .where(eq(providerProfiles.id, providerId));
}

const reviewColumns = {
  id: reviews.id,
  bookingId: reviews.bookingId,
  providerId: reviews.providerId,
  rating: reviews.rating,
  comment: reviews.comment,
  createdAt: reviews.createdAt,
  customerName: users.name,
  serviceName: services.name,
  providerBusinessName: providerProfiles.businessName,
  sentiment: reviewAnalyses.sentiment,
  categories: reviewAnalyses.categories,
  aiSummary: reviewAnalyses.summary,
};

const reviewQuery = (executor) =>
  executor
    .select(reviewColumns)
    .from(reviews)
    .innerJoin(users, eq(users.id, reviews.customerId))
    .innerJoin(bookings, eq(bookings.id, reviews.bookingId))
    .innerJoin(services, eq(services.id, bookings.serviceId))
    .innerJoin(providerProfiles, eq(providerProfiles.id, reviews.providerId))
    .leftJoin(reviewAnalyses, eq(reviewAnalyses.reviewId, reviews.id));

export async function findReviewByBookingId(bookingId, executor = db) {
  const [row] = await reviewQuery(executor).where(eq(reviews.bookingId, bookingId)).limit(1);
  return row ?? null;
}

export async function findReviewForAnalysis(reviewId, executor = db) {
  const [row] = await executor
    .select({ id: reviews.id, rating: reviews.rating, comment: reviews.comment, analysisId: reviewAnalyses.id })
    .from(reviews)
    .leftJoin(reviewAnalyses, eq(reviewAnalyses.reviewId, reviews.id))
    .where(eq(reviews.id, reviewId))
    .limit(1);
  return row ?? null;
}

export async function listReviews({ providerId, sentiment, minRating, maxRating, limit, offset }, executor = db) {
  const conditions = [];
  if (providerId) conditions.push(eq(reviews.providerId, providerId));
  if (sentiment) conditions.push(eq(reviewAnalyses.sentiment, sentiment));
  if (minRating) conditions.push(sql`${reviews.rating} >= ${minRating}`);
  if (maxRating) conditions.push(sql`${reviews.rating} <= ${maxRating}`);
  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, [{ total }]] = await Promise.all([
    reviewQuery(executor).where(where).orderBy(desc(reviews.createdAt), desc(reviews.id)).limit(limit).offset(offset),
    executor
      .select({ total: count() })
      .from(reviews)
      .leftJoin(reviewAnalyses, eq(reviewAnalyses.reviewId, reviews.id))
      .where(where),
  ]);
  return { rows, total };
}

/** How many 1-star, 2-star ... 5-star reviews a provider has. */
export async function ratingDistribution(providerId, executor = db) {
  const rows = await executor
    .select({ rating: reviews.rating, total: count() })
    .from(reviews)
    .where(eq(reviews.providerId, providerId))
    .groupBy(reviews.rating);
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const row of rows) distribution[row.rating] = row.total;
  return distribution;
}

export async function upsertAnalysis(values, executor = db) {
  await executor
    .insert(reviewAnalyses)
    .values(values)
    .onConflictDoUpdate({
      target: reviewAnalyses.reviewId,
      set: { sentiment: values.sentiment, categories: values.categories, summary: values.summary, model: values.model },
    });
}

/** Sentiment and category totals for the admin insights page (optionally one provider). */
export async function reviewInsights(providerId, executor = db) {
  const scope = providerId ? sql`WHERE r.provider_id = ${providerId}` : sql``;
  const [sentimentRows, categoryRows, totals] = await Promise.all([
    executor.execute(sql`
      SELECT ra.sentiment, count(*)::int AS total
      FROM reviews r JOIN review_analyses ra ON ra.review_id = r.id ${scope}
      GROUP BY ra.sentiment`),
    executor.execute(sql`
      SELECT c.category, count(*)::int AS total
      FROM reviews r
      JOIN review_analyses ra ON ra.review_id = r.id
      CROSS JOIN LATERAL jsonb_array_elements_text(ra.categories) AS c(category)
      ${scope}
      GROUP BY c.category
      ORDER BY total DESC`),
    executor.execute(sql`
      SELECT count(*)::int AS reviews, count(ra.id)::int AS analyzed, coalesce(round(avg(r.rating), 2), 0)::float AS "averageRating"
      FROM reviews r LEFT JOIN review_analyses ra ON ra.review_id = r.id ${scope}`),
  ]);
  return { sentimentRows: sentimentRows.rows, categoryRows: categoryRows.rows, totals: totals.rows[0] };
}

/** The most recent written reviews of a provider, as input for an AI summary. */
export function recentCommentsForProvider(providerId, limit, executor = db) {
  return executor
    .select({ rating: reviews.rating, comment: reviews.comment })
    .from(reviews)
    .where(and(eq(reviews.providerId, providerId), sql`${reviews.comment} IS NOT NULL AND length(${reviews.comment}) > 0`))
    .orderBy(desc(reviews.createdAt))
    .limit(limit);
}
