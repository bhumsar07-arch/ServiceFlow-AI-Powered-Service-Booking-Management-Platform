import { useState } from 'react';
import { useAction, useAsync } from '../../hooks/useAsync.js';
import { adminApi } from '../../services/endpoints.js';
import { formatDateTime } from '../../utils/format.js';
import { Alert, Button, Card, EmptyState, ErrorState, Loading, Modal, PageHeader, Pagination, Select, StatusBadge, Textarea } from '../../components/ui.jsx';

export default function AdminProvidersPage() {
  const [approvalStatus, setApprovalStatus] = useState('PENDING');
  const [page, setPage] = useState(1);
  const [rejecting, setRejecting] = useState(null);
  const [reason, setReason] = useState('');
  const list = useAsync(() => adminApi.providers({ approvalStatus, page, limit: 15 }), [approvalStatus, page]);
  const decide = useAction();

  const submit = async (id, body) => {
    if (await decide.run(() => adminApi.decideProvider(id, body))) {
      setRejecting(null);
      setReason('');
      list.reload();
    }
  };

  return (
    <div>
      <PageHeader
        title="Provider approvals"
        subtitle="Only approved providers appear in search and can be booked."
        actions={
          <Select value={approvalStatus} onChange={(e) => (setApprovalStatus(e.target.value), setPage(1))} aria-label="Approval status">
            <option value="">All</option>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
          </Select>
        }
      />
      <Alert>{!rejecting && decide.error}</Alert>
      {list.loading && !list.data && <Loading />}
      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.data?.items.length === 0 && <EmptyState title="Nothing to review" />}
      <div className="space-y-3">
        {(list.data?.items ?? []).map((p) => (
          <Card key={p.id} className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="font-semibold">
                {p.businessName} <StatusBadge status={p.approvalStatus} />
              </p>
              <p className="text-sm text-slate-600">
                {p.ownerName} · {p.ownerEmail} · {p.city} · {p.experienceYears} yrs
              </p>
              <p className="text-xs text-slate-500">Registered {formatDateTime(p.createdAt)}{p.accountStatus === 'SUSPENDED' ? ' · account suspended' : ''}</p>
              {p.rejectionReason && <p className="mt-1 text-xs text-red-600">Reason: {p.rejectionReason}</p>}
            </div>
            <div className="flex gap-2">
              {p.approvalStatus !== 'APPROVED' && (
                <Button size="sm" busy={decide.busy} onClick={() => submit(p.id, { status: 'APPROVED' })}>
                  Approve
                </Button>
              )}
              {p.approvalStatus !== 'REJECTED' && (
                <Button size="sm" variant="secondary" onClick={() => setRejecting(p)}>
                  Reject
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>
      <Pagination meta={list.data?.meta} onPage={setPage} />
      {rejecting && (
        <Modal title={`Reject ${rejecting.businessName}`} onClose={() => setRejecting(null)}>
          <Textarea rows={3} placeholder="Reason shown to the provider (at least 5 characters)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="mt-3">
            <Alert>{decide.error}</Alert>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRejecting(null)}>
              Cancel
            </Button>
            <Button variant="danger" busy={decide.busy} disabled={reason.trim().length < 5} onClick={() => submit(rejecting.id, { status: 'REJECTED', reason: reason.trim() })}>
              Reject
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
