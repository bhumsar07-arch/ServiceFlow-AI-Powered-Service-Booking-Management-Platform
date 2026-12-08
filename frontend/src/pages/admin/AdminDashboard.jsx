import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link } from 'react-router-dom';
import { useAsync } from '../../hooks/useAsync.js';
import { adminApi } from '../../services/endpoints.js';
import { formatMoney, titleCase } from '../../utils/format.js';
import { Card, ErrorState, Loading, PageHeader, StatCard } from '../../components/ui.jsx';

const sum = (obj) => Object.values(obj ?? {}).reduce((a, b) => a + b, 0);

export default function AdminDashboard() {
  const stats = useAsync(() => adminApi.stats(), []);
  const jobs = useAsync(() => adminApi.jobs(), []);

  if (stats.loading) return <Loading />;
  if (stats.error) return <ErrorState message={stats.error} onRetry={stats.reload} />;
  const s = stats.data;
  const bookingBars = Object.entries(s.bookingsByStatus).map(([status, total]) => ({ status: titleCase(status), total }));

  return (
    <div className="space-y-6">
      <PageHeader title="Platform overview" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Users" value={sum(s.usersByRole)} hint={`${s.usersByRole.CUSTOMER ?? 0} customers · ${s.usersByRole.PROVIDER ?? 0} providers`} />
        <StatCard label="Providers awaiting approval" value={<Link to="/admin/providers" className="text-brand-700">{s.providersByApproval.PENDING ?? 0}</Link>} />
        <StatCard label="Bookings" value={sum(s.bookingsByStatus)} hint={`${s.bookingsByStatus.COMPLETED ?? 0} completed`} />
        <StatCard label="Open complaints" value={<Link to="/admin/complaints" className="text-brand-700">{(s.complaintsByStatus.OPEN ?? 0) + (s.complaintsByStatus.IN_REVIEW ?? 0)}</Link>} hint={`Completed value ${formatMoney(s.completedRevenue)}`} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 font-semibold">New bookings, last 30 days</h2>
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={s.dailyBookings}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="day" fontSize={11} tickFormatter={(d) => d.slice(5)} />
              <YAxis allowDecimals={false} fontSize={11} />
              <Tooltip />
              <Area type="monotone" dataKey="bookings" stroke="#4f46e5" fill="#c7d2fe" />
            </AreaChart>
          </ResponsiveContainer>
        </Card>
        <Card>
          <h2 className="mb-4 font-semibold">Bookings by status</h2>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={bookingBars}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="status" fontSize={11} />
              <YAxis allowDecimals={false} fontSize={11} />
              <Tooltip />
              <Bar dataKey="total" fill="#4f46e5" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-semibold">Top categories</h2>
          {s.topCategories.length === 0 ? (
            <p className="text-sm text-slate-500">No bookings yet.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {s.topCategories.map((c) => (
                <li key={c.category} className="flex justify-between">
                  <span>{c.category}</span>
                  <span className="font-medium">{c.bookings}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <h2 className="mb-3 font-semibold">AI usage, last 30 days</h2>
          {s.aiUsage.length === 0 ? (
            <p className="text-sm text-slate-500">No AI calls yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-1">Feature</th>
                  <th>Calls</th>
                  <th>Errors</th>
                  <th>Avg latency</th>
                  <th>Tokens in/out</th>
                </tr>
              </thead>
              <tbody>
                {s.aiUsage.map((u) => (
                  <tr key={u.feature} className="border-t border-slate-100">
                    <td className="py-1.5">{u.feature}</td>
                    <td>{u.calls}</td>
                    <td className={u.errors ? 'text-red-600' : ''}>{u.errors}</td>
                    <td>{u.avgLatencyMs} ms</td>
                    <td>
                      {u.inputTokens}/{u.outputTokens}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <Card>
        <h2 className="mb-3 font-semibold">Background jobs</h2>
        {jobs.loading && <Loading />}
        {jobs.error && <ErrorState message={jobs.error} onRetry={jobs.reload} />}
        {jobs.data?.mode === 'inline' && <p className="text-sm text-slate-600">Queue mode is <b>inline</b>: jobs run inside the API process (no Redis). Set QUEUE_MODE=bullmq and run the worker for retries and scheduled reminders.</p>}
        {jobs.data?.mode === 'bullmq' && (
          <div className="grid gap-3 md:grid-cols-3">
            {jobs.data.queues.map((q) => (
              <div key={q.name} className="rounded-lg border border-slate-200 p-3 text-sm">
                <p className="font-medium">{q.name}</p>
                {q.error ? (
                  <p className="text-red-600">{q.error}</p>
                ) : (
                  <>
                    <p className="mt-1 text-xs text-slate-600">{Object.entries(q.counts).map(([k, v]) => `${k} ${v}`).join(' · ')}</p>
                    {q.recentFailures.slice(0, 3).map((f) => (
                      <p key={f.id} className="mt-1 truncate text-xs text-red-600" title={f.failedReason}>
                        {f.name}: {f.failedReason}
                      </p>
                    ))}
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
