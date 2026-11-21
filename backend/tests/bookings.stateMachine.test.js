import { BOOKING_STATUSES } from '../src/db/schema/enums.js';
import { TRANSITIONS, assertTransition, isFinalStatus } from '../src/modules/bookings/bookings.stateMachine.js';

/** The complete list of legal moves. Everything else must be refused. */
const LEGAL = [
  ['PENDING', 'CONFIRMED', 'PROVIDER'],
  ['PENDING', 'REJECTED', 'PROVIDER'],
  ['PENDING', 'CANCELLED', 'CUSTOMER'],
  ['CONFIRMED', 'IN_PROGRESS', 'PROVIDER'],
  ['CONFIRMED', 'CANCELLED', 'CUSTOMER'],
  ['CONFIRMED', 'CANCELLED', 'PROVIDER'],
  ['IN_PROGRESS', 'COMPLETED', 'PROVIDER'],
];

const isLegal = (from, to, role) => LEGAL.some(([f, t, r]) => f === from && t === to && r === role);
const moveExists = (from, to) => LEGAL.some(([f, t]) => f === from && t === to);

describe('booking state machine', () => {
  it('defines every status', () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...BOOKING_STATUSES].sort());
  });

  it.each(LEGAL)('allows %s -> %s by %s', (from, to, role) => {
    expect(() => assertTransition(from, to, role)).not.toThrow();
  });

  // Exhaustive: every (from, to, role) combination, 6 x 6 x 2 = 72 cases.
  it('refuses every combination that is not explicitly legal', () => {
    for (const from of BOOKING_STATUSES) {
      for (const to of BOOKING_STATUSES) {
        for (const role of ['CUSTOMER', 'PROVIDER']) {
          if (isLegal(from, to, role)) continue;
          const expectedStatus = moveExists(from, to) ? 403 : 409;
          expect(() => assertTransition(from, to, role)).toThrow(expect.objectContaining({ statusCode: expectedStatus }));
        }
      }
    }
  });

  it('lets an administrator make any move that exists, but none that does not', () => {
    for (const from of BOOKING_STATUSES) {
      for (const to of BOOKING_STATUSES) {
        if (moveExists(from, to)) {
          expect(() => assertTransition(from, to, 'ADMIN')).not.toThrow();
        } else {
          expect(() => assertTransition(from, to, 'ADMIN')).toThrow(expect.objectContaining({ code: 'INVALID_TRANSITION' }));
        }
      }
    }
  });

  it('treats REJECTED, CANCELLED and COMPLETED as final', () => {
    expect(BOOKING_STATUSES.filter(isFinalStatus).sort()).toEqual(['CANCELLED', 'COMPLETED', 'REJECTED']);
  });
});
