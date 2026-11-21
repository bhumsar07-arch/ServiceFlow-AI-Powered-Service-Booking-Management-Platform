import { db } from '../../db/client.js';
import { AppError } from '../../utils/AppError.js';
import { isExclusionViolation, isForeignKeyViolation, isUniqueViolation } from '../../utils/dbErrors.js';
import { buildMeta, toOffset } from '../../utils/pagination.js';
import { toNumber } from '../../utils/sql.js';
import { recordAudit } from '../audit/audit.repository.js';
import { findServiceById } from '../catalog/catalog.repository.js';
import * as repo from './providers.repository.js';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const MIN_SLOT_MS = 15 * MINUTE;
const MAX_SLOT_MS = 8 * 60 * MINUTE;
const MAX_ADVANCE_MS = 90 * DAY;
const MAX_SLOTS_PER_REQUEST = 200;

// ---------- Shaping ----------

function toPublicProvider(row) {
  return {
    ...row,
    averageRating: toNumber(row.averageRating),
    ...(row.price !== undefined && { price: toNumber(row.price) }),
  };
}

function toOwnProfile(row) {
  const { userId, ...profile } = row;
  return { ...profile, averageRating: toNumber(profile.averageRating) };
}

function toProviderService(row) {
  return {
    id: row.id,
    price: toNumber(row.price),
    estimatedDurationMinutes: row.estimatedDurationMinutes,
    service: { id: row.serviceId, name: row.serviceName },
    category: { id: row.categoryId, name: row.categoryName },
  };
}

function toSlot(row) {
  return { id: row.id, startTime: row.startTime, endTime: row.endTime, status: row.status };
}

/**
 * Resolves "the provider profile of the logged-in user".
 *
 * Every provider-only action starts here. The profile id comes from the
 * session, never from the request, so a provider cannot act on behalf of
 * another provider by sending a different id.
 */
export async function requireOwnProfile(user, { mustBeApproved = false } = {}) {
  const profile = await repo.findProfileByUserId(user.id);
  if (!profile) throw AppError.conflict('Create your provider profile first.');
  if (mustBeApproved && profile.approvalStatus !== 'APPROVED') {
    throw AppError.forbidden('Your provider profile must be approved by an administrator first.');
  }
  return profile;
}

// ---------- Own profile ----------

export async function createProfile(user, values) {
  try {
    return toOwnProfile(await repo.insertProfile({ ...values, userId: user.id }));
  } catch (err) {
    // provider_profiles.user_id is unique: one profile per account.
    if (isUniqueViolation(err)) throw AppError.conflict('You already have a provider profile.');
    throw err;
  }
}

export async function getOwnProfile(user) {
  const profile = await repo.findProfileByUserId(user.id);
  if (!profile) throw AppError.notFound('You have not created a provider profile yet.');
  return toOwnProfile(profile);
}

export async function updateOwnProfile(user, values) {
  const profile = await requireOwnProfile(user);
  return toOwnProfile(await repo.updateProfile(profile.id, values));
}

// ---------- Public discovery ----------

export async function searchProviders(query) {
  const { rows, total } = await repo.searchProviders({ ...query, offset: toOffset(query) });
  return { providers: rows.map(toPublicProvider), meta: buildMeta(query, total) };
}

export async function getPublicProvider(id) {
  const row = await repo.findPublicProviderById(id);
  // Pending, rejected and suspended providers all look like "not found" to the public.
  if (!row) throw AppError.notFound('Provider not found');
  return toPublicProvider(row);
}

export async function listPublicProviderServices(providerId) {
  await getPublicProvider(providerId);
  const rows = await repo.listProviderServices(providerId, { activeOnly: true });
  return rows.map(toProviderService);
}

export async function listPublicSlots(providerId, { from, to }) {
  await getPublicProvider(providerId);
  const now = new Date();
  const start = from && from > now ? from : now;
  const rows = await repo.listSlots({
    providerId,
    from: start,
    to: to ?? new Date(start.getTime() + 14 * DAY),
    status: 'AVAILABLE',
    limit: MAX_SLOTS_PER_REQUEST,
  });
  return rows.map(toSlot);
}

// ---------- Provider services ----------

export async function listOwnServices(user) {
  const profile = await requireOwnProfile(user);
  return (await repo.listProviderServices(profile.id)).map(toProviderService);
}

