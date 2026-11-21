import { AppError } from '../utils/AppError.js';
import { ACCESS_COOKIE } from '../utils/cookies.js';
import { verifyAccessToken } from '../utils/tokens.js';
import { findUserById } from '../modules/users/users.repository.js';

/**
 * AUTHENTICATION: "who are you?"
 *
 * Verifies the access token from the cookie and loads the user. The user row
 * is read from the database on every request (one primary-key lookup) rather
 * than trusting the token alone, so that suspending an account or changing a
 * role takes effect immediately instead of after the token expires.
 */
export async function authenticate(req, _res, next) {
  const payload = verifyAccessToken(req.cookies?.[ACCESS_COOKIE]);
  if (!payload) throw AppError.unauthorized('Your session is missing or has expired. Please log in.');

  const user = await findUserById(payload.sub);
  if (!user) throw AppError.unauthorized('Your session is no longer valid. Please log in again.');
  if (user.status !== 'ACTIVE') throw AppError.forbidden('This account has been suspended.');

  req.user = { id: user.id, role: user.role, email: user.email, name: user.name };
  next();
}

/**
 * AUTHORIZATION by role: "are you allowed to use this endpoint?"
 * Must run after `authenticate`.
 *
 *   router.get('/users', authenticate, authorize('ADMIN'), controller.list)
 *
 * Roles answer "can this KIND of user call this endpoint". They do not answer
 * "does this record belong to you" - that is the ownership check below.
 */
export function authorize(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) throw AppError.unauthorized();
    if (!allowedRoles.includes(req.user.role)) throw AppError.forbidden();
    next();
  };
}

/**
 * AUTHORIZATION by ownership (prevents Broken Object Level Authorization).
 *
 * Call this in a service after loading a record, passing the id of the user
 * who owns it. It throws 404 rather than 403 on purpose: replying "forbidden"
 * would confirm to an attacker that a record with that id exists.
 */
export function assertOwnership(user, ownerUserId, { allowAdmin = true } = {}) {
  if (allowAdmin && user.role === 'ADMIN') return;
  if (user.id !== ownerUserId) throw AppError.notFound();
}
