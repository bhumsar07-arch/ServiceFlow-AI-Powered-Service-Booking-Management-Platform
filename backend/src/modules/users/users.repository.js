import { and, count, desc, eq, ilike, or } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { users } from '../../db/schema/index.js';
import { containsPattern } from '../../utils/sql.js';

/**
 * Repository = the only place that knows HOW user rows are queried.
 * Services decide WHAT should happen; they never build SQL.
 *
 * Every function takes an optional `executor`. By default it is the shared
 * connection pool, but a service can pass a transaction object instead so the
 * query becomes part of that transaction.
 */

/** Columns that are safe to return to clients. password_hash is never selected by list queries. */
const publicColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  role: users.role,
  phone: users.phone,
  status: users.status,
  createdAt: users.createdAt,
};

export async function findUserByEmail(email, executor = db) {
  const [user] = await executor.select().from(users).where(eq(users.email, email)).limit(1);
  return user ?? null;
}

export async function findUserById(id, executor = db) {
  const [user] = await executor.select().from(users).where(eq(users.id, id)).limit(1);
  return user ?? null;
}

export async function createUser(values, executor = db) {
  const [user] = await executor.insert(users).values(values).returning();
  return user;
}

export async function updateUserStatus(id, status, executor = db) {
  const [user] = await executor.update(users).set({ status }).where(eq(users.id, id)).returning();
  return user ?? null;
}

export async function listUsers({ role, status, search, limit, offset }, executor = db) {
  const filters = [];
  if (role) filters.push(eq(users.role, role));
  if (status) filters.push(eq(users.status, status));
  if (search) {
    // The search text is sent as a query parameter, never concatenated into SQL.
    const pattern = containsPattern(search);
    filters.push(or(ilike(users.name, pattern), ilike(users.email, pattern)));
  }
  const where = filters.length ? and(...filters) : undefined;

  const [rows, [{ total }]] = await Promise.all([
    executor.select(publicColumns).from(users).where(where).orderBy(desc(users.createdAt)).limit(limit).offset(offset),
    executor.select({ total: count() }).from(users).where(where),
  ]);
  return { rows, total };
}

/** Removes sensitive fields before a user object leaves the server. */
export function toPublicUser(user) {
  const { id, name, email, role, phone, status, createdAt } = user;
  return { id, name, email, role, phone, status, createdAt };
}
