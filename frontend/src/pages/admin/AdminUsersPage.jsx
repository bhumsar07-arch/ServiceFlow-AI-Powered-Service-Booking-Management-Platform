import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useAction, useAsync } from '../../hooks/useAsync.js';
import { adminApi } from '../../services/endpoints.js';
import { formatDateTime, titleCase } from '../../utils/format.js';
import { Alert, Button, Card, EmptyState, ErrorState, Input, Loading, PageHeader, Pagination, Select, StatusBadge } from '../../components/ui.jsx';

export default function AdminUsersPage() {
  const { user: me } = useAuth();
  const [filters, setFilters] = useState({ role: '', status: '', search: '' });
  const [page, setPage] = useState(1);
  const list = useAsync(() => adminApi.users({ ...filters, page, limit: 20 }), [filters, page]);
  const action = useAction();

  const setFilter = (key, value) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };

  const toggle = async (u) => {
    const status = u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    if (status === 'SUSPENDED' && !window.confirm(`Suspend ${u.name}? They will be logged out everywhere.`)) return;
    if (await action.run(() => adminApi.setUserStatus(u.id, { status }))) list.reload();
  };

  return (
    <div>
      <PageHeader title="Users" />
      <Card className="mb-4 grid gap-3 md:grid-cols-3">
        <Input placeholder="Search name or email" defaultValue={filters.search} onKeyDown={(e) => e.key === 'Enter' && setFilter('search', e.target.value.trim())} onBlur={(e) => setFilter('search', e.target.value.trim())} />
        <Select value={filters.role} onChange={(e) => setFilter('role', e.target.value)} aria-label="Role">
          <option value="">All roles</option>
          <option value="CUSTOMER">Customers</option>
          <option value="PROVIDER">Providers</option>
          <option value="ADMIN">Admins</option>
        </Select>
        <Select value={filters.status} onChange={(e) => setFilter('status', e.target.value)} aria-label="Status">
          <option value="">Any status</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Suspended</option>
        </Select>
      </Card>
      <Alert>{action.error}</Alert>
      {list.loading && !list.data && <Loading />}
      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.data?.items.length === 0 && <EmptyState title="No users match" />}
      {list.data?.items.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Joined</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((u) => (
                <tr key={u.id} className="border-t border-slate-100">
                  <td className="px-4 py-3 font-medium">{u.name}</td>
                  <td className="px-4 py-3">{u.email}</td>
                  <td className="px-4 py-3">{titleCase(u.role)}</td>
                  <td className="px-4 py-3">{formatDateTime(u.createdAt)}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={u.status} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    {u.id !== me.id && (
                      <Button size="sm" variant={u.status === 'ACTIVE' ? 'secondary' : 'primary'} onClick={() => toggle(u)}>
                        {u.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <Pagination meta={list.data?.meta} onPage={setPage} />
    </div>
  );
}
