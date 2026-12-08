import { and, count, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { bookings, complaints, providerProfiles, services, users } from '../../db/schema/index.js';
import { AppError } from '../../utils/AppError.js';
import { isUniqueViolation } from '../../utils/dbErrors.js';
import { buildMeta, toOffset } from '../../utils/pagination.js';
import { enqueue } from '../../queues/producer.js';
import { recordAudit } from '../audit/audit.repository.js';
import { findProfileByUserId } from '../providers/providers.repository.js';

/**
 * Complaints: a customer or provider disputes something about a booking they
 * took part in, and an administrator handles it.
 *
 * Kept in one file because the module is small: a repository/service split
 * would add files without adding clarity.
 */

const OPEN_INDEX = 'complaints_one_open_per_booking_user_idx';

const columns = {
  id: complaints.id,
  bookingId: complaints.bookingId,
  subject: complaints.subject,
  description: complaints.description,
  status: complaints.status,
  resolution: complaints.resolution,
  createdAt: complaints.createdAt,
  updatedAt: complaints.updatedAt,
  raisedById: complaints.raisedBy,
  raisedByName: users.name,
  raisedByRole: users.role,
  serviceName: services.name,
  providerBusinessName: providerProfiles.businessName,
  scheduledStart: bookings.scheduledStart,
};

const baseQuery = () =>
  db
    .select(columns)
    .from(complaints)
    .innerJoin(users, eq(users.id, complaints.raisedBy))
    .innerJoin(bookings, eq(bookings.id, complaints.bookingId))
    .innerJoin(services, eq(services.id, bookings.serviceId))
    .innerJoin(providerProfiles, eq(providerProfiles.id, bookings.providerId));

function toComplaint(row) {
  return {
    id: row.id,
    bookingId: row.bookingId,
    subject: row.subject,
    description: row.description,
    status: row.status,
    resolution: row.resolution,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    raisedBy: { id: row.raisedById, name: row.raisedByName, role: row.raisedByRole },
    booking: { id: row.bookingId, serviceName: row.serviceName, providerBusinessName: row.providerBusinessName, scheduledStart: row.scheduledStart },
  };
}

/** Is this user the customer or the provider of the booking? */
async function isParticipant(user, booking) {
  if (user.role === 'CUSTOMER') return booking.customerId === user.id;
  if (user.role === 'PROVIDER') {
    const profile = await findProfileByUserId(user.id);
    return Boolean(profile && profile.id === booking.providerId);
  }
  return false;
}

export async function createComplaint(user, { bookingId, subject, description }) {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!booking || !(await isParticipant(user, booking))) throw AppError.notFound('Booking not found');

  let row;
  try {
    [row] = await db.insert(complaints).values({ bookingId, raisedBy: user.id, subject, description }).returning({ id: complaints.id });
  } catch (err) {
    if (isUniqueViolation(err, OPEN_INDEX)) {
      throw new AppError(409, 'COMPLAINT_ALREADY_OPEN', 'You already have an open complaint for this booking.');
    }
    throw err;
  }
  return getComplaint(user, row.id);
}

export async function listComplaints(user, query) {
  const conditions = [];
  if (user.role !== 'ADMIN') conditions.push(eq(complaints.raisedBy, user.id)); // ownership scope
  if (query.status) conditions.push(eq(complaints.status, query.status));
  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, [{ total }]] = await Promise.all([
    baseQuery().where(where).orderBy(desc(complaints.createdAt), desc(complaints.id)).limit(query.limit).offset(toOffset(query)),
    db.select({ total: count() }).from(complaints).where(where),
  ]);
  return { complaints: rows.map(toComplaint), meta: buildMeta(query, total) };
}

export async function getComplaint(user, id) {
  const [row] = await baseQuery().where(eq(complaints.id, id)).limit(1);
  // Someone else's complaint looks exactly like a missing one.
  if (!row || (user.role !== 'ADMIN' && row.raisedById !== user.id)) throw AppError.notFound('Complaint not found');
  return toComplaint(row);
}

const FINAL = ['RESOLVED', 'DISMISSED'];

/** Admin moves a complaint along: OPEN -> IN_REVIEW -> RESOLVED / DISMISSED. Audited and the raiser is notified. */
export async function updateComplaint(admin, id, { status, resolution }) {
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(complaints).where(eq(complaints.id, id)).for('update');
    if (!current) throw AppError.notFound('Complaint not found');
    if (FINAL.includes(current.status)) {
      throw new AppError(409, 'COMPLAINT_CLOSED', `This complaint is already ${current.status.toLowerCase()}.`);
    }
    if (FINAL.includes(status) && !resolution) {
      throw AppError.badRequest('A resolution note is required to close a complaint.');
    }
    await tx
      .update(complaints)
      .set({ status, resolution: resolution ?? current.resolution, resolvedBy: FINAL.includes(status) ? admin.id : null })
      .where(eq(complaints.id, id));
    await recordAudit(
      { actorId: admin.id, action: 'COMPLAINT_UPDATED', entityType: 'complaint', entityId: id, metadata: { from: current.status, to: status } },
      tx,
    );
  });

  const complaint = await getComplaint(admin, id);
  await enqueue(
    'notify',
    {
      userId: complaint.raisedBy.id,
      type: 'COMPLAINT_UPDATED',
      title: 'Complaint updated',
      message: `Your complaint "${complaint.subject}" is now ${status.replace('_', ' ').toLowerCase()}.`,
      data: { complaintId: id },
      dedupeKey: `complaint:${id}:${status}`,
    },
    { jobId: `notify-complaint-${id}-${status}` },
  );
  return complaint;
}
