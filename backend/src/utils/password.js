import bcrypt from 'bcrypt';
import { env } from '../config/env.js';

/**
 * bcrypt is deliberately SLOW. The cost factor 12 means 2^12 rounds, roughly
 * a quarter of a second per hash. A real user never notices, but an attacker
 * who steals the database can only try a few guesses per second per password.
 * bcrypt also stores a random salt inside each hash, so two users with the
 * same password get different hashes.
 *
 * Tests use the minimum cost so the suite stays fast.
 */
const COST = env.isTest ? 4 : 12;

export function hashPassword(plain) {
  return bcrypt.hash(plain, COST);
}

export function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

/**
 * A valid hash of a random value. When a login names an email that does not
 * exist, we still run one bcrypt comparison against this, so the response
 * takes the same time as for a real account. Otherwise response time alone
 * would reveal which emails are registered.
 */
export const DUMMY_PASSWORD_HASH = bcrypt.hashSync('not-a-real-password', COST);
