/**
 * An error we raised on purpose (bad input, not found, forbidden...).
 *
 * The central error handler trusts the status and message of an AppError and
 * sends them to the client. Any other error is treated as a bug and the client
 * only sees a generic 500, so internal details never leak.
 */
export class AppError extends Error {
  constructor(statusCode, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }

  static badRequest(message = 'Bad request', details) {
    return new AppError(400, 'BAD_REQUEST', message, details);
  }

  static unauthorized(message = 'Authentication required') {
    return new AppError(401, 'UNAUTHORIZED', message);
  }

  static forbidden(message = 'You do not have permission to perform this action') {
    return new AppError(403, 'FORBIDDEN', message);
  }

  static notFound(message = 'Resource not found') {
    return new AppError(404, 'NOT_FOUND', message);
  }

  static conflict(message = 'Conflict', details) {
    return new AppError(409, 'CONFLICT', message, details);
  }
}
