import { AppError } from '../../utils/AppError.js';

/**
 * The booking state machine, written as data.
 *
 *   TRANSITIONS[currentStatus][nextStatus] = roles allowed to make that move
 *
 *   PENDING ──► CONFIRMED ──► IN_PROGRESS ──► COMPLETED
 *      │            │
 *      ├► REJECTED  └► CANCELLED
 *      └► CANCELLED
 *
 * Anything not listed here is impossible. Keeping the rules in one table
 * (instead of if-statements spread across handlers) means there is exactly
 * one place to read, test and change them.
 *
 * REJECTED, CANCELLED and COMPLETED have no exits: they are final states.
 */
export const TRANSITIONS = Object.freeze({
  PENDING: { CONFIRMED: ['PROVIDER'], REJECTED: ['PROVIDER'], CANCELLED: ['CUSTOMER'] },
  CONFIRMED: { IN_PROGRESS: ['PROVIDER'], CANCELLED: ['CUSTOMER', 'PROVIDER'] },
  IN_PROGRESS: { COMPLETED: ['PROVIDER'] },
  REJECTED: {},
  CANCELLED: {},
  COMPLETED: {},
});

/** Statuses after which the slot is free for someone else. */
export const SLOT_RELEASING_STATUSES = ['REJECTED', 'CANCELLED'];

export function isFinalStatus(status) {
  return Object.keys(TRANSITIONS[status]).length === 0;
}

/**
 * Throws unless `actorRole` may move a booking from `from` to `to`.
 *
 * Two different failures, two different answers:
 *  - the move does not exist in the machine  -> 409 (the request conflicts with the booking's state)
 *  - the move exists but not for this role   -> 403
 *
 * An ADMIN may perform any move that exists (an "override"), but can never
 * invent a move the machine does not have, such as COMPLETED -> PENDING.
 */
export function assertTransition(from, to, actorRole) {
  const allowedRoles = TRANSITIONS[from]?.[to];
  if (!allowedRoles) {
    throw new AppError(409, 'INVALID_TRANSITION', `A booking that is ${from} cannot become ${to}.`);
  }
  if (actorRole !== 'ADMIN' && !allowedRoles.includes(actorRole)) {
    throw AppError.forbidden(`You are not allowed to change this booking to ${to}.`);
  }
}
