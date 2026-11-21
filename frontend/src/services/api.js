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
  timeout: 15_000,
});

/** Turns any Axios failure into a short message that is safe to show to a user. */
export function getErrorMessage(error) {
  if (error.response?.data?.error?.message) return error.response.data.error.message;
  if (error.code === 'ECONNABORTED') return 'The request timed out. Please try again.';
  if (!error.response) return 'Cannot reach the server. Check that the backend is running.';
  return 'Something went wrong. Please try again.';
}
