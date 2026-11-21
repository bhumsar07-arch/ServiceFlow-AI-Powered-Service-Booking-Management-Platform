import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { refreshTokens } from '../../db/schema/index.js';

export async function insertRefreshToken(values, executor = db) {
  const [row] = await executor.insert(refreshTokens).values(values).returning();
  return row;
}

export async function findRefreshTokenByHash(tokenHash, executor = db) {
  const [row] = await executor.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, tokenHash)).limit(1);
  return row ?? null;
}

/**
 * Marks one token as used. Returns true only if THIS call revoked it.
 *
 * The `revoked_at IS NULL` condition makes the check-and-update a single
 * atomic statement. If two requests present the same token at the same
 * moment, PostgreSQL lets exactly one UPDATE match the row; the other
 * matches zero rows and gets `false`.
 */
export async function revokeRefreshToken(id, executor = db) {
  const rows = await executor
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.id, id), isNull(refreshTokens.revokedAt)))
    .returning({ id: refreshTokens.id });
  return rows.length === 1;
}

/** Ends every session a user has, on every device (used when an account is suspended). */
export async function revokeAllTokensForUser(userId, executor = db) {
  await executor
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
}

/** Revokes every still-valid token that descends from one login. */
export async function revokeTokenFamily(familyId, executor = db) {
  await executor
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
}
