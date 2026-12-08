import { AppError } from '../../utils/AppError.js';
import { buildMeta, toOffset } from '../../utils/pagination.js';
import { publishToUser } from '../../realtime/bus.js';
import { deliverExternally } from './channels.js';
import * as repo from './notifications.repository.js';

export function toNotification(row) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    message: row.message,
    data: row.data ?? null,
    isRead: row.isRead,
    createdAt: row.createdAt,
  };
}

/**
 * Creates an in-app notification, pushes it to the user's open browser tabs,
 * and hands it to external channels.
 *
 * Idempotent: with a dedupeKey, calling this twice (for example because a job
 * was retried) creates one notification and pushes it once.
 */
export async function createNotification({ userId, type, title, message, data, dedupeKey }) {
  const row = await repo.insertNotificationOnce({ userId, type, title, message, data, dedupeKey });
  if (!row) return null; // duplicate: already delivered

  const notification = toNotification(row);
  await publishToUser(userId, { type: 'notification', notification });
  await deliverExternally(row);
  return notification;
}

export async function listForUser(user, { page, limit, unread }) {
  const query = { page, limit };
  const [{ rows, total }, unreadCount] = await Promise.all([
    repo.listNotifications({ userId: user.id, unreadOnly: unread, limit, offset: toOffset(query) }),
    repo.countUnread(user.id),
  ]);
  return { notifications: rows.map(toNotification), meta: { ...buildMeta(query, total), unreadCount } };
}

export async function unreadCount(user) {
  return { unreadCount: await repo.countUnread(user.id) };
}

export async function markRead(user, id) {
  const row = await repo.markRead(id, user.id);
  if (!row) throw AppError.notFound('Notification not found');
  return toNotification(row);
}

export async function markAllRead(user) {
  return { updated: await repo.markAllRead(user.id) };
}
