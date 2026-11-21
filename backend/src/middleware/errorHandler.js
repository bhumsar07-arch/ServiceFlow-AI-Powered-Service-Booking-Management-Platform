import { ZodError } from 'zod';
import { AppError } from '../utils/AppError.js';
import { env } from '../config/env.js';

/** Runs when no route matched the request. */
export function notFoundHandler(req, _res, next) {
  next(AppError.notFound(`Route ${req.method} ${req.originalUrl} does not exist`));
}

/**
 * The single place where errors become HTTP responses.
 * Express recognises an error handler by its four arguments.
 */
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  let statusCode = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong. Please try again later.';
  let details;

  if (err instanceof AppError) {
    ({ statusCode, code, message, details } = err);
  } else if (err instanceof ZodError) {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Request validation failed';
    details = err.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message }));
  } else if (err?.type === 'entity.parse.failed') {
    statusCode = 400;
    code = 'INVALID_JSON';
    message = 'Request body is not valid JSON';
  } else if (err?.type === 'entity.too.large') {
    statusCode = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request body is too large';
  }

  // Expected client errors are logged quietly; real bugs are logged with a stack trace.
  if (statusCode >= 500) {
    req.log?.error({ err }, 'Unhandled error');
  } else {
    req.log?.info({ code, statusCode }, message);
  }

  const body = { success: false, error: { code, message }, requestId: req.id };
  if (details) body.error.details = details;
  if (statusCode >= 500 && !env.isProduction) body.error.debug = err?.message;

  res.status(statusCode).json(body);
}
