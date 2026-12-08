/**
 * OpenAPI 3.1 description of the API, served at /api/docs.
 *
 * Built from a compact route table instead of thousands of lines of YAML.
 * Request bodies list the fields each endpoint accepts; the Zod validators in
 * each module remain the source of truth and enforce the exact rules.
 * A test (tests/openapi.test.js) checks that every documented path exists.
 */

const obj = (properties, required = []) => ({ type: 'object', properties, required });
const str = (extra = {}) => ({ type: 'string', ...extra });
const int = (extra = {}) => ({ type: 'integer', ...extra });
const num = (extra = {}) => ({ type: 'number', ...extra });
const uuid = str({ format: 'uuid' });
const dateTime = str({ format: 'date-time' });

const BODIES = {
  register: obj({ name: str(), email: str({ format: 'email' }), password: str({ minLength: 8 }), phone: str(), role: str({ enum: ['CUSTOMER', 'PROVIDER'] }) }, ['name', 'email', 'password']),
  login: obj({ email: str({ format: 'email' }), password: str() }, ['email', 'password']),
  updateMe: obj({ name: str(), phone: str({ nullable: true }) }),
  providerProfile: obj({ businessName: str(), city: str(), experienceYears: int({ minimum: 0 }), serviceArea: str(), description: str() }, ['businessName', 'city', 'experienceYears']),
  providerService: obj({ serviceId: uuid, price: num({ exclusiveMinimum: 0 }), estimatedDurationMinutes: int({ minimum: 15, maximum: 480 }) }, ['serviceId', 'price', 'estimatedDurationMinutes']),
  slot: obj({ startTime: dateTime, endTime: dateTime }, ['startTime', 'endTime']),
  booking: obj({ slotId: uuid, serviceId: uuid, description: str({ maxLength: 2000 }) }, ['slotId', 'serviceId']),
  bookingStatus: obj({ status: str({ enum: ['CONFIRMED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED'] }), note: str() }, ['status']),
  cancel: obj({ reason: str() }),
  review: obj({ bookingId: uuid, rating: int({ minimum: 1, maximum: 5 }), comment: str({ maxLength: 2000 }) }, ['bookingId', 'rating']),
  complaint: obj({ bookingId: uuid, subject: str({ minLength: 5, maxLength: 150 }), description: str({ minLength: 20 }) }, ['bookingId', 'subject', 'description']),
  complaintUpdate: obj({ status: str({ enum: ['IN_REVIEW', 'RESOLVED', 'DISMISSED'] }), resolution: str() }, ['status']),
  aiParse: obj({ text: str({ minLength: 5, maxLength: 1000 }) }, ['text']),
  aiChat: obj({ conversationId: uuid, message: str({ maxLength: 1000 }) }, ['message']),
  userStatus: obj({ status: str({ enum: ['ACTIVE', 'SUSPENDED'] }), reason: str() }, ['status']),
  approval: obj({ status: str({ enum: ['APPROVED', 'REJECTED'] }), reason: str() }, ['status']),
  category: obj({ name: str(), description: str(), isActive: { type: 'boolean' } }, ['name']),
  service: obj({ categoryId: uuid, name: str(), description: str(), isActive: { type: 'boolean' } }, ['categoryId', 'name']),
};

