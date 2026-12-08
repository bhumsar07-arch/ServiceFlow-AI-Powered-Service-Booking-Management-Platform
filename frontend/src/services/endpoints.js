import { api, unwrap, unwrapList } from './api.js';

/**
 * Every backend call the UI makes, in one place. Pages import these instead
 * of building URLs, so a changed endpoint is fixed once.
 */

const clean = (params) => Object.fromEntries(Object.entries(params ?? {}).filter(([, v]) => v !== '' && v != null));

export const authApi = {
  me: () => api.get('/auth/me').then(unwrap),
  login: (body) => api.post('/auth/login', body).then(unwrap),
  register: (body) => api.post('/auth/register', body).then(unwrap),
  logout: () => api.post('/auth/logout').then(unwrap),
  updateMe: (body) => api.patch('/users/me', body).then(unwrap),
};

export const catalogApi = {
  categories: () => api.get('/categories').then(unwrap),
  services: (params) => api.get('/services', { params: clean({ limit: 100, ...params }) }).then(unwrapList),
};

export const providerApi = {
  search: (params) => api.get('/providers', { params: clean(params) }).then(unwrapList),
  get: (id) => api.get(`/providers/${id}`).then(unwrap),
  services: (id) => api.get(`/providers/${id}/services`).then(unwrap),
  slots: (id, params) => api.get(`/providers/${id}/slots`, { params: clean(params) }).then(unwrap),
  reviews: (id, params) => api.get(`/providers/${id}/reviews`, { params: clean(params) }).then(unwrapList),

  // Logged-in provider
  myProfile: () => api.get('/providers/profile').then(unwrap),
  createProfile: (body) => api.post('/providers/profile', body).then(unwrap),
  updateProfile: (body) => api.patch('/providers/profile', body).then(unwrap),
  analytics: () => api.get('/providers/profile/analytics').then(unwrap),
  myServices: () => api.get('/provider-services').then(unwrap),
  addService: (body) => api.post('/provider-services', body).then(unwrap),
  updateService: (id, body) => api.patch(`/provider-services/${id}`, body).then(unwrap),
  removeService: (id) => api.delete(`/provider-services/${id}`),
  mySlots: (params) => api.get('/availability', { params: clean(params) }).then(unwrap),
  addSlot: (body) => api.post('/availability', body).then(unwrap),
  removeSlot: (id) => api.delete(`/availability/${id}`),
  myReviews: (params) => api.get('/reviews/mine', { params: clean(params) }).then(unwrapList),
  myReviewInsights: () => api.get('/reviews/mine/insights').then(unwrap),
  myReviewSummary: () => api.post('/reviews/mine/summary').then(unwrap),
};

export const bookingApi = {
  list: (params) => api.get('/bookings', { params: clean(params) }).then(unwrapList),
  get: (id) => api.get(`/bookings/${id}`).then(unwrap),
  /** The idempotency key makes a double-click or network retry safe: the server books once. */
  create: (body, idempotencyKey) => api.post('/bookings', body, { headers: { 'Idempotency-Key': idempotencyKey } }).then(unwrap),
  setStatus: (id, status, note) => api.patch(`/bookings/${id}/status`, clean({ status, note })).then(unwrap),
  cancel: (id, reason) => api.post(`/bookings/${id}/cancel`, clean({ reason })).then(unwrap),
};

export const reviewApi = {
  create: (body) => api.post('/reviews', body).then(unwrap),
};

export const complaintApi = {
  create: (body) => api.post('/complaints', body).then(unwrap),
  list: (params) => api.get('/complaints', { params: clean(params) }).then(unwrapList),
};

export const notificationApi = {
  list: (params) => api.get('/notifications', { params: clean(params) }).then(unwrapList),
  unreadCount: () => api.get('/notifications/unread-count').then(unwrap),
  markRead: (id) => api.patch(`/notifications/${id}/read`).then(unwrap),
  markAllRead: () => api.patch('/notifications/read-all').then(unwrap),
};

export const aiApi = {
  parseRequest: (text) => api.post('/ai/parse-request', { text }, { timeout: 60_000 }).then(unwrap),
  chat: (body) => api.post('/ai/assistant/chat', body, { timeout: 90_000 }).then(unwrap),
  conversations: () => api.get('/ai/conversations').then(unwrap),
  conversation: (id) => api.get(`/ai/conversations/${id}`).then(unwrap),
  workOrder: (bookingId) => api.post(`/ai/work-orders/${bookingId}/summary`, null, { timeout: 60_000 }).then(unwrap),
};

export const adminApi = {
  stats: () => api.get('/admin/stats').then(unwrap),
  jobs: () => api.get('/admin/jobs').then(unwrap),
  users: (params) => api.get('/admin/users', { params: clean(params) }).then(unwrapList),
  setUserStatus: (id, body) => api.patch(`/admin/users/${id}/status`, body).then(unwrap),
  providers: (params) => api.get('/admin/providers', { params: clean(params) }).then(unwrapList),
  decideProvider: (id, body) => api.patch(`/admin/providers/${id}/approval`, body).then(unwrap),
  categories: () => api.get('/admin/categories').then(unwrap),
  createCategory: (body) => api.post('/admin/categories', body).then(unwrap),
  updateCategory: (id, body) => api.patch(`/admin/categories/${id}`, body).then(unwrap),
  services: (params) => api.get('/admin/services', { params: clean({ limit: 100, ...params }) }).then(unwrapList),
  createService: (body) => api.post('/admin/services', body).then(unwrap),
  updateService: (id, body) => api.patch(`/admin/services/${id}`, body).then(unwrap),
  reviews: (params) => api.get('/admin/reviews', { params: clean(params) }).then(unwrapList),
  reviewInsights: (params) => api.get('/admin/reviews/insights', { params: clean(params) }).then(unwrap),
  reanalyze: (id) => api.post(`/admin/reviews/${id}/reanalyze`).then(unwrap),
  providerReviewSummary: (id) => api.post(`/admin/providers/${id}/review-summary`, null, { timeout: 60_000 }).then(unwrap),
  complaints: (params) => api.get('/admin/complaints', { params: clean(params) }).then(unwrapList),
  updateComplaint: (id, body) => api.patch(`/admin/complaints/${id}`, body).then(unwrap),
};
