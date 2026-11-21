import { api } from './api.js';

/**
 * Asks the backend for the state of its dependencies.
 * The endpoint answers 503 when the database is down, and that body is still
 * useful to display, so 503 is accepted here instead of being thrown.
 */
export async function fetchSystemStatus() {
  const response = await api.get('/health/ready', {
    validateStatus: (status) => status === 200 || status === 503,
  });
  return response.data.data;
}
