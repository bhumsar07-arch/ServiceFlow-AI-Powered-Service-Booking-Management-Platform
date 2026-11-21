import { Router } from 'express';
import { sendSuccess } from '../../utils/apiResponse.js';
import { checkReadiness } from './health.service.js';

const router = Router();

/**
 * Liveness: "is the Node process running?" It touches no dependency, so it is
 * cheap and safe for a hosting platform to call every few seconds.
 */
router.get('/', (_req, res) => {
  sendSuccess(res, {
    status: 'ok',
    service: 'serviceflow-backend',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

/**
 * Readiness: "can this instance actually serve requests?" It checks PostgreSQL,
 * Redis and the AI service. Returns 503 only when a critical dependency is down.
 */
router.get('/ready', async (_req, res) => {
  const result = await checkReadiness();
  const httpStatus = result.status === 'down' ? 503 : 200;
  res.status(httpStatus).json({
    success: result.status !== 'down',
    data: { ...result, timestamp: new Date().toISOString() },
  });
});

export default router;
