import { cancelJob, enqueue } from '../../queues/producer.js';

/**
 * Side effects of booking changes, run AFTER the database transaction has
 * committed. They describe work for the background worker and return quickly.
 *
 * Why after commit: if we queued a "booking confirmed" job inside the
 * transaction and the transaction then rolled back, the customer would be told
 * about a confirmation that never happened.
 *
 * The opposite risk (commit succeeds, then the process dies before queueing)
 * is accepted here: the booking is safe, only a notification is missed. The
 * standard fix, an "outbox" table written in the same transaction, is noted
 * in the documentation as a future improvement.
 */

const REMINDER_OFFSETS = [
  { offset: '24h', ms: 24 * 60 * 60 * 1000 },
  { offset: '1h', ms: 60 * 60 * 1000 },
];

const reminderJobId = (bookingId, offset) => `reminder-${bookingId}-${offset}`;

export async function onBookingCreated(bookingId) {
  await enqueue('booking-event', { bookingId, status: 'PENDING' }, { jobId: `booking-${bookingId}-PENDING` });
}

export async function onBookingStatusChanged({ bookingId, status, actorRole, note, scheduledStart }) {
  await enqueue('booking-event', { bookingId, status, actorRole, note: note ?? null }, { jobId: `booking-${bookingId}-${status}` });

  if (status === 'CONFIRMED') {
    for (const { offset, ms } of REMINDER_OFFSETS) {
      const delay = scheduledStart.getTime() - ms - Date.now();
      if (delay > 0) {
        await enqueue('booking-reminder', { bookingId, offset }, { jobId: reminderJobId(bookingId, offset), delay });
      }
    }
  }

  if (status === 'CANCELLED') {
    // Best effort. If removal fails, the reminder handler sees CANCELLED and does nothing.
    await Promise.all(REMINDER_OFFSETS.map(({ offset }) => cancelJob('booking-reminder', reminderJobId(bookingId, offset))));
  }
}
