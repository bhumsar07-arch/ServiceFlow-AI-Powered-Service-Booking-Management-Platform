import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

const passThrough = (_req, _res, next) => next();

function limiter({ windowMs, limit, message, ...rest }) {
  // Tests fire many requests from one address and must not be throttled.
  if (env.isTest) return passThrough;
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { success: false, error: { code: 'RATE_LIMITED', message } },
    ...rest,
  });
}

/** Baseline for the whole API. */
export const apiLimiter = limiter({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  message: 'Too many requests. Please slow down.',
  skip: (req) => req.path.startsWith('/v1/health'),
});

/**
 * Strict limit for login and registration, which are the targets of password
 * guessing. Successful requests are not counted, so a real user who logs in
 * correctly is never locked out by this.
 */
export const authLimiter = limiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message: 'Too many attempts. Please try again in a few minutes.',
});

/**
 * AI endpoints cost real money per call (LLM tokens), so each LOGGED-IN USER
 * gets a small budget. Keyed by user id, not IP, so it must be placed after
 * `authenticate`.
 */
export const aiLimiter = limiter({
  windowMs: 60 * 60 * 1000,
  limit: 40,
  keyGenerator: (req) => `ai:${req.user.id}`,
  message: 'You have used the AI assistant a lot in the last hour. Please try again later.',
});
