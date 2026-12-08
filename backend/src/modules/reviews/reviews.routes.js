import { Router } from 'express';
import { z } from 'zod';
import { REVIEW_SENTIMENTS } from '../../db/schema/index.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { aiLimiter } from '../../middleware/rateLimiters.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { paginationQuery } from '../../utils/pagination.js';
import { idParam, optionalText } from '../../utils/validators.js';
import * as reviews from './reviews.service.js';

const createReviewSchema = z.object({
  bookingId: z.uuid(),
  rating: z.number().int().min(1).max(5),
  comment: optionalText(2000),
});

const listQuery = z.object(paginationQuery);

// ---------- /reviews ----------
export const reviewRoutes = Router();

reviewRoutes.post('/', authenticate, authorize('CUSTOMER'), validate({ body: createReviewSchema }), async (req, res) => {
  sendSuccess(res, await reviews.createReview(req.user, req.validated.body), { status: 201 });
});

/** The logged-in provider's own reviews, including AI analysis. */
reviewRoutes.get('/mine', authenticate, authorize('PROVIDER'), validate({ query: listQuery }), async (req, res) => {
  const { reviews: rows, meta } = await reviews.listOwnProviderReviews(req.user, req.validated.query);
  sendSuccess(res, rows, { meta });
});

reviewRoutes.get('/mine/insights', authenticate, authorize('PROVIDER'), async (req, res) => {
  sendSuccess(res, await reviews.getOwnInsights(req.user));
});

reviewRoutes.post('/mine/summary', authenticate, authorize('PROVIDER'), aiLimiter, async (req, res) => {
  sendSuccess(res, await reviews.summarizeOwnReviews(req.user));
});

// ---------- /providers/:id/reviews (public) ----------
export const providerReviewRoutes = Router();
providerReviewRoutes.get('/:id/reviews', validate({ params: idParam, query: listQuery }), async (req, res) => {
  const { reviews: rows, meta } = await reviews.listProviderReviews(req.validated.params.id, req.validated.query);
  sendSuccess(res, rows, { meta });
});

// ---------- /admin/reviews (admin router enforces ADMIN) ----------
export const adminReviewRoutes = Router();

const adminListQuery = z.object({
  ...paginationQuery,
  providerId: z.uuid().optional(),
  sentiment: z.enum(REVIEW_SENTIMENTS).optional(),
  minRating: z.coerce.number().int().min(1).max(5).optional(),
  maxRating: z.coerce.number().int().min(1).max(5).optional(),
});

adminReviewRoutes.get('/reviews', validate({ query: adminListQuery }), async (req, res) => {
  const { reviews: rows, meta } = await reviews.listReviewsForAdmin(req.validated.query);
  sendSuccess(res, rows, { meta });
});

adminReviewRoutes.get('/reviews/insights', validate({ query: z.object({ providerId: z.uuid().optional() }) }), async (req, res) => {
  sendSuccess(res, await reviews.getInsights(req.validated.query.providerId));
});

adminReviewRoutes.post('/reviews/:id/reanalyze', validate({ params: idParam }), async (req, res) => {
  sendSuccess(res, await reviews.requeueAnalysis(req.validated.params.id), { status: 202 });
});

adminReviewRoutes.post('/providers/:id/review-summary', aiLimiter, validate({ params: idParam }), async (req, res) => {
  sendSuccess(res, await reviews.summarizeProviderReviews(req.user, req.validated.params.id));
});