// [method, path, tag, summary, access, body?]
// access: public | user | CUSTOMER | PROVIDER | ADMIN | (comma list)
const ROUTES = [
  ['get', '/health', 'Health', 'Liveness', 'public'],
  ['get', '/health/ready', 'Health', 'Readiness of database, Redis and AI service', 'public'],

  ['post', '/auth/register', 'Auth', 'Register a customer or provider', 'public', 'register'],
  ['post', '/auth/login', 'Auth', 'Log in; sets HTTP-only cookies', 'public', 'login'],
  ['post', '/auth/refresh', 'Auth', 'Rotate the refresh token', 'public'],
  ['post', '/auth/logout', 'Auth', 'Log out and revoke the refresh token', 'public'],
  ['get', '/auth/me', 'Auth', 'Current user', 'user'],
  ['get', '/users/me', 'Users', 'Current user profile', 'user'],
  ['patch', '/users/me', 'Users', 'Update name or phone', 'user', 'updateMe'],

  ['get', '/categories', 'Catalogue', 'Active categories', 'public'],
  ['get', '/categories/{id}/services', 'Catalogue', 'Services in a category', 'public'],
  ['get', '/services', 'Catalogue', 'Search active services', 'public'],
  ['get', '/services/{id}', 'Catalogue', 'One service', 'public'],

  ['get', '/providers', 'Providers', 'Search approved providers (service, category, city, rating, availability, sort)', 'public'],
  ['get', '/providers/{id}', 'Providers', 'Public provider profile', 'public'],
  ['get', '/providers/{id}/services', 'Providers', "Provider's services and prices", 'public'],
  ['get', '/providers/{id}/slots', 'Providers', 'Open slots (next 14 days by default)', 'public'],
  ['get', '/providers/{id}/reviews', 'Reviews', 'Reviews with star distribution', 'public'],
  ['post', '/providers/profile', 'Providers', 'Create own provider profile', 'PROVIDER', 'providerProfile'],
  ['get', '/providers/profile', 'Providers', 'Own provider profile', 'PROVIDER'],
  ['patch', '/providers/profile', 'Providers', 'Update own provider profile', 'PROVIDER', 'providerProfile'],
  ['get', '/providers/profile/analytics', 'Providers', 'Own dashboard numbers', 'PROVIDER'],
  ['get', '/provider-services', 'Providers', 'Own service listings', 'PROVIDER'],
  ['post', '/provider-services', 'Providers', 'Offer a service at a price', 'PROVIDER', 'providerService'],
  ['patch', '/provider-services/{id}', 'Providers', 'Change price or duration', 'PROVIDER', 'providerService'],
  ['delete', '/provider-services/{id}', 'Providers', 'Stop offering a service', 'PROVIDER'],
  ['get', '/availability', 'Availability', 'Own slots', 'PROVIDER'],
  ['post', '/availability', 'Availability', 'Open a slot (overlaps rejected by the database)', 'PROVIDER', 'slot'],
  ['delete', '/availability/{id}', 'Availability', 'Remove an unbooked slot', 'PROVIDER'],

  ['post', '/bookings', 'Bookings', 'Request a booking. Send an Idempotency-Key header; a retry returns the same booking.', 'CUSTOMER', 'booking'],
  ['get', '/bookings', 'Bookings', 'Bookings visible to the caller (own / own jobs / all for admin)', 'user'],
  ['get', '/bookings/{id}', 'Bookings', 'Booking details with history and review', 'user'],
  ['patch', '/bookings/{id}/status', 'Bookings', 'Confirm, reject, start or complete (state machine enforced)', 'PROVIDER,ADMIN', 'bookingStatus'],
  ['post', '/bookings/{id}/cancel', 'Bookings', 'Cancel (customer cut-off applies)', 'user', 'cancel'],

  ['post', '/reviews', 'Reviews', 'Review a completed booking (once)', 'CUSTOMER', 'review'],
  ['get', '/reviews/mine', 'Reviews', "Provider's own reviews with AI analysis", 'PROVIDER'],
  ['get', '/reviews/mine/insights', 'Reviews', 'Sentiment and category totals', 'PROVIDER'],
  ['post', '/reviews/mine/summary', 'AI', 'AI summary of recent reviews', 'PROVIDER'],

  ['post', '/complaints', 'Complaints', 'Raise a complaint about own booking', 'CUSTOMER,PROVIDER', 'complaint'],
  ['get', '/complaints', 'Complaints', 'Own complaints (all for admin)', 'user'],
  ['get', '/complaints/{id}', 'Complaints', 'One complaint', 'user'],

  ['get', '/notifications', 'Notifications', 'Own notifications (?unread=true)', 'user'],
  ['get', '/notifications/unread-count', 'Notifications', 'Unread count', 'user'],
  ['patch', '/notifications/read-all', 'Notifications', 'Mark all read', 'user'],
  ['patch', '/notifications/{id}/read', 'Notifications', 'Mark one read', 'user'],
  ['get', '/notifications/stream', 'Notifications', 'Server-Sent Events stream (text/event-stream)', 'user'],

  ['post', '/ai/parse-request', 'AI', 'Turn free text into a structured service request', 'CUSTOMER', 'aiParse'],
  ['post', '/ai/assistant/chat', 'AI', 'Booking assistant turn (suggests real options; never books)', 'CUSTOMER', 'aiChat'],
  ['get', '/ai/conversations', 'AI', 'Own assistant conversations', 'CUSTOMER'],
  ['get', '/ai/conversations/{id}', 'AI', 'One conversation with messages', 'CUSTOMER'],
  ['post', '/ai/work-orders/{id}/summary', 'AI', 'Job brief for a booking (provider of the booking or admin)', 'PROVIDER,ADMIN'],

  ['get', '/admin/stats', 'Admin', 'Platform dashboard numbers', 'ADMIN'],
  ['get', '/admin/jobs', 'Admin', 'Background queue counts and recent failures', 'ADMIN'],
  ['get', '/admin/users', 'Admin', 'List users', 'ADMIN'],
  ['patch', '/admin/users/{id}/status', 'Admin', 'Suspend or reactivate (audited)', 'ADMIN', 'userStatus'],
  ['get', '/admin/providers', 'Admin', 'Provider profiles by approval status', 'ADMIN'],
  ['patch', '/admin/providers/{id}/approval', 'Admin', 'Approve or reject (audited)', 'ADMIN', 'approval'],
  ['get', '/admin/categories', 'Admin', 'All categories', 'ADMIN'],
  ['post', '/admin/categories', 'Admin', 'Create category', 'ADMIN', 'category'],
  ['patch', '/admin/categories/{id}', 'Admin', 'Update category', 'ADMIN', 'category'],
  ['delete', '/admin/categories/{id}', 'Admin', 'Delete unused category', 'ADMIN'],
  ['get', '/admin/services', 'Admin', 'All services', 'ADMIN'],
  ['post', '/admin/services', 'Admin', 'Create service', 'ADMIN', 'service'],
  ['patch', '/admin/services/{id}', 'Admin', 'Update service', 'ADMIN', 'service'],
  ['delete', '/admin/services/{id}', 'Admin', 'Delete unused service', 'ADMIN'],
  ['get', '/admin/reviews', 'Admin', 'All reviews (filter by sentiment, rating, provider)', 'ADMIN'],
  ['get', '/admin/reviews/insights', 'Admin', 'Platform sentiment and category totals', 'ADMIN'],
  ['post', '/admin/reviews/{id}/reanalyze', 'Admin', 'Queue AI re-analysis', 'ADMIN'],
  ['post', '/admin/providers/{id}/review-summary', 'AI', "AI summary of a provider's reviews", 'ADMIN'],
  ['get', '/admin/complaints', 'Admin', 'All complaints', 'ADMIN'],
  ['patch', '/admin/complaints/{id}', 'Admin', 'Update complaint (audited, notifies raiser)', 'ADMIN', 'complaintUpdate'],
];

