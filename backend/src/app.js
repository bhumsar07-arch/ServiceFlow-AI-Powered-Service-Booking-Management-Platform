import { randomUUID } from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';

import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { buildOpenApiSpec } from './docs/openapi.js';
import { csrfProtection } from './middleware/csrf.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { apiLimiter } from './middleware/rateLimiters.js';
import adminRoutes from './modules/admin/admin.routes.js';
import aiRoutes from './modules/ai/ai.routes.js';
import { providerAnalyticsRoutes } from './modules/analytics/analytics.routes.js';
import { complaintRoutes } from './modules/complaints/complaints.routes.js';
import notificationRoutes from './modules/notifications/notifications.routes.js';
import { providerReviewRoutes, reviewRoutes } from './modules/reviews/reviews.routes.js';
import userRoutes from './modules/users/users.routes.js';
import authRoutes from './modules/auth/auth.routes.js';
import bookingRoutes from './modules/bookings/bookings.routes.js';
import { categoryRoutes, serviceRoutes } from './modules/catalog/catalog.routes.js';
import healthRoutes from './modules/health/health.routes.js';
import { availabilityRoutes, providerRoutes, providerServiceRoutes } from './modules/providers/providers.routes.js';

/**
 * Builds the Express app without starting a server.
 *
 * Keeping "build the app" separate from "listen on a port" (server.js) lets
 * tests import the app and send requests to it directly with Supertest.
 *
 * A request passes through the middleware below in order, top to bottom,
 * then reaches a route, and any error falls through to errorHandler.
 */
export function createApp() {
  const app = express();

  // Behind a hosting platform's proxy, trust one hop so req.ip is the real client
  // (needed for correct rate limiting and secure cookies).
  if (env.isProduction) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // 1. Request ID + request logging. The ID is returned in a header and in
  //    error bodies so a user-reported problem can be found in the logs.
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url.startsWith('/api/v1/health') },
    }),
  );

  // 2. Security headers (no MIME sniffing, clickjacking protection, HSTS, ...).
  app.use(helmet());

  // 3. CORS: only our own frontend may call this API from a browser.
  //    `credentials: true` is required for the browser to send auth cookies.
  app.use(
    cors({
      origin: env.corsOrigins,
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'Idempotency-Key'],
      exposedHeaders: ['Idempotent-Replayed', 'X-Request-Id'],
    }),
  );

  // 4. Body and cookie parsing. The size limit stops oversized payloads early.
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // 5. Baseline rate limit for the whole API. Login and registration have a
  //    stricter limit of their own (see middleware/rateLimiters.js).
  app.use('/api', apiLimiter);

  // 6. CSRF check for state-changing requests that carry a session cookie.
  app.use('/api', csrfProtection);

  // 7. Interactive API documentation (Swagger UI) and the raw OpenAPI JSON.
  const openApiSpec = buildOpenApiSpec();
  app.get('/api/docs.json', (_req, res) => res.json(openApiSpec));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, { customSiteTitle: 'ServiceFlow API' }));

  // 8. Routes. Everything is versioned under /api/v1.
  const v1 = express.Router();
  v1.use('/health', healthRoutes);
  v1.use('/auth', authRoutes);
  v1.use('/categories', categoryRoutes);
  v1.use('/services', serviceRoutes);
  v1.use('/providers', providerAnalyticsRoutes, providerReviewRoutes, providerRoutes);
  v1.use('/provider-services', providerServiceRoutes);
  v1.use('/availability', availabilityRoutes);
  v1.use('/bookings', bookingRoutes);
  v1.use('/reviews', reviewRoutes);
  v1.use('/complaints', complaintRoutes);
  v1.use('/notifications', notificationRoutes);
  v1.use('/users', userRoutes);
  v1.use('/ai', aiRoutes);
  v1.use('/admin', adminRoutes);
  app.use('/api/v1', v1);

  // 9. Fallbacks: unknown route, then the single error handler.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
