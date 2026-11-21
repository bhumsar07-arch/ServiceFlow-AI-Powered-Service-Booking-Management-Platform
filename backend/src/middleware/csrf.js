import { timingSafeEqual } from 'node:crypto';
import { AppError } from '../utils/AppError.js';
import { ACCESS_COOKIE, CSRF_COOKIE, CSRF_HEADER, REFRESH_COOKIE } from '../utils/cookies.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * CSRF protection using the "double-submit cookie" pattern.
 *
 * The problem: browsers attach cookies automatically. A malicious site could
 * make a logged-in user's browser send POST /bookings/123/cancel to our API,
 * and the auth cookie would go along with it.
 *
 * The defence: at login we also set a random value in a readable cookie
 * (sf_csrf). Our frontend reads it and repeats it in the X-CSRF-Token header.
 * A malicious site can make the browser SEND our cookies, but it cannot READ
 * them, so it cannot produce a matching header.
 *
 * Only state-changing requests that carry a session cookie are checked.
 * Login and register have no session yet, so there is nothing to protect.
 * SameSite=Lax on the cookies is the first line of defence; this is the second.
 */
export function csrfProtection(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  const hasSession = Boolean(req.cookies?.[ACCESS_COOKIE] || req.cookies?.[REFRESH_COOKIE]);
  if (!hasSession) return next();

  const cookieToken = req.cookies?.[CSRF_COOKIE];
  const headerToken = req.get(CSRF_HEADER);

  if (!cookieToken || !headerToken || !safeEqual(cookieToken, headerToken)) {
    return next(new AppError(403, 'CSRF_TOKEN_INVALID', 'Missing or invalid CSRF token'));
  }
  next();
}
