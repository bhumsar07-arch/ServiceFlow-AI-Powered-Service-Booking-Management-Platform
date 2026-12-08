import { and, count, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { notifications } from '../../db/schema/index.js';

/**
 * Inserts a notification unless one with the same (user, dedupeKey) exists.
 * Returns the new row, or null when it was a duplicate.
 */
export async function insertNotificationOnce(values, executor = db) {
  const [row] = await executor
    .insert(notifications)
    .values(values)
    .onConflictDoNothing({ target: [notifications.userId, notifications.dedupeKey] })
    .returning();
  return row ?? null;
}

export async function listNotifications({ userId, unreadOnly, limit, offset }, executor = db) {
  const where = unreadOnly ? and(eq(notifications.userId, userId), eq(notifications.isRead, false)) : eq(notifications.userId, userId);
  const [rows, [{ total }]] = await Promise.all([
    executor.select().from(notifications).where(where).orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(limit).offset(offset),
    executor.select({ total: count() }).from(notifications).where(where),
  ]);
  return { rows, total };
}

export async function countUnread(userId, executor = db) {
  const [{ total }] = await executor
    .select({ total: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));
  return total;
}

/** The user id is part of the WHERE clause: nobody can mark someone else's notification. */
export async function markRead(id, userId, executor = db) {
  const [row] = await executor
    .update(notifications)
    .set({ isRead: true })
    .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
    .returning();
  return row ?? null;
}

export async function markAllRead(userId, executor = db) {
  const rows = await executor
    .update(notifications)
    .set({ isRead: true })
    .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)))
    .returning({ id: notifications.id });
  return rows.length;
}
