import { env } from '../config/env.js';

export const ACCESS_COOKIE = 'sf_access';
export const REFRESH_COOKIE = 'sf_refresh';
export const CSRF_COOKIE = 'sf_csrf';
export const CSRF_HEADER = 'x-csrf-token';

/** The refresh cookie is only sent to auth endpoints, so ordinary API calls never carry it. */
const REFRESH_PATH = '/api/v1/auth';

/**
 * httpOnly  JavaScript cannot read the cookie, so an XSS bug cannot steal the token.
 * secure    Sent over HTTPS only (enabled in production; localhost is plain HTTP).
 * sameSite  'lax': the browser does not attach the cookie to cross-site POST/PATCH/DELETE
 *           requests, which blocks the classic CSRF attack.
 */
const baseOptions = () => ({
  httpOnly: true,
  secure: env.isProduction,
  sameSite: 'lax',
});

export function setAuthCookies(res, { accessToken, refreshToken, csrfToken }) {
  res.cookie(ACCESS_COOKIE, accessToken, {
    ...baseOptions(),
    path: '/',
    maxAge: env.ACCESS_TOKEN_TTL_MINUTES * 60 * 1000,
  });
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...baseOptions(),
    path: REFRESH_PATH,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
  // Readable by JavaScript on purpose: the frontend copies it into a request header.
  res.cookie(CSRF_COOKIE, csrfToken, {
    ...baseOptions(),
    httpOnly: false,
    path: '/',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookies(res) {
  res.clearCookie(ACCESS_COOKIE, { ...baseOptions(), path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...baseOptions(), path: REFRESH_PATH });
  res.clearCookie(CSRF_COOKIE, { ...baseOptions(), httpOnly: false, path: '/' });
}
