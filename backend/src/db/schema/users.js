import { index, pgTable, text, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './columns.js';
import { userRoleEnum, userStatusEnum } from './enums.js';

export const users = pgTable('users', {
  id: id(),
  name: varchar('name', { length: 100 }).notNull(),
  // Always stored lower-case (the auth service normalises it), so the unique
  // constraint treats A@x.com and a@x.com as the same account.
  email: varchar('email', { length: 254 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: userRoleEnum('role').notNull().default('CUSTOMER'),
  phone: varchar('phone', { length: 20 }),
  status: userStatusEnum('status').notNull().default('ACTIVE'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * One row per issued refresh token. Only a SHA-256 hash is stored, so a
 * database leak does not hand out usable tokens.
 *
 * `familyId` groups every token descended from one login. If a token that
 * was already rotated is presented again, it was probably stolen, and the
 * whole family is revoked.
 */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    familyId: uuid('family_id').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    revokedAt: timestamptz('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [index('refresh_tokens_user_id_idx').on(t.userId), index('refresh_tokens_family_id_idx').on(t.familyId)],
);
