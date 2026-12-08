import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { AppError } from '../../utils/AppError.js';
import { ACCESS_COOKIE } from '../../utils/cookies.js';
import { paginationQuery } from '../../utils/pagination.js';
import { verifyAccessToken } from '../../utils/tokens.js';
import { idParam } from '../../utils/validators.js';
import { listenerCount, subscribeToUser } from '../../realtime/bus.js';
import * as notifications from './notifications.service.js';

const router = Router();
router.use(authenticate);

const listQuery = z.object({
  ...paginationQuery,
  unread: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(false),
});

router.get('/', validate({ query: listQuery }), async (req, res) => {
  const { notifications: rows, meta } = await notifications.listForUser(req.user, req.validated.query);
  sendSuccess(res, rows, { meta });
});

router.get('/unread-count', async (req, res) => {
  sendSuccess(res, await notifications.unreadCount(req.user));
});

// Declared before '/:id/read' so "read-all" is not mistaken for an id.
router.patch('/read-all', async (req, res) => {
  sendSuccess(res, await notifications.markAllRead(req.user));
});

router.patch('/:id/read', validate({ params: idParam }), async (req, res) => {
  sendSuccess(res, await notifications.markRead(req.user, req.validated.params.id));
});

const MAX_STREAMS_PER_USER = 5;
const HEARTBEAT_MS = 25_000;

/**
 * GET /notifications/stream - Server-Sent Events.
 *
 * SSE is a normal HTTP response that never ends: the server keeps writing
 * "event: ...\ndata: ...\n\n" blocks and the browser's EventSource fires an
 * event for each one. It is one-way (server to browser), which is all
 * notifications need, and it reconnects automatically.
 *
 * Security:
 * - `authenticate` runs first, using the same HTTP-only cookie as every other
 *   request (EventSource sends cookies on same-origin requests).
 * - The stream is closed when the access token expires, so a suspended or
 *   logged-out user cannot keep receiving events. The browser then refreshes
 *   its session and reconnects.
 * - At most a few streams per user, so one account cannot exhaust connections.
 */
router.get('/stream', (req, res) => {
  if (listenerCount(req.user.id) >= MAX_STREAMS_PER_USER) {
    throw new AppError(429, 'TOO_MANY_STREAMS', 'Too many open notification streams. Close another tab and retry.');
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // stop reverse proxies from buffering the stream
  });

  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send('ready', { connectedAt: new Date().toISOString() });

  const unsubscribe = subscribeToUser(req.user.id, (event) => send(event.type, event));
  // A comment line (starting with ":") keeps idle proxies from closing the connection.
  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), HEARTBEAT_MS);

  const payload = verifyAccessToken(req.cookies?.[ACCESS_COOKIE]);
  const msUntilExpiry = Math.max(0, payload.exp * 1000 - Date.now());
  const expiry = setTimeout(() => {
    send('session-expired', {});
    res.end();
  }, msUntilExpiry);

  req.on('close', () => {
    clearInterval(heartbeat);
    clearTimeout(expiry);
    unsubscribe();
  });
});

export default router;
