/**
 * Every successful response has the same envelope:
 *   { success: true, data: ..., meta?: { page, limit, total } }
 * Every failure (see middleware/errorHandler.js) looks like:
 *   { success: false, error: { code, message, details? }, requestId }
 *
 * A consistent shape means the frontend needs one response handler, not one per endpoint.
 */
export function sendSuccess(res, data, { status = 200, meta } = {}) {
  const body = { success: true, data };
  if (meta) body.meta = meta;
  return res.status(status).json(body);
}
