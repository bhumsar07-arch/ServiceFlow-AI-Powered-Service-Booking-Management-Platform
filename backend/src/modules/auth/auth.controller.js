import { sendSuccess } from '../../utils/apiResponse.js';
import { REFRESH_COOKIE, clearAuthCookies, setAuthCookies } from '../../utils/cookies.js';
import * as authService from './auth.service.js';

/**
 * Controllers translate between HTTP and the service layer. They read the
 * validated request, call one service function, and shape the response.
 * No business rules live here.
 *
 * Tokens are only ever placed in cookies, never in the JSON body, so
 * frontend JavaScript never holds them.
 */

export async function register(req, res) {
  const { user, tokens } = await authService.register(req.validated.body);
  setAuthCookies(res, tokens);
  sendSuccess(res, { user }, { status: 201 });
}

export async function login(req, res) {
  const { user, tokens } = await authService.login(req.validated.body);
  setAuthCookies(res, tokens);
  sendSuccess(res, { user });
}

export async function refresh(req, res) {
  try {
    const { user, tokens } = await authService.refresh(req.cookies?.[REFRESH_COOKIE]);
    setAuthCookies(res, tokens);
    sendSuccess(res, { user });
  } catch (err) {
    // A failed refresh means the session is dead; remove the stale cookies.
    clearAuthCookies(res);
    throw err;
  }
}

export async function logout(req, res) {
  await authService.logout(req.cookies?.[REFRESH_COOKIE]);
  clearAuthCookies(res);
  sendSuccess(res, { message: 'Logged out' });
}

export async function me(req, res) {
  const user = await authService.getCurrentUser(req.user.id);
  sendSuccess(res, { user });
}
