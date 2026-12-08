import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useNotifications } from '../context/NotificationContext.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { notificationApi } from '../services/endpoints.js';
import { timeAgo } from '../utils/format.js';
import { Button, EmptyState, ErrorState, Loading, PageHeader, Pagination } from '../components/ui.jsx';

export default function NotificationsPage() {
  const { version, setUnreadCount, refreshCount, mode } = useNotifications();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const list = useAsync(() => notificationApi.list({ page, limit: 20, unread: unreadOnly ? 'true' : undefined }), [page, unreadOnly, version]);

  const markRead = async (n) => {
    if (n.isRead) return;
    await notificationApi.markRead(n.id);
    list.setData({ ...list.data, items: list.data.items.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)) });
    setUnreadCount((c) => Math.max(0, c - 1));
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Notifications"
        subtitle={mode === 'live' ? 'Live updates are on.' : 'Checking for new notifications every 30 seconds.'}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => setUnreadOnly((v) => !v)}>
              {unreadOnly ? 'Show all' : 'Unread only'}
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                await notificationApi.markAllRead();
                await refreshCount();
                list.reload();
              }}
            >
              Mark all read
            </Button>
          </>
        }
      />
      {list.loading && !list.data && <Loading />}
      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.data?.items.length === 0 && <EmptyState title="You're all caught up" />}
      <ul className="space-y-2">
        {(list.data?.items ?? []).map((n) => (
          <li key={n.id} className={`rounded-xl border p-4 ${n.isRead ? 'border-slate-200 bg-white' : 'border-brand-200 bg-brand-50'}`} onClick={() => markRead(n)}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">{n.title}</p>
                <p className="mt-0.5 text-sm text-slate-700">{n.message}</p>
                {n.data?.bookingId && (
                  <Link to={`/bookings/${n.data.bookingId}`} className="mt-1 inline-block text-xs font-medium text-brand-700">
                    View booking →
                  </Link>
                )}
              </div>
              <span className="shrink-0 text-xs text-slate-500">{timeAgo(n.createdAt)}</span>
            </div>
          </li>
        ))}
      </ul>
      <Pagination meta={list.data?.meta} onPage={setPage} />
    </div>
  );
}
