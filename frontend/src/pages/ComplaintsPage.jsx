import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction, useAsync } from '../hooks/useAsync.js';
import { adminApi, complaintApi } from '../services/endpoints.js';
import { formatDateTime } from '../utils/format.js';
import { Alert, Button, Card, EmptyState, ErrorState, Loading, Modal, PageHeader, Pagination, Select, StatusBadge, Textarea } from '../components/ui.jsx';

/** Customers and providers see their own complaints; administrators see and handle all of them. */
export default function ComplaintsPage() {
  const { user } = useAuth();
  const isAdmin = user.role === 'ADMIN';
  const [status, setStatus] = useState(isAdmin ? 'OPEN' : '');
  const [page, setPage] = useState(1);
  const [handling, setHandling] = useState(null);
  const list = useAsync(() => (isAdmin ? adminApi.complaints : complaintApi.list)({ status, page, limit: 15 }), [status, page]);

  return (
    <div>
      <PageHeader
        title={isAdmin ? 'Complaints' : 'My complaints'}
        subtitle={isAdmin ? 'Review disputes raised by customers and providers.' : 'Raise a complaint from the booking page.'}
        actions={
          <Select value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Status">
            <option value="">All</option>
            {['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED'].map((s) => (
              <option key={s} value={s}>
                {s.replace('_', ' ').toLowerCase()}
              </option>
            ))}
          </Select>
        }
      />
      {list.loading && !list.data && <Loading />}
      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.data?.items.length === 0 && <EmptyState title="No complaints" />}
      <div className="space-y-3">
        {(list.data?.items ?? []).map((c) => (
          <Card key={c.id}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">{c.subject}</p>
                <p className="text-xs text-slate-500">
                  {formatDateTime(c.createdAt)} · by {c.raisedBy.name} ({c.raisedBy.role.toLowerCase()}) ·{' '}
                  <Link to={`/bookings/${c.bookingId}`} className="text-brand-700">
                    {c.booking.serviceName} with {c.booking.providerBusinessName}
                  </Link>
                </p>
              </div>
              <StatusBadge status={c.status} />
            </div>
            <p className="mt-3 whitespace-pre-line text-sm text-slate-700">{c.description}</p>
            {c.resolution && (
              <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm">
                <span className="font-medium">Resolution:</span> {c.resolution}
              </p>
            )}
            {isAdmin && ['OPEN', 'IN_REVIEW'].includes(c.status) && (
              <Button size="sm" variant="secondary" className="mt-3" onClick={() => setHandling(c)}>
                Handle
              </Button>
            )}
          </Card>
        ))}
      </div>
      <Pagination meta={list.data?.meta} onPage={setPage} />
      {handling && <HandleComplaint complaint={handling} onClose={() => setHandling(null)} onDone={list.reload} />}
    </div>
  );
}

function HandleComplaint({ complaint, onClose, onDone }) {
  const [status, setStatus] = useState(complaint.status === 'OPEN' ? 'IN_REVIEW' : 'RESOLVED');
  const [resolution, setResolution] = useState('');
  const action = useAction();
  const closing = status !== 'IN_REVIEW';

  return (
    <Modal title="Handle complaint" onClose={onClose}>
      <div className="space-y-3">
        <Select value={status} onChange={(e) => setStatus(e.target.value)}>
          {complaint.status === 'OPEN' && <option value="IN_REVIEW">Mark as in review</option>}
          <option value="RESOLVED">Resolve</option>
          <option value="DISMISSED">Dismiss</option>
        </Select>
        <Textarea rows={3} maxLength={2000} placeholder={closing ? 'Resolution note (required, sent to the user)' : 'Internal note (optional)'} value={resolution} onChange={(e) => setResolution(e.target.value)} />
        <Alert>{action.error}</Alert>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          busy={action.busy}
          disabled={closing && !resolution.trim()}
          onClick={async () => {
            if (await action.run(() => adminApi.updateComplaint(complaint.id, { status, ...(resolution.trim() && { resolution: resolution.trim() }) }))) {
              onDone();
              onClose();
            }
          }}
        >
          Save
        </Button>
      </div>
    </Modal>
  );
}
