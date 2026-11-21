import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { isUniqueViolation } from '../../utils/dbErrors.js';
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from '../../utils/password.js';
import { generateOpaqueToken, hashToken, signAccessToken } from '../../utils/tokens.js';
import { createUser, findUserByEmail, findUserById, toPublicUser } from '../users/users.repository.js';
import {
  findRefreshTokenByHash,
  insertRefreshToken,
  revokeRefreshToken,
  revokeTokenFamily,
} from './auth.repository.js';

const INVALID_SESSION = 'Your session has expired. Please log in again.';

/**
 * Creates the three tokens for a session and records the refresh token.
 * `familyId` is new for a fresh login and reused when rotating.
 */
async function issueSession(user, familyId = randomUUID()) {
  const refreshToken = generateOpaqueToken();
  await insertRefreshToken({
    userId: user.id,
    tokenHash: hashToken(refreshToken),
    familyId,
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
  });

  return {
    user: toPublicUser(user),
    tokens: {
      accessToken: signAccessToken(user),
      refreshToken,
      csrfToken: generateOpaqueToken(),
    },
  };
}

export async function register({ name, email, password, phone, role }) {
  // A friendly early check. The unique constraint below is the real guarantee,
  // because two simultaneous registrations could both pass this check.
  if (await findUserByEmail(email)) throw AppError.conflict('An account with this email already exists.');

  const passwordHash = await hashPassword(password);
  let user;
  try {
    user = await createUser({ name, email, passwordHash, phone, role });
  } catch (err) {
    if (isUniqueViolation(err)) throw AppError.conflict('An account with this email already exists.');
    throw err;
  }
  return issueSession(user);
}

export async function login({ email, password }) {
  const user = await findUserByEmail(email);

  // Always run one bcrypt comparison, even for an unknown email, so both cases take the same time.
  const passwordMatches = await verifyPassword(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);

  // One message for "no such email" and "wrong password": never reveal which emails are registered.
  if (!user || !passwordMatches) throw AppError.unauthorized('Invalid email or password.');
  if (user.status !== 'ACTIVE') throw AppError.forbidden('This account has been suspended.');

  return issueSession(user);
}

/**
 * Refresh-token ROTATION: every refresh token works exactly once.
 * Using it returns a new access token AND a new refresh token.
 *
 * Why: if a refresh token is stolen, the thief and the real user will both
 * try to use it. The second use is of an already-revoked token, which is the
 * signal of theft, so we revoke the entire family and force a fresh login.
 *
 * Trade-off: two browser tabs refreshing at the same instant look like theft
 * too, and the user is logged out. The frontend avoids this by letting only
 * one refresh request run at a time.
 */
export async function refresh(presentedToken) {
  if (!presentedToken) throw AppError.unauthorized(INVALID_SESSION);

  const stored = await findRefreshTokenByHash(hashToken(presentedToken));
  if (!stored) throw AppError.unauthorized(INVALID_SESSION);

  if (stored.revokedAt) {
    await revokeTokenFamily(stored.familyId);
    logger.warn({ userId: stored.userId, familyId: stored.familyId }, 'Refresh token reuse detected; session family revoked');
    throw AppError.unauthorized(INVALID_SESSION);
  }

  if (stored.expiresAt <= new Date()) throw AppError.unauthorized(INVALID_SESSION);

  // Atomic "use once": only one concurrent request can win this.
  const wonTheRace = await revokeRefreshToken(stored.id);
  if (!wonTheRace) {
    await revokeTokenFamily(stored.familyId);
    throw AppError.unauthorized(INVALID_SESSION);
  }

  const user = await findUserById(stored.userId);
  if (!user || user.status !== 'ACTIVE') {
    await revokeTokenFamily(stored.familyId);
    throw AppError.unauthorized(INVALID_SESSION);
  }

  return issueSession(user, stored.familyId);
}

/** Logging out always succeeds, even with a missing or unknown token. */
export async function logout(presentedToken) {
  if (!presentedToken) return;
  const stored = await findRefreshTokenByHash(hashToken(presentedToken));
  if (stored) await revokeTokenFamily(stored.familyId);
}

export async function getCurrentUser(userId) {
  const user = await findUserById(userId);
  if (!user) throw AppError.unauthorized();
  return toPublicUser(user);
}
