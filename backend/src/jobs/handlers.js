import { UnrecoverableError } from 'bullmq';
import { env } from '../config/env.js';
import { findBookingDetail } from '../modules/bookings/bookings.repository.js';
import { createNotification } from '../modules/notifications/notifications.service.js';
import { analyzeReviewJob } from '../modules/reviews/reviews.analysis.js';

/**
 * Job handlers: the code the WORKER runs for each job type.
 *
 * Every handler must be safe to run more than once for the same job, because
 * BullMQ retries a job that failed or whose worker crashed mid-way. Here that
 * is achieved with dedupe keys: a second run finds its notifications already
 * created and creates nothing.
 *
 * Handlers also re-read the current state from the database instead of
 * trusting the job's data, which may be minutes old (a reminder for a booking
 * that has since been cancelled must do nothing).
 */

const whenFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: env.DISPLAY_TIMEZONE,
  dateStyle: 'medium',
  timeStyle: 'short',
});

function formatWhen(date) {
  return whenFormat.format(date);
}

/** Who must hear about a status change, and what they are told. */
function messagesFor(booking, { status, actorRole, note }) {
  const when = formatWhen(booking.scheduledStart);
  const service = booking.serviceName;
  const provider = booking.providerBusinessName;
  const toCustomer = (title, message) => ({ userId: booking.customerId, title, message });
  const toProvider = (title, message) => ({ userId: booking.providerUserId, title, message });
  const reason = note ? ` Reason: ${note}` : '';

  switch (status) {
    case 'PENDING':
      return [
        toProvider('New booking request', `${booking.customerName} requested ${service} on ${when}. Please accept or decline it.`),
        toCustomer('Booking request sent', `Your request for ${service} with ${provider} on ${when} is waiting for confirmation.`),
      ];
    case 'CONFIRMED':
      return [toCustomer('Booking confirmed', `${provider} confirmed your ${service} booking on ${when}.`)];
    case 'REJECTED':
      return [toCustomer('Booking declined', `${provider} could not take your ${service} booking on ${when}.${reason}`)];
    case 'CANCELLED': {
      const customerMsg = toCustomer('Booking cancelled', `Your ${service} booking with ${provider} on ${when} was cancelled.${reason}`);
      const providerMsg = toProvider('Booking cancelled', `The ${service} booking with ${booking.customerName} on ${when} was cancelled.${reason}`);
      if (actorRole === 'CUSTOMER') return [providerMsg];
      if (actorRole === 'PROVIDER') return [customerMsg];
      return [customerMsg, providerMsg]; // administrator: tell both parties
    }
    case 'IN_PROGRESS':
      return [toCustomer('Service started', `${provider} has started your ${service} job.`)];
    case 'COMPLETED':
      return [toCustomer('Service completed', `Your ${service} job with ${provider} is complete. Tell others how it went by leaving a review.`)];
    default:
      return [];
  }
}

async function handleBookingEvent({ data }) {
  const booking = await findBookingDetail(data.bookingId);
  if (!booking) return { skipped: 'booking not found' };

  const created = await Promise.all(
    messagesFor(booking, data).map((message) =>
      createNotification({
        ...message,
        type: `BOOKING_${data.status}`,
        data: { bookingId: booking.id },
        dedupeKey: `booking:${booking.id}:${data.status}`,
      }),
    ),
  );
  return { notified: created.filter(Boolean).length };
}

async function handleBookingReminder({ data }) {
  const booking = await findBookingDetail(data.bookingId);
  if (!booking) return { skipped: 'booking not found' };
  // The job was scheduled when the booking was confirmed. Check it still applies.
  if (booking.status !== 'CONFIRMED') return { skipped: `booking is ${booking.status}` };
  if (booking.scheduledStart <= new Date()) return { skipped: 'booking already started' };

  const when = formatWhen(booking.scheduledStart);
  const lead = data.offset === '1h' ? 'in about an hour' : 'tomorrow';
  const recipients = [
    { userId: booking.customerId, message: `Reminder: ${booking.serviceName} with ${booking.providerBusinessName} is ${lead} (${when}).` },
    { userId: booking.providerUserId, message: `Reminder: ${booking.serviceName} for ${booking.customerName} is ${lead} (${when}).` },
  ];
  const created = await Promise.all(
    recipients.map(({ userId, message }) =>
      createNotification({
        userId,
        type: 'BOOKING_REMINDER',
        title: 'Upcoming appointment',
        message,
        data: { bookingId: booking.id },
        dedupeKey: `reminder:${booking.id}:${data.offset}`,
      }),
    ),
  );
  return { notified: created.filter(Boolean).length };
}

/** Generic one-off notification (reviews, complaints, approvals). */
async function handleNotify({ data }) {
  const notification = await createNotification(data);
  return { notified: notification ? 1 : 0 };
}

const HANDLERS = {
  'booking-event': handleBookingEvent,
  'booking-reminder': handleBookingReminder,
  notify: handleNotify,
  'review-analysis': analyzeReviewJob,
};

export async function runHandler(job) {
  const handler = HANDLERS[job.name];
  // A job type this code does not know can never succeed: do not retry it.
  if (!handler) throw new UnrecoverableError(`No handler for job type "${job.name}"`);
  return handler(job);
}