export async function addOwnService(user, { serviceId, price, estimatedDurationMinutes }) {
  const profile = await requireOwnProfile(user);
  if (!(await findServiceById(serviceId))) throw AppError.badRequest('That service does not exist or is not available.');

  try {
    const { id } = await repo.insertProviderService({
      providerId: profile.id,
      serviceId,
      price: price.toFixed(2),
      estimatedDurationMinutes,
    });
    return toProviderService(await repo.findProviderServiceById(id));
  } catch (err) {
    if (isUniqueViolation(err)) throw AppError.conflict('You already offer this service. Update it instead.');
    throw err;
  }
}

export async function updateOwnService(user, id, { price, estimatedDurationMinutes }) {
  const profile = await requireOwnProfile(user);
  const values = {};
  if (price !== undefined) values.price = price.toFixed(2);
  if (estimatedDurationMinutes !== undefined) values.estimatedDurationMinutes = estimatedDurationMinutes;

  // The repository matches on id AND provider id. Another provider's row is simply "not found".
  if (!(await repo.updateProviderService(id, profile.id, values))) throw AppError.notFound('Service listing not found');
  return toProviderService(await repo.findProviderServiceById(id));
}

export async function removeOwnService(user, id) {
  const profile = await requireOwnProfile(user);
  if (!(await repo.deleteProviderService(id, profile.id))) throw AppError.notFound('Service listing not found');
}

// ---------- Availability ----------

export async function createSlot(user, { startTime, endTime }) {
  const profile = await requireOwnProfile(user, { mustBeApproved: true });

  const now = Date.now();
  const length = endTime.getTime() - startTime.getTime();
  if (startTime.getTime() <= now) throw AppError.badRequest('A slot must start in the future.');
  if (startTime.getTime() > now + MAX_ADVANCE_MS) throw AppError.badRequest('A slot can be at most 90 days ahead.');
  if (length < MIN_SLOT_MS || length > MAX_SLOT_MS) {
    throw AppError.badRequest('A slot must be between 15 minutes and 8 hours long.');
  }

  try {
    return toSlot(await repo.insertSlot({ providerId: profile.id, startTime, endTime }));
  } catch (err) {
    // The exclusion constraint is the only overlap check. A "SELECT overlapping
    // slots, then INSERT" check in code would let two simultaneous requests
    // both pass the SELECT; the constraint cannot be raced.
    if (isExclusionViolation(err)) throw AppError.conflict('This slot overlaps one of your existing slots.');
    throw err;
  }
}

export async function listOwnSlots(user, { from, to, status }) {
  const profile = await requireOwnProfile(user);
  const rows = await repo.listSlots({
    providerId: profile.id,
    from: from ?? new Date(),
    to,
    status,
    limit: MAX_SLOTS_PER_REQUEST,
  });
  return rows.map(toSlot);
}

export async function deleteSlot(user, id) {
  const profile = await requireOwnProfile(user);
  try {
    if (await repo.deleteAvailableSlot(id, profile.id)) return;
  } catch (err) {
    // A slot that was booked and then cancelled is free again, but old bookings
    // still reference it. The foreign key (RESTRICT) protects that history.
    if (isForeignKeyViolation(err)) {
      throw AppError.conflict('This slot has past bookings in its history and cannot be deleted.');
    }
    throw err;
  }

  // Nothing was deleted. Work out why, to give a useful answer.
  const slot = await repo.findSlotById(id);
  if (!slot || slot.providerId !== profile.id) throw AppError.notFound('Slot not found');
  throw AppError.conflict('This slot has a booking and cannot be deleted. Cancel the booking first.');
}

// ---------- Administration ----------

export async function listProfilesForAdmin(query) {
  const { rows, total } = await repo.listProfilesForAdmin({ ...query, offset: toOffset(query) });
  return { providers: rows, meta: buildMeta(query, total) };
}

/**
 * Approves or rejects an application. The status change and its audit record
 * are written in ONE transaction: either both are saved or neither is.
 */
export async function decideApproval(admin, providerId, { status, reason }) {
  return db.transaction(async (tx) => {
    const profile = await repo.findProfileById(providerId, tx);
    if (!profile) throw AppError.notFound('Provider not found');

    const updated = await repo.updateProfile(
      providerId,
      { approvalStatus: status, rejectionReason: status === 'REJECTED' ? reason : null },
      tx,
    );
    await recordAudit(
      {
        actorId: admin.id,
        action: status === 'APPROVED' ? 'PROVIDER_APPROVED' : 'PROVIDER_REJECTED',
        entityType: 'provider_profile',
        entityId: providerId,
        metadata: { previousStatus: profile.approvalStatus, reason: reason ?? null },
      },
      tx,
    );
    return toOwnProfile(updated);
  });
}
