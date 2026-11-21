import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * PostgreSQL enum types. The database itself rejects any value outside the
 * list, so a typo such as 'CONFIRMD' can never be stored.
 *
 * The plain arrays are exported too, so validators and services reuse the
 * same list instead of repeating the strings.
 */
export const USER_ROLES = ['CUSTOMER', 'PROVIDER', 'ADMIN'];
export const USER_STATUSES = ['ACTIVE', 'SUSPENDED'];
export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];
export const SLOT_STATUSES = ['AVAILABLE', 'BOOKED'];
export const BOOKING_STATUSES = ['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'IN_PROGRESS', 'COMPLETED'];
export const MESSAGE_ROLES = ['USER', 'ASSISTANT'];
export const AI_INTERACTION_STATUSES = ['SUCCESS', 'ERROR'];

/** A booking in one of these states occupies its slot. REJECTED and CANCELLED release it. */
export const ACTIVE_BOOKING_STATUSES = ['PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED'];

export const userRoleEnum = pgEnum('user_role', USER_ROLES);
export const userStatusEnum = pgEnum('user_status', USER_STATUSES);
export const approvalStatusEnum = pgEnum('approval_status', APPROVAL_STATUSES);
export const slotStatusEnum = pgEnum('slot_status', SLOT_STATUSES);
export const bookingStatusEnum = pgEnum('booking_status', BOOKING_STATUSES);
export const messageRoleEnum = pgEnum('message_role', MESSAGE_ROLES);
export const aiInteractionStatusEnum = pgEnum('ai_interaction_status', AI_INTERACTION_STATUSES);
