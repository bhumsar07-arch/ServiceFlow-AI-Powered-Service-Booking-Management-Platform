import { Router } from 'express';
import { authenticate, authorize } from '../../middleware/auth.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { getQueueOverview } from '../../queues/producer.js';
import { adminStats, providerAnalytics } from './analytics.service.js';

/** GET /providers/profile/analytics - the logged-in provider's dashboard numbers. */
export const providerAnalyticsRoutes = Router();
providerAnalyticsRoutes.get('/profile/analytics', authenticate, authorize('PROVIDER'), async (req, res) => {
  sendSuccess(res, await providerAnalytics(req.user));
});

/** Mounted inside the admin router, which already requires ADMIN. */
export const adminAnalyticsRoutes = Router();
adminAnalyticsRoutes.get('/stats', async (req, res) => {
  sendSuccess(res, await adminStats());
});
adminAnalyticsRoutes.get('/jobs', async (req, res) => {
  sendSuccess(res, await getQueueOverview());
});
