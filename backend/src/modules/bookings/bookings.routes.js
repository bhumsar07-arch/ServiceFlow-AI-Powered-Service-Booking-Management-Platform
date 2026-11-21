import { Router } from 'express';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { idParam } from '../../utils/validators.js';
import * as bookings from './bookings.service.js';
import {
  cancelBookingSchema,
  changeStatusSchema,
  createBookingSchema,
  idempotencyKeySchema,
  listBookingsQuery,
} from './bookings.validators.js';

const router = Router();

// Every booking route needs a session. Which bookings a user may see or change
// is decided per booking inside the service (ownership), not here.
router.use(authenticate);

router.post('/', authorize('CUSTOMER'), validate({ body: createBookingSchema }), async (req, res) => {
  const idempotencyKey = idempotencyKeySchema.parse(req.get('Idempotency-Key'));
  const { booking, replayed } = await bookings.createBooking(req.user, req.validated.body, idempotencyKey);

  // A replay returns the original booking with 200 instead of 201, and says so in a header.
  if (replayed) res.setHeader('Idempotent-Replayed', 'true');
  sendSuccess(res, booking, { status: replayed ? 200 : 201 });
});

router.get('/', validate({ query: listBookingsQuery }), async (req, res) => {
  const { bookings: rows, meta } = await bookings.listBookings(req.user, req.validated.query);
  sendSuccess(res, rows, { meta });
});

router.get('/:id', validate({ params: idParam }), async (req, res) => {
  sendSuccess(res, await bookings.getBooking(req.user, req.validated.params.id));
});

router.patch(
  '/:id/status',
  authorize('PROVIDER', 'ADMIN'),
  validate({ params: idParam, body: changeStatusSchema }),
  async (req, res) => {
    const { status, note } = req.validated.body;
    sendSuccess(res, await bookings.changeStatus(req.user, req.validated.params.id, status, note));
  },
);

router.post('/:id/cancel', validate({ params: idParam, body: cancelBookingSchema }), async (req, res) => {
  sendSuccess(res, await bookings.changeStatus(req.user, req.validated.params.id, 'CANCELLED', req.validated.body.reason));
});

export default router;
