import axios from 'axios';

/**
 * One shared Axios instance for the whole app.
 *
 * `withCredentials: true` tells the browser to send the HTTP-only auth cookies
 * with each request. The frontend never reads or stores tokens itself.
 */
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api/v1',
  withCredentials: true,
  timeout: 20_000,
});

// ---------- CSRF ----------

/** Reads the (non-HTTP-only) CSRF cookie the server set at login. */
function readCookie(name) {
  const match = document.cookie.split('; ').find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

const SAFE_METHODS = ['get', 'head', 'options'];

/**
 * Double-submit CSRF: on every state-changing request, copy the CSRF cookie
 * into a header. A malicious site can make the browser SEND our cookies but
 * cannot READ them, so it cannot produce this header.
 */
api.interceptors.request.use((config) => {
  if (!SAFE_METHODS.includes((config.method ?? 'get').toLowerCase())) {
    const token = readCookie('sf_csrf');
    if (token) config.headers['X-CSRF-Token'] = token;
  }
  return config;
});

// ---------- Silent session refresh ----------

/**
 * The access cookie lives 15 minutes. When a request fails with 401 we call
 * /auth/refresh once and replay the request.
 *
 * "Single-flight": if five requests fail at the same moment, they all wait for
 * ONE refresh call. Five parallel refreshes would rotate the refresh token
 * five times, and the server would treat the reuse as theft and log the user out.
 */
let refreshPromise = null;
const NO_REFRESH = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout'];
const sessionListeners = new Set();

/** AuthContext subscribes here to learn that the session is gone. */
export function onSessionExpired(listener) {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

export function refreshSession() {
  if (!refreshPromise) {
    refreshPromise = api.post('/auth/refresh').finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const { config, response } = error;
    const skip = !config || config._retried || NO_REFRESH.some((path) => config.url?.startsWith(path));
    if (response?.status !== 401 || skip) throw error;

    config._retried = true;
    try {
      await refreshSession();
    } catch {
      sessionListeners.forEach((listener) => listener());
      throw error;
    }
    return api(config);
  },
);

// ---------- Helpers ----------

/** Turns any Axios failure into a short message that is safe to show to a user. */
export function getErrorMessage(error) {
  const apiError = error?.response?.data?.error;
  if (apiError?.details?.length && apiError.code === 'VALIDATION_ERROR') {
    return apiError.details.map((d) => d.message).join(' ');
  }
  if (apiError?.message) return apiError.message;
  if (error?.code === 'ECONNABORTED') return 'The request timed out. Please try again.';
  if (error && !error.response) return 'Cannot reach the server. Check that the backend is running.';
  return 'Something went wrong. Please try again.';
}

export function getErrorCode(error) {
  return error?.response?.data?.error?.code ?? null;
}

/** Most calls only need `data`; list calls also need `meta`. */
export const unwrap = (response) => response.data.data;
export const unwrapList = (response) => ({ items: response.data.data, meta: response.data.meta ?? {} });