const errorResponse = { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };

function operation([method, path, tag, summary, access, body]) {
  const op = {
    tags: [tag],
    summary,
    description: access === 'public' ? 'Public.' : access === 'user' ? 'Any logged-in user. Ownership is enforced (others get 404).' : `Role: ${access.replace(',', ' or ')}.`,
    responses: {
      200: { description: 'Success', content: { 'application/json': { schema: { $ref: '#/components/schemas/Success' } } } },
      400: errorResponse,
      ...(access !== 'public' && { 401: errorResponse, 403: errorResponse }),
      404: errorResponse,
      409: errorResponse,
    },
  };
  if (access !== 'public') op.security = [{ cookieAuth: [], csrfHeader: [] }];
  if (path.includes('{id}')) op.parameters = [{ name: 'id', in: 'path', required: true, schema: uuid }];
  if (method === 'post' && path === '/bookings') {
    op.parameters = [{ name: 'Idempotency-Key', in: 'header', required: false, schema: str({ maxLength: 100 }) }];
  }
  if (body) op.requestBody = { required: true, content: { 'application/json': { schema: BODIES[body] } } };
  return op;
}

export function buildOpenApiSpec() {
  const paths = {};
  for (const route of ROUTES) {
    paths[route[1]] ??= {};
    paths[route[1]][route[0]] = operation(route);
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'ServiceFlow API',
      version: '1.0.0',
      description:
        'Service marketplace API. Authentication uses HTTP-only cookies set by /auth/login. ' +
        'State-changing requests must send the X-CSRF-Token header with the value of the sf_csrf cookie. ' +
        'Responses use the envelope {success, data, meta}; errors use {success:false, error:{code,message,details}, requestId}.',
    },
    servers: [{ url: '/api/v1' }],
    components: {
      securitySchemes: {
        cookieAuth: { type: 'apiKey', in: 'cookie', name: 'sf_access' },
        csrfHeader: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' },
      },
      schemas: {
        Success: obj({ success: { type: 'boolean', const: true }, data: {}, meta: { type: 'object' } }),
        Error: obj({
          success: { type: 'boolean', const: false },
          error: obj({ code: str(), message: str(), details: { type: 'array', items: { type: 'object' } } }),
          requestId: str(),
        }),
      },
    },
    paths,
  };
}

export const DOCUMENTED_ROUTES = ROUTES.map(([method, path]) => ({ method, path }));
