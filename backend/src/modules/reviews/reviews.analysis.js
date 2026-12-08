import { UnrecoverableError } from 'bullmq';
import { REVIEW_CATEGORIES, REVIEW_SENTIMENTS } from '../../db/schema/index.js';
import { callAi } from '../ai/aiClient.js';
import * as repo from './reviews.repository.js';

/**
 * Background job: classify one review with the AI service and store the result.
 *
 * Runs in the worker, never in the request that saved the review: the
 * customer should not wait several seconds for an LLM, and an LLM outage must
 * not stop reviews from being saved.
 *
 * The AI's answer is treated as untrusted input. The sentiment must be one of
 * three values and categories are filtered to a fixed list before anything is
 * written to the database.
 */
export async function analyzeReviewJob({ data }) {
  const review = await repo.findReviewForAnalysis(data.reviewId);
  if (!review) return { skipped: 'review not found' };
  if (review.analysisId && !data.force) return { skipped: 'already analyzed' }; // idempotent on retry
  if (!review.comment?.trim()) return { skipped: 'no written comment' };

  let result;
  try {
    result = await callAi('review-analysis', '/internal/v1/reviews/analyze', {
      rating: review.rating,
      comment: review.comment,
      allowedCategories: REVIEW_CATEGORIES,
    });
  } catch (err) {
    // Retrying cannot fix a missing API key; fail once and say why.
    if (err.code === 'AI_NOT_CONFIGURED') throw new UnrecoverableError('AI provider is not configured');
    throw err; // timeouts and outages: BullMQ retries with exponential backoff
  }

  const analysis = sanitizeAnalysis(result.data);
  await repo.upsertAnalysis({ reviewId: review.id, ...analysis, model: result.meta.model ?? null });
  return { sentiment: analysis.sentiment, categories: analysis.categories.length };
}

export function sanitizeAnalysis(raw) {
  const sentiment = REVIEW_SENTIMENTS.includes(raw?.sentiment) ? raw.sentiment : 'NEUTRAL';
  const categories = Array.isArray(raw?.categories) ? [...new Set(raw.categories.filter((c) => REVIEW_CATEGORIES.includes(c)))] : [];
  const summary = typeof raw?.summary === 'string' ? raw.summary.trim().slice(0, 500) : null;
  return { sentiment, categories, summary: summary || null };
}
