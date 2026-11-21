import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

const ALGORITHM = 'HS256';

/**
 * ACCESS TOKEN: a short-lived signed JWT.
 * The server can verify it using only the secret, with no database lookup for
 * the signature. It carries just the user id and role.
 */
export function signAccessToken(user) {
  return jwt.sign({ role: user.role }, env.JWT_ACCESS_SECRET, {
    algorithm: ALGORITHM,
    subject: user.id,
    expiresIn: `${env.ACCESS_TOKEN_TTL_MINUTES}m`,
  });
}

/** Returns the payload, or null if the token is missing, expired, or tampered with. */
export function verifyAccessToken(token) {
  try {
    // Pinning the algorithm stops an attacker from choosing a weaker one in the token header.
    return jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: [ALGORITHM] });
  } catch {
    return null;
  }
}

/**
 * REFRESH TOKEN and CSRF token: 256 bits from the OS random generator.
 * A refresh token is "opaque": it means nothing by itself and is only valid
 * if its hash is found in the refresh_tokens table.
 */
export function generateOpaqueToken() {
  return randomBytes(32).toString('base64url');
}

/**
 * We store only this hash. Fast SHA-256 is fine here (unlike for passwords)
 * because the input is 256 random bits and cannot be guessed.
 */
export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}
