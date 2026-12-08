import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useNotifications } from '../context/NotificationContext.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { bookingApi } from '../services/endpoints.js';
import { formatDateTime, formatMoney } from '../utils/format.js';
import { ButtonLink, EmptyState, ErrorState, Loading, PageHeader, Pagination, Select, StatusBadge } from '../components/ui.jsx';

const TABS = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
  { key: 'all', label: 'All' },
];

/** One list for every role. The SERVER decides which bookings each user may see. */
export default function BookingsPage() {
  const { user } = useAuth();
  const { version } = useNotifications(); // reload when a live notification arrives
  const [when, setWhen] = useState(user.role === 'ADMIN' ? 'all' : 'upcoming');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const list = useAsync(() => bookingApi.list({ when, status, page, limit: 15 }), [when, status, page, version]);

  const title = { CUSTOMER: 'My bookings', PROVIDER: 'Booking requests and jobs', ADMIN: 'All bookings' }[user.role];

  return (
    <div>
      <PageHeader title={title} actions={user.role === 'CUSTOMER' && <ButtonLink to="/providers">Book a service</ButtonLink>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => {
              setWhen(t.key);
              setPage(1);
            }}
            className={`rounded-full px-3 py-1.5 text-sm ${when === t.key ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}
          >
            {t.label}
          </button>
        ))}
        <Select
          className="ml-auto w-44"
          value={status}
          aria-label="Filter by status"
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All statuses</option>
          {['PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'REJECTED'].map((s) => (
            <option key={s} value={s}>
              {s.replace('_', ' ').toLowerCase()}
            </option>
          ))}
        </Select>
      </div>

      {list.loading && !list.data && <Loading />}
      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.data?.items.length === 0 && <EmptyState title="No bookings here" message={when === 'upcoming' ? 'Nothing scheduled yet.' : undefined} />}
      {list.data?.items.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">When</th>
                <th className="px-4 py-3">Service</th>
                <th className="hidden px-4 py-3 md:table-cell">{user.role === 'PROVIDER' ? 'Customer' : 'Provider'}</th>
                <th className="hidden px-4 py-3 sm:table-cell">Price</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.data.items.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <Link to={`/bookings/${b.id}`} className="font-medium text-brand-700 hover:underline">
                      {formatDateTime(b.scheduledStart)}
                    </Link>
                  </td>
                  <td className="px-4 py-3">{b.service.name}</td>
                  <td className="hidden px-4 py-3 md:table-cell">{user.role === 'PROVIDER' ? b.customer.name : b.provider.businessName}</td>
                  <td className="hidden px-4 py-3 sm:table-cell">{formatMoney(b.price)}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={b.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination meta={list.data?.meta} onPage={setPage} />
    </div>
  );
}
